import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { body, param, type ValidationChain } from 'express-validator';
import { parseListQuery, sendCreated, sendPaginated, sendSuccess, validate, type ListQuerySpec } from '../../../04-validation-api/public';
import type { RequirePermission } from '../../../12-authorization-engine/public';
import { ORGANIZATION_TARGET_TYPE, OrganizationPermissions } from '../../../13-organization-core/public';
import { SchoolPermissions } from '../../application/services/school-authorization';
import { createOrganizationHandlers, type OrganizationHandlerService } from './organization-handlers';
import { createRegionManagerHandlers, type RegionManagerHandlerService } from './region-manager-handlers';
import { createOrganizationUserHandlers, type OrganizationUserHandlerService } from './organization-user-handlers';
import type { OrganizationStatisticsService } from '../../application/services/organization-statistics-service';
import { actingContextOf, sessionAuthRequired } from './session-required';

export interface OrganizationRouterDeps {
  readonly getService: () => OrganizationHandlerService;
  readonly requireAuthentication: RequestHandler;
  /** Authorization Engine route guard (Module 12). */
  readonly requirePermission: RequirePermission;
  /** Abuse limit applied to the PUBLIC registration endpoint. */
  readonly publicSubmissionLimit: RequestHandler;
  /** Region Manager assignments (Module 16). When given, `/organizations/:id/region-managers` is mounted. */
  readonly getRegionManagers?: () => RegionManagerHandlerService;
  /** The users linked to an organization (Module 16). When given, `GET /organizations/:id/users` is mounted. */
  readonly getOrganizationUsers?: () => OrganizationUserHandlerService;
  /** The dashboard counts of an organization (Module 16, counts of Modules 19 and 20 through ports). When given, `GET /organizations/:id/statistics` is mounted. */
  readonly getStatistics?: () => OrganizationStatisticsHandlerService;
}

export type OrganizationStatisticsHandlerService = Pick<OrganizationStatisticsService, 'statisticsOf' | 'dashboardOf'>;

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

const text = (field: string, max: number): ValidationChain =>
  body(field).isString().withMessage('INVALID_VALUE').bail().trim().notEmpty().withMessage('REQUIRED_FIELD').isLength({ max }).withMessage('INVALID_VALUE');
const requiredId = (field: string): ValidationChain => body(field).isString().withMessage('INVALID_VALUE').bail().isUUID().withMessage('INVALID_VALUE');
const optionalText = (field: string): ValidationChain =>
  body(field).optional({ values: 'null' }).isString().withMessage('INVALID_VALUE').bail().isLength({ max: 1000 }).withMessage('INVALID_VALUE');

/** Optional at the HTTP edge (a logged-in applicant sends none); the IAM password policy (4-12 characters) is enforced by the service for a new account. */
const optionalPassword = (field: string, max: number): ValidationChain =>
  body(field).optional({ values: 'null' }).isString().withMessage('INVALID_VALUE').bail().custom((v: string) => Array.from(v).length <= max).withMessage('INVALID_VALUE');

/** The users of an organization, for choosing who to appoint as a manager: search by name or phone. NOT paginated: every matching user is returned (sorted by name). */
export const ORGANIZATION_USERS_SPEC: ListQuerySpec = { sortable: { name: 'name' }, defaultSort: [{ key: 'name', direction: 'asc' }], filters: {}, search: { maxLength: 100 } };

export const ORGANIZATION_LIST_SPEC: ListQuerySpec = { sortable: { name: 'name' }, defaultSort: [{ key: 'name', direction: 'asc' }], filters: {} };

/**
 * /organizations. Endpoints (all under /api/v1):
 *   POST /organizations        PUBLIC (login optional)  register an organization: name, administrative unit (its country follows), locality + applicant -> 201
 *   GET  /organizations        organizations.organization.list  the organization the session acts in (its active entity), if the caller manages it (paginated)
 *   GET  /organizations/lookup PUBLIC (no login)       the organizations a school submission may be sent to: only { id, name } (paginated, by name)
 *   GET  /organizations/:id/users  schools.organization.list-users  the users linked to the organization, to pick a School/Region Manager (search by name or phone; NOT paginated)
 *   GET  /organizations/:id/statistics  organizations.organization.read  dashboard counts of the session's ACTIVE organization (0.71.0)
 *   GET  /organizations/:id/dashboard   organizations.organization.read  school counts per status + pending requests of the session's ACTIVE organization (0.72.0)
 *   GET  /organizations/:id    organizations.organization.read  one organization, only for ITS manager (management scope, otherwise 403)
 * The address is the administrative unit (Module 41, required; the country follows the unit) plus the FREE-TEXT `villageName`.
 * The applicant becomes the ORGANIZATION_MANAGER of THIS organization only (never MAIN_ADMIN). Authorization is enforced by the shared
 * Authorization Engine; the registration endpoint is public by design (rate limited).
 */
