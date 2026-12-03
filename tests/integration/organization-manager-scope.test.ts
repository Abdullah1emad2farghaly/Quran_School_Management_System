import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { gps } from '../helpers/schools-harness';
import { ORGANIZATIONS, SCHOOLS, createReportSelectorsApi } from '../helpers/report-selectors-api-harness';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
type Item = Record<string, unknown> & { id: string };
const ids = (res: request.Response): string[] => (res.body.data as Item[]).map((x) => x.id);

/**
 * The Organization Manager's school list, organization statistics, and the School / Region Manager endpoints, with the session's ACTIVE organization as the only scope (0.71.0). Real routers,
 * real sessions WITH entities, the entity-bound Authorization Engine, the in-memory Modules 13, 16, 19 and 20. One manager administers organizations A and B.
 */
async function setup() {
  const api = await createReportSelectorsApi();
  const { t } = api;
  // The unit hierarchy of the harness (RP1 > RD1 > RV1, RP1 > RD2, RP2 > RD3), so `filter[includeDescendants]` works in memory as the recursive SQL query does.
  const parentOf: Record<string, string> = { RV1: 'RD1', RD1: 'RP1', RD2: 'RP1', RD3: 'RP2' };
  const nameOf = new Map(['RP1', 'RD1', 'RV1', 'RD2', 'RP2', 'RD3'].map((n) => [t.unitIdOf(n), n]));
  t.schools.unitAncestors = (unitId) => {
    const out: string[] = [];
    for (let name = nameOf.get(unitId); name && parentOf[name]; name = parentOf[name]) out.push(t.unitIdOf(parentOf[name]!));
    return out;
  };
  const b = await t.otherOrg('مؤسسة الفرقان');
  const adminB = await t.newOrgAdmin(b.id);
  /** An ACTIVE school of `organizationId` classified under `unit`. */
  const school = async (organizationId: string, name: string, unit: string) => {
    const actorId = organizationId === t.org.id ? t.orgAdmin.id : adminB.id;
    const created = await t.service.createSchool({ actorId, organizationId, name, administrativeUnitId: t.unitIdOf(unit), gps });
    await t.service.approveSchool(created.id, actorId);
    return t.service.getById(created.id);
  };
  const nour = await school(t.org.id, 'مدرسة النور', 'RV1');
  const huda = await school(t.org.id, 'مدرسة الهدى', 'RD2');
  const amal = await school(t.org.id, 'مدرسة الأمل', 'RD3');
  const nourB = await school(b.id, 'مدرسة النور الثانية', 'RV1'); // same name stem and same unit, another organization
  const furqan = await school(b.id, 'مدرسة الفرقان', 'RD2');
  const manager = await api.multiOrganizationManager([t.org.id, b.id]);
  const auth = await api.login(manager);
  return { ...api, b, adminB, school, nour, huda, amal, nourB, furqan, manager, auth };
}

describe('GET /schools: the active organization only, with search and the administrative-unit filters inside it', () => {
  it('lists only the active organization\'s schools, and switching the entity switches the list and the total', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    const a = await request(s.app).get(SCHOOLS).set(s.auth);
    expect(ids(a).sort()).toEqual([s.nour.id, s.huda.id, s.amal.id].sort());
    expect(a.body.meta).toMatchObject({ total: 3, totalPages: 1 });
    await s.switchEntity(s.auth, s.b.id);
    const b = await request(s.app).get(SCHOOLS).set(s.auth);
    expect(ids(b).sort()).toEqual([s.nourB.id, s.furqan.id].sort());
    expect(b.body.meta.total).toBe(2);
  });

  it('search matches the name or the code, inside the active organization only (total included)', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    const byName = await request(s.app).get(`${SCHOOLS}?search=${encodeURIComponent('النور')}`).set(s.auth);
    expect(ids(byName)).toEqual([s.nour.id]); // never «مدرسة النور الثانية» of organization B
    expect(byName.body.meta.total).toBe(1);
    const byCode = await request(s.app).get(`${SCHOOLS}?search=${encodeURIComponent(s.huda.code)}`).set(s.auth);
    expect(ids(byCode)).toEqual([s.huda.id]);
    const foreignCode = await request(s.app).get(`${SCHOOLS}?search=${encodeURIComponent(s.furqan.code)}`).set(s.auth);
    expect(foreignCode.body.data).toEqual([]);
    expect(foreignCode.body.meta.total).toBe(0);
    const paged = await request(s.app).get(`${SCHOOLS}?search=${encodeURIComponent('مدرسة')}&pageSize=2&page=2&sort=name`).set(s.auth);
    expect(paged.body.meta).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(ids(paged)).toHaveLength(1);
    expect((await request(s.app).get(`${SCHOOLS}?search=${'x'.repeat(101)}`).set(s.auth)).status).toBe(400);
  });

  it('filter[administrativeUnitId] (with and without descendants) and filter[status] only narrow inside the active organization', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    const rv1 = await request(s.app).get(`${SCHOOLS}?filter[administrativeUnitId]=${s.t.unitIdOf('RV1')}`).set(s.auth);
    expect(ids(rv1)).toEqual([s.nour.id]); // B's school in the same unit is never returned
    const rp1 = await request(s.app).get(`${SCHOOLS}?filter[administrativeUnitId]=${s.t.unitIdOf('RP1')}&filter[includeDescendants]=true`).set(s.auth);
    expect(ids(rp1).sort()).toEqual([s.nour.id, s.huda.id].sort());
    expect(rp1.body.meta.total).toBe(2);
    const rp1Only = await request(s.app).get(`${SCHOOLS}?filter[administrativeUnitId]=${s.t.unitIdOf('RP1')}`).set(s.auth);
    expect(rp1Only.body.data).toEqual([]);
    await s.t.service.deactivateSchool(s.amal.id, s.t.orgAdmin.id);
    expect(ids(await request(s.app).get(`${SCHOOLS}?filter[status]=INACTIVE`).set(s.auth))).toEqual([s.amal.id]);
    await s.switchEntity(s.auth, s.b.id);
    const rp1B = await request(s.app).get(`${SCHOOLS}?filter[administrativeUnitId]=${s.t.unitIdOf('RP1')}&filter[includeDescendants]=true`).set(s.auth);
    expect(ids(rp1B).sort()).toEqual([s.nourB.id, s.furqan.id].sort());
  });

  it('no request parameter can name the organization: organizationId / filter[organizationId] are rejected', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    for (const q of [`organizationId=${s.b.id}`, `filter[organizationId]=${s.b.id}`, `activeEntityId=${s.b.id}`]) {
      const res = await request(s.app).get(`${SCHOOLS}?${q}`).set(s.auth);
      expect(res.status, q).toBe(400);
    }
    expect((await request(s.app).get(`${SCHOOLS}/${s.furqan.id}`).set(s.auth)).status).toBe(403);
  });
});

