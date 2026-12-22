import { SystemClock, buildPageResult, type Clock, type PageRequest, type PageResult, type TransactionContext, type UnitOfWork } from '../../../00-shared-kernel/public';
import type { OutboxService } from '../../../06-domain-events-outbox/public';
import type { ActingContext, SchoolManagementAccess, SchoolLookup } from '../../../16-schools/public';
import type { TeacherLookup } from '../../../18-teachers/public';
import type { GroupService } from '../../../20-groups/public';
import { actingTeacherOf, type ClassSessionDto, type ClassSessionService, type EndedSessionCursor } from '../../../24-sessions/public';
import { POST_SESSION_WINDOW_MINUTES, smartGuardError, type SmartGuard } from '../../../25-smart-guard/public';
import { AttendanceRecord } from '../../domain/entities/attendance-record';
import type { AttendanceCorrection } from '../../domain/entities/attendance-record';
import { attendanceError } from '../../domain/errors/attendance-errors';
import { MAX_BATCH_RECORDS, SUBSTITUTE_ASSIGNED_REASON, SUBSTITUTE_REMOVED_REASON, SYSTEM_ACTOR_ID, SYSTEM_CANCELLATION_REASON, isAttendanceStatus, type ActorRole, type AttendanceStatus, type SubjectType } from '../../domain/value-objects/attendance-status';
import { toAttendanceDto, type AttendanceBatchResultDto, type AttendanceChangeResultDto, type AttendanceRecordDto, type SessionAttendanceDto } from '../dto/attendance-dto';
import type { AttendanceReportQuery, AttendanceReportRow, AttendanceRepository, SessionAttendanceStatusRow } from '../ports/attendance-repository';
import type { StudentEvaluationGuard } from '../ports/student-evaluation-guard';

export interface AttendanceServiceDeps {
  readonly attendance: AttendanceRepository;
  /** Module 24: the session (times, school, group, Teacher, status) and the group of a session. */
  readonly sessions: Pick<ClassSessionService, 'getSession' | 'findGroupIdOf' | 'lockSession'> &
    Partial<Pick<ClassSessionService, 'listCompletedSessionsEndedBetween' | 'assignSubstitute' | 'removeSubstitute'>>;
  /** Module 25: the protected Teacher actions go through it (GPS, time window, ownership, session not cancelled). */
  readonly smartGuard: Pick<SmartGuard, 'check'>;
  readonly teachers: Pick<TeacherLookup, 'findByUserId'>;
  /** Module 20: who is currently assigned to a group. */
  readonly groups: Pick<GroupService, 'listAssignmentHistoryOfStudent'>;
  /** Module 16: is this user the School Manager of the school (read access to a session's attendance). */
  readonly schools: Pick<SchoolLookup, 'isSchoolManager'>;
  /** Module 16: role + entity + scope for a REGION_MANAGER reading a session's attendance (the active assignment decides; assignments are never merged). */
  readonly access?: Pick<SchoolManagementAccess, 'canManage'>;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  /**
   * OPTIONAL veto (approved Module 29 rule): a student who already has an evaluation for the session cannot be marked ABSENT for it. Plugged in by the composition root
   * (`src/config/attendance.ts`), never imported from Module 29.
   */
  readonly evaluationGuard?: StudentEvaluationGuard;
  readonly clock?: Clock;
}

export interface StudentAttendanceInput {
  /** `{ latitude, longitude, accuracyMeters }`: validated by Smart Guard. */
  readonly gps: unknown;
  /** `[{ studentId, status, reason? }]`; `reason` is required only for a student whose existing record changes status. */
  readonly records: unknown;
}

export interface TeacherCheckInInput {
  readonly gps: unknown;
  /** Required only when an ABSENT record exists and the check-in changes it to PRESENT (a correction). */
  readonly reason?: unknown;
}

export interface ManagerAttendanceInput {
  readonly status: unknown;
  /** Required when an existing record changes status (a correction); not needed for a first marking. */
  readonly reason?: unknown;
}

