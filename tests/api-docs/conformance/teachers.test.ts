import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AUTH, TEACHERS, createTeachersApi } from '../../helpers/teachers-api-harness';
import { TEACHERS as ENTITY_TEACHERS, createReportSelectorsApi } from '../../helpers/report-selectors-api-harness';
import { ApiConformance } from '../support/conformance';

const PHONE = '01001234568';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const body = (schoolId: string, over: Record<string, unknown> = {}) => ({ schoolId, name: 'خالد أحمد حسن', phone: PHONE, ...over });

describe('Module 18 endpoints conform to their OpenAPI documentation (real responses)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('teachers: register, read, list, own profile and link removal, with their error responses', async () => {
    const { app, t, login } = await createTeachersApi();
    const schoolA = await t.newSchool('مدرسة أ');
    const schoolB = await t.newSchool('مدرسة ب');
    const managerA = await t.newSchoolManager(schoolA.id);
    const managerB = await t.newSchoolManager(schoolB.id);
    const authA = await login(managerA);
    const authB = await login(managerB);

    const created = api.conforms(await request(app).post(TEACHERS).set(authA).send(body(schoolA.id)));
    expect(created.status).toBe(201);
    const id = created.body.data.teacher.id as string;
    api.conforms(await request(app).post(TEACHERS).set(authA).send({})); // 400 validation
    api.conforms(await request(app).post(TEACHERS).set(authA).send(body(schoolA.id, { phone: '01002222222', name: 'خالد أحمد' }))); // 400 name
    api.conforms(await request(app).post(TEACHERS).send(body(schoolA.id))); // 401
    api.conforms(await request(app).post(TEACHERS).set(authB).send(body(schoolA.id))); // 403 other school
    api.conforms(await request(app).post(TEACHERS).set(authA).send(body(schoolA.id))); // 409 already linked
    api.conforms(await request(app).post(TEACHERS).set(authB).send(body(schoolB.id, { name: 'محمود خالد سعيد' }))); // 409 identity conflict
    expect(api.conforms(await request(app).post(TEACHERS).set(authB).send(body(schoolB.id))).status).toBe(201); // reuse for school B
    await t.service.deactivateSchool(schoolB.id, t.orgAdmin.id);
    api.conforms(await request(app).post(TEACHERS).set(authB).send(body(schoolB.id, { phone: '01004444444' }))); // 422 school not active
    await t.service.reactivateSchool(schoolB.id, t.orgAdmin.id);

    // own profile: 403 until the password is changed, then 200
    const first = await request(app).post(`${AUTH}/login`).send({ phone: PHONE, password: '4568' });
    const teacherAuth = { Authorization: `Bearer ${first.body.data.accessToken}` };
    expect(api.conforms(await request(app).get(`${TEACHERS}/me`).set(teacherAuth)).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await request(app).post(`${AUTH}/change-password`).set(teacherAuth).send({ currentPassword: '4568', newPassword: 'my-pass-1' });
    expect(api.conforms(await request(app).get(`${TEACHERS}/me`).set(teacherAuth)).status).toBe(200);
    api.conforms(await request(app).get(`${TEACHERS}/me`).set(authA)); // 403: not a TEACHER
    api.conforms(await request(app).get(`${TEACHERS}/me`)); // 401

    // list
    expect(api.conforms(await request(app).get(`${TEACHERS}/schools/${schoolA.id}?page=1&pageSize=5&sort=-createdAt`).set(authA)).status).toBe(200);
    api.conforms(await request(app).get(`${TEACHERS}/schools/${schoolA.id}`).set(authB)); // 403
    api.conforms(await request(app).get(`${TEACHERS}/schools/not-a-uuid`).set(authA)); // 400
    expect(api.conforms(await request(app).get(`${TEACHERS}/schools/${schoolA.id}?search=0100`).set(authA)).status).toBe(200); // 0.86.0: search by name or phone

    // get
    expect(api.conforms(await request(app).get(`${TEACHERS}/${id}`).set(authA)).status).toBe(200);
    api.conforms(await request(app).get(`${TEACHERS}/${UNKNOWN}`).set(authA)); // 403 (never reveals existence)
    api.conforms(await request(app).get(`${TEACHERS}/not-a-uuid`).set(authA)); // 400

    // 0.81.0: the account is linked to schools A AND B: manager A cannot change its name or phone (422), but may reset its password (200, shown once)
    expect(api.conforms(await request(app).patch(`${TEACHERS}/${id}`).set(authA).send({ name: 'محمود خالد سعيد' })).body.error.code).toBe('TEACHER_ACCOUNT_SHARED');
    api.conforms(await request(app).patch(`${TEACHERS}/${id}`).set(authA).send({})); // 400 nothing to change
    api.conforms(await request(app).patch(`${TEACHERS}/${id}`).set(authA).send({ name: 'خالد أحمد' })); // 400 name
    api.conforms(await request(app).patch(`${TEACHERS}/${UNKNOWN}`).set(authA).send({ name: 'خالد أحمد حسن' })); // 403
    api.conforms(await request(app).patch(`${TEACHERS}/${id}`).send({ name: 'خالد أحمد حسن' })); // 401
    const reset = api.conforms(await request(app).post(`${TEACHERS}/${id}/reset-password`).set(authA));
    expect(reset.status).toBe(200);
    expect(reset.body.data.temporaryPassword).toMatch(/^[0-9]{8}$/);
    api.conforms(await request(app).post(`${TEACHERS}/${UNKNOWN}/reset-password`).set(authA)); // 403
    api.conforms(await request(app).post(`${TEACHERS}/${id}/reset-password`)); // 401

    // remove one school link (the teacher keeps the link to school B)
    expect(api.conforms(await request(app).delete(`${TEACHERS}/${id}/schools/${schoolA.id}`).set(authA)).status).toBe(200);
    // 0.81.0: now the account belongs to school B only: its manager corrects the name and the phone (200)
    const corrected = api.conforms(await request(app).patch(`${TEACHERS}/${id}`).set(authB).send({ name: 'خالد أحمد حسين', phone: '01001239999' }));
    expect(corrected.status).toBe(200);
    expect(corrected.body.data).toMatchObject({ name: 'خالد أحمد حسين', phone: '+201001239999' });
    api.conforms(await request(app).delete(`${TEACHERS}/${id}/schools/${schoolA.id}`).set(authA)); // 404 not linked any more
    api.conforms(await request(app).delete(`${TEACHERS}/${id}/schools/${schoolB.id}`).set(authA)); // 403 not A's school
    api.conforms(await request(app).delete(`${TEACHERS}/${id}/schools/not-a-uuid`).set(authA)); // 400
    t.groupCounts.set(`${id}:${schoolB.id}`, 1);
    api.conforms(await request(app).delete(`${TEACHERS}/${id}/schools/${schoolB.id}`).set(authB)); // 422 still has groups
  });

  it('0.72.0: the Teachers of the active organization (sessions WITH an active entity)', async () => {
    const s = await createReportSelectorsApi();
    const { t } = s;
    const school = await t.newSchool('مدرسة المعلمين');
    const manager = await t.newSchoolManager(school.id);
    await t.teachers.registerTeacher({ schoolId: school.id, name: 'خالد أحمد حسن', phone: '01009990011' }, manager.id);
    const other = await t.otherOrg('مؤسسة الفرقان');
    const om = await s.multiOrganizationManager([t.org.id, other.id]);
    const auth = await s.login(om);
    const list = (id: string) => `${ENTITY_TEACHERS}/organizations/${id}`;
    expect(api.conforms(await request(s.app).get(list(t.org.id)).set(auth)).status).toBe(403); // no active entity
    await s.switchEntity(auth, t.org.id);
    const ok = api.conforms(await request(s.app).get(`${list(t.org.id)}?filter[schoolId]=${school.id}&page=1&pageSize=10`).set(auth));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toHaveLength(1);
    expect(api.conforms(await request(s.app).get(list(other.id)).set(auth)).status).toBe(403);
    api.conforms(await request(s.app).get(list('not-a-uuid')).set(auth)); // 400
    api.conforms(await request(s.app).get(list(t.org.id))); // 401
  });

  it('exercised every documented operation of Module 18', () => {
    // 5 + `GET /teachers/organizations/{organizationId}` (0.72.0) + `PATCH /teachers/{id}` and `POST /teachers/{id}/reset-password` (0.81.0).
    expect(api.operationCount('18')).toBe(8);
    api.assertAllExercised('18');
  });
});
