import { buildPageResult, type Clock, type PageRequest, type PageResult } from '../../../00-shared-kernel/public';
import { reportError, type ReportRequester } from '../../../37-reports-core/public';
import type { ParentListReport, ParentListReportRequest, ParentListReportRow } from '../dto/parent-list-report';
import type { ParentReportSources } from '../ports/parent-report-sources';
import type { StudentReportScopes } from './student-report-builder';

export interface ParentListReportBuilderDeps {
  readonly scopes: StudentReportScopes;
  readonly sources: ParentReportSources;
  readonly clock: Clock;
}

/**
 * The roles that may list Parents: the Organization Manager and the Region Manager (0.74.0) and, since 0.75.0 (owner request 2026-11-30), the School Manager for the session's
 * ACTIVE school only. Never a Teacher, a Collector or a Parent.
 */
const PARENT_LIST_ROLES: readonly string[] = ['ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER'];

/**
 * The Parent LIST report (0.74.0). The chain is the one every report uses, and nothing is read before it succeeds:
 *   1. Module 37's `authorize(requester, 'PARENT')`: the SAME scope as the PARENT report (no new report type or permission), from the session's ACTIVE entity
 *      (Organization Manager: the active organization; Region Manager: the active assignment's schools; School Manager: the active school), narrowed by `administrativeUnitId`
 *      when sent (Organization and Region Managers only; Module 37 refuses the filter for anyone else);
 *   2. only ORGANIZATION_MANAGER, REGION_MANAGER and SCHOOL_MANAGER (anyone else: REPORT_NOT_ALLOWED);
 *   3. the scope's schools; `schoolId` must be one of them (otherwise REPORT_SCOPE_FORBIDDEN) and then narrows to it;
 *   4. the Parents with an ACTIVE link to any of those schools, ONE row per Parent, counted and paged by the database (Module 17);
 *   5. per row, only the links and children INSIDE those schools (a Parent's links or children elsewhere are never exposed).
 * A Parent becomes linked to a school when they are registered or reused there and cannot be unlinked while they still have a child in it, so the active link is the relationship.
 * `page` undefined: every Parent (the files).
 */
export async function buildParentListReport(
  deps: ParentListReportBuilderDeps,
  requester: ReportRequester,
  request: ParentListReportRequest,
  page?: PageRequest,
): Promise<{ report: ParentListReport; meta: Omit<PageResult<unknown>, 'items'> }> {
  const { sources } = deps;
  const scope = await deps.scopes.authorize(requester, 'PARENT');
  if (!PARENT_LIST_ROLES.includes(requester.activeRole)) throw reportError('REPORT_NOT_ALLOWED');
  if (!sources.parentsLinkedToSchools || !sources.childrenOfParents || !sources.schoolNames) throw new Error('PARENT_LIST_REPORT_SOURCES_NOT_CONFIGURED');

  let schoolIds: string[];
  if (scope.kind === 'ORGANIZATIONS') schoolIds = await sources.schoolIdsOfOrganizations(scope.organizationIds);
  else if (scope.kind === 'SCHOOLS') schoolIds = [...scope.schoolIds];
  else throw reportError('REPORT_NOT_ALLOWED');
  if (request.schoolId !== undefined) {
    if (!schoolIds.includes(request.schoolId)) throw reportError('REPORT_SCOPE_FORBIDDEN');
    schoolIds = [request.schoolId];
  }

  // The rows: one page (JSON) or every page (files), each page ONE database read for the Parents and ONE for their children.
  const rows: ParentListReportRow[] = [];
  let total = 0;
  const paging = page ?? { page: 1, pageSize: 100 };
  for (let current = paging.page; ; current += 1) {
    const parents = schoolIds.length === 0 ? { items: [], total: 0 } : await sources.parentsLinkedToSchools({ schoolIds, page: { page: current, pageSize: paging.pageSize } });
    total = parents.total;
    const children = parents.items.length === 0 ? [] : await sources.childrenOfParents({ parentIds: parents.items.map((p) => p.id), schoolIds });
    const names = await sources.schoolNames([...parents.items.flatMap((p) => p.schoolIds), ...children.map((c) => c.schoolId)]);
    for (const parent of parents.items) {
      const own = children.filter((c) => c.parentId === parent.id).sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
      rows.push({
        parentId: parent.id,
        name: parent.name,
        phone: parent.phone,
        schools: parent.schoolIds.map((schoolId) => ({ schoolId, schoolName: names.get(schoolId) ?? null })),
        children: own.map((c) => ({ studentId: c.id, name: c.fullName, schoolId: c.schoolId, schoolName: names.get(c.schoolId) ?? null })),
        childrenCount: own.length,
      });
    }
    if (page !== undefined || parents.items.length === 0 || rows.length >= total) break;
  }

  const pageResult = buildPageResult(rows, total, page ?? { page: 1, pageSize: Math.max(total, 1) });
  return {
    report: { type: 'PARENT_LIST', generatedAt: deps.clock.now().toISOString(), rows, totals: { parents: total } },
    meta: { page: pageResult.page, pageSize: pageResult.pageSize, total: pageResult.total, totalPages: pageResult.totalPages },
  };
}
