import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { body, param, type ValidationChain } from 'express-validator';
import { parseListQuery, sendCreated, sendPaginated, sendSuccess, validate, type ListQuerySpec } from '../../../04-validation-api/public';
import type { RequirePermission } from '../../../12-authorization-engine/public';
import { ORGANIZATION_TARGET_TYPE, OrganizationPermissions } from '../../../13-organization-core/public';
import { SCHOOL_TARGET_TYPE } from '../../../16-schools/public';
import { TEACHER_TARGET_TYPE, TeacherPermissions } from '../../application/services/teacher-authorization';
import { createTeacherHandlers, type TeacherViewer, type TeacherHandlerService } from './teacher-handlers';
import { sessionAuthRequired } from './session-required';
import type { AccountEditRequester } from '../../../17-parents/public';

export interface TeacherRouterDeps {
  readonly getService: () => TeacherHandlerService;
  /** Authenticates the access token (Module 10 `requireAuthentication`). Blocks accounts that still must change their initial password. */
  readonly requireAuthentication: RequestHandler;
  /** Authorization Engine route guard (Module 12): roles -> permissions -> scope. */
  readonly requirePermission: RequirePermission;
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const handle =
  (fn: AsyncHandler): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

const text = (field: string, max: number): ValidationChain =>
  body(field).isString().withMessage('INVALID_VALUE').bail().trim().notEmpty().withMessage('REQUIRED_FIELD').isLength({ max }).withMessage('INVALID_VALUE');
const requiredUuid = (field: string): ValidationChain => body(field).isString().withMessage('INVALID_VALUE').bail().isUUID().withMessage('INVALID_VALUE');
const optionalText = (field: string, max: number): ValidationChain =>
  body(field).optional({ values: 'null' }).isString().withMessage('INVALID_VALUE').bail().isLength({ max }).withMessage('INVALID_VALUE');

/** `GET /teachers/organizations/:organizationId` (0.72.0): newest first by default; `filter[schoolId]` narrows to Teachers with an ACTIVE link to that school of the organization. */
/** 0.86.0: the search, only when it has something in it. */
const searchOf = (search: string | undefined): { search?: string } => (search !== undefined && search.trim() !== '' ? { search } : {});

export const ORGANIZATION_TEACHER_LIST_SPEC: ListQuerySpec = {
  sortable: { createdAt: 'createdAt' },
  defaultSort: [{ key: 'createdAt', direction: 'desc' }],
  filters: { schoolId: { type: 'uuid' } },
  /** 0.86.0 (owner decision of 2026-12-14): by name (every word; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal) or by part of the phone (3+ digits). */
  search: { maxLength: 100 },
};

export const TEACHER_LIST_SPEC: ListQuerySpec = {
  sortable: { createdAt: 'createdAt' },
  defaultSort: [{ key: 'createdAt', direction: 'desc' }],
  filters: {},
  /** 0.86.0 (owner decision of 2026-12-14): by name (every word; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal) or by part of the phone (3+ digits). */
  search: { maxLength: 100 },
};

/**
 * /teachers. Endpoints (all under /api/v1). Authorization is enforced by the Authorization Engine (`requirePermission`):
 *   POST   /teachers                          teachers.teacher.create         SCHOOL_MANAGER of `schoolId`        register (or reuse) a Teacher and link it to the school
 *   GET    /teachers/me                       teachers.teacher.read-own       TEACHER                             the caller's own profile (no id accepted)
 *   GET    /teachers/schools/:schoolId        teachers.teacher.list           SCHOOL_MANAGER of the school        the Teachers linked to the school (paginated)
 *   GET    /teachers/organizations/:organizationId  organizations.organization.read  ORGANIZATION_MANAGER acting in THAT organization  every Teacher of the organization (paginated, 0.72.0)
 *   GET    /teachers/:id                      teachers.teacher.read           SCHOOL_MANAGER of a linked school   one Teacher
 *   PATCH  /teachers/:id                      teachers.teacher.update         SCHOOL_MANAGER of a linked school   correct the name / phone (0.81.0; account rules in the service)
 *   POST   /teachers/:id/reset-password       teachers.teacher.reset-password same                                issue a new temporary password (0.81.0; shown once)
 *   DELETE /teachers/:id/schools/:schoolId    teachers.school-link.remove     SCHOOL_MANAGER of that school       end the Teacher-to-School link (account and other links untouched)
 * There is deliberately no deactivate/delete of a Teacher (decision D-3 is open).
 * ORGANIZATION_MANAGER and MAIN_ADMIN have no Teacher permission; the Organization Manager reads the Teacher LIST of their active organization through the organization read permission (0.72.0). The actor always comes from the verified token.
 */
/** 0.78.1: the reading session's ACTIVE role and entity, from the verified token (never the request). */
const viewerOf = (req: Request): TeacherViewer => ({ role: req.auth?.activeRole ?? undefined, ...(req.auth && req.auth.activeEntityId !== undefined ? { activeEntityId: req.auth.activeEntityId } : {}) });

/** 0.81.0: the verified session that asks for an account change (never taken from the request). */
const requesterOf = (req: Request): AccountEditRequester => ({
  userId: sessionAuthRequired(req),
  role: req.auth?.activeRole ?? null,
  ...(req.auth && req.auth.activeEntityId !== undefined ? { activeEntityId: req.auth.activeEntityId } : {}),
});

export function createTeacherRouter(deps: TeacherRouterDeps): Router {
  const router = Router();
  const h = createTeacherHandlers(deps.getService);
  const auth = deps.requireAuthentication;
  const guard = deps.requirePermission;
  const onTeacher = { target: (req: Request) => ({ type: TEACHER_TARGET_TYPE, id: req.params.id as string }) };
  const onSchoolParam = { target: (req: Request) => ({ type: SCHOOL_TARGET_TYPE, id: req.params.schoolId as string }) };
  const teacherId = param('id').isUUID().withMessage('INVALID_VALUE');
  const schoolIdParam = param('schoolId').isUUID().withMessage('INVALID_VALUE');

  router.post(
    '/',
    auth,
    validate(requiredUuid('schoolId'), text('name', 200), text('phone', 40)),
    guard(TeacherPermissions.CREATE, { target: (req) => ({ type: SCHOOL_TARGET_TYPE, id: req.body.schoolId as string }) }),
    handle(async (req, res) => sendCreated(res, await h.createTeacher(sessionAuthRequired(req), req.body))),
  );

  // `/me` and `/schools/:schoolId` are declared BEFORE `/:id` so they are never read as a teacher id.
  router.get(
    '/me',
    auth,
    guard(TeacherPermissions.READ_OWN),
    handle(async (req, res) => sendSuccess(res, await h.getOwnProfile(sessionAuthRequired(req)))),
  );

  router.get(
    '/schools/:schoolId',
    auth,
    validate(schoolIdParam),
    guard(TeacherPermissions.LIST, onSchoolParam),
    handle(async (req, res) => {
      const query = parseListQuery(req.query as Record<string, unknown>, TEACHER_LIST_SPEC);
      sendPaginated(res, await h.listTeachersOfSchool({ schoolId: req.params.schoolId as string, sort: query.sort[0] ?? { key: 'createdAt', direction: 'desc' }, ...searchOf(query.search), page: query.page, viewer: viewerOf(req) }));
    }),
  );

  // 0.72.0: the Teachers of ONE organization, for its Organization Manager acting in it (the organization read permission: Module 13 checks the manager link AND the
  // session's active organization). The service checks again that the session acts as ORGANIZATION_MANAGER in exactly this organization: no entity, another organization
  // or another role is 403 ACCESS_DENIED before anything is read (the service makes that check).
  router.get(
    '/organizations/:organizationId',
    auth,
    validate(param('organizationId').isUUID().withMessage('INVALID_VALUE')),
    guard(OrganizationPermissions.READ, { target: (req: Request) => ({ type: ORGANIZATION_TARGET_TYPE, id: req.params.organizationId as string }) }),
    handle(async (req, res) => {
      const organizationId = req.params.organizationId as string;
      const query = parseListQuery(req.query as Record<string, unknown>, ORGANIZATION_TEACHER_LIST_SPEC);
      const schoolId = typeof query.filters.schoolId === 'string' ? query.filters.schoolId : undefined;
      sendPaginated(res, await h.listTeachersOfOrganization({ organizationId, actor: req.auth ? { role: req.auth.activeRole, activeEntityId: req.auth.activeEntityId ?? null } : undefined, ...(schoolId !== undefined ? { schoolId } : {}), sort: query.sort[0] ?? { key: 'createdAt', direction: 'desc' }, ...searchOf(query.search), page: query.page }));
    }),
  );

  router.get(
    '/:id',
    auth,
    validate(teacherId),
    guard(TeacherPermissions.READ, onTeacher),
    handle(async (req, res) => sendSuccess(res, await h.getTeacher(req.params.id as string, viewerOf(req)))),
  );

  router.patch(
    '/:id',
    auth,
    validate(teacherId, optionalText('name', 200), optionalText('phone', 40)),
    guard(TeacherPermissions.UPDATE, onTeacher),
    handle(async (req, res) => sendSuccess(res, await h.updateTeacher(req.params.id as string, req.body, requesterOf(req), viewerOf(req)))),
  );

  router.post(
    '/:id/reset-password',
    auth,
    validate(teacherId),
    guard(TeacherPermissions.RESET_PASSWORD, onTeacher),
    handle(async (req, res) => sendSuccess(res, await h.resetTeacherPassword(req.params.id as string, requesterOf(req), viewerOf(req)))),
  );

  router.delete(
    '/:id/schools/:schoolId',
    auth,
    validate(teacherId, schoolIdParam),
    guard(TeacherPermissions.REMOVE_SCHOOL_LINK, onSchoolParam),
    handle(async (req, res) => sendSuccess(res, await h.removeSchoolLink(req.params.id as string, req.params.schoolId as string, sessionAuthRequired(req)))),
  );

  return router;
}
