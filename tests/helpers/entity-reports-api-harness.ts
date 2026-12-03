import express from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../src/app/middleware/request-context.middleware';
import { createAuthRouter } from '../../src/modules/10-sessions-jwt/public';
import { createReportRouter } from '../../src/modules/38-report-modules/public';
import { createEntitySessions } from './entity-sessions';
import { createReportsApi } from './reports-api-harness';

export const REPORTS = '/api/v1/reports';
const AUTH = '/api/v1/auth';

/**
 * The REAL report router and `ReportService` of `createReportsApi` (all nine reports, JSON, CSV and XLSX, over the in-memory Modules 16-34), served with sessions WITH ACTIVE ENTITIES
 * (`createEntitySessions`), as in production: the requester's active entity comes from the verified session and Module 37 narrows the scope to it on every request.
 */
export async function createEntityReportsApi() {
  const r = await createReportsApi();
  const { t } = r;
  const { sessions, requireAuthentication, requireAuthenticationAllowingPasswordChange } = createEntitySessions(t);
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.use(REPORTS, createReportRouter({ getReports: () => r.reports, requireAuthentication }));
  app.use(AUTH, createAuthRouter({ getService: () => sessions, requireAuthentication, requireAuthenticationAllowingPasswordChange }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  const login = async (u: { phone: string; password: string }) => {
    const res = await request(app).post(`${AUTH}/login`).send({ phone: u.phone, password: u.password });
    if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.body)}`);
    return { Authorization: `Bearer ${res.body.data.accessToken}` };
  };
  const switchEntity = async (auth: Record<string, string>, entityId: string) => {
    const res = await request(app).post(`${AUTH}/switch-entity`).set(auth).send({ entityId });
    if (res.status !== 200) throw new Error(`switch-entity failed: ${JSON.stringify(res.body)}`);
  };
  return { ...r, app, sessions, login, switchEntity };
}
