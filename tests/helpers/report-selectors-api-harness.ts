import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { registerAllErrorMessages } from '../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../src/app/middleware/request-context.middleware';
import { createAuthRouter } from '../../src/modules/10-sessions-jwt/public';
import { FixedClock } from '../../src/modules/00-shared-kernel/public';
import { OrganizationStatisticsService, SchoolDashboardService, createOrganizationRouter, createSchoolRouter } from '../../src/modules/16-schools/public';
import { InMemoryClassSessionRepository } from '../../src/modules/24-sessions/public';
import { InMemoryAttendanceRepository } from '../../src/modules/26-attendance/public';
import { createTeacherRouter } from '../../src/modules/18-teachers/public';
import { ReportScopeResolver } from '../../src/modules/37-reports-core/public';
import { PublicReportSelectorSources, ReportSelectorService, createReportSelectorRouter } from '../../src/modules/38-report-modules/public';
import { createEntitySessions } from './entity-sessions';
import { createGroupsHarness } from './groups-harness';

export const SELECTORS = '/api/v1/reports/schools';
export const ORGANIZATIONS = '/api/v1/organizations';
export const SCHOOLS = '/api/v1/schools';
export const AUTH = '/api/v1/auth';
export const TEACHERS = '/api/v1/teachers';

/**
 * The report-selector, organization (with statistics and Region Managers), school and auth routers over the in-memory Groups harness (real Modules 08-10, 12, 13, 16, 17, 18, 19 and 20
 * services), with sessions WITH ACTIVE ENTITIES and an entity-bound Authorization Engine (`createEntitySessions`). Login, refresh and `POST /auth/switch-entity` are the real ones, so every
 * request re-validates the entity.
 */
