import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { gps } from '../helpers/schools-harness';
import { ORGANIZATIONS, SCHOOLS, TEACHERS, createReportSelectorsApi } from '../helpers/report-selectors-api-harness';

type Item = Record<string, unknown> & { id: string };
const ids = (res: request.Response): string[] => (res.body.data as Item[]).map((x) => x.id);

/**
 * 0.72.0 Organization Manager readiness, over real routers, real sessions WITH entities and the entity-bound Authorization Engine (in-memory Modules 13, 16, 18, 19, 20):
 * the organization dashboard, the school's current manager and assignment history, and the Teachers of the organization. One manager administers organizations A and B.
 */
async function setup() {
  const api = await createReportSelectorsApi();
  const { t } = api;
  const b = await t.otherOrg('مؤسسة الفرقان');
  const adminB = await t.newOrgAdmin(b.id);
  const adminOf = (organizationId: string) => (organizationId === t.org.id ? t.orgAdmin.id : adminB.id);
  /** A school of `organizationId` in `status` (created PENDING by the organization's manager, then approved / rejected / deactivated). */
  const school = async (organizationId: string, name: string, status: 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'REJECTED' = 'ACTIVE') => {
    const actorId = adminOf(organizationId);
    const created = await t.service.createSchool({ actorId, organizationId, name, administrativeUnitId: t.defaultUnitId, gps });
    if (status === 'REJECTED') await t.service.rejectSchool(created.id, actorId, 'بيانات ناقصة');
    if (status === 'ACTIVE' || status === 'INACTIVE') await t.service.approveSchool(created.id, actorId);
    if (status === 'INACTIVE') await t.service.deactivateSchool(created.id, actorId);
    return t.service.getById(created.id);
  };
  const manager = await api.multiOrganizationManager([t.org.id, b.id]);
  const auth = await api.login(manager);
  return { ...api, b, adminOf, school, manager, auth };
}

describe('GET /organizations/{id}/dashboard (0.72.0)', () => {
  it('counts every status of the ACTIVE organization only; total is their sum; pending requests are the PENDING schools; switching switches the counts', async () => {
    const s = await setup();
    const { t } = s;
    const base = (await request(s.app).get(`${ORGANIZATIONS}/${t.org.id}/dashboard`).set(await s.login(t.orgAdmin))).body.data.schools as Record<string, number>; // what the harness already created in A
    for (const [name, status] of [['أ1', 'ACTIVE'], ['أ2', 'ACTIVE'], ['أ3', 'PENDING'], ['أ4', 'PENDING'], ['أ5', 'PENDING'], ['أ6', 'INACTIVE'], ['أ7', 'REJECTED']] as const) await s.school(t.org.id, `مدرسة ${name}`, status);
    for (const [name, status] of [['ب1', 'ACTIVE'], ['ب2', 'PENDING'], ['ب3', 'REJECTED'], ['ب4', 'REJECTED']] as const) await s.school(s.b.id, `مدرسة ${name}`, status);

    // no active entity yet (two organizations): refused
    expect((await request(s.app).get(`${ORGANIZATIONS}/${t.org.id}/dashboard`).set(s.auth)).status).toBe(403);

    await s.switchEntity(s.auth, t.org.id);
    const a = await request(s.app).get(`${ORGANIZATIONS}/${t.org.id}/dashboard`).set(s.auth);
    expect(a.status).toBe(200);
    const expected = { active: base.active! + 2, pending: base.pending! + 3, inactive: base.inactive! + 1, rejected: base.rejected! + 1 };
    expect(a.body.data).toEqual({
      organizationId: t.org.id,
      schools: { total: expected.active + expected.pending + expected.inactive + expected.rejected, ...expected },
      schoolRequests: { pending: expected.pending },
    });
    // B while A is active: refused (even though the account administers B)
    expect((await request(s.app).get(`${ORGANIZATIONS}/${s.b.id}/dashboard`).set(s.auth)).status).toBe(403);

    await s.switchEntity(s.auth, s.b.id);
    const bRes = await request(s.app).get(`${ORGANIZATIONS}/${s.b.id}/dashboard`).set(s.auth);
    expect(bRes.body.data).toEqual({ organizationId: s.b.id, schools: { total: 4, active: 1, pending: 1, inactive: 0, rejected: 2 }, schoolRequests: { pending: 1 } });
    expect((await request(s.app).get(`${ORGANIZATIONS}/${t.org.id}/dashboard`).set(s.auth)).status).toBe(403);
  });

  it('an empty organization is all zeros; another organization\'s manager, a School Manager and an unknown id are refused', async () => {
    const s = await setup();
    const { t } = s;
    const empty = await t.otherOrg('مؤسسة جديدة');
    const emptyAdmin = await t.newOrgAdmin(empty.id);
    const res = await request(s.app).get(`${ORGANIZATIONS}/${empty.id}/dashboard`).set(await s.login(emptyAdmin));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ organizationId: empty.id, schools: { total: 0, active: 0, pending: 0, inactive: 0, rejected: 0 }, schoolRequests: { pending: 0 } });
    expect((await request(s.app).get(`${ORGANIZATIONS}/${t.org.id}/dashboard`).set(await s.login(emptyAdmin))).status).toBe(403);
    const other = await s.organizationWithSchool('مؤسسة ثالثة', 'مدرسة ثالثة');
    expect((await request(s.app).get(`${ORGANIZATIONS}/${t.org.id}/dashboard`).set(await s.login(other.manager))).status).toBe(403);
    expect((await request(s.app).get(`${ORGANIZATIONS}/00000000-0000-4000-8000-000000000000/dashboard`).set(await s.login(t.orgAdmin))).status).toBe(403);
    expect((await request(s.app).get(`${ORGANIZATIONS}/not-a-uuid/dashboard`).set(await s.login(t.orgAdmin))).status).toBe(400);
  });
});

