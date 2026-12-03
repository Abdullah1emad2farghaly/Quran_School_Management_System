import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { Group } from '../../domain/entities/group';
import type { GroupAssignment } from '../../domain/entities/group-assignment';
import type { GroupHistoryEntry } from '../../domain/entities/group-history-entry';
import type { GroupStatus } from '../../domain/value-objects/group-settings';

export type GroupSortKey = 'createdAt' | 'name';

export interface TeacherGroupListQuery {
  readonly sort: GroupSortKey;
  readonly direction: 'asc' | 'desc';
  readonly status?: readonly GroupStatus[];
  /** Only the groups of these schools (an empty list matches nothing). */
  readonly schoolIds: readonly string[];
  readonly page: PageRequest;
}

export interface GroupListQuery {
  readonly sort: GroupSortKey;
  readonly direction: 'asc' | 'desc';
  readonly status?: readonly GroupStatus[];
  /** Optional: ALSO require the group's organization (a query-level guard for callers acting in one organization: a group of another organization never matches). */
  readonly organizationId?: string;
  /** Optional free-text search on the group's name (substring, applied in the query, before counting and paging). */
  readonly search?: string;
  readonly page: PageRequest;
}

/** The CURRENT group of a student (open assignment period), read-only. */
export interface StudentCurrentGroupRow {
  readonly studentId: string;
  readonly groupId: string;
  readonly groupName: string;
  readonly schoolId: string;
}