/** 0.82.0: a School Manager assigns a substitute Teacher to one session (the caller comes from the verified token). */
export interface SubstituteAssignmentInput {
  /** The substitute's Teacher record id. */
  readonly teacherId: unknown;
  /** Optional; kept on the substitution history and on the group's Teacher record. */
  readonly reason?: unknown;
}

/** 0.82.0: the outcome of a substitute change: the session's substitute now and the group's Teacher record that changed with it. */
export interface SubstituteChangeDto {
  readonly sessionId: string;
  /** The group's own Teacher (Module 18 record id). */
  readonly groupTeacherId: string;
  /** The substitute now (null after a removal). */
  readonly substituteTeacherId: string | null;
  /** The group's Teacher record after the change (ABSENT after an assignment, PRESENT after a removal). */
  readonly groupTeacherAttendance: AttendanceRecordDto;
}

export interface AttendanceListInput {
  readonly direction?: 'asc' | 'desc';
  readonly page: PageRequest;
}

/** What the system needs to know about a session that ended or was cancelled (all of it is in the Module 24 event). */
export interface SessionEndFacts {
  readonly sessionId: string;
  readonly schoolId: string;
  readonly groupId: string;
  /** The Teacher assigned to the session (Module 18 record id). */
  readonly teacherId: string;
  readonly occurrenceDate: string;
  readonly scheduledStart: Date;
}

export type SystemAbsenceOutcome = 'RECORDED' | 'CORRECTED' | 'UNCHANGED';

interface Change {
  readonly subjectId: string;
  readonly status: AttendanceStatus;
  readonly reason: unknown;
}

/** Internal signal: another request inserted the same (session, subject) first. The whole transaction rolls back and the operation is retried. */
class ConcurrentInsert extends Error {}

const MAX_ATTEMPTS = 3;

/**
 * Public application contract of Module 26 (Attendance, Master Specification §51) and the approved Module 26 decisions of the project owner.
 *
 *  - The assigned Teacher records STUDENT attendance in ONE atomic batch with ONE GPS reading, through Smart Guard (GPS, window, ownership, session not cancelled).
 *    Only students CURRENTLY assigned to the session's group may be included. Students nobody marks stay UNMARKED: they are never created or marked ABSENT automatically.
 *  - The Teacher checks themself in as PRESENT through Smart Guard; the School Manager may record or correct the Teacher's attendance.
 *  - A School Manager records or corrects student and Teacher attendance at ANY time, WITHOUT GPS (but never for a cancelled session).
 *  - THE ONE AUTOMATIC RULE (approved): a Teacher is ABSENT in a session they did not check in to when it is COMPLETED, and ABSENT in a session they CANCEL. The system
 *    records it (actor role SYSTEM) from the Module 24 events. Students are never marked automatically.
 *  - The first marking of a subject needs no reason. CHANGING an existing record is a correction: it needs a non-empty reason, keeps the previous value in the
 *    append-only history (actor, role, time, previous, new, reason) and publishes AttendanceCorrected. The same status again changes nothing.
 *  - Unique per (session, subject). Nothing is ever deleted. Cancelled sessions accept no attendance.
 *  - Notification delivery (e.g. the half-session reminder) is NOT here: it belongs to Modules 31-34 (docs/ATTENDANCE.md).
 * Route guards authorize first (roles, permissions, scope); this service adds ownership and business rules.
 */
export class AttendanceService {
  private readonly attendance: AttendanceRepository;
  private readonly sessions: AttendanceServiceDeps['sessions'];
  private readonly smartGuard: AttendanceServiceDeps['smartGuard'];
  private readonly teachers: AttendanceServiceDeps['teachers'];
  private readonly groups: AttendanceServiceDeps['groups'];
  private readonly schools: AttendanceServiceDeps['schools'];
  private readonly access: AttendanceServiceDeps['access'];
  private readonly unitOfWork: UnitOfWork;
  private readonly outbox: OutboxService;
  private readonly evaluationGuard: StudentEvaluationGuard | undefined;
  private readonly clock: Clock;

