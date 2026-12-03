import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerAllErrorMessages } from '../../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../../src/app/middleware/request-context.middleware';
import { createAuthRouter, createRequireAuthentication } from '../../../src/modules/10-sessions-jwt/public';
import { createOrganizationRouter, createPublicSubmissionRateLimiter, createSchoolRouter, OrganizationUserService } from '../../../src/modules/16-schools/public';
import { createSchoolsApiHarness } from '../../helpers/schools-api-harness';
import { ORGANIZATIONS as ENTITY_ORGANIZATIONS, SCHOOLS as ENTITY_SCHOOLS, createReportSelectorsApi } from '../../helpers/report-selectors-api-harness';
import { ApiConformance } from '../support/conformance';

const gps = { latitude: 30.0444, longitude: 31.2357, accuracyMeters: 12 };
const orgs = '/api/v1/organizations';
const schools = '/api/v1/schools';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

async function build(maxSubmissions = 1000) {
  registerAllErrorMessages();
  const t = await createSchoolsApiHarness();
  const requireAuthentication = createRequireAuthentication(() => t.h.service);
  const organizationUsers = new OrganizationUserService({
    sources: [
      { link: 'ORGANIZATION_MANAGER', listUserIds: (id) => t.organizations.listOrganizationAdminUserIds(id) },
      { link: 'SCHOOL_MANAGER', listUserIds: (id) => t.service.listActiveManagerUserIdsOfOrganization(id) },
      { link: 'REGION_MANAGER', listUserIds: (id) => t.regions.listActiveUserIdsOfOrganization(id) },
    ],
    identity: t.h.identity,
  });
  const limit = () => createPublicSubmissionRateLimiter({ maxRequests: maxSubmissions, windowMs: 60_000 });
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.use('/api/v1/organizations', createOrganizationRouter({ getService: () => t.registration, requireAuthentication, requirePermission: t.requirePermission, publicSubmissionLimit: limit(), getRegionManagers: () => t.regions, getOrganizationUsers: () => organizationUsers }));
  app.use('/api/v1/schools', createSchoolRouter({ getService: () => t.service, getUnitDescriber: () => t.administrativeUnits, requireAuthentication, requirePermission: t.requirePermission, publicSubmissionLimit: limit() }));
  app.use('/api/v1/auth', createAuthRouter({ getService: () => t.h.service, requireAuthentication }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  const login = async (u: { phone: string; password: string }) => {
    const res = await request(app).post('/api/v1/auth/login').send({ phone: u.phone, password: u.password });
    return { Authorization: `Bearer ${res.body.data.accessToken}` };
  };
  const admin = await t.newOrgAdmin(t.org.id);
  const auth = await login(admin);
  return { app, t, auth, login };
}

describe('Module 16 endpoints conform to their OpenAPI documentation (real responses)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('organizations: register, list and get, with their error responses', async () => {
    const { app, t, auth } = await build();
    const form = (name: string, phone: string) => ({
      applicant: { name: 'أحمد محمد علي', phone, password: 'Pass1234' },
      organization: { name, administrativeUnitId: t.defaultUnitId, villageName: 'قرية حرة' },
    });
    const registered = api.conforms(await request(app).post(orgs).send(form('دار القرآن', '01112345678')));
    expect(registered.status).toBe(201);
    api.conforms(await request(app).post(orgs).send({}));
    expect(api.conforms(await request(app).post(orgs).send(form('دار القرآن', '01155556666'))).status).toBe(409); // name taken
    api.conforms(await request(app).post(orgs).send({ ...form('اسم ثالث', '01177778888'), organization: { name: 'اسم ثالث', administrativeUnitId: UNKNOWN } })); // unknown unit (404)

    expect(api.conforms(await request(app).get(`${orgs}?page=1&pageSize=5&sort=name`).set(auth)).status).toBe(200);
    api.conforms(await request(app).get(orgs)); // 401
    // the PUBLIC registration lookup: anonymous, only { id, name }
    const lookup = api.conforms(await request(app).get(`${orgs}/lookup?page=1&pageSize=5`));
    expect(lookup.status).toBe(200);
    for (const item of lookup.body.data) expect(Object.keys(item).sort()).toEqual(['id', 'name']);
    expect(api.conforms(await request(app).get(`${orgs}/lookup?sort=code`)).status).toBe(400);
    expect(api.conforms(await request(app).get(`${orgs}/${t.org.id}`).set(auth)).status).toBe(200);
    expect(api.conforms(await request(app).get(`${orgs}/${registered.body.data.organization.id}`).set(auth)).status).toBe(403); // not its manager
  });

  it('schools: the whole workflow with its error responses', async () => {
    const { app, t, auth, login } = await build();
    const body = (name: string) => ({ organizationId: t.org.id, school: { name, administrativeUnitId: t.defaultUnitId, villageName: 'قرية حرة', gps } });
    const sub = (name: string, phone: string) => ({ applicant: { name: 'سارة أحمد علي', phone, password: 'Pass1234' }, organizationId: t.org.id, school: { name, administrativeUnitId: t.defaultUnitId, gps } });

    // create (201, PENDING) and its errors
    const main = api.conforms(await request(app).post(schools).set(auth).send(body('الرئيسية')));
    expect(main.status).toBe(201);
    api.conforms(await request(app).post(schools).set(auth).send({}));
    expect(api.conforms(await request(app).post(schools).set(auth).send(body('الرئيسية'))).status).toBe(409);
    const outsider = await login(await t.h.createUser({ role: 'MAIN_ADMIN' }));
    expect(api.conforms(await request(app).post(schools).set(outsider).send(body('ممنوع'))).status).toBe(403);
    api.conforms(await request(app).post(schools).set(auth).send({ ...body('بعيد'), school: { name: 'بعيد', administrativeUnitId: t.unitIdOf('P1', 'FR'), gps } })); // another country's unit (400)
    api.conforms(await request(app).post(schools).send(body('بدون تسجيل'))); // 401

    // public submissions (201) and their errors
    const first = api.conforms(await request(app).post(`${schools}/submissions`).send(sub('الفرع 1', '01122223333')));
    expect(first.status).toBe(201);
    api.conforms(await request(app).post(`${schools}/submissions`).send({}));
    api.conforms(await request(app).post(`${schools}/submissions`).send({ ...sub('الفرع 2', '01133334444'), organizationId: UNKNOWN })); // unknown organization
    api.conforms(await request(app).post(`${schools}/submissions`).send(sub('الفرع 1', '01144445555'))); // name taken
    const second = api.conforms(await request(app).post(`${schools}/submissions`).send(sub('الفرع 3', '01155556666')));
    const third = api.conforms(await request(app).post(`${schools}/submissions`).send(sub('الفرع 4', '01166667777')));
    api.conforms(await request(app).post(`${schools}/submissions`).set({ Authorization: 'Bearer not-a-token' }).send(sub('الفرع 5', '01177778888'))); // invalid token

    // read
    expect(api.conforms(await request(app).get(`${schools}?page=1&pageSize=10&sort=-createdAt&filter[status]=PENDING,ACTIVE`).set(auth)).status).toBe(200);
    api.conforms(await request(app).get(schools)); // 401
    api.conforms(await request(app).get(schools).set(outsider)); // 403
    expect(api.conforms(await request(app).get(`${schools}/${first.body.data.school.id}`).set(auth)).status).toBe(200);
    expect(api.conforms(await request(app).get(`${schools}/${UNKNOWN}`).set(auth)).status).toBe(403); // the scope target does not exist: denied

    // PENDING: GPS correction, rejection, approval
    expect(api.conforms(await request(app).patch(`${schools}/${third.body.data.school.id}/gps`).set(auth).send({ gps })).status).toBe(200);
    api.conforms(await request(app).patch(`${schools}/${third.body.data.school.id}/gps`).set(auth).send({ gps: { ...gps, accuracyMeters: 500 } })); // accuracy
    api.conforms(await request(app).post(`${schools}/${second.body.data.school.id}/reject`).set(auth).send({ reason: '   ' }));
    expect(api.conforms(await request(app).post(`${schools}/${second.body.data.school.id}/reject`).set(auth).send({ reason: 'الموقع لا يطابق العنوان' })).status).toBe(200);
    api.conforms(await request(app).post(`${schools}/${second.body.data.school.id}/approve`).set(auth)); // REJECTED is terminal: 422
    const approved = api.conforms(await request(app).post(`${schools}/${first.body.data.school.id}/approve`).set(auth));
    expect(approved.status).toBe(200);
    api.conforms(await request(app).post(`${schools}/${first.body.data.school.id}/approve`).set(outsider)); // 403
    api.conforms(await request(app).patch(`${schools}/${first.body.data.school.id}/gps`).set(auth).send({ gps })); // locked after approval

    // status changes
    expect(api.conforms(await request(app).post(`${schools}/${first.body.data.school.id}/deactivate`).set(auth)).status).toBe(200);
    api.conforms(await request(app).post(`${schools}/${first.body.data.school.id}/deactivate`).set(auth)); // already INACTIVE: 422
    expect(api.conforms(await request(app).post(`${schools}/${first.body.data.school.id}/reactivate`).set(auth)).status).toBe(200);
    api.conforms(await request(app).post(`${schools}/${UNKNOWN}/reactivate`).set(auth)); // unknown school: denied

    // manager of an ACTIVE school created by the organization manager
    expect(api.conforms(await request(app).post(`${schools}/${main.body.data.id}/approve`).set(auth)).status).toBe(200);
    const candidate = await t.h.createUser();
    expect(api.conforms(await request(app).put(`${schools}/${main.body.data.id}/manager`).set(auth).send({ userId: candidate.id })).status).toBe(200);
    api.conforms(await request(app).put(`${schools}/${main.body.data.id}/manager`).set(auth).send({ userId: candidate.id })); // already has a manager: 409
    api.conforms(await request(app).put(`${schools}/${main.body.data.id}/manager`).set(auth).send({})); // 400
    expect(api.conforms(await request(app).delete(`${schools}/${main.body.data.id}/manager`).set(auth)).status).toBe(200);
    api.conforms(await request(app).delete(`${schools}/${main.body.data.id}/manager`).set(auth)); // no active manager: 404

    // administrative unit (Module 41): change it, the response shape and the error responses (a unit is always required)
    const unitUrl = `${schools}/${main.body.data.id}/administrative-unit`;
    const withUnit = api.conforms(await request(app).put(unitUrl).set(auth).send({ administrativeUnitId: t.unitIdOf('V1') }));
    expect(withUnit.status).toBe(200);
    expect(withUnit.body.data.administrativeUnit.divisionType.name).toBe('قرية');
    expect(api.conforms(await request(app).get(`${schools}?filter[administrativeUnitId]=${t.unitIdOf('P1')}&filter[includeDescendants]=true`).set(auth)).status).toBe(200);
    expect(api.conforms(await request(app).get(`${schools}?filter[includeDescendants]=true`).set(auth)).status).toBe(400);
    expect(api.conforms(await request(app).put(unitUrl).set(auth).send({ administrativeUnitId: t.unitIdOf('V1', 'FR') })).status).toBe(400); // another country
    expect(api.conforms(await request(app).put(unitUrl).set(auth).send({ administrativeUnitId: UNKNOWN })).status).toBe(404);
    api.conforms(await request(app).put(unitUrl).set(auth).send({})); // 400
    api.conforms(await request(app).put(unitUrl).set(outsider).send({ administrativeUnitId: t.unitIdOf('V1') })); // 403
    api.conforms(await request(app).put(unitUrl).set(auth).send({ administrativeUnitId: null })); // 400: required
    expect(api.conforms(await request(app).put(unitUrl).set(auth).send({ administrativeUnitId: t.unitIdOf('V1') })).status).toBe(200);
  });

  it('answers 429 RATE_LIMITED with Retry-After on the public submissions, as documented', async () => {
    const { app, t } = await build(1);
    const form = (n: number) => ({
      applicant: { name: 'أحمد محمد علي', phone: `0111000000${n}`, password: 'Pass1234' },
      organization: { name: `منظمة ${n}`, administrativeUnitId: t.defaultUnitId },
    });
    api.conforms(await request(app).post(orgs).send(form(1)));
    const limited = api.conforms(await request(app).post(orgs).send(form(2)));
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeTruthy();
  });

  it('region manager assignments: assign, list, history and revoke, with their error responses', async () => {
    const { app, t, auth, login } = await build();
    const person = await t.h.createUser();
    const region = `${orgs}/${t.org.id}/region-managers`;
    const unit = (name: string) => t.unitIdOf(name);
    const assigned = api.conforms(await request(app).post(region).set(auth).send({ userId: person.id, administrativeUnitId: unit('RD1') }));
    expect(assigned.status).toBe(201);
    api.conforms(await request(app).post(region).set(auth).send({})); // 400
    expect(api.conforms(await request(app).post(region).set(auth).send({ userId: person.id, administrativeUnitId: unit('RP1') })).status).toBe(409); // overlap with RD1
    expect(api.conforms(await request(app).post(region).set(auth).send({ userId: person.id, administrativeUnitId: unit('RV1') })).status).toBe(400); // a village is not assignable
    api.conforms(await request(app).post(region).set(auth).send({ userId: person.id, administrativeUnitId: UNKNOWN })); // 404
    api.conforms(await request(app).post(region).send({})); // 401

    const other = await t.organizations.createOrganization({ name: 'Region Conformance Other Org', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId });
    const otherAuth = await login(await t.newOrgAdmin(other.id));
    expect(api.conforms(await request(app).post(region).set(otherAuth).send({ userId: person.id, administrativeUnitId: unit('RD2') })).status).toBe(403); // not THIS organization's manager
    expect(api.conforms(await request(app).get(region).set(otherAuth)).status).toBe(403);

    const list = api.conforms(await request(app).get(`${region}?page=1&pageSize=5`).set(auth));
    expect(list.status).toBe(200);
    expect(list.body.data.map((a: { id: string }) => a.id)).toEqual([assigned.body.data.id]);
    api.conforms(await request(app).get(region)); // 401
    expect(api.conforms(await request(app).get(`${region}/history`).set(auth)).body.data).toHaveLength(1);
    api.conforms(await request(app).get(`${region}/history`).set(otherAuth)); // 403

    expect(api.conforms(await request(app).delete(`${region}/${assigned.body.data.id}`).set(otherAuth)).status).toBe(403);
    const revoked = api.conforms(await request(app).delete(`${region}/${assigned.body.data.id}`).set(auth));
    expect(revoked.body.data).toMatchObject({ active: false });
    expect(api.conforms(await request(app).delete(`${region}/${assigned.body.data.id}`).set(auth)).status).toBe(404); // already revoked
    api.conforms(await request(app).delete(`${region}/not-a-uuid`).set(auth)); // 400
  });

  it('the users linked to an organization: all of them, searched by name or phone, only for the organization\'s own manager', async () => {
    const { app, t, auth, login } = await build();
    const person = await t.h.createUser();
    await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('RD1'), actorId: person.id });
    const users = `${orgs}/${t.org.id}/users`;
    const all = api.conforms(await request(app).get(users).set(auth));
    expect(all.status).toBe(200);
    const ids = all.body.data.map((u: { id: string }) => u.id);
    expect(ids).toContain(person.id);
    expect(all.body.data.find((u: { id: string }) => u.id === person.id).linkedAs).toEqual(['REGION_MANAGER']);
    const byPhone = api.conforms(await request(app).get(`${users}?search=${encodeURIComponent(person.phone)}&page=2&pageSize=1`).set(auth)); // not paginated: page/pageSize are ignored
    expect(byPhone.body.data.map((u: { id: string }) => u.id)).toEqual([person.id]);
    expect(api.conforms(await request(app).get(`${users}?search=zzzz-nobody`).set(auth)).body.data).toEqual([]);
    api.conforms(await request(app).get(users)); // 401
    api.conforms(await request(app).get(`${orgs}/not-a-uuid/users`).set(auth)); // 400
    const other = await t.organizations.createOrganization({ name: 'Users Conformance Other Org', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId });
    expect(api.conforms(await request(app).get(users).set(await login(await t.newOrgAdmin(other.id)))).status).toBe(403); // not THIS organization's manager
  });

  it('organization statistics and the school search, with sessions WITH an active entity (as in production)', async () => {
    const s = await createReportSelectorsApi();
    const { t } = s;
    const school = await t.newSchool('مدرسة النور');
    const manager = await t.newSchoolManager(school.id);
    await t.newGroup(school.id, manager.id);
    const other = await t.otherOrg('مؤسسة الفرقان');
    const om = await s.multiOrganizationManager([t.org.id, other.id]);
    const auth = await s.login(om);
    const stats = (id: string) => `${ENTITY_ORGANIZATIONS}/${id}/statistics`;
    expect(api.conforms(await request(s.app).get(stats(t.org.id)).set(auth)).status).toBe(403); // no active entity
    await s.switchEntity(auth, t.org.id);
    const ok = api.conforms(await request(s.app).get(stats(t.org.id)).set(auth));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ organizationId: t.org.id, schoolsCount: 1, groupsCount: 1, studentsCount: 0 });
    expect(api.conforms(await request(s.app).get(stats(other.id)).set(auth)).body.error.code).toBe('ACCESS_DENIED'); // 403: not the active organization
    api.conforms(await request(s.app).get(stats('not-a-uuid')).set(auth)); // 400
    api.conforms(await request(s.app).get(stats(t.org.id))); // 401
    const searched = api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}?search=${encodeURIComponent(school.code)}`).set(auth));
    expect(searched.body.data.map((x: { id: string }) => x.id)).toEqual([school.id]);
  });

  it('0.72.0: the organization dashboard and the school manager reads, with sessions WITH an active entity', async () => {
    const s = await createReportSelectorsApi();
    const { t } = s;
    const school = await t.newSchool('مدرسة لوحة المتابعة');
    const other = await t.otherOrg('مؤسسة الفرقان');
    const om = await s.multiOrganizationManager([t.org.id, other.id]);
    const auth = await s.login(om);
    const dashboard = (id: string) => `${ENTITY_ORGANIZATIONS}/${id}/dashboard`;
    expect(api.conforms(await request(s.app).get(dashboard(t.org.id)).set(auth)).status).toBe(403); // no active entity
    await s.switchEntity(auth, t.org.id);
    const ok = api.conforms(await request(s.app).get(dashboard(t.org.id)).set(auth));
    expect(ok.status).toBe(200);
    expect(ok.body.data.schools.total).toBe(ok.body.data.schools.active + ok.body.data.schools.pending + ok.body.data.schools.inactive + ok.body.data.schools.rejected);
    expect(api.conforms(await request(s.app).get(dashboard(other.id)).set(auth)).status).toBe(403);
    api.conforms(await request(s.app).get(dashboard('not-a-uuid')).set(auth)); // 400
    api.conforms(await request(s.app).get(dashboard(t.org.id))); // 401

    const manager = `${ENTITY_SCHOOLS}/${school.id}/manager`;
    expect(api.conforms(await request(s.app).get(manager).set(auth)).body.data).toEqual({ schoolId: school.id, manager: null });
    const user = await t.h.createUser({ role: 'SCHOOL_MANAGER' });
    await t.service.assignSchoolManager({ schoolId: school.id, userId: user.id, actorId: t.orgAdmin.id });
    expect(api.conforms(await request(s.app).get(manager).set(auth)).body.data.manager.userId).toBe(user.id);
    const history = api.conforms(await request(s.app).get(`${manager}/history`).set(auth));
    expect(history.status).toBe(200);
    expect(history.body.data).toHaveLength(1);
    const foreign = await t.newSchool('مدرسة أخرى', other.id);
    expect(api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/${foreign.id}/manager`).set(auth)).status).toBe(403);
    expect(api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/${foreign.id}/manager/history`).set(auth)).status).toBe(403);
    api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/not-a-uuid/manager`).set(auth)); // 400
    api.conforms(await request(s.app).get(manager)); // 401
  });

  it('0.76.0: the School Manager dashboard (200 with today\'s figures, 403 for another school, 400, 401)', async () => {
    const s = await createReportSelectorsApi();
    const { t } = s;
    const school = await t.newSchool('مدرسة لوحة المدير');
    const manager = await t.newSchoolManager(school.id);
    const teacher = await t.newTeacher(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const parent = await t.newParent(school.id, manager.id);
    const student = await t.registerStudent(school.id, parent.id, manager.id);
    await t.groups.assignStudent(group.id, student.id, manager.id);
    const start = new Date('2026-10-14T12:00:00Z');
    s.classSessionRepo.rows.set('00000000-0000-4000-8000-0000000000d1', {
      id: '00000000-0000-4000-8000-0000000000d1', schoolId: school.id, groupId: group.id, teacherId: teacher.id, slotId: 'slot-d1', occurrenceDate: '2026-10-14', scheduledStart: start,
      scheduledEnd: new Date('2026-10-14T13:00:00Z'), status: 'IN_PROGRESS', createdAt: new Date('2026-10-14T11:45:00Z'), startedAt: start, completedAt: null, cancelledAt: null,
      cancelledBy: null, cancelSource: null, cancelReason: null, slotRetireReason: null,
    });
    const auth = await s.login(manager);
    const ok = api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/${school.id}/dashboard`).set(auth));
    expect(ok.status).toBe(200);
    expect(ok.body.data.teacherAttendance).toMatchObject({ pending: 1, total: 1 });
    expect(ok.body.data.studentAttendance).toMatchObject({ pending: 1, total: 1 });
    const other = await t.newSchool('مدرسة أخرى');
    expect(api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/${other.id}/dashboard`).set(auth)).status).toBe(403);
    api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/not-a-uuid/dashboard`).set(auth)); // 400
    api.conforms(await request(s.app).get(`${ENTITY_SCHOOLS}/${school.id}/dashboard`)); // 401
  });

  it('exercised every documented operation of Module 16', () => {
    // 21 + `GET /organizations/{id}/statistics` (0.71.0) + `GET /organizations/{id}/dashboard`, `GET /schools/{id}/manager` and `/manager/history` (0.72.0) + `GET /schools/{id}/dashboard` (0.76.0).
    expect(api.operationCount('16')).toBe(26);
    api.assertAllExercised('16');
  });
});