describe('GET /organizations/{id}/statistics', () => {
  it('counts the WHOLE active organization at the database level, with the documented statuses', async () => {
    const s = await setup();
    const { t } = s;
    // 21 more ACTIVE schools (24 in all, beyond a default page of 20) and one PENDING school (not counted).
    for (let i = 0; i < 21; i += 1) await s.school(t.org.id, `مدرسة ${i}`, 'RV1');
    await t.service.createSchool({ actorId: t.orgAdmin.id, organizationId: t.org.id, name: 'مدرسة معلقة', administrativeUnitId: t.unitIdOf('RV1'), gps });
    const managerNour = await t.newSchoolManager(s.nour.id);
    const managerAmal = await t.newSchoolManager(s.amal.id);
    // Groups: 2 ACTIVE + 1 ARCHIVED in «النور»; 1 ACTIVE in «الأمل», which will be deactivated (its groups and students are then not counted).
    await t.newGroup(s.nour.id, managerNour.id);
    await t.newGroup(s.nour.id, managerNour.id);
    const archived = await t.newGroup(s.nour.id, managerNour.id);
    await t.groups.archiveGroup(archived.id, null, managerNour.id);
    await t.newGroup(s.amal.id, managerAmal.id);
    // Students: 3 ACTIVE, 1 INACTIVE, 1 ARCHIVED in «النور»; 1 ACTIVE in «الأمل».
    const parent = await t.newParent(s.nour.id, managerNour.id);
    const names = ['عمر', 'علي', 'يوسف', 'خالد', 'زيد'];
    const students = [];
    for (const [i, first] of names.entries()) students.push(await t.registerStudent(s.nour.id, parent.id, managerNour.id, { fullName: `${first} أحمد محمد`, joinDate: `2026-09-0${i + 1}` }));
    await t.students.deactivateStudent(students[3]!.id, null, managerNour.id);
    await t.students.archiveStudent(students[4]!.id, null, managerNour.id);
    const parentAmal = await t.newParent(s.amal.id, managerAmal.id);
    await t.registerStudent(s.amal.id, parentAmal.id, managerAmal.id, { fullName: 'سعد أحمد محمد' });
    // Organization B has its own data, never counted for A.
    const managerB = await t.newSchoolManager(s.furqan.id, s.b.id);
    await t.newGroup(s.furqan.id, managerB.id);

    await s.switchEntity(s.auth, t.org.id);
    const path = `${ORGANIZATIONS}/${t.org.id}/statistics`;
    const before = await request(s.app).get(path).set(s.auth);
    expect(before.status).toBe(200);
    expect(before.body.data).toEqual({ organizationId: t.org.id, schoolsCount: 24, groupsCount: 3, studentsCount: 4 });
    // The first page of GET /schools has 20; the statistics count every school.
    expect((await request(s.app).get(SCHOOLS).set(s.auth)).body.data).toHaveLength(20);
    await t.service.deactivateSchool(s.amal.id, t.orgAdmin.id);
    expect((await request(s.app).get(path).set(s.auth)).body.data).toEqual({ organizationId: t.org.id, schoolsCount: 23, groupsCount: 2, studentsCount: 3 });

    await s.switchEntity(s.auth, s.b.id);
    expect((await request(s.app).get(`${ORGANIZATIONS}/${s.b.id}/statistics`).set(s.auth)).body.data).toEqual({ organizationId: s.b.id, schoolsCount: 2, groupsCount: 1, studentsCount: 0 });
  });

  it('only the session\'s active organization: another organization (even one the account administers), no entity, other roles and unknown ids are refused', async () => {
    const s = await setup();
    const path = (id: string) => `${ORGANIZATIONS}/${id}/statistics`;
    const noEntity = await request(s.app).get(path(s.t.org.id)).set(s.auth);
    expect(noEntity.status).toBe(403);
    expect(noEntity.body.error.code).toBe('ACCESS_DENIED');
    await s.switchEntity(s.auth, s.t.org.id);
    for (const id of [s.b.id, UNKNOWN]) {
      const res = await request(s.app).get(path(id)).set(s.auth);
      expect(res.status, id).toBe(403);
      expect(res.body.error.code).toBe('ACCESS_DENIED');
    }
    expect((await request(s.app).get(path('not-a-uuid')).set(s.auth)).status).toBe(400);
    expect((await request(s.app).get(path(s.t.org.id))).status).toBe(401);
    const schoolManager = await s.login(await s.t.newSchoolManager(s.nour.id));
    expect((await request(s.app).get(path(s.t.org.id)).set(schoolManager)).status).toBe(403);
    const adminB = await s.login(s.adminB);
    expect((await request(s.app).get(path(s.t.org.id)).set(adminB)).status).toBe(403);
  });
});