  constructor(deps: AttendanceServiceDeps) {
    this.attendance = deps.attendance;
    this.sessions = deps.sessions;
    this.smartGuard = deps.smartGuard;
    this.teachers = deps.teachers;
    this.groups = deps.groups;
    this.schools = deps.schools;
    this.access = deps.access;
    this.unitOfWork = deps.unitOfWork;
    this.outbox = deps.outbox;
    this.evaluationGuard = deps.evaluationGuard;
    this.clock = deps.clock ?? new SystemClock();
  }

  // ------------------------------------------------------------------------------------------ the assigned Teacher (Smart Guard)

  /** Records or corrects the attendance of several students of the session's group: all of it or none of it. */
  async recordStudentAttendance(sessionId: string, userId: string, input: StudentAttendanceInput): Promise<AttendanceBatchResultDto> {
    const changes = parseStudentChanges(input.records);
    const session = await this.guard(sessionId, userId, input.gps);
    return this.apply(session, { userId, role: 'TEACHER' }, 'STUDENT', changes, 'ALL');
  }

  /**
   * The Teacher records their own attendance as PRESENT. Only the group's own Teacher checks in: while a substitute is assigned Smart Guard refuses the group's Teacher (the
   * substitute acts), and the substitute is refused here (0.82.0: the School Manager's assignment is the substitute's attendance).
   */
  async checkInTeacher(sessionId: string, userId: string, input: TeacherCheckInInput): Promise<AttendanceBatchResultDto> {
    const session = await this.guard(sessionId, userId, input.gps, true);
    if (session.substituteTeacherId) throw attendanceError('ATTENDANCE_SUBSTITUTE_CHECK_IN_NOT_NEEDED');
    return this.apply(session, { userId, role: 'TEACHER' }, 'TEACHER', [{ subjectId: session.teacherId, status: 'PRESENT', reason: input.reason }], 'NONE');
  }

  // ------------------------------------------------------------------------------------------ the School Manager (no GPS)

  /** The School Manager records the session's Teacher as ABSENT/PRESENT or corrects the Teacher's record, at any time. */
  async setTeacherAttendanceByManager(sessionId: string, managerUserId: string, input: ManagerAttendanceInput): Promise<AttendanceBatchResultDto> {
    const status = parseStatus(input.status);
    const session = await this.openSession(sessionId);
    // 0.82.0: while a substitute covers the session the group's Teacher stays ABSENT; recording them PRESENT is done by removing the substitute.
    if (status === 'PRESENT' && session.substituteTeacherId) throw attendanceError('ATTENDANCE_SUBSTITUTE_ACTIVE');
    return this.apply(session, { userId: managerUserId, role: 'SCHOOL_MANAGER' }, 'TEACHER', [{ subjectId: session.teacherId, status, reason: input.reason }], 'NONE');
  }

  /** The School Manager records or corrects ONE student's attendance, at any time. A student without a record must currently be assigned to the group. */
  async setStudentAttendanceByManager(sessionId: string, studentId: string, managerUserId: string, input: ManagerAttendanceInput): Promise<AttendanceBatchResultDto> {
    const status = parseStatus(input.status);
    const session = await this.openSession(sessionId);
    return this.apply(session, { userId: managerUserId, role: 'SCHOOL_MANAGER' }, 'STUDENT', [{ subjectId: studentId, status, reason: input.reason }], 'NEW_ONLY');
  }

  // ------------------------------------------------------------------------------------------ the substitute Teacher (0.82.0, owner decision of 2026-12-09)

