import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';

/**
 * Where the report selectors read from: every method is a read through the OWNING module's public contract (Modules 16, 19 and 20; Module 38 owns no table, §102). The selector service has
 * already proven the school inside the session's active organization before it lists anything, and it passes that organization down so every list is ALSO limited to it in the query.
 */
export interface ReportSelectorSources {
  /** The school's organization (Module 16), or undefined when there is no such school. */
  schoolOf(schoolId: string): Promise<{ id: string; organizationId: string } | undefined>;
  /** The school of a group (Module 20), or undefined when there is no such group. */
  groupOf(groupId: string): Promise<{ id: string; schoolId: string } | undefined>;
  /** One page of the groups of the school that belong to `organizationId` (Module 20), filtered, searched, counted and paged in the query. */
  groupsOfSchool(
    schoolId: string,
    query: { organizationId: string; status?: readonly string[]; search?: string; sort: 'name' | 'createdAt'; direction: 'asc' | 'desc'; page: PageRequest },
  ): Promise<PageResult<{ id: string; schoolId: string; organizationId: string; name: string; status: string; teacher: { id: string; name: string } | null; studentsCount: number }>>;
  /** The ids of the students CURRENTLY in the group (Module 20). */
  currentStudentIdsOfGroup(groupId: string): Promise<string[]>;
  /** One page of the students of the school that belong to `organizationId` (Module 19), any status unless filtered; `ids` restricts to those students (an empty list matches nothing). */
  studentsOfSchool(
    schoolId: string,
    query: { organizationId: string; status?: readonly string[]; search?: string; ids?: readonly string[]; sort: 'fullName' | 'joinDate' | 'createdAt'; direction: 'asc' | 'desc'; page: PageRequest },
  ): Promise<PageResult<{ id: string; schoolId: string; organizationId: string; fullName: string; status: string; joinDate: string }>>;
  /** The CURRENT group, inside the school, of each given student (Module 20). A student without one is absent. */
  currentGroupsOfStudents(studentIds: readonly string[], schoolId: string): Promise<ReadonlyMap<string, { groupId: string; groupName: string }>>;
}
