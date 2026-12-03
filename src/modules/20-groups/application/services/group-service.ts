import { SystemClock, buildPageResult, type Clock, type PageRequest, type PageResult, type TransactionContext, type UnitOfWork } from '../../../00-shared-kernel/public';
import type { OutboxService } from '../../../06-domain-events-outbox/public';
import type { RoleCode } from '../../../09-roles-permissions/public';
import type { SchoolLookup, SchoolManagementAccess } from '../../../16-schools/public';
import type { TeacherLookup, TeacherSchoolLinkLocker } from '../../../18-teachers/public';
import type { StudentLookup } from '../../../19-students/public';
import { Group } from '../../domain/entities/group';
import { GroupAssignment } from '../../domain/entities/group-assignment';
import { groupError } from '../../domain/errors/group-errors';
import { groupNameKey, normalizeGroupName, normalizeGroupReason, requireLearningMode, requireProgression, requireStartingSurah, type GroupStatus } from '../../domain/value-objects/group-settings';
import { toAssignmentDto, toGroupDto, type GroupDto, type GroupHistoryDto, type GroupScopeDto, type GroupStudentDto, type StudentAssignmentDto } from '../dto/group-dto';
import { clipStint, teachingStints } from '../../domain/services/teaching-stints';
import type { GroupInstant, GroupInstantStudentRow, GroupRepository, GroupRosterReportQuery, GroupSortKey } from '../ports/group-repository';
import type { GroupSchedulePort } from '../ports/group-schedule-port';

export interface CreateGroupInput {
  readonly schoolId: string;
  readonly name: unknown;
  readonly learningMode: unknown;
  readonly progression: unknown;
  readonly startingSurah: unknown;
  /** Optional: a group may exist without a Teacher for a while. */
  readonly teacherId?: string | null;
}
export interface UpdateGroupInput {
  readonly name?: unknown;
  readonly learningMode?: unknown;
  readonly progression?: unknown;
  readonly startingSurah?: unknown;
}
export interface ListGroupsInput {
  readonly sort?: GroupSortKey;
  readonly direction?: 'asc' | 'desc';
  readonly status?: readonly GroupStatus[];
  /** Optional query-level guard (`listGroupsOfSchool`): only groups of THIS organization match, so a caller acting in one organization can never receive another's group. */
  readonly organizationId?: string;
  /** Optional free-text search on the group name (`listGroupsOfSchool`), applied in the query before counting and paging. */
  readonly search?: string;
  readonly page: PageRequest;
}

/** The CURRENT group of a student (open assignment period) inside one school (read-only). */
export interface StudentCurrentGroupDto {
  readonly studentId: string;
  readonly groupId: string;
  readonly groupName: string;
}

/** Who asks (from the verified session): the role and entity decide which schools of a Teacher the viewer may see. */
export interface GroupViewer {
  readonly userId: string;
  readonly role: RoleCode;
  readonly activeEntityId?: string | null;
}

export interface GroupServiceDeps {
  readonly groups: GroupRepository;
  readonly schools: Pick<SchoolLookup, 'findById'>;
  readonly teachers: TeacherLookup & TeacherSchoolLinkLocker;
  readonly students: StudentLookup;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  readonly clock?: Clock;
  /** Module 16's single answer to "may this user manage this school": narrows the groups of a Teacher to the schools the viewer manages. */
  readonly access?: Pick<SchoolManagementAccess, 'canManage'>;
  /** Module 23's schedule check on a Teacher change and the retirement of the slots of an archived group. Optional: without it a group has no schedule rules. */
  readonly schedule?: GroupSchedulePort;
}

/**
 * Public application contract of Module 20 (Groups), Master Specification §40-§43 and the approved Module 20 decisions.
 *
 * It does NOT authorize its callers: routes use the Authorization Engine (`groups.*` permissions, see group-authorization.ts) first. What it
 * enforces itself are the business rules:
 *  - a group belongs to ONE ACTIVE school, has a name unique among the ACTIVE groups of that school (an ARCHIVED group's name is free again),
 *    a learning mode (GROUP / INDIVIDUAL), a progression (FORWARD / BACKWARD) and a Starting Surah (1-114; surah names belong to Module 21);
 *    it has no schedule (Module 23);
 *  - at most ONE Teacher, who must be actively linked to the group's school (the link row is locked, so a concurrent unlink cannot slip past;
 *    Module 18's unlink guard counts the Teacher's ACTIVE groups); a Teacher can teach several groups or none;
 *  - a student is in at most ONE group at a time (unique index), in the SAME school, and only an ACTIVE student can be assigned; a move ends one
 *    period and starts another, the periods are never rewritten (assignment history);
 *  - archiving a group is final and unassigns every student (reason GROUP_ARCHIVED); an archived STUDENT is unassigned by the Students event
 *    consumer (reason STUDENT_ARCHIVED), a deactivated one stays in the group; groups are never deleted;
 *  - every change keeps a history row and publishes an outbox event in the same transaction.
 */