  /**
   * The School Manager assigns a substitute Teacher to ONE session (the group's own Teacher did not come) and, in the SAME transaction, records the group's Teacher ABSENT
   * for it (a first marking, or a correction of an earlier record with the given reason or `SUBSTITUTE_ASSIGNED`). The substitution rules (window, eligibility, timetable
   * conflicts) are Module 24's. From then on the substitute is the session's acting Teacher for every protected action.
   */
  async assignSubstitute(sessionId: string, managerUserId: string, input: SubstituteAssignmentInput): Promise<SubstituteChangeDto> {
    const assign = this.sessions.assignSubstitute;
    if (!assign) throw new Error('AttendanceService was built without Module 24 substitute writes');
    if (typeof input.teacherId !== 'string' || input.teacherId.trim() === '') throw attendanceError('ATTENDANCE_INVALID_RECORD');
    const teacherId = input.teacherId;
    const reason = typeof input.reason === 'string' && input.reason.trim() !== '' ? input.reason : SUBSTITUTE_ASSIGNED_REASON;
    return this.withRetry(() =>
      this.unitOfWork.run(async (tx) => {
        const { session } = await assign.call(this.sessions, { sessionId, substituteTeacherId: teacherId, actorUserId: managerUserId, reason: input.reason }, tx);
        const [result] = await this.applyIn(tx, session, { userId: managerUserId, role: 'SCHOOL_MANAGER' }, 'TEACHER', [{ subjectId: session.teacherId, status: 'ABSENT', reason }], 'NONE');
        return { sessionId: session.id, groupTeacherId: session.teacherId, substituteTeacherId: session.substituteTeacherId ?? null, groupTeacherAttendance: result!.record };
      }),
    );
  }

  /**
   * The School Manager removes the substitute (the group's Teacher arrived late) and, in the SAME transaction, records the group's Teacher PRESENT (a correction of the ABSENT
   * recorded at the assignment, with the given reason or `SUBSTITUTE_REMOVED`). The removed substitute is not counted as having covered the session; what they recorded stays.
   */
  async removeSubstitute(sessionId: string, managerUserId: string, input: { readonly reason?: unknown } = {}): Promise<SubstituteChangeDto> {
    const remove = this.sessions.removeSubstitute;
    if (!remove) throw new Error('AttendanceService was built without Module 24 substitute writes');
    const reason = typeof input.reason === 'string' && input.reason.trim() !== '' ? input.reason : SUBSTITUTE_REMOVED_REASON;
    return this.withRetry(() =>
      this.unitOfWork.run(async (tx) => {
        const { session } = await remove.call(this.sessions, { sessionId, actorUserId: managerUserId, reason: input.reason }, tx);
        const [result] = await this.applyIn(tx, session, { userId: managerUserId, role: 'SCHOOL_MANAGER' }, 'TEACHER', [{ subjectId: session.teacherId, status: 'PRESENT', reason }], 'NONE');
        return { sessionId: session.id, groupTeacherId: session.teacherId, substituteTeacherId: null, groupTeacherAttendance: result!.record };
      }),
    );
  }

  // ------------------------------------------------------------------------------------------ the one automatic rule (the system, from Module 24 events)

  /**
   * A COMPLETED session whose 30-minute post-end window has closed (driven by `markTeacherAbsentForSessionsPastWindow`, no longer by the COMPLETED event itself): a Teacher
   * with NO attendance record for it is ABSENT (created by the SYSTEM, AttendanceRecorded). An existing record (PRESENT or ABSENT,
   * by the Teacher or the School Manager) is never touched. Idempotent: delivered twice, it changes nothing the second time.
   */
  markTeacherAbsentForCompletedSession(facts: SessionEndFacts): Promise<SystemAbsenceOutcome> {
    return this.systemTeacherAbsence(facts, false);
  }