/** Persistence of groups, their history and the student assignments (all tables of Module 20; nothing of other modules is read here). */
export interface GroupRepository {
  /** The unique (school, name key, active) index is the final guard: a duplicate ACTIVE name is GROUP_NAME_CONFLICT. */
  insert(group: Group, tx: TransactionContext): Promise<void>;
  /** Optimistic lock on `version`; a name that became taken is GROUP_NAME_CONFLICT. Stale: GROUP_CONCURRENT_MODIFICATION. */
  update(group: Group, tx: TransactionContext): Promise<void>;
  insertHistory(entries: readonly GroupHistoryEntry[], tx: TransactionContext): Promise<void>;
  findById(id: string, tx?: TransactionContext): Promise<Group | undefined>;
  /** FOR UPDATE: serializes assignments, moves, teacher changes and the archive of the same group. */
  lockById(id: string, tx: TransactionContext): Promise<Group | undefined>;
  findActiveByNameKey(schoolId: string, nameKey: string, tx?: TransactionContext): Promise<Group | undefined>;
  listBySchool(schoolId: string, query: GroupListQuery, tx?: TransactionContext): Promise<{ items: Group[]; total: number }>;
  /** The ACTIVE groups whose Teacher is `teacherId` (every school the Teacher is linked to). */
  /** `schoolId` narrows to the groups of ONE school (the school a Teacher acts in); absent = every school the teacher teaches in. */
  listActiveByTeacher(teacherId: string, page: PageRequest, direction: 'asc' | 'desc', tx?: TransactionContext, schoolId?: string): Promise<{ items: Group[]; total: number }>;
  /** ACTIVE groups of the Teacher in the school: a LOCKING read (the Teacher unlink guard of Module 18). */
  countActiveByTeacherInSchool(teacherId: string, schoolId: string, tx: TransactionContext): Promise<number>;
  /** Every group of the Teacher in the given schools (any status unless filtered), paged. */
  listByTeacher(teacherId: string, query: TeacherGroupListQuery, tx?: TransactionContext): Promise<{ items: Group[]; total: number }>;
  /** The distinct schools in which the Teacher has (or had) a group, whatever its status. */
  listSchoolIdsOfTeacher(teacherId: string, tx?: TransactionContext): Promise<string[]>;
  /**
   * ACTIVE groups per Teacher inside ONE school, for many Teachers in ONE grouped query (no N+1). A non-locking read: a Teacher without groups is absent from the map.
   * (The locking count above stays the Teacher unlink guard.)
   */
  countActiveByTeachersInSchool(teacherIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<Map<string, number>>;
  /**
   * Read-only: the CURRENT group (open assignment period) of each of the given students, restricted to ONE school (a period of another school never matches), in ONE query. A student with no
   * current group in that school is absent from the result.
   */
  listCurrentGroupsOfStudents(studentIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<StudentCurrentGroupRow[]>;
  /** Read-only `COUNT(*)`: the ACTIVE groups of `organizationId` whose school is one of `schoolIds` (an empty list counts nothing). */
  countActiveByOrganizationSchools(organizationId: string, schoolIds: readonly string[], tx?: TransactionContext): Promise<number>;
  /** Students CURRENTLY assigned (open assignment period) per group, for many groups in ONE grouped query. A group without students is absent from the map. */
  countCurrentStudentsByGroupIds(groupIds: readonly string[], tx?: TransactionContext): Promise<Map<string, number>>;
  listHistory(groupId: string, tx?: TransactionContext): Promise<GroupHistoryEntry[]>;

  /** The unique (student, active) index is the final guard: a second current assignment is GROUP_STUDENT_ALREADY_ASSIGNED. */
  insertAssignment(assignment: GroupAssignment, tx: TransactionContext): Promise<void>;
  /** Persists the end of a period (only the end columns change). */
  updateAssignment(assignment: GroupAssignment, tx: TransactionContext): Promise<void>;
  findCurrentAssignmentOfStudent(studentId: string, tx?: TransactionContext): Promise<GroupAssignment | undefined>;
  lockCurrentAssignmentOfStudent(studentId: string, tx: TransactionContext): Promise<GroupAssignment | undefined>;
  listCurrentAssignments(groupId: string, tx?: TransactionContext): Promise<GroupAssignment[]>;
  listCurrentAssignmentsPage(groupId: string, page: PageRequest, direction: 'asc' | 'desc', tx?: TransactionContext): Promise<{ items: GroupAssignment[]; total: number }>;
  /** Every period of the student, oldest first. */
  listAssignmentsOfStudent(studentId: string, tx?: TransactionContext): Promise<GroupAssignment[]>;
  /**
   * Read-only, for the Group report (Module 38): the assignment periods of the GROUP that overlap the half-open range [`from`, `toExclusive`) (either bound optional), oldest first. An overlapping period
   * is one that started before `toExclusive` and was not ended before `from` (an open one has no end). The caller has already proven the group lies inside the requester's scope.
   */
  listAssignmentsOfGroupForReport(query: GroupRosterReportQuery, tx?: TransactionContext): Promise<GroupRosterReportRow[]>;
  /**
   * Read-only, for the Teacher report (Module 38): for every group of the given schools that EVER had the Teacher as its teacher, the group's identity and the events of its authoritative history that decide who teaches it
   * (CREATED, TEACHER_CHANGED, ARCHIVED), in the history's own order. Only the given schools are ever read (the caller passes the requester's authorized schools).
   */
  listTeacherTimelinesForReport(query: GroupTeacherTimelineQuery, tx?: TransactionContext): Promise<GroupTeacherTimelineRow[]>;
  /**
   * Read-only (School Manager dashboard): for each (group, instant) pair, the students whose assignment period in that group COVERS the instant (assigned at or before it and not
   * unassigned at or before it), straight from the authoritative assignment history (ended periods included). An empty list matches nothing. Plain read.
   */
  listStudentsAssignedAt(points: readonly GroupInstant[], tx?: TransactionContext): Promise<GroupInstantStudentRow[]>;
  /** True when the student is currently in an ACTIVE group whose Teacher is `teacherId`. */
  isStudentInActiveGroupOfTeacher(studentId: string, teacherId: string, tx?: TransactionContext): Promise<boolean>;
}

export interface GroupRosterReportQuery {
  readonly groupId: string;
  readonly from?: Date;
  readonly toExclusive?: Date;
}

/** One assignment period of a student in the group (the authoritative assignment history, never rebuilt from the current roster). `unassignedAt` is null while the period is open. */
export interface GroupRosterReportRow {
  readonly studentId: string;
  readonly assignedAt: Date;
  readonly unassignedAt: Date | null;
}

/** A group and an instant (for example a session's scheduled start). */
export interface GroupInstant {
  readonly groupId: string;
  readonly at: Date;
}

/** A student who was in `groupId` at the requested instant. */
export interface GroupInstantStudentRow {
  readonly groupId: string;
  readonly at: Date;
  readonly studentId: string;
}

export interface GroupTeacherTimelineQuery {
  readonly teacherId: string;
  /** The schools to look in (an empty list matches nothing). */
  readonly schoolIds: readonly string[];
}

export interface GroupTeacherTimelineEvent {
  readonly action: 'CREATED' | 'TEACHER_CHANGED' | 'ARCHIVED';
  readonly occurredAt: Date;
  readonly newTeacherId: string | null;
}

export interface GroupTeacherTimelineRow {
  readonly groupId: string;
  readonly schoolId: string;
  readonly groupName: string;
  readonly learningMode: string;
  readonly events: readonly GroupTeacherTimelineEvent[];
}