export class GroupService {
  private readonly groups: GroupRepository;
  private readonly schools: GroupServiceDeps['schools'];
  private readonly teachers: GroupServiceDeps['teachers'];
  private readonly students: StudentLookup;
  private readonly unitOfWork: UnitOfWork;
  private readonly outbox: OutboxService;
  private readonly clock: Clock;
  private readonly access: GroupServiceDeps['access'];
  private readonly schedule: GroupSchedulePort | undefined;

  constructor(deps: GroupServiceDeps) {
    this.groups = deps.groups;
    this.schools = deps.schools;
    this.teachers = deps.teachers;
    this.students = deps.students;
    this.unitOfWork = deps.unitOfWork;
    this.outbox = deps.outbox;
    this.clock = deps.clock ?? new SystemClock();
    this.schedule = deps.schedule;
    this.access = deps.access;
  }

  // ---------------------------------------------------------------------------------------------- groups

  async createGroup(input: CreateGroupInput, actorId: string, tx?: TransactionContext): Promise<GroupDto> {
    const name = normalizeGroupName(input.name);
    const learningMode = requireLearningMode(input.learningMode);
    const progression = requireProgression(input.progression);
    const startingSurah = requireStartingSurah(input.startingSurah);
    return this.inTransaction(tx, async (t) => {
      const school = await this.schools.findById(input.schoolId, t);
      if (!school || school.status !== 'ACTIVE') throw groupError('GROUP_SCHOOL_NOT_ACTIVE');
      const teacherId = input.teacherId ?? null;
      if (teacherId !== null) await this.assertTeacherAssignable(teacherId, school.id, school.organizationId, t);
      if (await this.groups.findActiveByNameKey(school.id, groupNameKey(name), t)) throw groupError('GROUP_NAME_CONFLICT');
      const group = Group.register({ schoolId: school.id, organizationId: school.organizationId, name, teacherId, learningMode, progression, startingSurah, createdBy: actorId, clock: this.clock });
      await this.groups.insert(group, t);
      await this.persistGroup(group, t);
      return this.toDto(group, t);
    });
  }

  async getGroup(groupId: string, tx?: TransactionContext): Promise<GroupDto> {
    const group = await this.groups.findById(groupId, tx);
    if (!group) throw groupError('GROUP_NOT_FOUND');
    return this.toDto(group, tx);
  }

  async listGroupsOfSchool(schoolId: string, input: ListGroupsInput, tx?: TransactionContext): Promise<PageResult<GroupDto>> {
    const { items, total } = await this.groups.listBySchool(
      schoolId,
      {
        sort: input.sort ?? 'createdAt',
        direction: input.direction ?? 'desc',
        ...(input.status && input.status.length > 0 ? { status: input.status } : {}),
        ...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
        ...(input.search !== undefined && input.search !== '' ? { search: input.search } : {}),
        page: input.page,
      },
      tx,
    );
    return buildPageResult(await this.toDtos(items, tx), total, input.page);
  }

  /** Read-only, ONE `COUNT(*)`: the ACTIVE groups of the organization inside the given schools (organization statistics). An empty list of schools counts nothing. */
  async countActiveGroupsOfSchools(organizationId: string, schoolIds: readonly string[], tx?: TransactionContext): Promise<number> {
    return this.groups.countActiveByOrganizationSchools(organizationId, [...new Set(schoolIds)], tx);
  }

  /** Read-only: the ids of the students CURRENTLY in the group (open assignment periods), oldest assignment first. An unknown group has none. The caller has already proven the group is in its scope. */
  async listCurrentStudentIdsOfGroup(groupId: string, tx?: TransactionContext): Promise<string[]> {
    return (await this.groups.listCurrentAssignments(groupId, tx)).map((a) => a.snapshot.studentId);
  }