  /**
   * 0.79.0 (owner decision of 2026-12-06): the Teacher may record attendance until POST_SESSION_WINDOW_MINUTES (30) after the scheduled end, so the system no longer marks the
   * Teacher ABSENT when the session is COMPLETED. It does so once that window has closed: this reads the COMPLETED sessions that ended at least 30 minutes ago, after `after`
   * (the caller keeps the cursor), and applies the SAME idempotent rule as `markTeacherAbsentForCompletedSession` to each: a Teacher with no record is ABSENT (actor SYSTEM);
   * an existing record (PRESENT or ABSENT, by the Teacher or the School Manager) is never touched. Stops at the first failure so the cursor never passes a session that was not
   * handled (it is retried by the next call). Returns the new cursor and the counts.
   */
  async markTeacherAbsentForSessionsPastWindow(after: EndedSessionCursor, limit: number): Promise<{ processed: number; recorded: number; failed: number; cursor: EndedSessionCursor; more: boolean }> {
    const list = this.sessions.listCompletedSessionsEndedBetween;
    if (!list) throw new Error('AttendanceService: the sessions dependency has no listCompletedSessionsEndedBetween');
    const cutoff = new Date(this.clock.now().getTime() - POST_SESSION_WINDOW_MINUTES * 60_000);
    const rows = await list.call(this.sessions, after, cutoff, limit);
    let cursor = after;
    let recorded = 0;
    let processed = 0;
    for (const row of rows) {
      try {
        const outcome = await this.markTeacherAbsentForCompletedSession({ sessionId: row.id, schoolId: row.schoolId, groupId: row.groupId, teacherId: row.teacherId, occurrenceDate: row.occurrenceDate, scheduledStart: row.scheduledStart });
        if (outcome === 'RECORDED') recorded += 1;
      } catch {
        return { processed, recorded, failed: 1, cursor, more: false };
      }
      processed += 1;
      cursor = { scheduledEnd: row.scheduledEnd, id: row.id };
    }
    return { processed, recorded, failed: 0, cursor, more: rows.length >= limit };
  }

  /**
   * The Teacher CANCELLED the session: the Teacher is ABSENT in it. No record -> ABSENT is recorded; an existing PRESENT record (the Teacher had checked in) is changed to
   * ABSENT as a CORRECTION by the SYSTEM, with the previous value kept in the append-only history. A cancellation by the system (retired schedule slot) never calls this.
   * Idempotent.
   */
  markTeacherAbsentForSessionCancelledByTeacher(facts: SessionEndFacts): Promise<SystemAbsenceOutcome> {
    return this.systemTeacherAbsence(facts, true);
  }

