import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AUTH, ORGANIZATIONS, SCHOOLS, SELECTORS, createReportSelectorsApi } from '../helpers/report-selectors-api-harness';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
type Item = Record<string, unknown> & { id: string };

/**
 * Strict active-entity isolation for the Organization Manager's school, group and student selection (owner request of 2026-11-29): the real routers, real sessions WITH entities, the real
 * Authorization Engine (entity-bound roles) and the real Module 16, 19 and 20 services. Three organizations A, B and C; one Organization Manager administers all three.
 */
async function setup() {
  const api = await createReportSelectorsApi();
  const { t } = api;
  // Organization A (the harness organization): two schools.
  const orgA = t.org;
  const schoolA1 = await t.newSchool('مدرسة النور');
  const schoolA2 = await t.newSchool('مدرسة الهدى');
  const managerA1 = await t.newSchoolManager(schoolA1.id);
  const managerA2 = await t.newSchoolManager(schoolA2.id);
  // Organizations B and C, each with one school.
  const b = await api.organizationWithSchool('مؤسسة الفرقان', 'مدرسة الفرقان');
  const c = await api.organizationWithSchool('مؤسسة الإيمان', 'مدرسة الإيمان');
  const manager = await api.multiOrganizationManager([orgA.id, b.organization.id, c.organization.id]);

  // Groups: three in A1 (one archived), one in A2 and one in B, all called "Al-Fajr" except two in A1, so a search can show leaks.
  const teacher = await t.newTeacher(schoolA1.id, managerA1.id);
  // One second apart, so `sort=createdAt` has a defined order.
  const fajrA1 = await t.newGroup(schoolA1.id, managerA1.id, { name: 'حلقة الفجر', teacherId: teacher.id });
  t.h.advance(1000);
  const asrA1 = await t.newGroup(schoolA1.id, managerA1.id, { name: 'حلقة العصر' });
  t.h.advance(1000);
  const oldA1 = await t.newGroup(schoolA1.id, managerA1.id, { name: 'حلقة قديمة' });
  await t.groups.archiveGroup(oldA1.id, null, managerA1.id);
  const fajrA2 = await t.newGroup(schoolA2.id, managerA2.id, { name: 'حلقة الفجر' });
  const fajrB = await t.newGroup(b.school.id, b.manager.id, { name: 'حلقة الفجر' });

  // Students (the Parent is «أحمد محمد علي», so every child is «<first name> أحمد محمد»).
  const parentA1 = await t.newParent(schoolA1.id, managerA1.id);
  const omar = await t.registerStudent(schoolA1.id, parentA1.id, managerA1.id, { fullName: 'عمر أحمد محمد', joinDate: '2026-09-01' });
  const ali = await t.registerStudent(schoolA1.id, parentA1.id, managerA1.id, { fullName: 'علي أحمد محمد', joinDate: '2026-09-02' });
  const yousef = await t.registerStudent(schoolA1.id, parentA1.id, managerA1.id, { fullName: 'يوسف أحمد محمد', joinDate: '2026-09-03' });
  const khaled = await t.registerStudent(schoolA1.id, parentA1.id, managerA1.id, { fullName: 'خالد أحمد محمد', joinDate: '2026-09-04' });
  await t.groups.assignStudent(fajrA1.id, omar.id, managerA1.id);
  await t.groups.assignStudent(asrA1.id, ali.id, managerA1.id);
  await t.groups.assignStudent(asrA1.id, khaled.id, managerA1.id);
  await t.students.deactivateStudent(yousef.id, null, managerA1.id); // INACTIVE: still listed
  await t.students.archiveStudent(khaled.id, null, managerA1.id); // ARCHIVED: still listed, no current group once the event is delivered
  await t.deliverStudentEvents();
  // Same first name in another school of A and in organization B: a search must never return them.
  const parentA2 = await t.newParent(schoolA2.id, managerA2.id);
  const omarA2 = await t.registerStudent(schoolA2.id, parentA2.id, managerA2.id, { fullName: 'عمر أحمد محمد' });
  await t.groups.assignStudent(fajrA2.id, omarA2.id, managerA2.id);
  const parentB = await t.newParent(b.school.id, b.manager.id);
  const omarB = await t.registerStudent(b.school.id, parentB.id, b.manager.id, { fullName: 'عمر أحمد محمد' });
  await t.groups.assignStudent(fajrB.id, omarB.id, b.manager.id);

  const auth = await api.login(manager);
  return { ...api, orgA, b, c, schoolA1, schoolA2, managerA1, manager, auth, teacher, fajrA1, asrA1, oldA1, fajrA2, fajrB, omar, ali, yousef, khaled, omarA2, omarB };
}

