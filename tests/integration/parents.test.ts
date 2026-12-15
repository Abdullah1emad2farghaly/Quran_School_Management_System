import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AUTH, PARENTS, createParentsApi } from '../helpers/parents-api-harness';

const PHONE = '01001234567';
const body = (schoolId: string, over: Record<string, unknown> = {}) => ({ schoolId, name: 'أحمد محمد علي', phone: PHONE, villageName: 'برمشا', ...over });

async function setup() {
  const api = await createParentsApi();
  const { t } = api;
  const schoolA = await t.newSchool('مدرسة أ');
  const schoolB = await t.newSchool('مدرسة ب');
  const managerA = await t.newSchoolManager(schoolA.id);
  const managerB = await t.newSchoolManager(schoolB.id);
  const authA = await api.login(managerA);
  const authB = await api.login(managerB);
  return { ...api, schoolA, schoolB, managerA, managerB, authA, authB };
}

describe('POST /parents (removed in 0.88.0)', () => {
  it('there is no Parent registration endpoint any more: a Parent is created through POST /students with the Parent\'s phone', async () => {
    const { app, authA, schoolA } = await setup();
    const res = await request(app).post(PARENTS).set(authA).send(body(schoolA.id));
    expect(res.status).toBe(404);
  });
});

describe('the Parent\'s first login (mandatory password change, enforced by the backend)', () => {
  it('a new Parent can do nothing but change the password until they do; then reads their own profile only', async () => {
    const { app, t, schoolA, schoolB, managerA, managerB } = await setup();
    // 0.88.0: created by the Students registration in the real API; the same Module 17 service rule is called directly here.
    const parentId = (await t.parents.registerParent(body(schoolA.id), managerA.id)).parent.id;

    const loginRes = await request(app).post(`${AUTH}/login`).send({ phone: PHONE, password: '4567' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.mustChangePassword).toBe(true);
    expect(loginRes.body.data.roles).toEqual(['PARENT']);
    const parentAuth = { Authorization: `Bearer ${loginRes.body.data.accessToken}` };

    const blocked = await request(app).get(`${PARENTS}/me`).set(parentAuth);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    expect((await request(app).post(`${AUTH}/change-password`).set(parentAuth).send({ currentPassword: '4567', newPassword: 'my-pass-1' })).status).toBe(204);

    const own = await request(app).get(`${PARENTS}/me`).set(parentAuth);
    expect(own.status).toBe(200);
    expect(own.body.data).toMatchObject({ id: parentId, name: 'أحمد محمد علي', phone: '+201001234567', address: { villageName: 'برمشا' } });

    // a Parent has no management permission: not even over their own record by id
    expect((await request(app).get(`${PARENTS}/${parentId}`).set(parentAuth)).status).toBe(403);
    expect((await request(app).patch(`${PARENTS}/${parentId}`).set(parentAuth).send({ name: 'أحمد محمد حسن' })).status).toBe(403);
    expect((await request(app).get(`${PARENTS}/schools/${schoolA.id}`).set(parentAuth)).status).toBe(403);
    expect((await request(app).delete(`${PARENTS}/${parentId}/schools/${schoolA.id}`).set(parentAuth)).status).toBe(403);

    // linking the same Parent to another school never re-imposes the requirement
    expect((await t.parents.registerParent(body(schoolB.id), managerB.id)).accountCreated).toBe(false);
    expect((await request(app).get(`${PARENTS}/me`).set(parentAuth)).status).toBe(200);
    const relogin = await request(app).post(`${AUTH}/login`).send({ phone: PHONE, password: 'my-pass-1' });
    expect(relogin.body.data.mustChangePassword).toBe(false);
  });

  it('a non-Parent account has no own Parent profile (404 for a Parent-role user without a record is impossible by design; 403 otherwise)', async () => {
    const { app, t, login } = await setup();
    expect((await request(app).get(`${PARENTS}/me`).set(await login(t.orgAdmin))).status).toBe(403);
  });
});

describe('GET/PATCH/DELETE of a school\'s Parents', () => {
  it('lists only the school\'s Parents (paginated), reads one, corrects the address with history, and ends the link', async () => {
    const { app, t, authA, authB, schoolA, schoolB, managerA, managerB } = await setup();
    const id = (await t.parents.registerParent(body(schoolA.id), managerA.id)).parent.id;
    await t.parents.registerParent(body(schoolA.id, { phone: '01002222222', name: 'ب ب ب' }), managerA.id);
    await t.parents.registerParent(body(schoolB.id, { phone: '01003333333', name: 'ج ج ج' }), managerB.id);

    const list = await request(app).get(`${PARENTS}/schools/${schoolA.id}?pageSize=1&sort=createdAt`).set(authA);
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.data).toHaveLength(1);
    expect((await request(app).get(`${PARENTS}/schools/${schoolA.id}`).set(authB)).status).toBe(403);

    expect((await request(app).get(`${PARENTS}/${id}`).set(authA)).body.data.id).toBe(id);
    expect((await request(app).get(`${PARENTS}/${id}`).set(authB)).status).toBe(403); // linked only to school A
    expect((await request(app).get(`${PARENTS}/00000000-0000-4000-8000-000000000000`).set(authA)).status).toBe(403);
    expect((await request(app).get(`${PARENTS}/not-a-uuid`).set(authA)).status).toBe(400);

    const patched = await request(app).patch(`${PARENTS}/${id}`).set(authA).send({ villageName: 'مطاي' });
    expect(patched.status).toBe(200);
    expect(patched.body.data).toMatchObject({ name: 'أحمد محمد علي', address: { villageName: 'مطاي' }, phone: '+201001234567' });
    expect((await t.parents.listAddressHistory(id)).map((h) => h.villageName)).toEqual(['برمشا', 'مطاي']);
    expect((await request(app).patch(`${PARENTS}/${id}`).set(authA).send({})).body.error.code).toBe('PARENT_UPDATE_EMPTY');
    // 0.81.0: the name lives on the account; the manager of the ONLY school of the account may correct it
    const renamed = await request(app).patch(`${PARENTS}/${id}`).set(authA).send({ name: 'محمود خالد سعيد' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ name: 'محمود خالد سعيد', address: { villageName: 'مطاي' } });
    expect((await request(app).get(`${PARENTS}/${id}`).set(authA)).body.data.name).toBe('محمود خالد سعيد');

    const removed = await request(app).delete(`${PARENTS}/${id}/schools/${schoolA.id}`).set(authA);
    expect(removed.status).toBe(200);
    expect(removed.body.data).toMatchObject({ isActive: false });
    expect((await request(app).get(`${PARENTS}/${id}`).set(authA)).status).toBe(403); // no longer linked to A
    expect((await t.h.identity.findByPhone(PHONE))).toBeTruthy(); // the account survives
  });

  it('requires authentication on every route', async () => {
    const { app } = await setup();
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [method, url] of [['get', `${PARENTS}/me`], ['get', `${PARENTS}/schools/${id}`], ['get', `${PARENTS}/${id}`], ['patch', `${PARENTS}/${id}`], ['delete', `${PARENTS}/${id}/schools/${id}`]] as const) {
      expect((await request(app)[method](url)).status, `${method} ${url}`).toBe(401);
    }
  });
});
