import express from 'express';
import request from 'supertest';
import { registerAllErrorMessages } from '../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../src/app/middleware/request-context.middleware';
import { createAuthRouter, createRequireAuthentication } from '../../src/modules/10-sessions-jwt/public';
import { SessionRecitationService, createRecitationRouter } from '../../src/modules/42-session-recitation/public';
import { createEvaluationHarness } from './evaluation-harness';

export const RECITATION = '/api/v1/recitation';
export const AUTH = '/api/v1/auth';

/**
 * 0.85.0: the real Session Recitation (Module 42) and Auth routers over the in-memory Evaluation harness, which already wires the REAL Memorization (27) and Revision (28)
 * services on one shared session world (Authorization Engine, Smart Guard, Modules 16-28).
 */
export async function createRecitationApi() {
  registerAllErrorMessages();
  const t = await createEvaluationHarness();
  const requireAuthentication = createRequireAuthentication(() => t.h.service);
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  const recitation = new SessionRecitationService({ memorization: t.memorization, revision: t.revision, unitOfWork: t.unitOfWork });
  app.use(RECITATION, createRecitationRouter({ getService: () => recitation, requireAuthentication, requirePermission: t.requirePermission }));
  app.use(
    AUTH,
    createAuthRouter({
      getService: () => t.h.service,
      requireAuthentication,
      requireAuthenticationAllowingPasswordChange: createRequireAuthentication(() => t.h.service, { allowPasswordChangePending: true }),
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  const login = async (u: { phone: string; password: string }) => {
    const res = await request(app).post(`${AUTH}/login`).send({ phone: u.phone, password: u.password });
    if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.body)}`);
    return { Authorization: `Bearer ${res.body.data.accessToken}` };
  };
  /** An account registered with the initial password (last four phone digits), after the mandatory password change (Parent or Teacher). */
  const loginInitial = async (phone: string) => {
    const first = await request(app).post(`${AUTH}/login`).send({ phone, password: phone.slice(-4) });
    const auth = { Authorization: `Bearer ${first.body.data.accessToken}` };
    await request(app).post(`${AUTH}/change-password`).set(auth).send({ currentPassword: phone.slice(-4), newPassword: 'my-pass-1' });
    return login({ phone, password: 'my-pass-1' });
  };
  return { app, t, recitation, login, loginInitial };
}
