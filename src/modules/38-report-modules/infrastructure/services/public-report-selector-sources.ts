import type { SchoolLookup } from '../../../16-schools/public';
import type { StudentService, StudentStatus } from '../../../19-students/public';
import type { GroupService, GroupStatus } from '../../../20-groups/public';
import type { ReportSelectorSources } from '../../application/ports/report-selector-sources';

export interface PublicReportSelectorSourcesDeps {
  readonly schools: Pick<SchoolLookup, 'findById'>;
  readonly groups: Pick<GroupService, 'findScopeById' | 'listGroupsOfSchool' | 'listCurrentStudentIdsOfGroup' | 'listCurrentGroupsOfStudents'>;
  readonly students: Pick<StudentService, 'listStudentsOfSchoolForSelection'>;
}

/**
 * The report selectors' data, read ONLY through the public contracts of Modules 16, 19 and 20 (never their tables or repositories). The active organization is passed down to Modules 19 and 20,
 * which apply it IN THE QUERY (`organization_id = :organizationId`) together with the school, the filters and the search, before counting and paging.
 */
export class PublicReportSelectorSources implements ReportSelectorSources {
  constructor(private readonly deps: PublicReportSelectorSourcesDeps) {}

  async schoolOf(schoolId: string) {
    const school = await this.deps.schools.findById(schoolId);
    return school ? { id: school.id, organizationId: school.organizationId } : undefined;
  }

  async groupOf(groupId: string) {
    const group = await this.deps.groups.findScopeById(groupId);
    return group ? { id: group.id, schoolId: group.schoolId } : undefined;
  }

  async groupsOfSchool(schoolId: string, query: Parameters<ReportSelectorSources['groupsOfSchool']>[1]) {
    return this.deps.groups.listGroupsOfSchool(schoolId, {
      organizationId: query.organizationId,
      ...(query.status ? { status: query.status as readonly GroupStatus[] } : {}),
      ...(query.search !== undefined ? { search: query.search } : {}),
      sort: query.sort,
      direction: query.direction,
      page: query.page,
    });
  }

  currentStudentIdsOfGroup(groupId: string) {
    return this.deps.groups.listCurrentStudentIdsOfGroup(groupId);
  }

  studentsOfSchool(schoolId: string, query: Parameters<ReportSelectorSources['studentsOfSchool']>[1]) {
    return this.deps.students.listStudentsOfSchoolForSelection(schoolId, {
      organizationId: query.organizationId,
      ...(query.status ? { status: query.status as readonly StudentStatus[] } : {}),
      ...(query.search !== undefined ? { search: query.search } : {}),
      ...(query.ids !== undefined ? { ids: query.ids } : {}),
      sort: query.sort,
      direction: query.direction,
      page: query.page,
    });
  }

  async currentGroupsOfStudents(studentIds: readonly string[], schoolId: string) {
    return this.deps.groups.listCurrentGroupsOfStudents(studentIds, schoolId);
  }
}