export function createOrganizationRouter(deps: OrganizationRouterDeps): Router {
  const router = Router();
  const h = createOrganizationHandlers(deps.getService);
  const auth = deps.requireAuthentication;
  const optionalAuthentication: RequestHandler = (req, res, next) => {
    if (req.header('authorization')) auth(req, res, next);
    else next();
  };

  router.post(
    '/',
    deps.publicSubmissionLimit,
    optionalAuthentication,
    validate(
      text('applicant.name', 200),
      text('applicant.phone', 40),
      optionalPassword('applicant.password', 12),
      text('organization.name', 200),
      requiredId('organization.administrativeUnitId'),
      optionalText('organization.villageName'),
    ),
    handle(async (req, res) => sendCreated(res, await h.register(req.body, req.auth?.userId))),
  );

  router.get(
    '/',
    auth,
    deps.requirePermission(OrganizationPermissions.LIST),
    handle(async (req, res) => {
      const query = parseListQuery(req.query as Record<string, unknown>, ORGANIZATION_LIST_SPEC);
      // The session's role and ENTITY narrow the list to the organization the session acts in (never every organization the account administers).
      sendPaginated(res, await h.list(sessionAuthRequired(req), query.page, actingContextOf(req)));
    }),
  );

  // PUBLIC, read-only registration lookup. Declared BEFORE '/:id' so that "lookup" is never read as an id. No authentication, no permission:
  // only { id, name } of organizations that may receive school submissions leaves (never the full organization of GET /organizations).
  router.get(
    '/lookup',
    handle(async (req, res) => {
      const query = parseListQuery(req.query as Record<string, unknown>, ORGANIZATION_LIST_SPEC);
      sendPaginated(res, await h.lookup(query.page));
    }),
  );

  router.get(
    '/:id',
    auth,
    validate(param('id').isUUID().withMessage('INVALID_VALUE')),
    // The target is checked against the server-side manager link; the id from the URL is never trusted by itself.
    deps.requirePermission(OrganizationPermissions.READ, { target: (req) => ({ type: ORGANIZATION_TARGET_TYPE, id: req.params.id as string }) }),
    handle(async (req, res) => sendSuccess(res, await h.get(req.params.id as string))),
  );

  if (deps.getStatistics) {
    const getStatistics = deps.getStatistics;
    router.get(
      '/:id/statistics',
      auth,
      validate(param('id').isUUID().withMessage('INVALID_VALUE')),
      // The Organization Manager of THIS organization, acting in it (the resolver compares the session's active entity with the path); the service checks it again.
      deps.requirePermission(OrganizationPermissions.READ, { target: (req) => ({ type: ORGANIZATION_TARGET_TYPE, id: req.params.id as string }) }),
      handle(async (req, res) => sendSuccess(res, await getStatistics().statisticsOf(req.params.id as string, actingContextOf(req)))),
    );
    router.get(
      '/:id/dashboard',
      auth,
      validate(param('id').isUUID().withMessage('INVALID_VALUE')),
      deps.requirePermission(OrganizationPermissions.READ, { target: (req) => ({ type: ORGANIZATION_TARGET_TYPE, id: req.params.id as string }) }),
      handle(async (req, res) => sendSuccess(res, await getStatistics().dashboardOf(req.params.id as string, actingContextOf(req)))),
    );
  }

  if (deps.getRegionManagers) {
    const regions = createRegionManagerHandlers(deps.getRegionManagers);
    const orgId = param('id').isUUID().withMessage('INVALID_VALUE');
    // ONLY the Organization Manager of THIS organization, acting in it, may manage its Region Manager assignments (Module 13 resolves the ORGANIZATION target from
    // the server-side manager link AND the session's active organization). The organization id of the URL is the only organization the call can affect.
    const onOrganization = { target: (req: Request) => ({ type: ORGANIZATION_TARGET_TYPE, id: req.params.id as string }) };

    router.post(
      '/:id/region-managers',
      auth,
      validate(orgId, requiredId('userId'), requiredId('administrativeUnitId')),
      deps.requirePermission(SchoolPermissions.REGION_ASSIGN, onOrganization),
      handle(async (req, res) => sendCreated(res, await regions.assign(sessionAuthRequired(req), req.params.id as string, req.body))),
    );
    router.get(
      '/:id/region-managers',
      auth,
      validate(orgId),
      deps.requirePermission(SchoolPermissions.REGION_LIST, onOrganization),
      handle(async (req, res) => {
        const query = parseListQuery(req.query as Record<string, unknown>, ORGANIZATION_LIST_SPEC);
        sendPaginated(res, await regions.list(req.params.id as string, query.page));
      }),
    );
    router.get(
      '/:id/region-managers/history',
      auth,
      validate(orgId),
      deps.requirePermission(SchoolPermissions.REGION_LIST, onOrganization),
      handle(async (req, res) => sendSuccess(res, await regions.history(req.params.id as string))),
    );
    router.delete(
      '/:id/region-managers/:assignmentId',
      auth,
      validate(orgId, param('assignmentId').isUUID().withMessage('INVALID_VALUE')),
      deps.requirePermission(SchoolPermissions.REGION_REVOKE, onOrganization),
      handle(async (req, res) => sendSuccess(res, await regions.revoke(sessionAuthRequired(req), req.params.id as string, req.params.assignmentId as string))),
    );
  }

  if (deps.getOrganizationUsers) {
    const users = createOrganizationUserHandlers(deps.getOrganizationUsers);
    // Same guard as the Region Manager endpoints: ONLY the Organization Manager of THIS organization, acting in it.
    const onUsersOrganization = { target: (req: Request) => ({ type: ORGANIZATION_TARGET_TYPE, id: req.params.id as string }) };
    router.get(
      '/:id/users',
      auth,
      validate(param('id').isUUID().withMessage('INVALID_VALUE')),
      deps.requirePermission(SchoolPermissions.ORGANIZATION_USERS_LIST, onUsersOrganization),
      handle(async (req, res) => {
        // NOT paginated: `page` / `pageSize` are not part of the contract and are ignored if a client still sends them.
        const rest: Record<string, unknown> = { ...(req.query as Record<string, unknown>) };
        delete rest.page;
        delete rest.pageSize;
        sendSuccess(res, await users.list(req.params.id as string, parseListQuery(rest, ORGANIZATION_USERS_SPEC).search));
      }),
    );
  }

  return router;
}
