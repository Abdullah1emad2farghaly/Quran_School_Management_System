import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerAllErrorMessages } from '../../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../../src/app/middleware/request-context.middleware';
import { createAuthRouter, createRequireAuthentication, type ActiveEntityResolver } from '../../../src/modules/10-sessions-jwt/public';
import { createRecoveryRouter } from '../../../src/modules/11-otp-password-recovery/public';
import { createRecoveryHarness, e164 } from '../../helpers/recovery-harness';
import { ApiConformance } from '../support/conformance';

const base = '/api/v1/auth';

function build(options: Parameters<typeof createRecoveryHarness>[0] = {}) {
  registerAllErrorMessages();
  const h = createRecoveryHarness(options);
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.use(`${base}/password-recovery`, createRecoveryRouter({ getService: () => h.recovery }));
  app.use(
    base,
    createAuthRouter({
      getService: () => h.service,
      requireAuthentication: createRequireAuthentication(() => h.service),
      requireAuthenticationAllowingPasswordChange: createRequireAuthentication(() => h.service, { allowPasswordChangePending: true }),
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, h };
}

describe('Modules 10 and 11 endpoints conform to their OpenAPI documentation (real responses)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('login, refresh, logout and logout-all: success and error responses', async () => {
    const { app, h } = build();
    const u = await h.createUser();
    const login = api.conforms(await request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password }));
    expect(login.status).toBe(200);
    api.conforms(await request(app).post(`${base}/login`).send({ phone: u.phone, password: 'wrong-password' }));
    api.conforms(await request(app).post(`${base}/login`).send({}));
    const inactive = await h.createUser();
    await h.identity.deactivateUser(inactive.id);
    expect(api.conforms(await request(app).post(`${base}/login`).send({ phone: inactive.phone, password: inactive.password })).status).toBe(403);

    const refreshed = api.conforms(await request(app).post(`${base}/refresh`).send({ refreshToken: login.body.data.refreshToken }));
    expect(refreshed.status).toBe(200);
    const reused = api.conforms(await request(app).post(`${base}/refresh`).send({ refreshToken: login.body.data.refreshToken }));
    expect(reused.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    api.conforms(await request(app).post(`${base}/refresh`).send({ refreshToken: 'x'.repeat(201) }));

    const again = await request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password });
    const bearer = { Authorization: `Bearer ${again.body.data.accessToken}` };
    expect(api.conforms(await request(app).post(`${base}/logout`).set(bearer)).status).toBe(204);
    api.conforms(await request(app).post(`${base}/logout`)); // 401 without a token

    const third = await request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password });
    expect(api.conforms(await request(app).post(`${base}/logout-all`).set({ Authorization: `Bearer ${third.body.data.accessToken}` })).status).toBe(204);
    api.conforms(await request(app).post(`${base}/logout-all`).set({ Authorization: 'Bearer not-a-token' })); // 401 invalid token
  });

  it('no device limit (0.95.0) and My devices: success and error responses', async () => {
    const { app, h } = build();
    const u = await h.createUser();
    const login = () => request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password });
    const first = api.conforms(await login());
    const second = api.conforms(await login());
    api.conforms(await login());
    const fourth = api.conforms(await login()); // a fourth device is accepted: there is no limit any more
    expect(fourth.status).toBe(200);

    const bearer = { Authorization: `Bearer ${first.body.data.accessToken}` };
    const list = api.conforms(await request(app).get(`${base}/sessions`).set(bearer));
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(4);
    expect(list.body.data.maxActiveSessions).toBeNull();
    api.conforms(await request(app).get(`${base}/sessions`)); // 401 without a token

    const principal = await h.service.authenticate(second.body.data.accessToken);
    expect(api.conforms(await request(app).delete(`${base}/sessions/${principal.sessionId}`).set(bearer)).status).toBe(204);
    expect(api.conforms(await request(app).delete(`${base}/sessions/${principal.sessionId}`).set(bearer)).status).toBe(404); // already ended
    api.conforms(await request(app).delete(`${base}/sessions/not-a-uuid`).set(bearer)); // 400
    api.conforms(await request(app).delete(`${base}/sessions/${principal.sessionId}`)); // 401 without a token
    expect(api.conforms(await login()).status).toBe(200); // the freed slot is used again
  });

  it('change-password: success and error responses, and the mandatory first-login change', async () => {
    const { app, h } = build();
    const u = await h.createUser({ password: '4567', mustChangePassword: true });
    const login = api.conforms(await request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password }));
    expect(login.body.data.mustChangePassword).toBe(true);
    const bearer = { Authorization: `Bearer ${login.body.data.accessToken}` };

    api.conforms(await request(app).post(`${base}/change-password`).set(bearer).send({}));
    api.conforms(await request(app).post(`${base}/change-password`).set(bearer).send({ currentPassword: '4567', newPassword: 'abc' }));
    expect(api.conforms(await request(app).post(`${base}/change-password`).set(bearer).send({ currentPassword: 'wrong', newPassword: 'abcd1234' })).body.error.code).toBe('CURRENT_PASSWORD_INCORRECT');
    expect(api.conforms(await request(app).post(`${base}/change-password`).set(bearer).send({ currentPassword: '4567', newPassword: '4567' })).body.error.code).toBe('NEW_PASSWORD_SAME_AS_CURRENT');
    api.conforms(await request(app).post(`${base}/change-password`).send({ currentPassword: '4567', newPassword: 'abcd1234' })); // 401 without a token
    expect(api.conforms(await request(app).post(`${base}/change-password`).set(bearer).send({ currentPassword: '4567', newPassword: 'abcd1234' })).status).toBe(204);
  });

  it('password recovery: request, verify and reset, with their error responses', async () => {
    const { app, h } = build();
    const u = await h.createUser();
    const rec = `${base}/password-recovery`;

    expect(api.conforms(await request(app).post(`${rec}/request`).send({ phone: u.phone })).status).toBe(200);
    expect(api.conforms(await request(app).post(`${rec}/request`).send({ phone: '01099999999' })).status).toBe(200); // unknown phone: same answer
    api.conforms(await request(app).post(`${rec}/request`).send({}));
    await h.flush();
    const otp = h.sender.lastFor(e164(u.phone))!.otp;

    api.conforms(await request(app).post(`${rec}/verify`).send({ phone: u.phone, otp: '000000' }));
    const verified = api.conforms(await request(app).post(`${rec}/verify`).send({ phone: u.phone, otp }));
    expect(verified.status).toBe(200);
    api.conforms(await request(app).post(`${rec}/reset`).send({ resetToken: verified.body.data.resetToken, newPassword: '123' }));
    expect(api.conforms(await request(app).post(`${rec}/reset`).send({ resetToken: verified.body.data.resetToken, newPassword: 'newpass9' })).status).toBe(204);
    api.conforms(await request(app).post(`${rec}/reset`).send({ resetToken: verified.body.data.resetToken, newPassword: 'another1' })); // token already used

    const limited = await createRateLimited();
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeTruthy();

    async function createRateLimited(): Promise<request.Response> {
      const other = await h.createUser();
      let last!: request.Response;
      for (let i = 0; i < 5; i += 1) last = await request(app).post(`${rec}/request`).send({ phone: other.phone });
      return api.conforms(last);
    }
  });

  it('switch-role: success and error responses', async () => {
    const { app, h } = build();
    const u = await h.createUser({ role: 'TEACHER' });
    await h.roles.assignRole({ userId: u.id, roleCode: 'PARENT', assignedBy: null });
    const login = api.conforms(await request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password }));
    expect(login.body.data.activeRole).toBeNull();
    const bearer = { Authorization: `Bearer ${login.body.data.accessToken}` };

    expect(api.conforms(await request(app).post(`${base}/switch-role`).set(bearer).send({ role: 'PARENT' })).body.data.activeRole).toBe('PARENT');
    api.conforms(await request(app).post(`${base}/switch-role`).set(bearer).send({ role: 'PARENT' })); // idempotent
    api.conforms(await request(app).post(`${base}/switch-role`).set(bearer).send({})); // 400
    api.conforms(await request(app).post(`${base}/switch-role`).set(bearer).send({ role: 'SCHOOL_MANAGER' })); // 403 ROLE_NOT_ASSIGNED
    api.conforms(await request(app).post(`${base}/switch-role`).send({ role: 'PARENT' })); // 401
    await request(app).post(`${base}/logout`).set(bearer);
    api.conforms(await request(app).post(`${base}/switch-role`).set(bearer).send({ role: 'TEACHER' })); // 401 revoked session
  });

  it('switch-entity: success and error responses (the answers carry the entity context)', async () => {
    const entities: ActiveEntityResolver = {
      entityKindOf: (role) => (role === 'SCHOOL_MANAGER' ? 'SCHOOL' : null),
      listAvailable: async () => [
        { id: '8f1c2d34-5a6b-4c7d-8e9f-0a1b2c3d4e5f', kind: 'SCHOOL', organizationId: '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10', administrativeUnitId: null },
        { id: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64', kind: 'SCHOOL', organizationId: '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10', administrativeUnitId: null },
      ],
    };
    const { app, h } = build({ entities });
    const u = await h.createUser({ role: 'SCHOOL_MANAGER' });
    const login = api.conforms(await request(app).post(`${base}/login`).send({ phone: u.phone, password: u.password }));
    expect(login.body.data).toMatchObject({ activeEntity: null, selectionRequired: true, autoSelected: false });
    const bearer = { Authorization: `Bearer ${login.body.data.accessToken}` };
    const chosen = api.conforms(await request(app).post(`${base}/switch-entity`).set(bearer).send({ entityId: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64' }));
    expect(chosen.body.data).toMatchObject({ activeEntity: { id: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64' }, selectionRequired: false, schoolId: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64' });
    api.conforms(await request(app).post(`${base}/switch-entity`).set(bearer).send({ entityId: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64' })); // idempotent
    api.conforms(await request(app).post(`${base}/switch-entity`).set(bearer).send({})); // 400
    api.conforms(await request(app).post(`${base}/switch-entity`).set(bearer).send({ entityId: '00000000-0000-4000-8000-000000000000' })); // 403 ENTITY_NOT_AVAILABLE
    api.conforms(await request(app).post(`${base}/switch-entity`).send({ entityId: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64' })); // 401
    await request(app).post(`${base}/logout`).set(bearer);
    api.conforms(await request(app).post(`${base}/switch-entity`).set(bearer).send({ entityId: '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64' })); // 401 revoked session
  });

  it('exercised every documented operation of Modules 10 and 11', () => {
    expect(api.operationCount('10')).toBe(9);
    expect(api.operationCount('11')).toBe(3);
    api.assertAllExercised('10');
    api.assertAllExercised('11');
  });
});
