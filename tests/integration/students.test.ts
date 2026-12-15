import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { NATIONAL_ID } from '../helpers/students-harness';

/** 0.88.0: POST /students takes the four-part name (parts 2-4 = the Parent's three-part name) and the Parent's phone. */
const STUDENT_NAME = 'عمر أحمد محمد علي';
import { STUDENTS, createStudentsApi } from '../helpers/students-api-harness';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';

async function setup() {
  const api = await createStudentsApi();
  const { t } = api;
  const schoolA = await t.newSchool('مدرسة أ');
  const schoolB = await t.newSchool('مدرسة ب');
  const managerA = await t.newSchoolManager(schoolA.id);
  const managerB = await t.newSchoolManager(schoolB.id);
  const parent = await t.newParent(schoolA.id, managerA.id);
  const body = (over: Record<string, unknown> = {}) => ({ schoolId: schoolA.id, parentPhone: parent.phone, fullName: STUDENT_NAME, nationalId: NATIONAL_ID, gender: 'MALE', ...over });
  return { ...api, schoolA, schoolB, managerA, managerB, parent, body, authA: await api.login(managerA), authB: await api.login(managerB) };
}

describe('POST /students', () => {
  it('lets the School Manager register a Student; the response carries the derived address and no login data', async () => {
    const { app, authA, schoolA, parent, body } = await setup();
    const res = await request(app).post(STUDENTS).set(authA).send(body());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ schoolId: schoolA.id, parentId: parent.id, fullName: STUDENT_NAME, nationalId: NATIONAL_ID, status: 'ACTIVE', address: { villageName: 'برمشا' }, parentAccountCreated: false, parentLinkedToSchool: false });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash|token/i);
  });

  it('validates the input and denies the wrong callers', async () => {
    const { app, t, authA, authB, body, login } = await setup();
    expect((await request(app).post(STUDENTS).set(authA).send({})).body.error.code).toBe('VALIDATION_FAILED');
    expect((await request(app).post(STUDENTS).set(authA).send(body({ parentPhone: 1001234567 }))).status).toBe(400); // the phone must be text
    expect((await request(app).post(STUDENTS).set(authA).send(body({ fullName: 'عمر أحمد محمد' }))).body.error.code).toBe('STUDENT_NAME_NOT_FOUR_PARTS');
    expect((await request(app).post(STUDENTS).set(authA).send(body({ nationalId: '123' }))).body.error.code).toBe('INVALID_STUDENT_NATIONAL_ID');
    expect((await request(app).post(STUDENTS).set(authA).send(body({ nationalId: 30001010123456 }))).status).toBe(400);
    expect((await request(app).post(STUDENTS).set(authA).send(body({ fullName: 'عمر خالد محمد علي' }))).body.error.code).toBe('PARENT_IDENTITY_CONFLICT'); // the phone's account has another name
    expect((await request(app).post(STUDENTS).send(body())).status).toBe(401);
    expect((await request(app).post(STUDENTS).set(authB).send(body())).status).toBe(403); // manager of another school
    expect((await request(app).post(STUDENTS).set(await login(t.orgAdmin)).send(body())).status).toBe(403);
    expect((await request(app).post(STUDENTS).set(await login(await t.h.createUser({ role: 'MAIN_ADMIN' }))).send(body())).status).toBe(403);
    expect((await request(app).post(STUDENTS).set(authA).send(body({ schoolId: UNKNOWN }))).status).toBe(403);
  });

  it('answers a duplicate National ID with 409 and the neutral message, whichever school it is in', async () => {
    const { app, t, authA, authB, schoolB, managerB, body } = await setup();
    expect((await request(app).post(STUDENTS).set(authA).send(body())).status).toBe(201);
    const dup = await request(app).post(STUDENTS).set(authA).send(body());
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('STUDENT_NATIONAL_ID_CONFLICT');
    const parentB = await t.newParent(schoolB.id, managerB.id, 'سعيد حسن محمود');
    const cross = await request(app).post(STUDENTS).set(authB).send({ schoolId: schoolB.id, parentPhone: parentB.phone, fullName: 'علي سعيد حسن محمود', nationalId: NATIONAL_ID, gender: 'MALE' });
    expect(cross.status).toBe(409);
    expect(JSON.stringify(cross.body)).not.toMatch(/مدرسة أ|عمر/);
  });
});

