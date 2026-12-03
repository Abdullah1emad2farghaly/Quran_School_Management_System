import type { PageResult } from '../../../00-shared-kernel/public';
import { reportError, type ReportRequester, type ReportScopeResolver } from '../../../37-reports-core/public';
import type { SchoolGroupSelectionItem, SchoolGroupsSelectionInput, SchoolStudentSelectionItem, SchoolStudentsSelectionInput } from '../dto/report-selectors';
import type { ReportSelectorSources } from '../ports/report-selector-sources';

export interface ReportSelectorServiceDeps {
  /** Module 37's reporting scope (the same resolver every report uses), computed from the verified session on every call. */
  readonly scopes: Pick<ReportScopeResolver, 'resolve'>;
  readonly sources: ReportSelectorSources;
}

/** The only role the selectors serve (owner request of 2026-11-29); every other role, MAIN_ADMIN included, is refused. */
const SELECTOR_ROLE = 'ORGANIZATION_MANAGER';

/**
 * The report SELECTORS of Module 38: the groups and the students of ONE school, for an Organization Manager choosing what to run an existing report on. They compute nothing a report computes.
 *
 * Strict active-entity isolation (deny by default, server-side, on every call):
 *  1. the ACTIVE role must be ORGANIZATION_MANAGER (otherwise 403 REPORT_NOT_ALLOWED);
 *  2. the session must have an ACTIVE ENTITY (the organization it acts in, re-validated by Module 10 on every request). A missing (`null`) or absent (`undefined`) entity is refused with
 *     403 REPORT_NOT_ALLOWED; it never falls back to "every organization of the account";
 *  3. Module 37 must place that organization in the caller's reporting scope (the caller still administers it), otherwise 403 REPORT_NOT_ALLOWED;
 *  4. the requested school must exist AND belong to that organization: otherwise 403 REPORT_SCOPE_FORBIDDEN (the same answer for "another organization" and "no such school": existence is
 *     never revealed). A client-supplied id is only a resource identifier; it can never widen or change the scope;
 *  5. every list is then read with BOTH the school and the active organization in the query (filters, search, counts and pages included), so nothing of another entity can be counted or returned;
 *  6. a `groupId` filter must name a group of the SAME school (otherwise 403 REPORT_SCOPE_FORBIDDEN), and the students' current groups are read for that school only.
 */
export class ReportSelectorService {
  constructor(private readonly deps: ReportSelectorServiceDeps) {}

  async listSchoolGroups(requester: ReportRequester, schoolId: string, input: SchoolGroupsSelectionInput): Promise<PageResult<SchoolGroupSelectionItem>> {
    const { organizationId } = await this.schoolOfActiveOrganization(requester, schoolId);
    const page = await this.deps.sources.groupsOfSchool(schoolId, {
      organizationId,
      ...(input.status && input.status.length > 0 ? { status: input.status } : {}),
      ...(input.search !== undefined && input.search !== '' ? { search: input.search } : {}),
      sort: input.sort,
      direction: input.direction,
      page: input.page,
    });
    return {
      ...page,
      items: page.items.map((g) => ({ id: g.id, schoolId: g.schoolId, name: g.name, status: g.status, teacherId: g.teacher?.id ?? null, teacherName: g.teacher?.name ?? null, studentsCount: g.studentsCount })),
    };
  }

  async listSchoolStudents(requester: ReportRequester, schoolId: string, input: SchoolStudentsSelectionInput): Promise<PageResult<SchoolStudentSelectionItem>> {
    const { organizationId } = await this.schoolOfActiveOrganization(requester, schoolId);
    let ids: string[] | undefined;
    if (input.groupId !== undefined) {
      // The group filter is a request, never a grant: it must be a group of THIS school (and so of the active organization, proven above). Another school's group, another organization's
      // group and an unknown id all get the same 403.
      const group = await this.deps.sources.groupOf(input.groupId);
      if (!group || group.schoolId !== schoolId) throw reportError('REPORT_SCOPE_FORBIDDEN');
      ids = await this.deps.sources.currentStudentIdsOfGroup(group.id);
    }
    const page = await this.deps.sources.studentsOfSchool(schoolId, {
      organizationId,
      ...(input.status && input.status.length > 0 ? { status: input.status } : {}),
      ...(input.search !== undefined && input.search !== '' ? { search: input.search } : {}),
      ...(ids !== undefined ? { ids } : {}),
      sort: input.sort,
      direction: input.direction,
      page: input.page,
    });
    const groups = await this.deps.sources.currentGroupsOfStudents(
      page.items.map((s) => s.id),
      schoolId,
    );
    return {
      ...page,
      items: page.items.map((s) => {
        const current = groups.get(s.id);
        return { id: s.id, schoolId: s.schoolId, fullName: s.fullName, status: s.status, joinDate: s.joinDate, currentGroupId: current?.groupId ?? null, currentGroupName: current?.groupName ?? null };
      }),
    };
  }

  /** Steps 1-4 above: the school, proven inside the session's ACTIVE organization. */
  private async schoolOfActiveOrganization(requester: ReportRequester, schoolId: string): Promise<{ organizationId: string }> {
    if (requester.activeRole !== SELECTOR_ROLE) throw reportError('REPORT_NOT_ALLOWED');
    const entityId = requester.activeEntityId;
    if (typeof entityId !== 'string' || entityId === '') throw reportError('REPORT_NOT_ALLOWED');
    // Module 37 narrows an Organization Manager's scope to the selected organization, and only while they still administer it.
    const scope = await this.deps.scopes.resolve({ userId: requester.userId, activeRole: requester.activeRole, activeEntityId: entityId });
    if (scope.kind !== 'ORGANIZATIONS' || !scope.organizationIds.includes(entityId)) throw reportError('REPORT_NOT_ALLOWED');
    const school = await this.deps.sources.schoolOf(schoolId);
    if (!school || school.organizationId !== entityId) throw reportError('REPORT_SCOPE_FORBIDDEN');
    return { organizationId: entityId };
  }
}