const ids = (res: request.Response): string[] => (res.body.data as Item[]).map((x) => x.id);

describe('report selectors: strict active-entity isolation (Organization Manager)', () => {
  it('a manager of several organizations has NO entity until one is chosen: nothing is returned, never the union of their organizations', async () => {
    const s = await setup();
    const login = await request(s.app).post(`${AUTH}/login`).send({ phone: s.manager.phone, password: s.manager.password });
    // The HTTP login answer carries the entity fields at the top level of `data` (auth.routes.ts `serializeEntity`).
    expect(login.body.data).toMatchObject({ entityKind: 'ORGANIZATION', activeEntity: null, selectionRequired: true });
    for (const path of [`${SELECTORS}/${s.schoolA1.id}/groups`, `${SELECTORS}/${s.schoolA1.id}/students`, `${SELECTORS}/${s.b.school.id}/groups`]) {
      const res = await request(s.app).get(path).set(s.auth);
      expect(res.status, path).toBe(403);
      expect(res.body.error.code).toBe('REPORT_NOT_ALLOWED');
    }
    // The existing lists are refused too (the engine denies an entity-bound role without an entity): no fallback to every organization.
    expect((await request(s.app).get(ORGANIZATIONS).set(s.auth)).status).toBe(403);
    expect((await request(s.app).get(SCHOOLS).set(s.auth)).status).toBe(403);
  });

  it('GET /organizations returns ONLY the active organization, and switching the entity switches the answer', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const a = await request(s.app).get(ORGANIZATIONS).set(s.auth);
    expect(a.status).toBe(200);
    expect(ids(a)).toEqual([s.orgA.id]);
    expect(a.body.meta).toMatchObject({ total: 1, totalPages: 1 });
    await s.switchEntity(s.auth, s.b.organization.id);
    const b = await request(s.app).get(ORGANIZATIONS).set(s.auth);
    expect(ids(b)).toEqual([s.b.organization.id]);
    expect(b.body.meta.total).toBe(1);
  });

  it('GET /schools and GET /schools/{id} stay inside the active organization (list, total and single read)', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const list = await request(s.app).get(SCHOOLS).set(s.auth);
    expect(list.status).toBe(200);
    expect(ids(list).sort()).toEqual([s.schoolA1.id, s.schoolA2.id].sort());
    expect(list.body.meta.total).toBe(2);
    expect((list.body.data as Item[]).every((x) => x.organizationId === s.orgA.id)).toBe(true);
    expect((await request(s.app).get(`${SCHOOLS}/${s.schoolA1.id}`).set(s.auth)).status).toBe(200);
    for (const other of [s.b.school.id, s.c.school.id]) {
      const res = await request(s.app).get(`${SCHOOLS}/${other}`).set(s.auth);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCESS_DENIED');
    }
    await s.switchEntity(s.auth, s.c.organization.id);
    const c = await request(s.app).get(SCHOOLS).set(s.auth);
    expect(ids(c)).toEqual([s.c.school.id]);
    expect((await request(s.app).get(`${SCHOOLS}/${s.schoolA1.id}`).set(s.auth)).status).toBe(403);
  });

  it('groups of a school of the active organization: every status by default, Teacher and current student count, nothing of another school or organization', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const res = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups`).set(s.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { id: s.asrA1.id, schoolId: s.schoolA1.id, name: 'حلقة العصر', status: 'ACTIVE', teacherId: null, teacherName: null, studentsCount: 1 }, // the archived student left the group
      { id: s.fajrA1.id, schoolId: s.schoolA1.id, name: 'حلقة الفجر', status: 'ACTIVE', teacherId: s.teacher.id, teacherName: expect.any(String), studentsCount: 1 },
      { id: s.oldA1.id, schoolId: s.schoolA1.id, name: 'حلقة قديمة', status: 'ARCHIVED', teacherId: null, teacherName: null, studentsCount: 0 },
    ]);
    expect(res.body.meta).toMatchObject({ page: 1, total: 3, totalPages: 1 });
    expect(ids(res)).not.toContain(s.fajrA2.id);
    expect(ids(res)).not.toContain(s.fajrB.id);
  });

  it('groups: status filter, search and pagination are applied INSIDE the school and organization (counts included)', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const active = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups?filter[status]=ACTIVE`).set(s.auth);
    expect(ids(active)).toEqual([s.asrA1.id, s.fajrA1.id]);
    expect(active.body.meta.total).toBe(2);
    const archived = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups?filter[status]=ARCHIVED`).set(s.auth);
    expect(ids(archived)).toEqual([s.oldA1.id]);
    // Three schools have an "Al-Fajr" group: the search finds only the one of the requested school.
    const fajr = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups?search=${encodeURIComponent('الفجر')}`).set(s.auth);
    expect(ids(fajr)).toEqual([s.fajrA1.id]);
    expect(fajr.body.meta.total).toBe(1);
    const page2 = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups?page=2&pageSize=1`).set(s.auth);
    expect(ids(page2)).toEqual([s.fajrA1.id]);
    expect(page2.body.meta).toMatchObject({ page: 2, pageSize: 1, total: 3, totalPages: 3 });
    const newest = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups?sort=-createdAt`).set(s.auth);
    expect(ids(newest)).toEqual([s.oldA1.id, s.asrA1.id, s.fajrA1.id]);
    const none = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups?search=xyz`).set(s.auth);
    expect(none.body.data).toEqual([]);
    expect(none.body.meta.total).toBe(0);
  });

  it('groups: a school of another organization (even one the account administers), an unknown school and an invalid id are refused', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    for (const schoolId of [s.b.school.id, s.c.school.id, UNKNOWN]) {
      const res = await request(s.app).get(`${SELECTORS}/${schoolId}/groups`).set(s.auth);
      expect(res.status, schoolId).toBe(403);
      expect(res.body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
      expect(res.body.data).toBeUndefined();
    }
    expect((await request(s.app).get(`${SELECTORS}/not-a-uuid/groups`).set(s.auth)).status).toBe(400);
    // Switching to B makes B's school readable and A's school forbidden, through the SAME endpoint.
    await s.switchEntity(s.auth, s.b.organization.id);
    expect(ids(await request(s.app).get(`${SELECTORS}/${s.b.school.id}/groups`).set(s.auth))).toEqual([s.fajrB.id]);
    expect((await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups`).set(s.auth)).body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
  });

  it('students of a school of the active organization: every status (inactive and archived included), current group, no private data', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const res = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students`).set(s.auth);
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(4);
    const byId = new Map((res.body.data as Item[]).map((x) => [x.id, x]));
    expect(byId.get(s.omar.id)).toEqual({ id: s.omar.id, schoolId: s.schoolA1.id, fullName: 'عمر أحمد محمد', status: 'ACTIVE', joinDate: '2026-09-01', currentGroupId: s.fajrA1.id, currentGroupName: 'حلقة الفجر' });
    expect(byId.get(s.ali.id)).toMatchObject({ status: 'ACTIVE', currentGroupId: s.asrA1.id, currentGroupName: 'حلقة العصر' });
    expect(byId.get(s.yousef.id)).toMatchObject({ status: 'INACTIVE', currentGroupId: null, currentGroupName: null });
    expect(byId.get(s.khaled.id)).toMatchObject({ status: 'ARCHIVED', currentGroupId: null, currentGroupName: null });
    expect([...byId.keys()]).not.toContain(s.omarA2.id);
    expect([...byId.keys()]).not.toContain(s.omarB.id);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/nationalId|parentId|address/);
    // Sorted by full name by default.
    expect((res.body.data as Item[]).map((x) => x.fullName)).toEqual(['خالد أحمد محمد', 'علي أحمد محمد', 'عمر أحمد محمد', 'يوسف أحمد محمد']);
  });

  it('students: status filter, search, pagination and counts never leave the school and organization', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const archived = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?filter[status]=ARCHIVED,INACTIVE`).set(s.auth);
    expect(ids(archived).sort()).toEqual([s.khaled.id, s.yousef.id].sort());
    // «عمر أحمد محمد» exists in three schools of two organizations: only the requested school's one is found and counted.
    const omar = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?search=${encodeURIComponent('عمر')}`).set(s.auth);
    expect(ids(omar)).toEqual([s.omar.id]);
    expect(omar.body.meta.total).toBe(1);
    const page = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?page=2&pageSize=3`).set(s.auth);
    expect(page.body.meta).toMatchObject({ page: 2, pageSize: 3, total: 4, totalPages: 2 });
    expect(ids(page)).toEqual([s.yousef.id]);
    const byJoin = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?sort=-joinDate`).set(s.auth);
    expect(ids(byJoin)).toEqual([s.khaled.id, s.yousef.id, s.ali.id, s.omar.id]);
  });

  it('students: filter[groupId] keeps the students CURRENTLY in a group of the same school; another school\'s or organization\'s group is refused', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    const fajr = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?filter[groupId]=${s.fajrA1.id}`).set(s.auth);
    expect(ids(fajr)).toEqual([s.omar.id]);
    expect(fajr.body.meta.total).toBe(1);
    const empty = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?filter[groupId]=${s.oldA1.id}`).set(s.auth);
    expect(empty.body.data).toEqual([]);
    expect(empty.body.meta.total).toBe(0);
    for (const groupId of [s.fajrA2.id, s.fajrB.id, UNKNOWN]) {
      const res = await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?filter[groupId]=${groupId}`).set(s.auth);
      expect(res.status, groupId).toBe(403);
      expect(res.body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
    }
    expect((await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students?filter[groupId]=nope`).set(s.auth)).status).toBe(400);
  });

  it('students: another organization\'s school is refused, and switching the entity switches the data of the same endpoint', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    expect((await request(s.app).get(`${SELECTORS}/${s.b.school.id}/students`).set(s.auth)).body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
    await s.switchEntity(s.auth, s.b.organization.id);
    const b = await request(s.app).get(`${SELECTORS}/${s.b.school.id}/students`).set(s.auth);
    expect(ids(b)).toEqual([s.omarB.id]);
    expect(b.body.data[0]).toMatchObject({ currentGroupId: s.fajrB.id });
    expect((await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/students`).set(s.auth)).body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
  });

  it('no request parameter can name the scope: organizationId, entityId or activeEntityId are rejected, never used', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgA.id);
    for (const param of [`organizationId=${s.b.organization.id}`, `entityId=${s.b.organization.id}`, `activeEntityId=${s.b.organization.id}`, `filter[organizationId]=${s.b.organization.id}`]) {
      for (const path of [`${SELECTORS}/${s.schoolA1.id}/groups`, `${SELECTORS}/${s.schoolA1.id}/students`]) {
        const res = await request(s.app).get(`${path}?${param}`).set(s.auth);
        expect(res.status, `${path}?${param}`).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
    }
    // An entity the account does not have cannot be selected either.
    const res = await request(s.app).post(`${AUTH}/switch-entity`).set(s.auth).send({ entityId: UNKNOWN });
    expect(res.status).toBe(403);
    // ... and the session still acts in A.
    expect(ids(await request(s.app).get(ORGANIZATIONS).set(s.auth))).toEqual([s.orgA.id]);
  });

  it('only the ORGANIZATION_MANAGER role: a School Manager, a Parent and a Main Admin are refused, and an anonymous call is 401', async () => {
    const s = await setup();
    const schoolManager = await s.login(s.managerA1); // its single school is auto-selected
    const parent = await s.login(await s.t.h.createUser({ role: 'PARENT' }));
    const admin = await s.login(await s.t.h.createUser({ role: 'MAIN_ADMIN' }));
    for (const auth of [schoolManager, parent, admin]) {
      for (const path of [`${SELECTORS}/${s.schoolA1.id}/groups`, `${SELECTORS}/${s.schoolA1.id}/students`]) {
        const res = await request(s.app).get(path).set(auth);
        expect(res.status, path).toBe(403);
        expect(res.body.error.code).toBe('REPORT_NOT_ALLOWED');
      }
    }
    expect((await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups`)).status).toBe(401);
  });

  it('a single-organization manager gets that organization auto-selected and still sees nothing of another organization', async () => {
    const s = await setup();
    const solo = await s.t.newOrgAdmin(s.c.organization.id);
    const auth = await s.login(solo);
    expect(ids(await request(s.app).get(`${SELECTORS}/${s.c.school.id}/groups`).set(auth))).toEqual([]);
    expect((await request(s.app).get(`${SELECTORS}/${s.c.school.id}/students`).set(auth)).status).toBe(200);
    expect((await request(s.app).get(`${SELECTORS}/${s.schoolA1.id}/groups`).set(auth)).body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
  });
});