describe('POST /students finds, links or creates the Parent (0.88.0)', () => {
  it('a new phone creates the Parent\'s account (first login must change the password); the same Parent is then reused; the same child name is refused', async () => {
    const { app, authA, schoolA, body, loginParent } = await setup();
    const res = await request(app).post(STUDENTS).set(authA).send(body({ fullName: 'يوسف خالد محمود سعيد', parentPhone: '01007776655', villageName: 'مطاي' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ schoolId: schoolA.id, parentAccountCreated: true, parentLinkedToSchool: true, address: { villageName: 'مطاي' } });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash|token/i);
    const parentAuth = await loginParent('01007776655');
    expect(parentAuth).toBeDefined();

    const sibling = await request(app).post(STUDENTS).set(authA).send(body({ fullName: 'مريم خالد محمود سعيد', parentPhone: '01007776655', nationalId: '30001010123458', gender: 'FEMALE' }));
    expect(sibling.status).toBe(201);
    expect(sibling.body.data).toMatchObject({ parentId: res.body.data.parentId, parentAccountCreated: false, parentLinkedToSchool: false });

    const twice = await request(app).post(STUDENTS).set(authA).send(body({ fullName: 'يوسف خالد محمود سعيد', parentPhone: '01007776655', nationalId: '30001010123459' }));
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('STUDENT_DUPLICATE_CHILD_NAME');
  });
});

describe('reads', () => {
  it('School Manager lists and reads; another school\'s manager is denied; an unknown id is 403 (never reveals existence)', async () => {
    const { app, authA, authB, schoolA, body } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body())).body.data.id as string;
    expect((await request(app).get(`${STUDENTS}/schools/${schoolA.id}?filter[status]=ACTIVE&sort=-joinDate`).set(authA)).body.data.length).toBe(1);
    expect((await request(app).get(`${STUDENTS}/schools/${schoolA.id}`).set(authB)).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/schools/${schoolA.id}?filter[status]=DELETED`).set(authA)).status).toBe(400);
    expect((await request(app).get(`${STUDENTS}/${id}`).set(authA)).status).toBe(200);
    expect((await request(app).get(`${STUDENTS}/${id}`).set(authB)).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/${UNKNOWN}`).set(authA)).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/not-a-uuid`).set(authA)).status).toBe(400);
  });

  it('a Parent reads ONLY their own children (full view) and cannot write', async () => {
    const { app, t, authA, schoolA, managerA, parent, body, loginParent } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body())).body.data.id as string;
    const other = await t.newParent(schoolA.id, managerA.id, 'سعيد حسن محمود');
    const otherId = (await request(app).post(STUDENTS).set(authA).send(body({ parentPhone: other.phone, fullName: 'علي سعيد حسن محمود', nationalId: '30001010123457' }))).body.data.id as string;

    const parentAuth = await loginParent((await t.h.identity.findById(parent.userId))!.phone);
    const mine = await request(app).get(`${STUDENTS}/mine`).set(parentAuth);
    expect(mine.status).toBe(200);
    expect(mine.body.data.map((s: { id: string }) => s.id)).toEqual([id]);
    expect((await request(app).get(`${STUDENTS}/${id}`).set(parentAuth)).body.data.nationalId).toBe(NATIONAL_ID);
    expect((await request(app).get(`${STUDENTS}/${otherId}`).set(parentAuth)).status).toBe(403);
    expect((await request(app).patch(`${STUDENTS}/${id}`).set(parentAuth).send({ joinDate: '2026-09-01' })).status).toBe(403);
    expect((await request(app).post(`${STUDENTS}/${id}/archive`).set(parentAuth).send({})).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/${id}/history`).set(parentAuth)).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/schools/${schoolA.id}`).set(parentAuth)).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/mine`).set(authA)).status).toBe(403); // a School Manager has no "own children"
  });

  it('a Teacher reads only a student of an assigned group and receives the minimal view', async () => {
    const { app, t, authA, schoolA, managerA, body, login } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body())).body.data.id as string;
    const { teacher } = await t.teachers.registerTeacher({ schoolId: schoolA.id, name: 'خالد أحمد حسن', phone: '01001234568' }, managerA.id);
    const first = await request(app).post('/api/v1/auth/login').send({ phone: '01001234568', password: '4568' });
    await request(app).post('/api/v1/auth/change-password').set({ Authorization: `Bearer ${first.body.data.accessToken}` }).send({ currentPassword: '4568', newPassword: 'my-pass-1' });
    const teacherAuth = await login({ phone: '01001234568', password: 'my-pass-1' });

    expect((await request(app).get(`${STUDENTS}/${id}`).set(teacherAuth)).status).toBe(403); // no group yet
    t.assignToGroup(teacher.id, id);
    const res = await request(app).get(`${STUDENTS}/${id}`).set(teacherAuth);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(['fullName', 'id', 'joinDate', 'schoolId', 'status']);
    expect((await request(app).patch(`${STUDENTS}/${id}`).set(teacherAuth).send({ joinDate: '2026-09-01' })).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/schools/${schoolA.id}`).set(teacherAuth)).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/mine`).set(teacherAuth)).status).toBe(403);
  });
});