  private async systemTeacherAbsence(facts: SessionEndFacts, overridePresent: boolean): Promise<SystemAbsenceOutcome> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.unitOfWork.run(async (tx): Promise<SystemAbsenceOutcome> => {
          const [existing] = await this.attendance.lockSubjects(facts.sessionId, 'TEACHER', [facts.teacherId], tx);
          if (!existing) {
            const record = AttendanceRecord.record({
              sessionId: facts.sessionId, schoolId: facts.schoolId, groupId: facts.groupId, subjectType: 'TEACHER', subjectId: facts.teacherId, status: 'ABSENT',
              occurrenceDate: facts.occurrenceDate, scheduledStart: facts.scheduledStart, actorUserId: SYSTEM_ACTOR_ID, actorRole: 'SYSTEM', clock: this.clock,
            });
            if (!(await this.attendance.insertIfAbsent(record, tx))) throw new ConcurrentInsert();
            await this.outbox.publishFrom(record, tx);
            return 'RECORDED';
          }
          if (!overridePresent || existing.snapshot.status === 'ABSENT') return 'UNCHANGED';
          const correction = existing.correct({ status: 'ABSENT', reason: SYSTEM_CANCELLATION_REASON, actorUserId: SYSTEM_ACTOR_ID, actorRole: 'SYSTEM', clock: this.clock });
          if (!correction) return 'UNCHANGED';
          await this.attendance.applyCorrection(existing, correction, tx);
          await this.outbox.publishFrom(existing, tx);
          return 'CORRECTED';
        });
      } catch (error) {
        if (!(error instanceof ConcurrentInsert)) throw error;
        if (attempt >= MAX_ATTEMPTS) throw attendanceError('ATTENDANCE_CONCURRENT_CHANGE');
      }
    }
  }

  // ------------------------------------------------------------------------------------------ reads

  /**
   * A session's attendance: the Teacher's record and the students' records (unmarked students simply have no record). Only the Teacher assigned to the session
   * or the School Manager of its school (the route guard already checked the role and scope).
   */
  async getSessionAttendance(sessionId: string, userId: string, tx?: TransactionContext, actor?: ActingContext): Promise<SessionAttendanceDto> {
    const session = await this.sessions.getSession(sessionId);
    const teacher = await this.teachers.findByUserId(userId, tx);
    // 0.82.0: the group's Teacher and the session's current substitute both read it.
    const isSessionTeacher = teacher !== undefined && (teacher.id === session.teacherId || teacher.id === actingTeacherOf(session));
    const isRegionManager =
      actor?.role === 'REGION_MANAGER' && this.access !== undefined && (await this.access.canManage({ userId, role: 'REGION_MANAGER', schoolId: session.schoolId, activeEntityId: actor.activeEntityId }, tx));
    if (!isSessionTeacher && !isRegionManager && !(await this.schools.isSchoolManager(userId, session.schoolId, tx))) throw attendanceError('ATTENDANCE_READ_NOT_ALLOWED');
    const records = (await this.attendance.listBySession(sessionId, tx)).map(toAttendanceDto);
    return {
      sessionId,
      teacher: records.find((r) => r.subjectType === 'TEACHER') ?? null,
      students: records.filter((r) => r.subjectType === 'STUDENT'),
      substituteTeacherId: session.substituteTeacherId ?? null,
    };
  }

  /** A student's attendance over time (the route guard allows the School Manager of the school and the student's own Parent). Newest session first by default. */
  /** Read-only aggregate for reports (Module 38). The caller (the report) has already proven every id lies inside the requester's scope and applies the student join date (§67). */
  summarizeForReport(query: AttendanceReportQuery): Promise<AttendanceReportRow[]> {
    return this.attendance.summarizeForReport(query);
  }

  /**
   * Read-only, for the School Manager dashboard (Module 16, 0.76.0): the current status of every PERSISTED record (Teacher and students) of the given sessions. A missing
   * record is simply not returned (unmarked); this never infers an absence. The caller has already authorized the school the sessions belong to.
   */
  listStatusesOfSessions(sessionIds: readonly string[], tx?: TransactionContext): Promise<SessionAttendanceStatusRow[]> {
    return this.attendance.listStatusesOfSessions(sessionIds, tx);
  }

  async listStudentAttendance(studentId: string, input: AttendanceListInput, tx?: TransactionContext): Promise<PageResult<AttendanceRecordDto>> {
    const { items, total } = await this.attendance.listByStudent(studentId, input.direction ?? 'desc', input.page, tx);
    return buildPageResult(items.map(toAttendanceDto), total, input.page);
  }

  /** The correction history of a session (append-only). Used by tests now and by the History & Audit module (35) later; no endpoint exposes it yet. */
  listCorrectionsOfSession(sessionId: string, tx?: TransactionContext): Promise<AttendanceCorrection[]> {
    return this.attendance.listCorrectionsOfSession(sessionId, tx);
  }

  /**
   * For Module 29 (Evaluations), INSIDE the caller's transaction: the status of each of these students for the session (students without a record are simply absent from
   * the map: UNMARKED, never ABSENT). It reads with a LOCKING read (`FOR UPDATE`), so the caller sees the latest committed status and holds the rows until it ends.
   */
  async lockStudentStatuses(sessionId: string, studentIds: readonly string[], tx: TransactionContext): Promise<ReadonlyMap<string, AttendanceStatus>> {
    const rows = await this.attendance.lockSubjects(sessionId, 'STUDENT', studentIds, tx);
    return new Map(rows.map((r) => [r.snapshot.subjectId, r.snapshot.status]));
  }

  /** The statuses of the students that have a record for the session (a plain read, for reminders and reports; students without a record are UNMARKED). */
  async listStudentStatuses(sessionId: string, tx?: TransactionContext): Promise<ReadonlyMap<string, AttendanceStatus>> {
    const rows = await this.attendance.listBySession(sessionId, tx);
    return new Map(rows.filter((r) => r.snapshot.subjectType === 'STUDENT').map((r) => [r.snapshot.subjectId, r.snapshot.status]));
  }

  /** The group of a session (the routes authorize against it). Module 24's NOT_FOUND for an unknown session. */
  findGroupIdOfSession(sessionId: string): Promise<string> {
    return this.sessions.findGroupIdOf(sessionId);
  }

  // ------------------------------------------------------------------------------------------ internals

  /** Smart Guard for a protected Teacher action. The Teacher comes from the verified user id; a user who is not a Teacher is refused like any other non-owner. */
  /** 0.94.0 (owner decision of 2026-12-21): GPS is required ONLY for the Teacher's own check-in; recording students needs the time window and ownership only. */
  private async guard(sessionId: string, userId: string, gps: unknown, requireGps = false): Promise<ClassSessionDto> {
    const teacher = await this.teachers.findByUserId(userId);
    if (!teacher) throw smartGuardError('SMART_GUARD_NOT_SESSION_TEACHER');
    await this.smartGuard.check({ teacherId: teacher.id, sessionId, gps, requireGps });
    return this.sessions.getSession(sessionId);
  }

  /** The session for a School Manager action: it must exist and must not be cancelled. */
  private async openSession(sessionId: string): Promise<ClassSessionDto> {
    const session = await this.sessions.getSession(sessionId);
    if (session.status === 'CANCELLED') throw attendanceError('ATTENDANCE_SESSION_CANCELLED');
    return session;
  }

  /** Is every one of these students currently assigned to the session's group? (Module 20's assignment history: the open assignment is the current one.) */
  private async assertCurrentlyAssigned(groupId: string, studentIds: readonly string[]): Promise<void> {
    const missing: string[] = [];
    for (const studentId of studentIds) {
      const history = await this.groups.listAssignmentHistoryOfStudent(studentId);
      if (!history.some((a) => a.groupId === groupId && a.unassignedAt === null)) missing.push(studentId);
    }
    if (missing.length > 0) throw attendanceError('ATTENDANCE_STUDENT_NOT_IN_GROUP', { studentIds: missing });
  }

  /**
   * Plans every change first (so ANY invalid item rejects the whole request before anything is written), then writes them all in ONE transaction: a first marking
   * creates the record (AttendanceRecorded); a different status on an existing record is a correction (reason required, history entry, AttendanceCorrected); the same
   * status changes nothing. A concurrent insert of the same (session, subject) rolls everything back and the operation is retried (up to 3 attempts).
   */
  private async apply(
    session: ClassSessionDto,
    actor: { userId: string; role: ActorRole },
    subjectType: SubjectType,
    changes: readonly Change[],
    roster: 'ALL' | 'NEW_ONLY' | 'NONE',
  ): Promise<AttendanceBatchResultDto> {
    if (session.status === 'CANCELLED') throw attendanceError('ATTENDANCE_SESSION_CANCELLED');
    if (roster === 'ALL') await this.assertCurrentlyAssigned(session.groupId, changes.map((c) => c.subjectId));
    const results = await this.withRetry(() => this.unitOfWork.run((tx) => this.applyIn(tx, session, actor, subjectType, changes, roster)));
    return { sessionId: session.id, results };
  }

  /** A concurrent insert of the same (session, subject) rolls everything back and the whole operation is retried (up to 3 attempts). */
  private async withRetry<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof ConcurrentInsert)) throw error;
        if (attempt >= MAX_ATTEMPTS) throw attendanceError('ATTENDANCE_CONCURRENT_CHANGE');
      }
    }
  }

  /** The planning and writing of `apply`, inside the caller's transaction (0.82.0: also used by the substitute use cases, which change Module 24 in the same transaction). */
  private async applyIn(
    tx: TransactionContext,
    session: ClassSessionDto,
    actor: { userId: string; role: ActorRole },
    subjectType: SubjectType,
    changes: readonly Change[],
    roster: 'ALL' | 'NEW_ONLY' | 'NONE',
  ): Promise<AttendanceChangeResultDto[]> {
    if (session.status === 'CANCELLED') throw attendanceError('ATTENDANCE_SESSION_CANCELLED');
    // Approved Module 29 rule: a student who already has an evaluation cannot be marked ABSENT. Marking ABSENT first takes the SESSION row lock (the same lock Module 29's
    // evaluation writes take first), so the two can never interleave; the veto below then reads with a locking read. Writing PRESENT needs neither.
    const markingStudentAbsent = subjectType === 'STUDENT' && changes.some((c) => c.status === 'ABSENT');
    if (markingStudentAbsent) await this.sessions.lockSession(session.id, tx);
    const existing = new Map((await this.attendance.lockSubjects(session.id, subjectType, changes.map((c) => c.subjectId), tx)).map((r) => [r.snapshot.subjectId, r]));
    if (roster === 'NEW_ONLY') await this.assertCurrentlyAssigned(session.groupId, changes.filter((c) => !existing.has(c.subjectId)).map((c) => c.subjectId));

    // Phase 1: plan (pure). Any error here leaves nothing written.
    const planned = changes.map((change) => {
      const current = existing.get(change.subjectId);
      if (!current) {
        const record = AttendanceRecord.record({
          sessionId: session.id, schoolId: session.schoolId, groupId: session.groupId, subjectType, subjectId: change.subjectId, status: change.status,
          occurrenceDate: session.occurrenceDate, scheduledStart: session.scheduledStart, actorUserId: actor.userId, actorRole: actor.role, clock: this.clock,
        });
        return { change, record, correction: undefined as AttendanceCorrection | undefined, isNew: true };
      }
      const correction = current.correct({ status: change.status, reason: change.reason, actorUserId: actor.userId, actorRole: actor.role, clock: this.clock });
      return { change, record: current, correction, isNew: false };
    });

    if (markingStudentAbsent && this.evaluationGuard) {
      const becomingAbsent = planned.filter((p) => p.change.status === 'ABSENT' && (p.isNew || p.correction !== undefined)).map((p) => p.change.subjectId);
      if (becomingAbsent.length > 0) {
        const evaluated = await this.evaluationGuard.findEvaluatedStudents(session.id, becomingAbsent, tx);
        if (evaluated.length > 0) throw attendanceError('ATTENDANCE_STUDENT_ALREADY_EVALUATED', { studentIds: [...evaluated] });
      }
    }

    // Phase 2: write (one transaction).
    const out: AttendanceChangeResultDto[] = [];
    for (const p of planned) {
      if (p.isNew) {
        if (!(await this.attendance.insertIfAbsent(p.record, tx))) throw new ConcurrentInsert();
        await this.outbox.publishFrom(p.record, tx);
        out.push({ subjectId: p.change.subjectId, outcome: 'RECORDED', record: toAttendanceDto(p.record) });
      } else if (p.correction) {
        await this.attendance.applyCorrection(p.record, p.correction, tx);
        await this.outbox.publishFrom(p.record, tx);
        out.push({ subjectId: p.change.subjectId, outcome: 'CORRECTED', record: toAttendanceDto(p.record) });
      } else {
        out.push({ subjectId: p.change.subjectId, outcome: 'UNCHANGED', record: toAttendanceDto(p.record) });
      }
    }
    return out;
  }
}

