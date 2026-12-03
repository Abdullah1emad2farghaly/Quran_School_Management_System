import express from 'express';
import request from 'supertest';
import { registerAllErrorMessages } from '../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../src/app/middleware/request-context.middleware';
import { createAuthRouter, createRequireAuthentication } from '../../src/modules/10-sessions-jwt/public';
import { createParentRouter } from '../../src/modules/17-parents/public';
import { createStudentRouter } from '../../src/modules/19-students/public';
import { createGroupRouter } from '../../src/modules/20-groups/public';
import { InMemoryClassSessionRepository } from '../../src/modules/24-sessions/public';
import { createGroupsHarness } from './groups-harness';

export const GROUPS = '/api/v1/groups';
export const STUDENTS = '/api/v1/students';
export const PARENTS = '/api/v1/parents';
export const AUTH = '/api/v1/auth';

/** The real Group, Student, Parent and Auth routers over the in-memory Groups harness (real sessions, real Authorization Engine). */
export async function createGroupsApi() {
  registerAllErrorMessages();
  const t = await createGroupsHarness();
  const requireAuthentication = createRequireAuthentication(() => t.h.service);
  // 0.77.0: `sessionState` of the group read endpoints, answered (like `src/config/group-session-state.ts`) by Module 24's read over its in-memory repository (rows seeded by tests).
  const classSessionRepo = new InMemoryClassSessionRepository();
  const getSessionState = () => ({ listGroupIdsWithOpenSession: (ids: readonly string[]) => classSessionRepo.listGroupIdsWithOpenSession(ids) });
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.use(GROUPS, createGroupRouter({ getService: () => t.groups, requireAuthentication, requirePermission: t.requirePermission, getSessionState }));
  // 0.78.0: wired like `src/config/student-group-lookup.ts` and `src/config/parent-children-counter.ts` (real Modules 19 and 20 of this harness).
  const getGroupLookup = () => ({ listCurrentGroupsOfStudents: async (ids: readonly string[], schoolId: string) => [...(await t.groups.listCurrentGroupsOfStudents(ids, schoolId)).values()] });
  const getChildrenCounter = () => ({ countChildrenInSchool: (parentIds: readonly string[], schoolId: string) => t.students.countStudentsOfParentsInSchool(parentIds, schoolId) });
  app.use(STUDENTS, createStudentRouter({ getService: () => t.students, requireAuthentication, requirePermission: t.requirePermission, getGroupLookup }));
  app.use(PARENTS, createParentRouter({ getService: () => t.parents, requireAuthentication, requirePermission: t.requirePermission, getChildrenCounter }));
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
  /** Logs in an account registered with the initial password (last four phone digits) after completing the mandatory password change (Parent or Teacher). */
  const loginInitial = async (phone: string) => {
    const first = await request(app).post(`${AUTH}/login`).send({ phone, password: phone.slice(-4) });
    const auth = { Authorization: `Bearer ${first.body.data.accessToken}` };
    await request(app).post(`${AUTH}/change-password`).set(auth).send({ currentPassword: phone.slice(-4), newPassword: 'my-pass-1' });
    return login({ phone, password: 'my-pass-1' });
  };
  return { app, t, login, loginInitial, loginParent: loginInitial, classSessionRepo };
}