describe('GET /students/parents/:parentId', () => {
  const ADDRESS = { villageName: 'برمشا' } as const;

  it('a School Manager lists a Parent\'s Students ONLY in the schools they manage, even when the Parent is linked to several schools', async () => {
    const { app, t, authA, authB, schoolB, managerA, managerB, schoolA, parent } = await setup();
    // The same Parent account (same phone and name) is also linked to school B, which has its own Student.
    await t.parents.registerParent({ schoolId: schoolB.id, name: parent.name, phone: parent.phone, ...ADDRESS }, managerB.id);
    const inA1 = await t.registerStudent(schoolA.id, parent.id, managerA.id);
    const inA2 = await t.registerStudent(schoolA.id, parent.id, managerA.id);
    const inB = await t.registerStudent(schoolB.id, parent.id, managerB.id);
    await t.students.deactivateStudent(inA2.id, 'reason', managerA.id);

    const asA = await request(app).get(`${STUDENTS}/parents/${parent.id}`).set(authA);
    expect(asA.status).toBe(200);
    expect(asA.body.data.map((x: { id: string }) => x.id).sort()).toEqual([inA1.id, inA2.id].sort());
    expect(asA.body.data.every((x: { schoolId: string; parentId: string }) => x.schoolId === schoolA.id && x.parentId === parent.id)).toBe(true);
    expect(JSON.stringify(asA.body)).not.toContain(inB.id);
    expect(JSON.stringify(asA.body)).not.toMatch(/password|hash|token/i);

    const asB = await request(app).get(`${STUDENTS}/parents/${parent.id}`).set(authB);
    expect(asB.body.data.map((x: { id: string }) => x.id)).toEqual([inB.id]);

    const active = await request(app).get(`${STUDENTS}/parents/${parent.id}?filter[status]=ACTIVE`).set(authA);
    expect(active.body.data.map((x: { id: string }) => x.id)).toEqual([inA1.id]);
    expect((await request(app).get(`${STUDENTS}/parents/${parent.id}?filter[status]=DELETED`).set(authA)).status).toBe(400);
  });

  it('returns an empty page for a Parent of the school who has no Students yet', async () => {
    const { app, authA, parent } = await setup();
    const res = await request(app).get(`${STUDENTS}/parents/${parent.id}`).set(authA);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('denies everyone else: unauthenticated, a manager with no link to the Parent, the Parent, an organization admin, an unknown Parent; rejects a bad id', async () => {
    const { app, t, authA, authB, parent, login, schoolB } = await setup();
    const url = `${STUDENTS}/parents/${parent.id}`;
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set(authB)).status).toBe(403); // manager of a school the Parent is not linked to
    expect((await request(app).get(url).set(await login(t.orgAdmin))).status).toBe(403);
    expect((await request(app).get(url).set(await login(await t.h.createUser({ role: 'MAIN_ADMIN' })))).status).toBe(403);
    expect((await request(app).get(url).set(await login(await t.h.createUser({ role: 'PARENT' })))).status).toBe(403);
    expect((await request(app).get(`${STUDENTS}/parents/${UNKNOWN}`).set(authA)).status).toBe(403); // never reveals existence
    expect((await request(app).get(`${STUDENTS}/parents/not-a-uuid`).set(authA)).status).toBe(400);
    void schoolB;
  });
});