describe('GET /schools/{id}/manager and /manager/history (0.72.0)', () => {
  it('current manager, none after revoking, the history with ended and active assignments, replacement, and cross-organization refusal', async () => {
    const s = await setup();
    const { t } = s;
    await s.switchEntity(s.auth, t.org.id);
    const own = await s.school(t.org.id, 'مدرسة الإدارة');
    const first = await t.h.createUser({ role: 'SCHOOL_MANAGER', fullName: 'أحمد محمد علي' } as never);
    const second = await t.h.createUser({ role: 'SCHOOL_MANAGER', fullName: 'سعيد حسن عمر' } as never);

    // no manager yet
    const none = await request(s.app).get(`${SCHOOLS}/${own.id}/manager`).set(s.auth);
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual({ schoolId: own.id, manager: null });
    expect((await request(s.app).get(`${SCHOOLS}/${own.id}/manager/history`).set(s.auth)).body.data).toEqual([]);

    // assign -> current
    expect((await request(s.app).put(`${SCHOOLS}/${own.id}/manager`).set(s.auth).send({ userId: first.id })).status).toBe(200);
    const current = await request(s.app).get(`${SCHOOLS}/${own.id}/manager`).set(s.auth);
    expect(current.body.data.manager).toMatchObject({ schoolId: own.id, userId: first.id, isActive: true, revokedAt: null, user: { id: first.id, fullName: 'أحمد محمد علي', isActive: true } });
    expect(current.body.data.manager.user).not.toHaveProperty('password');

    // a second active manager is refused (one active assignment per school)
    expect((await request(s.app).put(`${SCHOOLS}/${own.id}/manager`).set(s.auth).send({ userId: second.id })).status).toBe(409);

    // revoke -> no current manager; the ended assignment is history, never "current"
    expect((await request(s.app).delete(`${SCHOOLS}/${own.id}/manager`).set(s.auth)).status).toBe(200);
    expect((await request(s.app).get(`${SCHOOLS}/${own.id}/manager`).set(s.auth)).body.data.manager).toBeNull();

    // replace: a new manager after the old one ended
    expect((await request(s.app).put(`${SCHOOLS}/${own.id}/manager`).set(s.auth).send({ userId: second.id })).status).toBe(200);
    expect((await request(s.app).get(`${SCHOOLS}/${own.id}/manager`).set(s.auth)).body.data.manager).toMatchObject({ userId: second.id, isActive: true, user: { fullName: 'سعيد حسن عمر' } });
    const history = await request(s.app).get(`${SCHOOLS}/${own.id}/manager/history`).set(s.auth);
    expect(history.status).toBe(200);
    expect((history.body.data as Array<{ userId: string; isActive: boolean; revokedAt: string | null }>).map((a) => [a.userId, a.isActive, a.revokedAt !== null])).toEqual([
      [first.id, false, true],
      [second.id, true, false],
    ]);

    // B's school while A is active: refused for read, history, assign and revoke (no B data is read or changed)
    const foreign = await s.school(s.b.id, 'مدرسة المؤسسة الأخرى');
    for (const call of [
      request(s.app).get(`${SCHOOLS}/${foreign.id}/manager`).set(s.auth),
      request(s.app).get(`${SCHOOLS}/${foreign.id}/manager/history`).set(s.auth),
      request(s.app).put(`${SCHOOLS}/${foreign.id}/manager`).set(s.auth).send({ userId: first.id }),
      request(s.app).delete(`${SCHOOLS}/${foreign.id}/manager`).set(s.auth),
    ]) expect((await call).status).toBe(403);
    expect(await t.service.getActiveManagerUserId(foreign.id)).toBeUndefined();

    // after switching to B the same school is readable
    await s.switchEntity(s.auth, s.b.id);
    expect((await request(s.app).get(`${SCHOOLS}/${foreign.id}/manager`).set(s.auth)).body.data).toEqual({ schoolId: foreign.id, manager: null });
    expect((await request(s.app).get(`${SCHOOLS}/${own.id}/manager`).set(s.auth)).status).toBe(403);
  });

  it('a School Manager, a Teacher and an unknown school are refused', async () => {
    const s = await setup();
    const other = await s.organizationWithSchool('مؤسسة ثالثة', 'مدرسة ثالثة');
    const asSchoolManager = await s.login(other.manager);
    expect((await request(s.app).get(`${SCHOOLS}/${other.school.id}/manager`).set(asSchoolManager)).status).toBe(403);
    expect((await request(s.app).get(`${SCHOOLS}/${other.school.id}/manager/history`).set(asSchoolManager)).status).toBe(403);
    await s.switchEntity(s.auth, s.t.org.id);
    expect((await request(s.app).get(`${SCHOOLS}/00000000-0000-4000-8000-000000000000/manager`).set(s.auth)).status).toBe(403);
  });
});