export async function createReportSelectorsApi() {
  registerAllErrorMessages();
  const t = await createGroupsHarness();

  const { sessions, engine, requirePermission, requireAuthentication, requireAuthenticationAllowingPasswordChange } = createEntitySessions(t);

  const scopes = new ReportScopeResolver({
    organizationIdsOfAdmin: (userId) => t.organizations.listAdministeredOrganizationIds(userId),
    schoolIdsOfManager: (userId) => t.service.listManagedSchoolIds(userId),
    schoolIdsOfCollector: async () => [],
    groupIdsOfTeacher: (userId) => t.groups.listCurrentGroupIdsOfTeacherUser(userId),
    studentIdsOfParent: async () => [],
    // The Teacher's current groups INSIDE the selected school (as `PublicReportScopeSources` does in production; 0.71.1 the only Teacher scope source).
    groupIdsOfTeacherInSchool: async (userId, schoolId) => {
      const inSchool: string[] = [];
      for (const groupId of await t.groups.listCurrentGroupIdsOfTeacherUser(userId)) if ((await t.groups.findScopeById(groupId))?.schoolId === schoolId) inSchool.push(groupId);
      return inSchool;
    },
    schoolIdsOfRegionAssignment: async () => [],
  });
  const selectors = new ReportSelectorService({ scopes, sources: new PublicReportSelectorSources({ schools: t.service, groups: t.groups, students: t.students }) });
  // Wired like `src/config/organization-statistics.ts`.
  const statistics = new OrganizationStatisticsService({
    schools: t.service,
    counters: {
      countActiveGroups: (organizationId, schoolIds) => t.groups.countActiveGroupsOfSchools(organizationId, schoolIds),
      countActiveStudents: (organizationId, schoolIds) => t.students.countActiveStudentsOfSchools(organizationId, schoolIds),
    },
  });

  // 0.76.0: the School Manager dashboard, wired like `src/config/school-dashboard.ts` over the real Modules 16, 18, 19 and 20 of this harness; sessions (Module 24) and attendance
  // (Module 26) come from their own in-memory repositories (rows seeded by the test), and the dashboard has its own frozen clock.
  const dashboardClock = new FixedClock(new Date('2026-10-14T13:30:00Z'));
  const classSessionRepo = new InMemoryClassSessionRepository();
  const attendanceRepo = new InMemoryAttendanceRepository();
  const dashboard = new SchoolDashboardService({
    schools: t.service,
    clock: dashboardClock,
    sources: {
      countActiveStudents: (organizationId, schoolId) => t.students.countActiveStudentsOfSchools(organizationId, [schoolId]),
      countActiveGroups: (organizationId, schoolId) => t.groups.countActiveGroupsOfSchools(organizationId, [schoolId]),
      countActiveTeachers: (schoolId) => t.teachers.countTeachersOfSchool(schoolId),
      countGroupsWithSessionInProgress: (schoolId) => classSessionRepo.countGroupsWithSessionInProgressOfSchool(schoolId),
      listStartedSessions: (schoolId, date, now) => classSessionRepo.listStartedOfSchoolOnDate(schoolId, date, now),
      listAttendanceRecords: (sessionIds) => attendanceRepo.listStatusesOfSessions(sessionIds),
      listStudentsInGroupsAt: (points) => t.groups.listStudentsAssignedAt(points),
      listActiveStudentIds: (schoolId, ids) => t.students.listActiveStudentIdsInSchool(schoolId, ids),
    },
  });

  const pass: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.use(SELECTORS, createReportSelectorRouter({ getSelectors: () => selectors, requireAuthentication }));
  app.use(
    ORGANIZATIONS,
    createOrganizationRouter({ getService: () => t.registration, requireAuthentication, requirePermission, publicSubmissionLimit: pass, getStatistics: () => statistics, getRegionManagers: () => t.regions }),
  );
  app.use(SCHOOLS, createSchoolRouter({ getService: () => t.service, requireAuthentication, requirePermission, publicSubmissionLimit: pass, getDashboard: () => dashboard }));
  // 0.72.0: the Teacher router (for `GET /teachers/organizations/:organizationId`).
  app.use(TEACHERS, createTeacherRouter({ getService: () => t.teachers, requireAuthentication, requirePermission }));
  app.use(
    AUTH,
    createAuthRouter({
      getService: () => sessions,
      requireAuthentication,
      requireAuthenticationAllowingPasswordChange,
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  /** Logs in and returns the Authorization header (the entity is auto-selected only when the account has exactly one). */
  const login = async (u: { phone: string; password: string }) => {
    const res = await request(app).post(`${AUTH}/login`).send({ phone: u.phone, password: u.password });
    if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.body)}`);
    return { Authorization: `Bearer ${res.body.data.accessToken}` };
  };
  /** Selects the entity the session acts in (the real `POST /auth/switch-entity`). */
  const switchEntity = async (auth: Record<string, string>, entityId: string) => {
    const res = await request(app).post(`${AUTH}/switch-entity`).set(auth).send({ entityId });
    if (res.status !== 200) throw new Error(`switch-entity failed: ${JSON.stringify(res.body)}`);
    return res;
  };

  /**
   * A second organization WITH its own manager and ACTIVE school (the harness organization `t.org` already has an administrator). Returns the organization, its school and that school's manager.
   */
  const organizationWithSchool = async (organizationName: string, schoolName: string) => {
    const organization = await t.otherOrg(organizationName);
    const school = await t.newSchool(schoolName, organization.id);
    const manager = await t.newSchoolManager(school.id, organization.id);
    return { organization, school, manager };
  };
  /** An ORGANIZATION_MANAGER who administers EVERY given organization (several entities: no automatic selection). */
  const multiOrganizationManager = async (organizationIds: readonly string[]) => {
    const user = await t.newOrgAdmin(organizationIds[0]!);
    for (const id of organizationIds.slice(1)) await t.organizations.assignOrganizationAdmin({ organizationId: id, userId: user.id, assignedBy: null });
    return user;
  };

  return { app, t, sessions, engine, selectors, statistics, dashboard, dashboardClock, classSessionRepo, attendanceRepo, login, switchEntity, organizationWithSchool, multiOrganizationManager };
}