describe('update and lifecycle', () => {
  it('0.80.0: the gender is required on registration (400 INVALID_STUDENT_GENDER), returned in every full view, and can be corrected', async () => {
    const { app, authA, body } = await setup();
    const missing = body();
    delete (missing as Record<string, unknown>).gender;
    expect((await request(app).post(STUDENTS).set(authA).send(missing)).status).toBe(400); // rejected by the request validation (a required field)
    expect((await request(app).post(STUDENTS).set(authA).send(body({ gender: 'robot' }))).body.error.code).toBe('INVALID_STUDENT_GENDER');
    const created = await request(app).post(STUDENTS).set(authA).send(body({ gender: 'female' }));
    expect(created.status).toBe(201);
    expect(created.body.data.gender).toBe('FEMALE');
    const id = created.body.data.id as string;
    expect((await request(app).get(`${STUDENTS}/${id}`).set(authA)).body.data.gender).toBe('FEMALE');
    const patched = await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({ gender: 'MALE' });
    expect(patched.body.data.gender).toBe('MALE');
    expect((await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({ gender: 'x' })).body.error.code).toBe('INVALID_STUDENT_GENDER');
    const history = await request(app).get(`${STUDENTS}/${id}/history`).set(authA);
    expect(history.body.data.at(-1)).toMatchObject({ previousGender: 'FEMALE', newGender: 'MALE' });
  });

  it('corrects the join date, ignores attempts to change the Parent / school, and keeps the history', async () => {
    const { app, authA, schoolB, body } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body({ joinDate: '2026-09-01' }))).body.data.id as string;
    const res = await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({ joinDate: '2026-09-15', schoolId: schoolB.id, parentId: UNKNOWN });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ joinDate: '2026-09-15', nationalId: NATIONAL_ID });
    expect((await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({})).body.error.code).toBe('STUDENT_UPDATE_EMPTY');
    const history = await request(app).get(`${STUDENTS}/${id}/history`).set(authA);
    expect(history.body.data.map((h: { action: string }) => h.action)).toEqual(['REGISTERED', 'DETAILS_UPDATED']);
  });

  it('0.81.0: corrects the National ID with a mandatory reason (history kept); a National ID of another student is refused', async () => {
    const { app, authA, body } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body())).body.data.id as string;
    const without = await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({ nationalId: '30001010999999' });
    expect(without.status).toBe(400);
    expect(without.body.error.code).toBe('STUDENT_NATIONAL_ID_REASON_REQUIRED');
    const fixed = await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({ nationalId: '30001010999999', reason: 'خطأ في كتابة الرقم' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.data.nationalId).toBe('30001010999999');
    const history = await request(app).get(`${STUDENTS}/${id}/history`).set(authA);
    expect(history.body.data.at(-1)).toMatchObject({ action: 'DETAILS_UPDATED', previousNationalId: NATIONAL_ID, newNationalId: '30001010999999', reason: 'خطأ في كتابة الرقم' });
    // another student keeps the old number free again, but cannot take one that is in use
    const other = (await request(app).post(STUDENTS).set(authA).send(body({ fullName: 'علي أحمد محمد علي', nationalId: NATIONAL_ID }))).body.data.id as string;
    const clash = await request(app).patch(`${STUDENTS}/${other}`).set(authA).send({ nationalId: '30001010999999', reason: 'تجربة' });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('STUDENT_NATIONAL_ID_CONFLICT');
  });

  it('deactivate -> reactivate -> archive; archived is final and read-only; other schools\' managers are denied', async () => {
    const { app, authA, authB, body } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body())).body.data.id as string;
    expect((await request(app).post(`${STUDENTS}/${id}/deactivate`).set(authB).send({})).status).toBe(403);
    expect((await request(app).post(`${STUDENTS}/${id}/deactivate`).set(authA).send({ reason: 'توقف مؤقت' })).body.data.status).toBe('INACTIVE');
    expect((await request(app).post(`${STUDENTS}/${id}/deactivate`).set(authA).send({})).body.error.code).toBe('STUDENT_INVALID_STATUS_TRANSITION');
    expect((await request(app).post(`${STUDENTS}/${id}/reactivate`).set(authA).send({})).body.data.status).toBe('ACTIVE');
    expect((await request(app).post(`${STUDENTS}/${id}/archive`).set(authA).send({})).body.data.status).toBe('ARCHIVED');
    expect((await request(app).post(`${STUDENTS}/${id}/reactivate`).set(authA).send({})).body.error.code).toBe('STUDENT_ARCHIVED');
    expect((await request(app).patch(`${STUDENTS}/${id}`).set(authA).send({ joinDate: '2026-09-01' })).body.error.code).toBe('STUDENT_ARCHIVED');
    expect((await request(app).post(`${STUDENTS}/${id}/archive`).set(authA).send({ reason: 'ا'.repeat(501) })).status).toBe(400);
  });

  it('there is no DELETE endpoint', async () => {
    const { app, authA, body } = await setup();
    const id = (await request(app).post(STUDENTS).set(authA).send(body())).body.data.id as string;
    expect((await request(app).delete(`${STUDENTS}/${id}`).set(authA)).status).toBe(404);
  });
});