  /**
   * Read-only, ONE query: the CURRENT group of each of the given students inside `schoolId` (a period or a group of another school never matches). A student without a current group in that school is
   * absent from the map. The caller has already proven the school is in its scope.
   */
  async listCurrentGroupsOfStudents(studentIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<Map<string, StudentCurrentGroupDto>> {
    const rows = await this.groups.listCurrentGroupsOfStudents([...new Set(studentIds)], schoolId, tx);
    return new Map(rows.map((r) => [r.studentId, { studentId: r.studentId, groupId: r.groupId, groupName: r.groupName }]));
  }

  /**
   * The groups of ONE Teacher, for a manager (`GET /groups/teacher/:id`). The route guard only proves the viewer manages AT LEAST ONE school of the Teacher, so the list is narrowed here to the
   * schools the viewer can manage in their session (a Teacher's groups of another school are never revealed). ACTIVE groups by default; a Teacher without groups gets an empty page.
   */
  async listGroupsOfTeacher(teacherId: string, input: ListGroupsInput, viewer: GroupViewer, tx?: TransactionContext): Promise<PageResult<GroupDto>> {
    const access = this.access;
    const candidates = access ? await this.groups.listSchoolIdsOfTeacher(teacherId, tx) : [];
    const allowed: string[] = [];
    for (const schoolId of candidates) {
      if (await access!.canManage({ userId: viewer.userId, role: viewer.role, schoolId, ...(viewer.activeEntityId !== undefined ? { activeEntityId: viewer.activeEntityId } : {}) }, tx)) allowed.push(schoolId);
    }
    const { items, total } = await this.groups.listByTeacher(
      teacherId,
      { sort: input.sort ?? 'name', direction: input.direction ?? 'asc', status: input.status && input.status.length > 0 ? input.status : ['ACTIVE'], schoolIds: allowed, page: input.page },
      tx,
    );
    return buildPageResult(await this.toDtos(items, tx), total, input.page);
  }

  /** ACTIVE groups per Teacher in ONE school with ONE grouped query (the `groupsCount` of Module 18's list). A Teacher without groups maps to 0. */
  async countGroupsOfTeachersInSchool(teacherIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<Map<string, number>> {
    const counts = await this.groups.countActiveByTeachersInSchool(teacherIds, schoolId, tx);
    return new Map(teacherIds.map((id) => [id, counts.get(id) ?? 0]));
  }

  /** The ACTIVE groups of the caller's own Teacher record (derived from the verified user id; a user without a Teacher record gets an empty page). */
  async listOwnGroups(userId: string, page: PageRequest, direction: 'asc' | 'desc' = 'asc', tx?: TransactionContext, activeEntityId?: string | null): Promise<PageResult<GroupDto>> {
    // The ENTITY of a Teacher is the school they act in: with a session only that school's groups are listed (no selected school: nothing).
    if (activeEntityId === null) return buildPageResult([], 0, page);
    const teacher = await this.teachers.findByUserId(userId, tx);
    if (!teacher) return buildPageResult([], 0, page);
    const { items, total } = await this.groups.listActiveByTeacher(teacher.id, page, direction, tx, activeEntityId);
    return buildPageResult(await this.toDtos(items, tx), total, page);
  }

  /**
   * READ-ONLY (owner-approved 2026-11-17, used by Module 37's reporting scope): the ids of the groups the Teacher of this verified user id CURRENTLY teaches, i.e. their ACTIVE groups (the same set
   * as `listOwnGroups`). A user without a Teacher record, or a Teacher without active groups, gets an empty list. It changes nothing and exposes no repository: ids only.
   */
  async listCurrentGroupIdsOfTeacherUser(userId: string, tx?: TransactionContext): Promise<string[]> {
    const teacher = await this.teachers.findByUserId(userId, tx);
    if (!teacher) return [];
    const ids: string[] = [];
    for (let page = 1; ; page += 1) {
      const { items, total } = await this.groups.listActiveByTeacher(teacher.id, { page, pageSize: 100 }, 'asc', tx);
      ids.push(...items.map((g) => g.id));
      if (items.length === 0 || ids.length >= total) break;
    }
    return ids;
  }

  async listHistory(groupId: string, tx?: TransactionContext): Promise<GroupHistoryDto[]> {
    if (!(await this.groups.findById(groupId, tx))) throw groupError('GROUP_NOT_FOUND');
    return this.groups.listHistory(groupId, tx);
  }

  /** Changes the name, learning mode, progression and/or starting surah of an ACTIVE group; a value equal to the current one changes nothing. */
  async updateGroup(groupId: string, input: UpdateGroupInput, actorId: string, tx?: TransactionContext): Promise<GroupDto> {
    if (input.name === undefined && input.learningMode === undefined && input.progression === undefined && input.startingSurah === undefined) throw groupError('GROUP_UPDATE_EMPTY');
    const change = {
      name: input.name === undefined ? undefined : normalizeGroupName(input.name),
      learningMode: input.learningMode === undefined ? undefined : requireLearningMode(input.learningMode),
      progression: input.progression === undefined ? undefined : requireProgression(input.progression),
      startingSurah: input.startingSurah === undefined ? undefined : requireStartingSurah(input.startingSurah),
    };
    return this.inTransaction(tx, async (t) => {
      const group = await this.requireLocked(groupId, t);
      if (group.status === 'ARCHIVED') throw groupError('GROUP_ARCHIVED');
      if (change.name !== undefined && change.name !== group.snapshot.name) {
        const clash = await this.groups.findActiveByNameKey(group.snapshot.schoolId, groupNameKey(change.name), t);
        if (clash && clash.id !== group.id) throw groupError('GROUP_NAME_CONFLICT');
      }
      if (group.updateSettings(change, actorId, this.clock).length > 0) {
        await this.groups.update(group, t);
        await this.persistGroup(group, t);
      }
      return this.toDto(group, t);
    });
  }

  /** Assigns or changes the group's Teacher (one at most). The Teacher must be actively linked to the group's school. */
  async assignTeacher(groupId: string, teacherId: string, actorId: string, tx?: TransactionContext): Promise<GroupDto> {
    return this.inTransaction(tx, async (t) => {
      const group = await this.requireLocked(groupId, t);
      if (group.status === 'ARCHIVED') throw groupError('GROUP_ARCHIVED');
      await this.assertTeacherAssignable(teacherId, group.snapshot.schoolId, group.snapshot.organizationId, t);
      // A NEW Teacher is validated against the group's existing schedule BEFORE the change is saved (Module 23); the same Teacher is not re-checked.
      if (group.snapshot.teacherId !== teacherId) await this.schedule?.assertTeacherCanTeach({ id: group.id, schoolId: group.snapshot.schoolId }, teacherId, t);
      return this.saveTeacher(group, teacherId, actorId, t);
    });
  }

  /** Leaves the group without a Teacher (allowed: a group can be without a Teacher for a while). */
  async removeTeacher(groupId: string, actorId: string, tx?: TransactionContext): Promise<GroupDto> {
    return this.inTransaction(tx, async (t) => {
      const group = await this.requireLocked(groupId, t);
      if (group.status === 'ARCHIVED') throw groupError('GROUP_ARCHIVED');
      if (group.snapshot.teacherId === null) throw groupError('GROUP_HAS_NO_TEACHER');
      return this.saveTeacher(group, null, actorId, t);
    });
  }

  /** Final. Every student of the group is unassigned in the same transaction (reason GROUP_ARCHIVED) and kept as a student. */
  async archiveGroup(groupId: string, reasonInput: unknown, actorId: string, tx?: TransactionContext): Promise<GroupDto> {
    const reason = normalizeGroupReason(reasonInput);
    return this.inTransaction(tx, async (t) => {
      const group = await this.requireLocked(groupId, t);
      group.archive(actorId, reason, this.clock);
      await this.groups.update(group, t);
      await this.persistGroup(group, t);
      await this.schedule?.retireSlotsOfArchivedGroup(group.id, actorId, t); // the group's ACTIVE schedule slots become history (Module 23)
      for (const assignment of await this.groups.listCurrentAssignments(group.id, t)) {
        assignment.end('GROUP_ARCHIVED', actorId, this.clock);
        await this.groups.updateAssignment(assignment, t);
        await this.outbox.publishFrom(assignment, t);
      }
      return this.toDto(group, t);
    });
  }

  // ---------------------------------------------------------------------------------------------- student assignments

  /** Puts an ACTIVE student of the group's school into the group. A student already in a group must be moved or unassigned first. */
  async assignStudent(groupId: string, studentId: string, actorId: string, tx?: TransactionContext): Promise<GroupStudentDto> {
    return this.inTransaction(tx, async (t) => {
      const group = await this.requireLocked(groupId, t);
      if (group.status === 'ARCHIVED') throw groupError('GROUP_ARCHIVED');
      const student = await this.requireAssignableStudent(studentId, group, t);
      if (await this.groups.lockCurrentAssignmentOfStudent(studentId, t)) throw groupError('GROUP_STUDENT_ALREADY_ASSIGNED');
      const assignment = await this.startAssignment(group, studentId, actorId, t);
      return { studentId, fullName: student.fullName, status: student.status, assignedAt: assignment.snapshot.assignedAt };
    });
  }

  /** Takes the student out of the group (they stay a student, the period is kept in the history). */
  async unassignStudent(groupId: string, studentId: string, actorId: string, tx?: TransactionContext): Promise<void> {
    await this.inTransaction(tx, async (t) => {
      const group = await this.requireLocked(groupId, t);
      const current = await this.groups.lockCurrentAssignmentOfStudent(studentId, t);
      if (!current || current.snapshot.groupId !== group.id) throw groupError('GROUP_STUDENT_NOT_ASSIGNED');
      current.end('MANUAL', actorId, this.clock);
      await this.groups.updateAssignment(current, t);
      await this.outbox.publishFrom(current, t);
    });
  }

  /**
   * Moves the student from `sourceGroupId` to another ACTIVE group of the SAME school: one period ends (MOVED) and another starts.
   * 0.75.0: a REASON is required (free text, at most 500 characters; GROUP_MOVE_REASON_REQUIRED when missing or blank). It travels in the move's events, so the student's
   * Parent is told (one notification: from, to and the reason) and the audit trail keeps it.
   */
  async moveStudent(sourceGroupId: string, studentId: string, targetGroupId: string, actorId: string, reasonInput: string, tx?: TransactionContext): Promise<GroupStudentDto> {
    const reason = normalizeGroupReason(reasonInput);
    if (reason === null) throw groupError('GROUP_MOVE_REASON_REQUIRED');
    return this.inTransaction(tx, async (t) => {
      if (sourceGroupId === targetGroupId) throw groupError('GROUP_MOVE_TARGET_INVALID');
      // Both groups are locked in a fixed (id) order so two moves in opposite directions can never deadlock.
      const [first, second] = [sourceGroupId, targetGroupId].sort();
      const locked = new Map<string, Group | undefined>();
      locked.set(first!, await this.groups.lockById(first!, t));
      locked.set(second!, await this.groups.lockById(second!, t));
      const source = locked.get(sourceGroupId);
      const target = locked.get(targetGroupId);
      if (!source) throw groupError('GROUP_NOT_FOUND');
      if (!target || target.status !== 'ACTIVE' || target.snapshot.schoolId !== source.snapshot.schoolId) throw groupError('GROUP_MOVE_TARGET_INVALID');
      if (source.status === 'ARCHIVED') throw groupError('GROUP_ARCHIVED');
      const current = await this.groups.lockCurrentAssignmentOfStudent(studentId, t);
      if (!current || current.snapshot.groupId !== source.id) throw groupError('GROUP_STUDENT_NOT_ASSIGNED');
      const student = await this.requireAssignableStudent(studentId, target, t);
      current.end('MOVED', actorId, this.clock, { groupId: target.id, reason });
      await this.groups.updateAssignment(current, t);
      await this.outbox.publishFrom(current, t);
      const assignment = await this.startAssignment(target, studentId, actorId, t, { groupId: source.id, reason });
      return { studentId, fullName: student.fullName, status: student.status, assignedAt: assignment.snapshot.assignedAt };
    });
  }

  /**
   * The students currently in the group. A student that was just ARCHIVED but not yet unassigned by the Students event consumer is hidden here, so
   * a page can be shorter than requested for a moment.
   */
  async listStudentsOfGroup(groupId: string, page: PageRequest, direction: 'asc' | 'desc' = 'asc', tx?: TransactionContext): Promise<PageResult<GroupStudentDto>> {
    if (!(await this.groups.findById(groupId, tx))) throw groupError('GROUP_NOT_FOUND');
    const { items, total } = await this.groups.listCurrentAssignmentsPage(groupId, page, direction, tx);
    const rows: GroupStudentDto[] = [];
    for (const a of items) {
      const student = await this.students.findById(a.snapshot.studentId, tx);
      if (student && student.status !== 'ARCHIVED') rows.push({ studentId: student.id, fullName: student.fullName, status: student.status, assignedAt: a.snapshot.assignedAt });
    }
    return buildPageResult(rows, total, page);
  }

  /**
   * Read-only, for the School Manager dashboard (Module 16, 0.76.0): for each (group, instant) pair, the students who were IN that group at that instant according to the
   * authoritative assignment history (assigned at or before it, not unassigned at or before it). A student moved, unassigned or archived later still counts for an earlier
   * instant; one assigned after the instant does not. Nothing is rebuilt from the current roster and nothing is written. The caller has already authorized the groups' school.
   */
  listStudentsAssignedAt(points: readonly GroupInstant[], tx?: TransactionContext): Promise<GroupInstantStudentRow[]> {
    return this.groups.listStudentsAssignedAt(points, tx);
  }

  /** Every group period of a student, oldest first (the old periods keep the group they were in). */
  /**
   * Read-only, for the Group report (Module 38): the assignment periods of the group that overlap the half-open range [`from`, `toExclusive`), straight from the authoritative assignment history (ended periods
   * included; a student archived or made inactive keeps their past periods). Nothing is rebuilt from the current roster, and nothing is written. The caller has already proven the group lies inside the requester's scope.
   */
  listAssignmentsOfGroupForReport(query: GroupRosterReportQuery, tx?: TransactionContext): Promise<GroupRosterReportRowDto[]> {
    return this.groups.listAssignmentsOfGroupForReport(query, tx);
  }

  /**
   * Read-only, for the Teacher report (Module 38): every stint in which the Teacher taught a group of the GIVEN schools (only those schools are ever read; the caller passes the requester's authorized schools), derived
   * exclusively from the groups' authoritative history (the first teacher at creation, every TEACHER_CHANGED, the archiving; never from who owns the group now), clipped to the half-open range [`from`, `toExclusive`)
   * (either bound optional). `to` is null while the Teacher still teaches the group and nothing ends the stint inside the range. A Teacher who left a school (or came back) keeps their past stints. Ordered by group name,
   * then by when the stint began. Writes nothing.
   */
  async listGroupsTaughtByTeacherForReport(query: { readonly teacherId: string; readonly schoolIds: readonly string[]; readonly from?: Date; readonly toExclusive?: Date }, tx?: TransactionContext): Promise<TaughtGroupStintDto[]> {
    const timelines = await this.groups.listTeacherTimelinesForReport({ teacherId: query.teacherId, schoolIds: query.schoolIds }, tx);
    const range = { ...(query.from !== undefined ? { from: query.from } : {}), ...(query.toExclusive !== undefined ? { toExclusive: query.toExclusive } : {}) };
    const stints: TaughtGroupStintDto[] = [];
    for (const timeline of timelines) {
      for (const stint of teachingStints(timeline.events, query.teacherId)) {
        const clipped = clipStint(stint, range);
        if (!clipped) continue;
        stints.push({ groupId: timeline.groupId, schoolId: timeline.schoolId, groupName: timeline.groupName, learningMode: timeline.learningMode, from: clipped.from, to: clipped.to, stillTeaching: stint.to === null });
      }
    }
    return stints.sort((a, b) => a.groupName.localeCompare(b.groupName) || a.groupId.localeCompare(b.groupId) || a.from.getTime() - b.from.getTime());
  }

  async listAssignmentHistoryOfStudent(studentId: string, tx?: TransactionContext): Promise<StudentAssignmentDto[]> {
    const names = new Map<string, string | null>();
    const rows: StudentAssignmentDto[] = [];
    for (const a of await this.groups.listAssignmentsOfStudent(studentId, tx)) {
      if (!names.has(a.snapshot.groupId)) names.set(a.snapshot.groupId, (await this.groups.findById(a.snapshot.groupId, tx))?.snapshot.name ?? null);
      rows.push(toAssignmentDto(a, names.get(a.snapshot.groupId) ?? null));
    }
    return rows;
  }

  /**
   * Called by the Students event consumer when a student is ARCHIVED (at-least-once delivery, so it is idempotent): ends the current period with
   * the reason STUDENT_ARCHIVED and no actor (the system). Returns whether anything changed.
   */
  async unassignArchivedStudent(studentId: string, tx?: TransactionContext): Promise<boolean> {
    return this.inTransaction(tx, async (t) => {
      const student = await this.students.findScopeById(studentId, t);
      if (!student || student.status !== 'ARCHIVED') return false;
      const current = await this.groups.lockCurrentAssignmentOfStudent(studentId, t);
      if (!current) return false;
      current.end('STUDENT_ARCHIVED', null, this.clock);
      await this.groups.updateAssignment(current, t);
      await this.outbox.publishFrom(current, t);
      return true;
    });
  }

  // ---------------------------------------------------------------------------------------------- contracts for other modules

  /**
   * Read-only: the ACTIVE group of the school with this name (the same normalized, case/space-insensitive name key as the uniqueness rule), or
   * undefined. Module 36 (Excel Import) uses it to recognize an existing group; nothing is created or changed.
   */
  async findActiveByName(schoolId: string, name: unknown, tx?: TransactionContext): Promise<GroupDto | undefined> {
    const group = await this.groups.findActiveByNameKey(schoolId, groupNameKey(normalizeGroupName(name)), tx);
    return group ? this.toDto(group, tx) : undefined;
  }

  /** Read-only names of groups for reports (Module 38). A group that does not exist simply has no entry. */
  async listNamesByIds(groupIds: readonly string[], tx?: TransactionContext): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const id of new Set(groupIds)) {
      const group = await this.groups.findById(id, tx);
      if (group) names.set(id, group.snapshot.name);
    }
    return names;
  }

