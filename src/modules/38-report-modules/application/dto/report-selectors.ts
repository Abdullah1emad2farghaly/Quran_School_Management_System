import type { PageRequest } from '../../../00-shared-kernel/public';

/**
 * The report SELECTORS (not reports): the lists an Organization Manager picks a group or a student from, before running an existing report. They return identifiers compatible with the
 * report contracts (`groupId`, `studentId`, `schoolId` of `GET /reports/...`) and NOTHING that a report computes. Every list is limited to ONE school of the session's ACTIVE organization.
 */

export type SelectorSortDirection = 'asc' | 'desc';

/** `GET /reports/schools/{schoolId}/groups`. */
export interface SchoolGroupsSelectionInput {
  readonly sort: 'name' | 'createdAt';
  readonly direction: SelectorSortDirection;
  /** ACTIVE and/or ARCHIVED; absent = both (an archived group is still a valid report target). */
  readonly status?: readonly string[];
  readonly search?: string;
  readonly page: PageRequest;
}

/** One group of the school, as a selector entry. */
export interface SchoolGroupSelectionItem {
  readonly id: string;
  readonly schoolId: string;
  readonly name: string;
  readonly status: string;
  /** The group's CURRENT Teacher, or null when it has none. */
  readonly teacherId: string | null;
  readonly teacherName: string | null;
  /** Students CURRENTLY in the group (open assignment periods). */
  readonly studentsCount: number;
}

/** `GET /reports/schools/{schoolId}/students`. */
export interface SchoolStudentsSelectionInput {
  readonly sort: 'fullName' | 'joinDate' | 'createdAt';
  readonly direction: SelectorSortDirection;
  /** ACTIVE, INACTIVE and/or ARCHIVED; absent = every status (inactive and archived students stay selectable for historical reports). */
  readonly status?: readonly string[];
  readonly search?: string;
  /** Only the students CURRENTLY in this group; the group must belong to the requested school. */
  readonly groupId?: string;
  readonly page: PageRequest;
}

/** One student of the school, as a selector entry. No National ID, Parent or address. */
export interface SchoolStudentSelectionItem {
  readonly id: string;
  readonly schoolId: string;
  readonly fullName: string;
  readonly status: string;
  /** `YYYY-MM-DD`: reports never count anything before it (Master Specification §67). */
  readonly joinDate: string;
  /** The student's CURRENT group in this school, or null (no group now, for example an archived student). */
  readonly currentGroupId: string | null;
  readonly currentGroupName: string | null;
}