describe('School Manager and Region Manager endpoints keep their authorization under the active entity', () => {
  it('PUT / DELETE /schools/{id}/manager: only for a school of the ACTIVE organization', async () => {
    const s = await setup();
    const person = await s.t.h.createUser();
    await s.switchEntity(s.auth, s.t.org.id);
    const foreign = await request(s.app).put(`${SCHOOLS}/${s.furqan.id}/manager`).set(s.auth).send({ userId: person.id });
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('ACCESS_DENIED');
    const own = await request(s.app).put(`${SCHOOLS}/${s.nour.id}/manager`).set(s.auth).send({ userId: person.id });
    expect(own.status).toBe(200);
    expect((await request(s.app).delete(`${SCHOOLS}/${s.furqan.id}/manager`).set(s.auth)).status).toBe(403);
    expect((await request(s.app).delete(`${SCHOOLS}/${s.nour.id}/manager`).set(s.auth)).status).toBe(200);
    // After switching to B, A's school is the foreign one.
    await s.switchEntity(s.auth, s.b.id);
    expect((await request(s.app).put(`${SCHOOLS}/${s.nour.id}/manager`).set(s.auth).send({ userId: person.id })).status).toBe(403);
  });

  it('Region Managers: assign, list, history and revoke only in the ACTIVE organization', async () => {
    const s = await setup();
    const person = await s.t.h.createUser();
    const region = (id: string) => `${ORGANIZATIONS}/${id}/region-managers`;
    expect((await request(s.app).get(region(s.t.org.id)).set(s.auth)).status).toBe(403); // no entity yet
    await s.switchEntity(s.auth, s.t.org.id);
    const assigned = await request(s.app).post(region(s.t.org.id)).set(s.auth).send({ userId: person.id, administrativeUnitId: s.t.unitIdOf('RD1') });
    expect(assigned.status).toBe(201);
    expect((await request(s.app).post(region(s.b.id)).set(s.auth).send({ userId: person.id, administrativeUnitId: s.t.unitIdOf('RD3') })).status).toBe(403);
    expect((await request(s.app).get(region(s.b.id)).set(s.auth)).status).toBe(403);
    expect((await request(s.app).get(`${region(s.b.id)}/history`).set(s.auth)).status).toBe(403);
    expect(ids(await request(s.app).get(region(s.t.org.id)).set(s.auth))).toEqual([assigned.body.data.id]);
    await s.switchEntity(s.auth, s.b.id);
    expect((await request(s.app).delete(`${region(s.t.org.id)}/${assigned.body.data.id}`).set(s.auth)).status).toBe(403);
    await s.switchEntity(s.auth, s.t.org.id);
    expect((await request(s.app).delete(`${region(s.t.org.id)}/${assigned.body.data.id}`).set(s.auth)).status).toBe(200);
  });
});

describe('other roles keep their boundaries', () => {
  it('a School Manager still sees only the selected school, and cannot list organizations', async () => {
    const s = await setup();
    const managerNour = await s.t.newSchoolManager(s.nour.id);
    const auth = await s.login(managerNour);
    expect(ids(await request(s.app).get(SCHOOLS).set(auth))).toEqual([s.nour.id]);
    expect((await request(s.app).get(`${SCHOOLS}?search=${encodeURIComponent('الهدى')}`).set(auth)).body.data).toEqual([]);
    expect((await request(s.app).get(ORGANIZATIONS).set(auth)).status).toBe(403);
  });
});