  async findScopeById(groupId: string, tx?: TransactionContext): Promise<GroupScopeDto | undefined> {
    const group = await this.groups.findById(groupId, tx);
    if (!group) return undefined;
    const s = group.snapshot;
    return { id: s.id, schoolId: s.schoolId, teacherId: s.teacherId, status: s.status };
  }

  /**
   * Like `findScopeById` but a LOCKING read (the group row is locked until the transaction ends): serializes with a Teacher change, an archive and
   * every other write to the group. Module 23 takes it before it changes a schedule, so the Teacher it reads is the current one.
   */
  async lockScopeById(groupId: string, tx: TransactionContext): Promise<GroupScopeDto | undefined> {
    const group = await this.groups.lockById(groupId, tx);
    if (!group) return undefined;
    const s = group.snapshot;
    return { id: s.id, schoolId: s.schoolId, teacherId: s.teacherId, status: s.status };
  }

  /** Module 18's unlink guard (`TeacherGroupDependencies`): the ACTIVE groups of the Teacher in the school (an ARCHIVED group no longer depends on the link). */
  countGroupsOfTeacherInSchool(teacherId: string, schoolId: string, tx: TransactionContext): Promise<number> {
    return this.groups.countActiveByTeacherInSchool(teacherId, schoolId, tx);
  }

