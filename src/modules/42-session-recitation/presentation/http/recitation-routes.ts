import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { body, param } from 'express-validator';
import { AppError } from '../../../00-shared-kernel/public';
import { sendCreated, sendSuccess, validate } from '../../../04-validation-api/public';
import type { RequirePermission } from '../../../12-authorization-engine/public';
import { GROUP_TARGET_TYPE } from '../../../20-groups/public';
import { MemorizationPermissions } from '../../../27-memorization/public';
import { RevisionPermissions } from '../../../28-revision/public';
import { createRecitationHandlers, type RecitationHandlerService } from './recitation-handlers';

export interface RecitationRouterDeps {
  readonly getService: () => RecitationHandlerService;
  /** Authenticates the access token (Module 10 `requireAuthentication`). */
  readonly requireAuthentication: RequestHandler;
  /** Authorization Engine route guard (Module 12). */
  readonly requirePermission: RequirePermission;
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const handle =
  (fn: AsyncHandler): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

const callerUserId = (req: Request): string => {
  if (!req.auth) throw new AppError('AUTHENTICATION_REQUIRED', 'UNAUTHENTICATED');
  return req.auth.userId;
};

/**
 * Session Recitation (Module 42, 0.85.0), mounted under /recitation (all under /api/v1). ONE endpoint per Teacher task for memorization AND revision; every route passes
 * BOTH former permissions (the Authorization Engine with the MANAGEMENT/GROUP scope resolver of Module 20), then Modules 27 and 28 apply their own checks unchanged:
 *   GET  /recitation/sessions/:id               memorization.session.read + revision.session.read             SCHOOL_MANAGER | the session's TEACHER
 *   POST /recitation/sessions/:id/assignments   memorization.assignment.manage + revision.assignment.manage   the session's TEACHER, while the session is IN_PROGRESS
 *   POST /recitation/sessions/:id/records       memorization.record.record + revision.record.record           the session's TEACHER, through Smart Guard (one GPS reading)
 *   POST /recitation/sessions/:id/memorization-repeats     memorization.assignment.manage the session's TEACHER, while IN_PROGRESS: memorization «إعادة» (0.94.0)
 *   POST /recitation/sessions/:id/revision-repeats         revision.assignment.manage   the session's TEACHER, while IN_PROGRESS: mark a revision repeat (0.93.0)
 *   POST /recitation/sessions/:id/revision-repeats/cancel  revision.assignment.manage   the session's TEACHER, while IN_PROGRESS: withdraw it (0.93.0)
 * (The two repeat routes are revision-only, so they pass the revision permission only; Module 28 applies its own rules.)
 * Both POST routes save everything of the request or nothing. They replace the six former `/memorization|revision/sessions/:id[/assignments|/records]` endpoints;
 * modifying / cancelling an assignment, correcting a record and the student reads stay on `/memorization` and `/revision`.
 */
export function createRecitationRouter(deps: RecitationRouterDeps): Router {
  const router = Router();
  const h = createRecitationHandlers(deps.getService);
  const auth = deps.requireAuthentication;
  const guard = deps.requirePermission;
  const onSessionGroup = { target: async (req: Request) => ({ type: GROUP_TARGET_TYPE, id: await h.groupIdOfSession(req.params.id as string) }) };
  const id = param('id').isUUID().withMessage('INVALID_VALUE');
  const list = (name: string) => body(name).optional({ values: 'null' }).isArray().withMessage('INVALID_VALUE');

  router.get('/sessions/:id', auth, validate(id), guard(MemorizationPermissions.READ_SESSION, onSessionGroup), guard(RevisionPermissions.READ_SESSION, onSessionGroup),
    handle(async (req, res) => sendSuccess(res, await h.getSession(req.params.id as string, callerUserId(req)))));
  router.post('/sessions/:id/assignments', auth, validate(id, list('memorization'), list('revision')),
    guard(MemorizationPermissions.MANAGE_ASSIGNMENT, onSessionGroup), guard(RevisionPermissions.MANAGE_ASSIGNMENT, onSessionGroup),
    handle(async (req, res) => sendCreated(res, await h.defineAssignments(req.params.id as string, callerUserId(req), req.body))));
  router.post('/sessions/:id/records', auth, validate(id, list('memorization'), list('revision')),
    guard(MemorizationPermissions.RECORD, onSessionGroup), guard(RevisionPermissions.RECORD, onSessionGroup),
    handle(async (req, res) => sendSuccess(res, await h.recordSession(req.params.id as string, callerUserId(req), req.body))));
  // 0.94.0: the memorization «إعادة» (the body's `studentIds` is validated by Module 27).
  router.post('/sessions/:id/memorization-repeats', auth, validate(id), guard(MemorizationPermissions.MANAGE_ASSIGNMENT, onSessionGroup),
    handle(async (req, res) => sendSuccess(res, await h.repeatMemorization(req.params.id as string, callerUserId(req), req.body))));
  // 0.93.0: the revision REPEAT marks (the body's `studentIds` is validated by Module 28: its own error codes).
  router.post('/sessions/:id/revision-repeats', auth, validate(id), guard(RevisionPermissions.MANAGE_ASSIGNMENT, onSessionGroup),
    handle(async (req, res) => sendSuccess(res, await h.markRevisionRepeat(req.params.id as string, callerUserId(req), req.body))));
  router.post('/sessions/:id/revision-repeats/cancel', auth, validate(id), guard(RevisionPermissions.MANAGE_ASSIGNMENT, onSessionGroup),
    handle(async (req, res) => sendSuccess(res, await h.unmarkRevisionRepeat(req.params.id as string, callerUserId(req), req.body))));
  return router;
}