describe('GET /teachers/organizations/{organizationId} (0.72.0)', () => {
  it('every Teacher of the ACTIVE organization once (also without a school link), never another organization\'s; pagination, total and filter[schoolId]', async () => {
    const s = await setup();
    const { t } = s;
    const s1 = await s.school(t.org.id, 'مدرسة المعلمين 1');
    const s2 = await s.school(t.org.id, 'مدرسة المعلمين 2');
    const sb = await s.school(s.b.id, 'مدرسة معلمي ب');
    const m1 = await t.newSchoolManager(s1.id);
    const m2 = await t.newSchoolManager(s2.id);
    const mb = await t.newSchoolManager(sb.id, s.b.id);
    const register = async (schoolId: string, managerId: string, name: string, phone: string) => (await t.teachers.registerTeacher({ schoolId, name, phone }, managerId)).teacher;
    const before = (await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?pageSize=100`).set(await s.login(t.orgAdmin))).body.meta.total as number; // teachers the harness already registered in A
    const both = await register(s1.id, m1.id, 'خالد أحمد حسن', '01009990001');
    await register(s2.id, m2.id, 'خالد أحمد حسن', '01009990001'); // the same Teacher in a second school of A: still ONE Teacher
    const unlinked = await register(s2.id, m2.id, 'محمود علي سالم', '01009990002');
    await t.teachers.removeSchoolLink(unlinked.id, s2.id, m2.id); // no current school link
    const inB = await register(sb.id, mb.id, 'يوسف كمال عادل', '01009990003');

    // no entity (two organizations): refused
    expect((await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}`).set(s.auth)).status).toBe(403);
    await s.switchEntity(s.auth, t.org.id);

    const all = await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?pageSize=100`).set(s.auth);
    expect(all.status).toBe(200);
    expect(all.body.meta.total).toBe(before + 2);
    const list = all.body.data as Array<{ id: string; organizationId: string; schoolIds: string[] }>;
    expect(list.filter((x) => x.id === both.id)).toHaveLength(1);
    expect(list.find((x) => x.id === both.id)!.schoolIds.sort()).toEqual([s1.id, s2.id].sort());
    expect(list.find((x) => x.id === unlinked.id)!.schoolIds).toEqual([]);
    expect(list.every((x) => x.organizationId === t.org.id)).toBe(true);
    expect(ids(all)).not.toContain(inB.id);

    // pagination: every page holds its slice, total stays the same
    const p1 = await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?page=1&pageSize=1`).set(s.auth);
    const p2 = await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?page=2&pageSize=1`).set(s.auth);
    expect([p1.body.meta.total, p2.body.meta.total]).toEqual([before + 2, before + 2]);
    expect(ids(p1)).toHaveLength(1);
    expect(ids(p1)[0]).not.toBe(ids(p2)[0]);

    // filter[schoolId]: active links only; B's school is refused
    const inS2 = await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?filter[schoolId]=${s2.id}`).set(s.auth);
    expect(ids(inS2)).toContain(both.id);
    expect(ids(inS2)).not.toContain(unlinked.id);
    expect((await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?filter[schoolId]=${sb.id}`).set(s.auth)).status).toBe(403);
    expect((await request(s.app).get(`${TEACHERS}/organizations/${t.org.id}?filter[schoolId]=not-a-uuid`).set(s.auth)).status).toBe(400);

    // B's list while A is active: refused; after switching, only B's Teachers
    expect((await request(s.app).get(`${TEACHERS}/organizations/${s.b.id}`).set(s.auth)).status).toBe(403);
    await s.switchEntity(s.auth, s.b.id);
    const bList = await request(s.app).get(`${TEACHERS}/organizations/${s.b.id}`).set(s.auth);
    expect(ids(bList)).toEqual([inB.id]);
    expect(bList.body.meta.total).toBe(1);
  });

  it('an organization without Teachers is an empty page; a School Manager is refused', async () => {
    const s = await setup();
    const empty = await s.t.otherOrg('مؤسسة بلا معلمين');
    const admin = await s.t.newOrgAdmin(empty.id);
    const res = await request(s.app).get(`${TEACHERS}/organizations/${empty.id}`).set(await s.login(admin));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.total).toBe(0);
    const other = await s.organizationWithSchool('مؤسسة رابعة', 'مدرسة رابعة');
    expect((await request(s.app).get(`${TEACHERS}/organizations/${other.organization.id}`).set(await s.login(other.manager))).status).toBe(403);
  });
});

describe('login answer: entity names and the user\'s name (0.72.1)', () => {
  it('availableEntities and activeEntity carry the organization / school name; user carries fullName (null when the account has none)', async () => {
    const s = await setup();
    const { t } = s;
    const named = await t.h.createUser({ role: 'ORGANIZATION_MANAGER', fullName: 'سعيد حسن عمر' } as never);
    for (const id of [t.org.id, s.b.id]) await t.organizations.assignOrganizationAdmin({ organizationId: id, userId: named.id, assignedBy: null });
    const login = await request(s.app).post('/api/v1/auth/login').send({ phone: named.phone, password: named.password });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toEqual({ id: named.id, phone: expect.any(String), fullName: 'سعيد حسن عمر' });
    const names = new Map((login.body.data.availableEntities as Array<{ id: string; name: string | null; kind: string }>).map((e) => [e.id, e.name]));
    expect(names.get(t.org.id)).toBe((await t.organizations.findById(t.org.id))!.name);
    expect(names.get(s.b.id)).toBe('مؤسسة الفرقان');
    expect(login.body.data.activeEntity).toBeNull(); // two organizations: the client chooses

    const auth = { Authorization: `Bearer ${login.body.data.accessToken}` };
    const switched = await s.switchEntity(auth, s.b.id);
    expect(switched.body.data.activeEntity).toMatchObject({ id: s.b.id, kind: 'ORGANIZATION', name: 'مؤسسة الفرقان' });

    // a School Manager: the school's name; an account without a name: fullName null
    const other = await s.organizationWithSchool('مؤسسة ثالثة', 'مدرسة الهدى للتحفيظ');
    const asManager = await request(s.app).post('/api/v1/auth/login').send({ phone: other.manager.phone, password: other.manager.password });
    expect(asManager.body.data.user.fullName).toBeNull();
    expect(asManager.body.data.activeEntity).toMatchObject({ id: other.school.id, kind: 'SCHOOL', name: 'مدرسة الهدى للتحفيظ' });
    expect(asManager.body.data.availableEntities).toEqual([expect.objectContaining({ id: other.school.id, name: 'مدرسة الهدى للتحفيظ' })]);
  });
});