  /** Module 19's `StudentGroupAccess`: the student is currently in an ACTIVE group of this Teacher. */
  isStudentInGroupOfTeacher(studentId: string, teacherId: string, tx?: TransactionContext): Promise<boolean> {
    return this.groups.isStudentInActiveGroupOfTeacher(studentId, teacherId, tx);
  }

  /** True when one of the group's current students (not archived) is a child of the Parent: lets a Parent read the group of their child. */
  async isParentOfAnAssignedStudent(groupId: string, parentId: string, tx?: TransactionContext): Promise<boolean> {
    for (const a of await this.groups.listCurrentAssignments(groupId, tx)) {
      const student = await this.students.findScopeById(a.snapshot.studentId, tx);
      if (student && student.parentId === parentId && student.status !== 'ARCHIVED') return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------------------------- internals

  private async requireLocked(groupId: string, t: TransactionContext): Promise<Group> {
    const group = await this.groups.lockById(groupId, t);
    if (!group) throw groupError('GROUP_NOT_FOUND');
    return group;
  }

  private async assertTeacherAssignable(teacherId: string, schoolId: string, organizationId: string, t: TransactionContext): Promise<void> {
    const teacher = await this.teachers.findById(teacherId, t);
    if (!teacher || teacher.organizationId !== organizationId) throw groupError('GROUP_TEACHER_NOT_LINKED_TO_SCHOOL');
    // Locks the Teacher and the link (same order as the unlink): the unlink commits first (-> false) or sees this group afterwards.
    if (!(await this.teachers.lockActiveSchoolLink(teacher.id, schoolId, t))) throw groupError('GROUP_TEACHER_NOT_LINKED_TO_SCHOOL');
  }

  private async saveTeacher(group: Group, teacherId: string | null, actorId: string, t: TransactionContext): Promise<GroupDto> {
    if (group.setTeacher(teacherId, actorId, this.clock)) {
      await this.groups.update(group, t);
      await this.persistGroup(group, t);
      await this.schedule?.onTeacherChanged(group.id, teacherId, t); // the group's schedule slots follow the Teacher (Module 23); they are not retired
    }
    return this.toDto(group, t);
  }

  private async requireAssignableStudent(studentId: string, group: Group, t: TransactionContext) {
    const student = await this.students.findById(studentId, t);
    if (!student || student.schoolId !== group.snapshot.schoolId) throw groupError('GROUP_STUDENT_NOT_IN_SCHOOL');
    if (student.status !== 'ACTIVE') throw groupError('GROUP_STUDENT_NOT_ACTIVE');
    return student;
  }

  private async startAssignment(group: Group, studentId: string, actorId: string, t: TransactionContext, movedFrom?: { groupId: string; reason: string }): Promise<GroupAssignment> {
    const assignment = GroupAssignment.start({ groupId: group.id, studentId, schoolId: group.snapshot.schoolId, organizationId: group.snapshot.organizationId, assignedBy: actorId, clock: this.clock, ...(movedFrom ? { movedFrom } : {}) });
    await this.groups.insertAssignment(assignment, t);
    await this.outbox.publishFrom(assignment, t);
    return assignment;
  }

  private async persistGroup(group: Group, t: TransactionContext): Promise<void> {
    await this.groups.insertHistory(group.pullHistory(), t);
    await this.outbox.publishFrom(group, t);
  }

  private async toDto(group: Group, tx?: TransactionContext): Promise<GroupDto> {
    return (await this.toDtos([group], tx))[0]!;
  }

  /** Builds the DTOs of a page: the Teachers are read once each and the students are counted with ONE grouped query for the whole page (no N+1). */
  private async toDtos(groups: readonly Group[], tx?: TransactionContext): Promise<GroupDto[]> {
    if (groups.length === 0) return [];
    const counts = await this.groups.countCurrentStudentsByGroupIds(groups.map((g) => g.id), tx);
    const teacherIds = [...new Set(groups.map((g) => g.snapshot.teacherId).filter((id): id is string => id !== null))];
    const teachers = new Map(await Promise.all(teacherIds.map(async (id) => [id, await this.teachers.findById(id, tx)] as const)));
    return groups.map((g) => toGroupDto(g, teachers.get(g.snapshot.teacherId ?? '') ?? undefined, counts.get(g.id) ?? 0));
  }

  private inTransaction<T>(tx: TransactionContext | undefined, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.unitOfWork.run(work);
  }
}

/** What downstream modules (Sessions 24, Attendance 26, Schedule 23...) should depend on (read-only). */
/** One stint in which a Teacher taught a group (Module 38 Teacher report). `to` is null while the Teacher still teaches it; `stillTeaching` says the stint was open (not ended by a history event). */
export interface TaughtGroupStintDto {
  readonly groupId: string;
  readonly schoolId: string;
  readonly groupName: string;
  readonly learningMode: string;
  readonly from: Date;
  readonly to: Date | null;
  readonly stillTeaching: boolean;
}

/** One assignment period of a student in a group, as the Group report needs it. */
export interface GroupRosterReportRowDto {
  readonly studentId: string;
  readonly assignedAt: Date;
  readonly unassignedAt: Date | null;
}

export type GroupLookup = Pick<GroupService, 'findScopeById' | 'lockScopeById' | 'isStudentInGroupOfTeacher' | 'countGroupsOfTeacherInSchool' | 'listCurrentGroupIdsOfTeacherUser' | 'listNamesByIds'>;

/** Read-only name lookup for Module 36 (Excel Import). */
export type GroupNameLookup = Pick<GroupService, 'findActiveByName' | 'listAssignmentHistoryOfStudent'>;