function parseStatus(value: unknown): AttendanceStatus {
  if (!isAttendanceStatus(value)) throw attendanceError('ATTENDANCE_INVALID_STATUS');
  return value;
}

/** Validates the batch before anything else: 1..200 records, each `{ studentId, status, reason? }`, no student twice. */
function parseStudentChanges(records: unknown): Change[] {
  if (!Array.isArray(records) || records.length === 0) throw attendanceError('ATTENDANCE_RECORDS_REQUIRED');
  if (records.length > MAX_BATCH_RECORDS) throw attendanceError('ATTENDANCE_TOO_MANY_RECORDS', { max: MAX_BATCH_RECORDS }, { max: MAX_BATCH_RECORDS });
  const seen = new Set<string>();
  return records.map((item: unknown) => {
    const rec = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    if (typeof rec.studentId !== 'string' || rec.studentId.trim() === '') throw attendanceError('ATTENDANCE_INVALID_RECORD');
    const status = parseStatus(rec.status);
    if (seen.has(rec.studentId)) throw attendanceError('ATTENDANCE_DUPLICATE_STUDENT', { studentId: rec.studentId });
    seen.add(rec.studentId);
    return { subjectId: rec.studentId, status, reason: rec.reason };
  });
}

/** The read-only aggregate Module 38 (Reports) depends on. */
export type AttendanceReportLookup = Pick<AttendanceService, 'summarizeForReport'>;
