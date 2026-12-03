import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { param } from 'express-validator';
import { parseListQuery, sendPaginated, validate, type ListQuerySpec } from '../../../04-validation-api/public';
import { STUDENT_STATUSES } from '../../../19-students/public';
import { GROUP_STATUSES } from '../../../20-groups/public';
import type { SchoolGroupsSelectionInput, SchoolStudentsSelectionInput } from '../../application/dto/report-selectors';
import type { ReportSelectorService } from '../../application/services/report-selector-service';
import { reportRequesterOf } from './session-required';

export type ReportSelectorHandlerService = Pick<ReportSelectorService, 'listSchoolGroups' | 'listSchoolStudents'>;

export interface ReportSelectorRouterDeps {
  readonly getSelectors: () => ReportSelectorHandlerService;
  /** Authenticates the access token (Module 10 `requireAuthentication`). Blocks accounts that still must change their initial password. */
  readonly requireAuthentication: RequestHandler;
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const handle =
  (fn: AsyncHandler): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

/** The groups of a school: by name by default; ACTIVE and ARCHIVED unless `filter[status]` narrows it; search on the group name. */
export const SCHOOL_GROUPS_SELECTION_SPEC: ListQuerySpec = {
  sortable: { name: 'name', createdAt: 'createdAt' },
  defaultSort: [{ key: 'name', direction: 'asc' }],
  filters: { status: { type: 'enum', values: GROUP_STATUSES, multiple: true } },
  search: { maxLength: 100 },
};

/** The students of a school: by name by default; EVERY status unless `filter[status]` narrows it; `filter[groupId]` = the students currently in that group; search on the full name. */
export const SCHOOL_STUDENTS_SELECTION_SPEC: ListQuerySpec = {
  sortable: { fullName: 'fullName', joinDate: 'joinDate', createdAt: 'createdAt' },
  defaultSort: [{ key: 'fullName', direction: 'asc' }],
  filters: { status: { type: 'enum', values: STUDENT_STATUSES, multiple: true }, groupId: { type: 'uuid' } },
  search: { maxLength: 100 },
};

const statusesOf = (value: unknown): readonly string[] | undefined => (Array.isArray(value) ? (value as readonly string[]) : typeof value === 'string' ? [value] : undefined);

function groupsInput(req: Request): SchoolGroupsSelectionInput {
  const query = parseListQuery(req.query as Record<string, unknown>, SCHOOL_GROUPS_SELECTION_SPEC);
  const sort = query.sort[0] ?? { key: 'name', direction: 'asc' };
  const status = statusesOf(query.filters.status);
  return { sort: sort.key as SchoolGroupsSelectionInput['sort'], direction: sort.direction, ...(status ? { status } : {}), ...(query.search !== undefined ? { search: query.search } : {}), page: query.page };
}

function studentsInput(req: Request): SchoolStudentsSelectionInput {
  const query = parseListQuery(req.query as Record<string, unknown>, SCHOOL_STUDENTS_SELECTION_SPEC);
  const sort = query.sort[0] ?? { key: 'fullName', direction: 'asc' };
  const status = statusesOf(query.filters.status);
  const groupId = query.filters.groupId;
  return {
    sort: sort.key as SchoolStudentsSelectionInput['sort'],
    direction: sort.direction,
    ...(status ? { status } : {}),
    ...(query.search !== undefined ? { search: query.search } : {}),
    ...(typeof groupId === 'string' ? { groupId } : {}),
    page: query.page,
  };
}

/**
 * /reports/schools (Module 38 report SELECTORS: lists to choose a report target from; they are not reports and compute nothing). Endpoints (all under /api/v1), every one a read:
 *   GET /reports/schools/:schoolId/groups     the groups of ONE school of the session's ACTIVE organization (paginated, `filter[status]`, `search`, `sort`)
 *   GET /reports/schools/:schoolId/students   the students of ONE school of the session's ACTIVE organization (paginated, `filter[status]`, `filter[groupId]`, `search`, `sort`)
 * ORGANIZATION_MANAGER only. The requester (user, ACTIVE role and ACTIVE ENTITY) comes from the verified session, never from the request; the school id in the path is a resource identifier
 * that the service proves inside the active organization before anything is read. Authorization is Module 37's reporting scope (no Module 12 permission), like every report.
 */
export function createReportSelectorRouter(deps: ReportSelectorRouterDeps): Router {
  const router = Router();
  const auth = deps.requireAuthentication;
  const schoolIdParam = param('schoolId').isUUID().withMessage('INVALID_VALUE');

  router.get(
    '/:schoolId/groups',
    auth,
    validate(schoolIdParam),
    handle(async (req, res) => sendPaginated(res, await deps.getSelectors().listSchoolGroups(reportRequesterOf(req), req.params.schoolId as string, groupsInput(req)))),
  );
  router.get(
    '/:schoolId/students',
    auth,
    validate(schoolIdParam),
    handle(async (req, res) => sendPaginated(res, await deps.getSelectors().listSchoolStudents(reportRequesterOf(req), req.params.schoolId as string, studentsInput(req)))),
  );
  return router;
}
