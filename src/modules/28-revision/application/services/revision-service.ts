import { SystemClock, buildPageResult, type Clock, type PageRequest, type PageResult, type TransactionContext, type UnitOfWork } from '../../../00-shared-kernel/public';
import type { OutboxService } from '../../../06-domain-events-outbox/public';
import type { SchoolLookup } from '../../../16-schools/public';
import type { TeacherLookup } from '../../../18-teachers/public';
import type { GroupService } from '../../../20-groups/public';
import { actingTeacherOf, type ClassSessionDto, type ClassSessionService } from '../../../24-sessions/public';
import { POST_SESSION_WINDOW_MINUTES, smartGuardError, type SmartGuard } from '../../../25-smart-guard/public';
import { RevisionAssignment, subjectKeyOf } from '../../domain/entities/revision-assignment';
import type { AssignmentHistoryEntry } from '../../domain/entities/revision-assignment';
import { RevisionRecord, type RevisionCorrection } from '../../domain/entities/revision-record';
import { RevisionRepeatMark } from '../../domain/entities/revision-repeat-mark';
import { MAX_SYLLABUS_AMOUNT, RevisionSyllabus, type SyllabusHistoryEntry } from '../../domain/entities/revision-syllabus';
import { revisionError } from '../../domain/errors/revision-errors';
import { MAX_BATCH_RECORDS, REVISION_UNITS, sameQuranRange, type RevisionRange, type RevisionUnit } from '../../domain/value-objects/revision-range';
import {
  toAssignmentDto, toRecordDto, toRepeatMarkDto, toSyllabusDto, type AsAssignedResultDto, type AssignmentDto, type RecordBatchResultDto, type RecordCorrectionResultDto, type RecordDto,
  type RepeatMarkDto, type ScheduledRevisionDto, type SessionRevisionDto, type SetSyllabusResultDto, type SyllabusDto,
} from '../dto/revision-dto';
import type { RevisionReportQuery, RevisionReportRow, RevisionRepository } from '../ports/revision-repository';
import type { RevisionSyllabusRepository } from '../ports/revision-syllabus-repository';
import type { RevisionRangeResolver } from './revision-range-resolver';
import type { RevisionSyllabusPlanner } from './revision-syllabus-planner';
import type { RangeDirection } from '../../../22-quran-range-engine/public';

export interface RevisionServiceDeps {
  readonly revision: RevisionRepository;
  /** Module 24: the session (times, school, group, Teacher, status). */
  readonly sessions: Pick<ClassSessionService, 'getSession' | 'findGroupIdOf'>;
  /** Module 25: recording and correcting go through it (GPS, time window, ownership, session not cancelled). */
  readonly smartGuard: Pick<SmartGuard, 'check'>;
  readonly teachers: Pick<TeacherLookup, 'findByUserId'>;
  /** Module 20: the group's learning mode (GROUP = collective, INDIVIDUAL) and who is currently assigned. */
  readonly groups: Pick<GroupService, 'getGroup' | 'listAssignmentHistoryOfStudent'>;
  readonly schools: Pick<SchoolLookup, 'isSchoolManager'>;
  /** Turns the entered range (start + unit + amount, or From Surah X to Surah Y) into a Module 22 request and calculates it there. */
  readonly ranges: Pick<RevisionRangeResolver, 'resolve'>;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  readonly clock?: Clock;
  /** 0.93.0: the revision syllabi and the repeat marks. Without it there is no syllabus (the Teacher defines every assignment, as before 0.93.0). */
  readonly syllabi?: RevisionSyllabusRepository;
  /** 0.93.0: the next portion of a syllabus (required with `syllabi` for the automatic assignments). */
  readonly planner?: Pick<RevisionSyllabusPlanner, 'next'>;
}

/** 0.93.0: what the School Manager sends to set (define or change) a syllabus. */
export interface SetSyllabusInput {
  /** INDIVIDUAL group: the student. GROUP-mode group: must be absent. */
  readonly studentId?: unknown;
  /** The whole syllabus: one range of form A or B, or `{ parts: [...] }` (several parts). */
  readonly range: unknown;
  /** The portion of each session: `amount` units of `unit` (AYAHS, PAGES, QUARTERS, SURAHS). */
  readonly unit: unknown;
  readonly amount: unknown;
}
/** 0.93.0: whose repeat the Teacher marks or withdraws. GROUP-mode group: no students (the whole group). INDIVIDUAL group: the students. */
export interface RepeatInput {
  readonly studentIds?: unknown;
}
/** 0.93.0: the repeats of a session after a mark / withdrawal. */
export interface SessionRepeatsDto {
  readonly sessionId: string;
  readonly repeats: readonly RepeatMarkDto[];
}

export interface GpsInput {
  readonly gps: unknown;
}
export interface DefineAssignmentInput {
  /** INDIVIDUAL group: the student. GROUP-mode group: must be absent. */
  readonly studentId?: unknown;
  /** `{ unit, start, amount, direction }` (+ `surah` for AYAHS) or `{ fromSurah, toSurah }`. */
  readonly range: unknown;
}
/** 0.90.0 (owner decision of 2026-12-16): the students whose scheduled assignment is recorded exactly as assigned (the range comes from the assignment, never from a client). */
export interface RecordAsAssignedInput extends GpsInput {
  readonly studentIds: readonly string[];
}
export interface RecordRevisionInput extends GpsInput {
  /** `[{ studentId, range }]`. */
  readonly records: unknown;
}
export interface CorrectRecordInput extends GpsInput {
  readonly range: unknown;
  /** Optional (not required by the approved decisions). */
  readonly reason?: unknown;
}
export interface StudentRecordsInput {
  readonly direction?: 'asc' | 'desc';
  readonly page: PageRequest;
}

interface RecordSummary {
  readonly assignmentId: string | null;
  readonly matches: boolean | null;
}

/**
 * Public application contract of Module 28 (Revision, Master Specification §49) and the approved Module 28 decisions of the project owner.
 *
 *  - ASSIGNMENT. The session's Teacher defines the assignment of the NEXT session DURING the current one; modifying or cancelling it is possible only while the current
 *    session is IN_PROGRESS, after that it is final and immutable. Changes are kept in an append-only history. GROUP-mode (collective) group: ONE shared assignment, never one
 *    per student. INDIVIDUAL group: one independent assignment per student. The assignment belongs to the group/student, not to a session, so it stays available for the next
 *    ACTUAL session: a cancelled, rescheduled or Teacher-absent session never discards or alters it.
 *  - EVALUATION. A record is evaluated against the assignment in effect for the student; `matchesAssignment` is computed from the ranges (never sent by a client): only exactly
 *    the assigned range fulfils it. An unfulfilled assignment stays pending in full (the ENTIRE original assignment is repeated, never only the unfinished part): in an
 *    INDIVIDUAL group the Teacher cannot define a different next assignment for a student who did not fulfil it.
 *  - RECORDING. Only the assigned Teacher, through Smart Guard (GPS), in one atomic batch. A School Manager cannot record or correct. Overlapping ranges are valid and every
 *    record is independent. Nothing is ever deleted.
 *  - CORRECTION. Only the session's Teacher, through Smart Guard, only while that session is in progress; the original is kept in an append-only history.
 *  - READS. For the reminder of §63: `getScheduledRevision(sessionId)` (public, no user): what is scheduled for a session and which records exist. Nothing is notified here.
 * Route guards authorize first (roles, permissions, scope); this service adds ownership, the session window and the business rules.
 */
export class RevisionService {
  private readonly repo: RevisionRepository;
  private readonly sessions: RevisionServiceDeps['sessions'];
  private readonly smartGuard: RevisionServiceDeps['smartGuard'];
  private readonly teachers: RevisionServiceDeps['teachers'];
  private readonly groups: RevisionServiceDeps['groups'];
  private readonly schools: RevisionServiceDeps['schools'];
  private readonly ranges: RevisionServiceDeps['ranges'];
  private readonly unitOfWork: UnitOfWork;
  private readonly outbox: OutboxService;
  private readonly clock: Clock;
  private readonly syllabi: RevisionSyllabusRepository | undefined;
  private readonly planner: Pick<RevisionSyllabusPlanner, 'next'> | undefined;

  constructor(deps: RevisionServiceDeps) {
    this.repo = deps.revision;
    this.sessions = deps.sessions;
    this.smartGuard = deps.smartGuard;
    this.teachers = deps.teachers;
    this.groups = deps.groups;
    this.schools = deps.schools;
    this.ranges = deps.ranges;
    this.unitOfWork = deps.unitOfWork;
    this.outbox = deps.outbox;
    this.clock = deps.clock ?? new SystemClock();
    this.syllabi = deps.syllabi;
    this.planner = deps.planner;
  }

  // ------------------------------------------------------------------------------------------ assignments (the session's Teacher, during the session)

  /** Defines the assignment of the next session during the current (IN_PROGRESS) session. */
  async defineAssignment(sessionId: string, userId: string, input: DefineAssignmentInput): Promise<AssignmentDto> {
    const session = await this.sessions.getSession(sessionId);
    const teacherId = await this.requireSessionTeacher(userId, session);
    this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
    const group = await this.groups.getGroup(session.groupId);
    const studentId = this.parseSubject(group.learningMode, input.studentId);
    if (studentId !== null) await this.assertCurrentlyAssigned(session.groupId, [studentId]);
    await this.assertNoActiveSyllabus(session.groupId, studentId);
    const range = await this.calculate(input.range, group.progression);
    return this.unitOfWork.run(async (tx) => {
      const locked = await this.repo.lockAssignmentsDefinedInSession(session.id, tx);
      if (locked.some((a) => a.snapshot.status === 'ACTIVE' && a.snapshot.studentId === studentId)) throw revisionError('REVISION_ASSIGNMENT_ALREADY_DEFINED');
      if (studentId !== null) await this.assertRepeatRespected(session.id, studentId, range, tx);
      const { assignment, history } = RevisionAssignment.define({
        schoolId: session.schoolId, groupId: session.groupId, studentId, definedInSessionId: session.id, teacherId, actorUserId: userId, range, clock: this.clock,
      });
      if (!(await this.repo.insertAssignment(assignment, history, tx))) throw revisionError('REVISION_ASSIGNMENT_ALREADY_DEFINED');
      await this.outbox.publishFrom(assignment, tx);
      return toAssignmentDto(assignment);
    });
  }

  /** Changes the range of an assignment, while its defining session is still in progress. */
  async modifyAssignment(assignmentId: string, userId: string, input: { readonly range: unknown }): Promise<AssignmentDto> {
    // 0.89.0: the range takes the direction of the assignment's group.
    const found = await this.repo.findAssignment(assignmentId);
    if (!found) throw revisionError('REVISION_ASSIGNMENT_NOT_FOUND');
    // 0.93.0: while a syllabus is active the next assignment comes from it (cancelling the Teacher's own is still possible).
    await this.assertNoActiveSyllabus(found.snapshot.groupId, found.snapshot.studentId);
    const range = await this.calculate(input.range, (await this.groups.getGroup(found.snapshot.groupId)).progression);
    return this.changeAssignment(assignmentId, userId, async (assignment, session, tx) => {
      if (assignment.snapshot.studentId !== null) await this.assertRepeatRespected(session.id, assignment.snapshot.studentId, range, tx);
      const entry = assignment.modify({ range, actorUserId: userId, clock: this.clock });
      return entry;
    });
  }

  /** Cancels an assignment, while its defining session is still in progress. It is kept (status CANCELLED) with its history; nothing is deleted. */
  async cancelAssignment(assignmentId: string, userId: string): Promise<AssignmentDto> {
    return this.changeAssignment(assignmentId, userId, async (assignment) => assignment.cancel({ actorUserId: userId, clock: this.clock }));
  }

  private async changeAssignment(
    assignmentId: string,
    userId: string,
    change: (assignment: RevisionAssignment, session: ClassSessionDto, tx: TransactionContext) => Promise<AssignmentHistoryEntry>,
  ): Promise<AssignmentDto> {
    const existing = await this.repo.findAssignment(assignmentId);
    if (!existing) throw revisionError('REVISION_ASSIGNMENT_NOT_FOUND');
    const session = await this.sessions.getSession(existing.snapshot.definedInSessionId);
    await this.requireSessionTeacher(userId, session);
    this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
    return this.unitOfWork.run(async (tx) => {
      const assignment = await this.repo.lockAssignment(assignmentId, tx);
      if (!assignment) throw revisionError('REVISION_ASSIGNMENT_NOT_FOUND');
      if (assignment.snapshot.status === 'CANCELLED') throw revisionError('REVISION_ASSIGNMENT_CANCELLED');
      this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
      const entry = await change(assignment, session, tx);
      await this.repo.applyAssignmentChange(assignment, entry, tx);
      await this.outbox.publishFrom(assignment, tx);
      return toAssignmentDto(assignment);
    });
  }

  // ------------------------------------------------------------------------------------------ recording (the assigned Teacher, Smart Guard)

  /** Records the revision of several students of the session's group: all of it or none of it. */
  async recordRevision(sessionId: string, userId: string, input: RecordRevisionInput): Promise<RecordBatchResultDto> {
    const items = parseRecordItems(input.records);
    const session = await this.guard(sessionId, userId, input.gps);
    if (session.status === 'CANCELLED') throw revisionError('REVISION_SESSION_CANCELLED');
    await this.assertCurrentlyAssigned(session.groupId, [...new Set(items.map((i) => i.studentId))]);
    const group = await this.groups.getGroup(session.groupId);
    const calculated: Array<{ studentId: string; range: RevisionRange }> = [];
    for (const item of items) calculated.push({ studentId: item.studentId, range: await this.calculate(item.range, group.progression) });

    return this.unitOfWork.run(async (tx) => {
      const nextAssignments = await this.repo.lockAssignmentsDefinedInSession(session.id, tx);
      const scheduled = await this.scheduledAssignments(session, group.learningMode, tx);
      const existing = await this.repo.listRecordsBySession(session.id, tx);
      const summaries = new Map<string, RecordSummary[]>();
      for (const r of existing) push(summaries, r.snapshot.studentId, { assignmentId: r.snapshot.assignmentId, matches: r.snapshot.matchesAssignment });

      const created: RevisionRecord[] = [];
      for (const item of calculated) {
        const assignment = group.learningMode === 'INDIVIDUAL' ? scheduled.find((a) => a.snapshot.studentId === item.studentId) : scheduled.find((a) => a.snapshot.studentId === null);
        const matches = assignment ? sameQuranRange(item.range, assignment.snapshot.range) : null;
        const record = RevisionRecord.record({
          sessionId: session.id, schoolId: session.schoolId, groupId: session.groupId, studentId: item.studentId, assignmentId: assignment ? assignment.snapshot.id : null,
          range: item.range, matchesAssignment: matches, actorUserId: userId, clock: this.clock,
        });
        created.push(record);
        push(summaries, item.studentId, { assignmentId: assignment ? assignment.snapshot.id : null, matches });
      }
      if (group.learningMode === 'INDIVIDUAL') {
        for (const studentId of new Set(created.map((r) => r.snapshot.studentId))) this.assertNoConflictingNext(studentId, summaries.get(studentId) ?? [], scheduled, nextAssignments);
      }
      await this.repo.insertRecords(created, session.scheduledStart, tx);
      for (const record of created) await this.outbox.publishFrom(record, tx);
      return { sessionId: session.id, results: created.map((r) => ({ studentId: r.snapshot.studentId, outcome: 'RECORDED' as const, record: toRecordDto(r) })) };
    });
  }

  /**
   * 0.90.0 (owner decision of 2026-12-16): records, for each student, the revision of the assignment SCHEDULED for the session (the shared one of a GROUP-mode group, the
   * student's own in an INDIVIDUAL group) with EXACTLY that assignment's range, so `matchesAssignment` is true. Called by Module 29 inside its evaluation transaction (this
   * Unit of Work run joins it). The rules are those of `recordRevision` unchanged: the session's Teacher through Smart Guard (the same GPS reading), a non-cancelled session,
   * students currently in the group, the conflicting-next-assignment rule of an INDIVIDUAL group, the RevisionRecorded event (and so the same audit and notifications).
   *  - A student without a scheduled assignment: NOTHING is written and the student is listed in `studentsWithoutAssignment` (the caller refuses the whole request).
   *  - A student who already has a record of this session fulfilling the same assignment: nothing new is written (ALREADY_RECORDED, that record is returned).
   */
  async recordAsAssigned(sessionId: string, userId: string, input: RecordAsAssignedInput): Promise<AsAssignedResultDto> {
    const studentIds = [...new Set(input.studentIds)];
    if (studentIds.length === 0) return { sessionId, studentsWithoutAssignment: [], results: [] };
    const session = await this.guard(sessionId, userId, input.gps);
    if (session.status === 'CANCELLED') throw revisionError('REVISION_SESSION_CANCELLED');
    await this.assertCurrentlyAssigned(session.groupId, studentIds);
    const group = await this.groups.getGroup(session.groupId);

    return this.unitOfWork.run(async (tx) => {
      const nextAssignments = await this.repo.lockAssignmentsDefinedInSession(session.id, tx);
      const scheduled = await this.scheduledAssignments(session, group.learningMode, tx);
      const assignmentOf = (studentId: string) =>
        group.learningMode === 'INDIVIDUAL' ? scheduled.find((a) => a.snapshot.studentId === studentId) : scheduled.find((a) => a.snapshot.studentId === null);
      const missing = studentIds.filter((id) => assignmentOf(id) === undefined);
      if (missing.length > 0) return { sessionId: session.id, studentsWithoutAssignment: missing, results: [] };

      const existing = await this.repo.listRecordsBySession(session.id, tx);
      const summaries = new Map<string, RecordSummary[]>();
      for (const r of existing) push(summaries, r.snapshot.studentId, { assignmentId: r.snapshot.assignmentId, matches: r.snapshot.matchesAssignment });

      const results: Array<AsAssignedResultDto['results'][number]> = [];
      const created: RevisionRecord[] = [];
      for (const studentId of studentIds) {
        const assignment = assignmentOf(studentId)!;
        const done = existing.find((r) => r.snapshot.studentId === studentId && r.snapshot.assignmentId === assignment.snapshot.id && r.snapshot.matchesAssignment === true);
        if (done) {
          results.push({ studentId, outcome: 'ALREADY_RECORDED', record: toRecordDto(done) });
          continue;
        }
        const range = assignment.snapshot.range;
        const matches = sameQuranRange(range, assignment.snapshot.range);
        const record = RevisionRecord.record({
          sessionId: session.id, schoolId: session.schoolId, groupId: session.groupId, studentId, assignmentId: assignment.snapshot.id, range, matchesAssignment: matches,
          actorUserId: userId, clock: this.clock,
        });
        created.push(record);
        push(summaries, studentId, { assignmentId: assignment.snapshot.id, matches });
        results.push({ studentId, outcome: 'RECORDED', record: toRecordDto(record) });
      }
      if (group.learningMode === 'INDIVIDUAL') {
        for (const r of created) this.assertNoConflictingNext(r.snapshot.studentId, summaries.get(r.snapshot.studentId) ?? [], scheduled, nextAssignments);
      }
      if (created.length > 0) await this.repo.insertRecords(created, session.scheduledStart, tx);
      for (const record of created) await this.outbox.publishFrom(record, tx);
      return { sessionId: session.id, studentsWithoutAssignment: [], results };
    });
  }

  /** The Teacher corrects a record of the session until 30 minutes after its scheduled end. The original value stays in the history. */
  async correctRecord(recordId: string, userId: string, input: CorrectRecordInput): Promise<RecordCorrectionResultDto> {
    const found = await this.repo.findRecord(recordId);
    if (!found) throw revisionError('REVISION_RECORD_NOT_FOUND');
    const session = await this.guard(found.snapshot.sessionId, userId, input.gps);
    this.assertCorrectionWindowOpen(session);
    const group = await this.groups.getGroup(session.groupId);
    const range = await this.calculate(input.range, group.progression);
    return this.unitOfWork.run(async (tx) => {
      const nextAssignments = await this.repo.lockAssignmentsDefinedInSession(session.id, tx);
      const record = await this.repo.lockRecord(recordId, tx);
      if (!record) throw revisionError('REVISION_RECORD_NOT_FOUND');
      this.assertCorrectionWindowOpen(session);
      const assignment = record.snapshot.assignmentId ? await this.repo.findAssignment(record.snapshot.assignmentId, tx) : undefined;
      const matches = assignment ? sameQuranRange(range, assignment.snapshot.range) : null;
      const entry = record.correct({ range, matchesAssignment: matches, reason: input.reason, actorUserId: userId, clock: this.clock });
      if (!entry) return { outcome: 'UNCHANGED' as const, record: toRecordDto(record) };
      if (group.learningMode === 'INDIVIDUAL') {
        const all = await this.repo.listRecordsBySession(session.id, tx);
        const summaries = all.filter((r) => r.snapshot.studentId === record.snapshot.studentId).map((r) => (r.snapshot.id === record.snapshot.id ? { assignmentId: record.snapshot.assignmentId, matches } : { assignmentId: r.snapshot.assignmentId, matches: r.snapshot.matchesAssignment }));
        const scheduled = assignment ? [assignment] : [];
        this.assertNoConflictingNext(record.snapshot.studentId, summaries, scheduled, nextAssignments);
      }
      await this.repo.applyRecordCorrection(record, entry, tx);
      await this.outbox.publishFrom(record, tx);
      return { outcome: 'CORRECTED' as const, record: toRecordDto(record) };
    });
  }

  // ------------------------------------------------------------------------------------------ 0.93.0: revision syllabus (the School Manager) and repeats (the Teacher)

  /** The ACTIVE revision syllabi of a group (the shared one of a GROUP-mode group and/or the students' own), oldest first. The route guard checked role and scope. */
  async listSyllabi(groupId: string, tx?: TransactionContext): Promise<SyllabusDto[]> {
    if (!this.syllabi) return [];
    return (await this.syllabi.listActiveSyllabiOfGroup(groupId, tx)).map(toSyllabusDto);
  }

  /**
   * The School Manager of the group's school sets the syllabus of the group (GROUP mode) or of one of its students (INDIVIDUAL group): defines it when there is none, otherwise
   * changes it (from the next portion on; the position is kept when the same ayahs come in the same order, otherwise it starts from the beginning). The range takes the group's
   * progression like any revision range. The same range, unit and amount again change nothing (UNCHANGED).
   */
  async setSyllabus(groupId: string, userId: string, input: SetSyllabusInput): Promise<SetSyllabusResultDto> {
    const repo = this.requireSyllabi();
    const group = await this.groups.getGroup(groupId);
    if (!(await this.schools.isSchoolManager(userId, group.schoolId))) throw revisionError('REVISION_SYLLABUS_NOT_ALLOWED');
    if (group.status !== 'ACTIVE') throw revisionError('REVISION_SYLLABUS_GROUP_NOT_ACTIVE');
    const studentId = this.parseSubject(group.learningMode, input.studentId);
    const unit = parseSyllabusUnit(input.unit);
    const amount = parseSyllabusAmount(input.amount);
    if (studentId !== null) await this.assertCurrentlyAssigned(groupId, [studentId]);
    const range = await this.calculate(input.range, group.progression);
    return this.unitOfWork.run(async (tx) => {
      const existing = await repo.lockActiveSyllabus(groupId, studentId, tx);
      if (existing) {
        const entry = existing.change({ range, unit, amount, actorUserId: userId, clock: this.clock });
        if (!entry) return { outcome: 'UNCHANGED' as const, syllabus: toSyllabusDto(existing) };
        await repo.applySyllabusChange(existing, entry, tx);
        await this.outbox.publishFrom(existing, tx);
        return { outcome: 'CHANGED' as const, syllabus: toSyllabusDto(existing) };
      }
      const { syllabus, history } = RevisionSyllabus.define({ schoolId: group.schoolId, groupId, studentId, range, unit, amount, actorUserId: userId, clock: this.clock });
      if (!(await repo.insertSyllabus(syllabus, history, tx))) throw revisionError('REVISION_CONCURRENT_CHANGE');
      await this.outbox.publishFrom(syllabus, tx);
      return { outcome: 'CREATED' as const, syllabus: toSyllabusDto(syllabus) };
    });
  }

  /** The School Manager stops the syllabus of the group or of a student: from then on the Teacher defines the revision assignments again. Kept (STOPPED) with its history. */
  async stopSyllabus(groupId: string, userId: string, input: { readonly studentId?: unknown }): Promise<SyllabusDto> {
    const repo = this.requireSyllabi();
    const group = await this.groups.getGroup(groupId);
    if (!(await this.schools.isSchoolManager(userId, group.schoolId))) throw revisionError('REVISION_SYLLABUS_NOT_ALLOWED');
    const studentId = this.parseSubject(group.learningMode, input.studentId);
    return this.unitOfWork.run(async (tx) => {
      const syllabus = await repo.lockActiveSyllabus(groupId, studentId, tx);
      if (!syllabus) throw revisionError('REVISION_SYLLABUS_NOT_FOUND');
      const entry = syllabus.stop({ actorUserId: userId, clock: this.clock });
      await repo.applySyllabusChange(syllabus, entry, tx);
      await this.outbox.publishFrom(syllabus, tx);
      return toSyllabusDto(syllabus);
    });
  }

  /** The append-only history of a syllabus (tests now, History & Audit (35) later; no endpoint yet). */
  listSyllabusHistory(syllabusId: string, tx?: TransactionContext): Promise<SyllabusHistoryEntry[]> {
    return this.syllabi ? this.syllabi.listSyllabusHistory(syllabusId, tx) : Promise.resolve([]);
  }

  /**
   * The session's Teacher marks, while the session is IN_PROGRESS, that its revision assignment must be repeated: the whole group (GROUP mode, no students) or the given students
   * (INDIVIDUAL group). Only where a syllabus is active, and only when something was assigned for this session. Marking again changes nothing.
   */
  async markRepeat(sessionId: string, userId: string, input: RepeatInput): Promise<SessionRepeatsDto> {
    const repo = this.requireSyllabi();
    const session = await this.sessions.getSession(sessionId);
    await this.requireSessionTeacher(userId, session);
    this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
    const group = await this.groups.getGroup(session.groupId);
    const subjects = parseRepeatSubjects(group.learningMode, input.studentIds);
    const students = subjects.filter((x): x is string => x !== null);
    if (students.length > 0) await this.assertCurrentlyAssigned(session.groupId, students);
    return this.unitOfWork.run(async (tx) => {
      const marks = await repo.lockRepeatMarksOfSession(session.id, tx);
      const withoutSyllabus: Array<string | null> = [];
      for (const subject of subjects) if (!(await repo.findActiveSyllabus(session.groupId, subject, tx))) withoutSyllabus.push(subject);
      if (withoutSyllabus.length > 0) throw revisionError('REVISION_REPEAT_NO_SYLLABUS', { studentIds: withoutSyllabus.filter((x) => x !== null) });
      const scheduled = await this.scheduledAssignments(session, group.learningMode, tx);
      const nothing = subjects.filter((subject) => !scheduled.some((a) => a.snapshot.studentId === subject));
      if (nothing.length > 0) throw revisionError('REVISION_REPEAT_NOTHING_SCHEDULED', { studentIds: nothing.filter((x) => x !== null) });
      this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
      for (const subject of subjects) {
        if (marks.some((m) => m.snapshot.status === 'ACTIVE' && m.snapshot.studentId === subject)) continue;
        const mark = RevisionRepeatMark.mark({ sessionId: session.id, schoolId: session.schoolId, groupId: session.groupId, studentId: subject, actorUserId: userId, clock: this.clock });
        if (!(await repo.insertRepeatMark(mark, tx))) throw revisionError('REVISION_CONCURRENT_CHANGE');
      }
      return { sessionId: session.id, repeats: await this.activeRepeats(session.id, tx) };
    });
  }

  /** The session's Teacher withdraws repeat marks while the session is IN_PROGRESS (kept as CANCELLED). Withdrawing a mark that does not exist changes nothing. */
  async unmarkRepeat(sessionId: string, userId: string, input: RepeatInput): Promise<SessionRepeatsDto> {
    const repo = this.requireSyllabi();
    const session = await this.sessions.getSession(sessionId);
    await this.requireSessionTeacher(userId, session);
    this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
    const group = await this.groups.getGroup(session.groupId);
    const subjects = parseRepeatSubjects(group.learningMode, input.studentIds);
    return this.unitOfWork.run(async (tx) => {
      const marks = await repo.lockRepeatMarksOfSession(session.id, tx);
      this.assertInProgress(session, 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
      for (const mark of marks) {
        if (mark.snapshot.status !== 'ACTIVE' || !subjects.includes(mark.snapshot.studentId)) continue;
        mark.cancel({ actorUserId: userId, clock: this.clock });
        await repo.applyRepeatMarkChange(mark, tx);
      }
      return { sessionId: session.id, repeats: await this.activeRepeats(session.id, tx) };
    });
  }

  /**
   * Run when a session is COMPLETED (Module 24's ClassSessionCompleted event; at least once, idempotent). For every ACTIVE syllabus of the session's group (by its current learning
   * mode; an INDIVIDUAL student must still be in the group) the system defines the assignment of the NEXT session, as if defined in this session:
   *  - the Teacher marked a repeat (and something was assigned): the SAME assignment again (SYLLABUS_REPEAT); the syllabus does not move;
   *  - something was assigned but NO revision at all was recorded for the subject in this session: nothing is defined and the syllabus does not move, so the assignment stays
   *    scheduled for the next actual session (exactly as after a cancelled or Teacher-absent session);
   *  - otherwise: the next portion of the syllabus (SYLLABUS), and the syllabus moves on (back to its beginning after the end).
   * Nothing is done for a subject that already has an ACTIVE assignment defined in this session (one given before, or the Teacher's own defined before the syllabus existed).
   * The assignment is recorded as defined by the session's acting Teacher on behalf of the syllabus (`definedByUserId` = the School Manager who last set the syllabus) and raises
   * the ordinary RevisionAssignmentDefined event (the Parents are told as usual).
   */
  async applySyllabiAfterSession(sessionId: string): Promise<AssignmentDto[]> {
    const repo = this.syllabi;
    const planner = this.planner;
    if (!repo || !planner) return [];
    const session = await this.sessions.getSession(sessionId);
    if (session.status !== 'COMPLETED') return [];
    const group = await this.groups.getGroup(session.groupId);
    const mode = group.learningMode;
    const syllabi = (await repo.listActiveSyllabiOfGroup(session.groupId)).filter((x) => (mode === 'GROUP') === (x.snapshot.studentId === null));
    const given: AssignmentDto[] = [];
    for (const candidate of syllabi) {
      const subject = candidate.snapshot.studentId;
      if (subject !== null && !(await this.isCurrentlyAssigned(session.groupId, subject))) continue;
      const out = await this.unitOfWork.run(async (tx) => {
        const syllabus = await repo.lockSyllabus(candidate.snapshot.id, tx);
        if (!syllabus || syllabus.snapshot.status !== 'ACTIVE') return undefined;
        const definedHere = await this.repo.lockAssignmentsDefinedInSession(session.id, tx);
        if (definedHere.some((a) => a.snapshot.status === 'ACTIVE' && a.snapshot.studentId === subject)) return undefined;
        const scheduled = (await this.scheduledAssignments(session, mode, tx)).find((a) => a.snapshot.studentId === subject);
        const marks = await repo.listRepeatMarksOfSession(session.id, tx);
        const repeat = scheduled !== undefined && marks.some((m) => m.snapshot.status === 'ACTIVE' && m.snapshot.studentId === subject);
        if (scheduled && !repeat) {
          const records = (await this.repo.listRecordsBySession(session.id, tx)).filter((r) => subject === null || r.snapshot.studentId === subject);
          if (records.length === 0) return undefined;
        }
        const portion = repeat ? undefined : await planner.next(syllabus.snapshot);
        const range = repeat ? scheduled!.snapshot.range : portion!.range;
        const { assignment, history } = RevisionAssignment.define({
          schoolId: session.schoolId, groupId: session.groupId, studentId: subject, definedInSessionId: session.id, teacherId: actingTeacherOf(session),
          actorUserId: syllabus.snapshot.updatedBy, range, origin: repeat ? 'SYLLABUS_REPEAT' : 'SYLLABUS', syllabusId: syllabus.snapshot.id, clock: this.clock,
        });
        if (!(await this.repo.insertAssignment(assignment, history, tx))) return undefined;
        const entry = repeat
          ? syllabus.noteRepeat({ sessionId: session.id, assignmentId: assignment.snapshot.id, clock: this.clock })
          : syllabus.advance({ to: portion!.to, sessionId: session.id, assignmentId: assignment.snapshot.id, clock: this.clock });
        await repo.applySyllabusChange(syllabus, entry, tx);
        await this.outbox.publishFrom(assignment, tx);
        return toAssignmentDto(assignment);
      });
      if (out) given.push(out);
    }
    return given;
  }

  // ------------------------------------------------------------------------------------------ reads

  /** A session's revision for the session's Teacher or the School Manager of its school (the route guard already checked role and scope). */
  async getSessionRevision(sessionId: string, userId: string, tx?: TransactionContext): Promise<SessionRevisionDto> {
    const session = await this.sessions.getSession(sessionId);
    const teacher = await this.teachers.findByUserId(userId, tx);
    // 0.82.0: the group's Teacher and the session's current substitute both read it.
    const isSessionTeacher = teacher !== undefined && (teacher.id === session.teacherId || teacher.id === actingTeacherOf(session));
    if (!isSessionTeacher && !(await this.schools.isSchoolManager(userId, session.schoolId, tx))) throw revisionError('REVISION_READ_NOT_ALLOWED');
    const view = await this.scheduledView(session, tx);
    const defined = (await this.repo.listAssignmentsDefinedInSession(session.id, tx)).map(toAssignmentDto);
    // 0.93.0: the syllabi that drive this group (by its current learning mode) and the repeats marked in this session.
    const mode = (await this.groups.getGroup(session.groupId)).learningMode;
    const syllabi = this.syllabi ? (await this.syllabi.listActiveSyllabiOfGroup(session.groupId, tx)).filter((x) => (mode === 'GROUP') === (x.snapshot.studentId === null)).map(toSyllabusDto) : [];
    const repeats = await this.activeRepeats(session.id, tx);
    return { sessionId: session.id, scheduled: view.assignments, defined, records: view.records, syllabi, repeats };
  }

  /** A student's revision records over time (the route guard allows the School Manager of the school and the student's own Parent). */
  async listStudentRecords(studentId: string, input: StudentRecordsInput, tx?: TransactionContext): Promise<PageResult<RecordDto>> {
    const { items, total } = await this.repo.listRecordsByStudent(studentId, input.direction ?? 'desc', input.page, tx);
    return buildPageResult(items.map(toRecordDto), total, input.page);
  }

  /**
   * PUBLIC READ for the reports (Module 38, additive, read-only): revision records counted per school, group of the record, student and fulfilment state, filtered by schools, groups,
   * students and a half-open range of session start instants. Creates and changes nothing; the caller (Module 38) has already proven every id lies inside the requester's reporting scope.
   */
  summarizeForReport(query: RevisionReportQuery, tx?: TransactionContext): Promise<RevisionReportRow[]> {
    return this.repo.summarizeForReport(query, tx);
  }

  /**
   * PUBLIC READ for the future Notifications modules (Master Specification §63, half-session reminder): was revision SCHEDULED for this session (a specific assignment
   * explicitly defined before it started), and which records exist. Creates and changes nothing; a missing record never justifies creating one.
   */
  async getScheduledRevision(sessionId: string, tx?: TransactionContext): Promise<ScheduledRevisionDto> {
    const session = await this.sessions.getSession(sessionId, tx);
    const view = await this.scheduledView(session, tx);
    const withRecords = new Set(view.records.map((r) => r.studentId));
    const unrecorded = view.assignments.filter((a) => (a.studentId === null ? view.records.length === 0 : !withRecords.has(a.studentId))).map((a) => a.id);
    return {
      // 0.82.0: the ACTING Teacher (the substitute while one is assigned) receives the session reminders.
      sessionId: session.id, groupId: session.groupId, teacherId: actingTeacherOf(session), status: session.status, scheduledStart: session.scheduledStart, scheduledEnd: session.scheduledEnd,
      scheduled: view.assignments.length > 0, assignments: view.assignments, records: view.records, studentsWithRecords: [...withRecords], unrecordedAssignmentIds: unrecorded,
    };
  }

  /**
   * PUBLIC READ for the reports (Module 38, 0.91.0, additive, read-only): EVERY revision record of one student, oldest session first (all pages of `listStudentRecords`).
   * The caller has already proven the student lies inside the requester's reporting scope.
   */
  async listAllStudentRecordsForReport(studentId: string, tx?: TransactionContext): Promise<RecordDto[]> {
    const all: RecordDto[] = [];
    for (let page = 1; ; page += 1) {
      const result = await this.listStudentRecords(studentId, { direction: 'asc', page: { page, pageSize: 100 } }, tx);
      all.push(...result.items);
      if (page >= result.totalPages || result.items.length === 0) return all;
    }
  }

  /**
   * PUBLIC READ for the reports (Module 38, 0.91.0, additive, read-only): for each session, the revision assignments that were SCHEDULED for this student in it (the shared one of a
   * GROUP-mode group or the student's own in an INDIVIDUAL group), by exactly the rule of `getScheduledRevision` (the same private computation; the group's ACTIVE assignments and the
   * defining sessions are read once for all the sessions). An unknown session id has no entry. Creates and changes nothing.
   */
  async listScheduledForStudentSessions(studentId: string, sessionIds: readonly string[], tx?: TransactionContext): Promise<ReadonlyMap<string, AssignmentDto[]>> {
    const out = new Map<string, AssignmentDto[]>();
    const sessions = new Map<string, ClassSessionDto>();
    const getSession = async (id: string): Promise<ClassSessionDto> => {
      let found = sessions.get(id);
      if (!found) {
        found = await this.sessions.getSession(id, tx);
        sessions.set(id, found);
      }
      return found;
    };
    const modes = new Map<string, string>();
    const actives = new Map<string, RevisionAssignment[]>();
    for (const sessionId of new Set(sessionIds)) {
      let session: ClassSessionDto;
      try {
        session = await getSession(sessionId);
      } catch {
        continue;
      }
      let mode = modes.get(session.groupId);
      if (mode === undefined) {
        mode = (await this.groups.getGroup(session.groupId)).learningMode;
        modes.set(session.groupId, mode);
      }
      let active = actives.get(session.groupId);
      if (!active) {
        active = (await this.repo.listActiveAssignmentsOfGroup(session.groupId, tx)).filter((a) => a.snapshot.studentId === null || a.snapshot.studentId === studentId);
        actives.set(session.groupId, active);
      }
      const scheduled = await this.scheduledAssignments(session, mode, tx, { active, getSession });
      out.set(sessionId, scheduled.filter((a) => a.snapshot.studentId === null || a.snapshot.studentId === studentId).map(toAssignmentDto));
    }
    return out;
  }

  /** Append-only histories (tests now, History & Audit (35) later; no endpoint yet). */
  listCorrectionsOfSession(sessionId: string, tx?: TransactionContext): Promise<RevisionCorrection[]> {
    return this.repo.listCorrectionsOfSession(sessionId, tx);
  }
  listAssignmentHistoryOfSession(sessionId: string, tx?: TransactionContext): Promise<AssignmentHistoryEntry[]> {
    return this.repo.listAssignmentHistoryOfSession(sessionId, tx);
  }

  /** The group of a session / assignment / record (the routes authorize against it). */
  findGroupIdOfSession(sessionId: string): Promise<string> {
    return this.sessions.findGroupIdOf(sessionId);
  }
  /**
   * One assignment by id, in its CURRENT state (a modified assignment shows its current range, a cancelled one keeps the range that was cancelled); undefined when it does not exist.
   * A read-only lookup for the Notification Rules module (32), which needs the actual range to tell the parents; it authorizes nothing, so it is never exposed on an endpoint.
   */
  async findAssignmentById(assignmentId: string, tx?: TransactionContext): Promise<AssignmentDto | undefined> {
    const a = await this.repo.findAssignment(assignmentId, tx);
    return a ? toAssignmentDto(a) : undefined;
  }
  /** Several assignments by id in ONE read (current state), for the Evaluations lists; unknown ids are absent. A lookup only: it authorizes nothing and is never exposed on an endpoint. */
  async findAssignmentsByIds(assignmentIds: readonly string[], tx?: TransactionContext): Promise<AssignmentDto[]> {
    return (await this.repo.findAssignmentsByIds([...new Set(assignmentIds)], tx)).map(toAssignmentDto);
  }
  async findGroupIdOfAssignment(assignmentId: string): Promise<string> {
    const a = await this.repo.findAssignment(assignmentId);
    if (!a) throw revisionError('REVISION_ASSIGNMENT_NOT_FOUND');
    return a.snapshot.groupId;
  }
  async findGroupIdOfRecord(recordId: string): Promise<string> {
    const r = await this.repo.findRecord(recordId);
    if (!r) throw revisionError('REVISION_RECORD_NOT_FOUND');
    return r.snapshot.groupId;
  }

  // ------------------------------------------------------------------------------------------ internals

  private async scheduledView(session: ClassSessionDto, tx?: TransactionContext): Promise<{ assignments: AssignmentDto[]; records: RecordDto[] }> {
    const group = await this.groups.getGroup(session.groupId);
    const assignments = (await this.scheduledAssignments(session, group.learningMode, tx)).map(toAssignmentDto);
    const records = (await this.repo.listRecordsBySession(session.id, tx)).map(toRecordDto);
    return { assignments, records };
  }

  /**
   * The assignments SCHEDULED for a session: ACTIVE assignments of the group of the current learning mode, defined in a session that had already ended when this one
   * started (never one defined during it), the newest per student (or the shared one), and not yet fulfilled in an EARLIER session. An assignment nobody fulfilled and nobody
   * replaced stays scheduled for every later session: this is how cancellation, rescheduling and Teacher absence carry it forward unchanged. Stable for past sessions.
   */
  /**
   * The assignments scheduled for `session` (the newest ACTIVE one per subject defined in an earlier session, not yet fulfilled before it). 0.91.0: `preload` lets a report
   * reuse the group's ACTIVE assignments and the defining sessions across many sessions (the rule itself is unchanged; without `preload` nothing changes).
   */
  private async scheduledAssignments(
    session: ClassSessionDto, mode: string, tx?: TransactionContext,
    preload?: { readonly active?: readonly RevisionAssignment[]; readonly getSession?: (sessionId: string) => Promise<ClassSessionDto> },
  ): Promise<RevisionAssignment[]> {
    const active = preload?.active ?? (await this.repo.listActiveAssignmentsOfGroup(session.groupId, tx));
    const sessionOf = preload?.getSession ?? ((sessionId: string) => this.sessions.getSession(sessionId, tx));
    const newest = new Map<string, { a: RevisionAssignment; at: number }>();
    for (const a of active) {
      if (a.snapshot.definedInSessionId === session.id) continue;
      if ((mode === 'GROUP') !== (a.snapshot.studentId === null)) continue;
      const defining = await sessionOf(a.snapshot.definedInSessionId);
      if (defining.scheduledEnd.getTime() > session.scheduledStart.getTime()) continue;
      const key = subjectKeyOf(a.snapshot.studentId);
      const at = defining.scheduledStart.getTime() * 1_000 + (a.snapshot.createdAt.getTime() % 1_000);
      const current = newest.get(key);
      if (!current || at > current.at) newest.set(key, { a, at });
    }
    const candidates = [...newest.values()].map((x) => x.a);
    const fulfilled = await this.repo.fulfilledBefore(candidates.map((a) => a.snapshot.id), session.scheduledStart, tx);
    return candidates.filter((a) => !fulfilled.has(a.snapshot.id));
  }

  /** In an INDIVIDUAL group a student who did not fulfil their assignment in this session gets the ENTIRE original assignment again: no different next assignment. */
  private async assertRepeatRespected(sessionId: string, studentId: string, next: RevisionRange, tx: TransactionContext): Promise<void> {
    const records = (await this.repo.listRecordsBySession(sessionId, tx)).filter((r) => r.snapshot.studentId === studentId);
    for (const assignmentId of unfulfilledAssignmentIds(records.map((r) => ({ assignmentId: r.snapshot.assignmentId, matches: r.snapshot.matchesAssignment })))) {
      const original = await this.repo.findAssignment(assignmentId, tx);
      if (original && !sameQuranRange(original.snapshot.range, next)) throw revisionError('REVISION_REPEAT_REQUIRED');
    }
  }

  private assertNoConflictingNext(studentId: string, summaries: readonly RecordSummary[], scheduled: readonly RevisionAssignment[], nextAssignments: readonly RevisionAssignment[]): void {
    // 0.93.0: an assignment given by a syllabus follows the Teacher's repeat mark, not this rule.
    const next = nextAssignments.find((a) => a.snapshot.status === 'ACTIVE' && a.snapshot.studentId === studentId && a.snapshot.origin === 'MANUAL');
    if (!next) return;
    for (const assignmentId of unfulfilledAssignmentIds(summaries)) {
      const original = scheduled.find((a) => a.snapshot.id === assignmentId);
      if (original && !sameQuranRange(original.snapshot.range, next.snapshot.range)) throw revisionError('REVISION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT');
    }
  }

  /** 0.93.0: while a syllabus is active for the subject, the Teacher defines no revision assignment (the syllabus does). */
  private async assertNoActiveSyllabus(groupId: string, studentId: string | null): Promise<void> {
    if (this.syllabi && (await this.syllabi.findActiveSyllabus(groupId, studentId))) throw revisionError('REVISION_SYLLABUS_ACTIVE');
  }

  private requireSyllabi(): RevisionSyllabusRepository {
    if (!this.syllabi) throw new Error('revision syllabi are not configured');
    return this.syllabi;
  }

  private async activeRepeats(sessionId: string, tx?: TransactionContext): Promise<RepeatMarkDto[]> {
    if (!this.syllabi) return [];
    return (await this.syllabi.listRepeatMarksOfSession(sessionId, tx)).filter((m) => m.snapshot.status === 'ACTIVE').map(toRepeatMarkDto);
  }

  private async isCurrentlyAssigned(groupId: string, studentId: string): Promise<boolean> {
    const history = await this.groups.listAssignmentHistoryOfStudent(studentId);
    return history.some((a) => a.groupId === groupId && a.unassignedAt === null);
  }

  private parseSubject(mode: string, studentId: unknown): string | null {
    if (mode === 'GROUP') {
      if (studentId !== undefined && studentId !== null) throw revisionError('REVISION_GROUP_ASSIGNMENT_NO_STUDENT');
      return null;
    }
    if (typeof studentId !== 'string' || studentId.trim() === '') throw revisionError('REVISION_STUDENT_REQUIRED');
    return studentId;
  }

  /** 0.89.0: the direction is the GROUP's progression (see Module 28 `RevisionRangeResolver.resolve`). */
  private async calculate(range: unknown, direction: RangeDirection): Promise<RevisionRange> {
    return this.ranges.resolve(range, direction);
  }

  private async requireSessionTeacher(userId: string, session: ClassSessionDto): Promise<string> {
    const teacher = await this.teachers.findByUserId(userId);
    // 0.82.0: the session's ACTING Teacher (its substitute while a School Manager has assigned one).
    if (!teacher || teacher.id !== actingTeacherOf(session)) throw revisionError('REVISION_NOT_SESSION_TEACHER');
    return teacher.id;
  }

  /** In progress = status IN_PROGRESS and the scheduled end has not been reached (the scheduler may lag a few seconds behind the clock). */
  /**
   * A record can be corrected by the Teacher until POST_SESSION_WINDOW_MINUTES (30) minutes after the SCHEDULED end (0.79.0, owner decision of 2026-12-06): by the scheduled
   * times, not by the status the job has reached, exactly like Smart Guard. A cancelled session accepts no correction. After that the record is final.
   */
  private assertCorrectionWindowOpen(session: ClassSessionDto): void {
    const closesAt = session.scheduledEnd.getTime() + POST_SESSION_WINDOW_MINUTES * 60_000;
    if (session.status === 'CANCELLED' || this.clock.now().getTime() > closesAt) throw revisionError('REVISION_CORRECTION_WINDOW_CLOSED');
  }

  /** The NEXT-session assignment is changed only while the defining session is in progress (unchanged). */
  private assertInProgress(session: ClassSessionDto, code: 'REVISION_ASSIGNMENT_WINDOW_CLOSED'): void {
    if (session.status !== 'IN_PROGRESS' || this.clock.now().getTime() >= session.scheduledEnd.getTime()) throw revisionError(code);
  }

  private async guard(sessionId: string, userId: string, gps: unknown): Promise<ClassSessionDto> {
    const teacher = await this.teachers.findByUserId(userId);
    if (!teacher) throw smartGuardError('SMART_GUARD_NOT_SESSION_TEACHER');
    await this.smartGuard.check({ teacherId: teacher.id, sessionId, gps, requireGps: false }); // 0.94.0: no GPS (only the Teacher's check-in needs it)
    return this.sessions.getSession(sessionId);
  }

  private async assertCurrentlyAssigned(groupId: string, studentIds: readonly string[]): Promise<void> {
    const missing: string[] = [];
    for (const studentId of studentIds) {
      const history = await this.groups.listAssignmentHistoryOfStudent(studentId);
      if (!history.some((a) => a.groupId === groupId && a.unassignedAt === null)) missing.push(studentId);
    }
    if (missing.length > 0) throw revisionError('REVISION_STUDENT_NOT_IN_GROUP', { studentIds: missing });
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Assignments that have records but none of them fulfils the assignment. */
function unfulfilledAssignmentIds(records: readonly RecordSummary[]): string[] {
  const state = new Map<string, boolean>();
  for (const r of records) if (r.assignmentId !== null) state.set(r.assignmentId, (state.get(r.assignmentId) ?? false) || r.matches === true);
  return [...state].filter(([, fulfilled]) => !fulfilled).map(([id]) => id);
}

/** 0.93.0: the unit of a syllabus portion. */
function parseSyllabusUnit(value: unknown): RevisionUnit {
  if (typeof value !== 'string' || !(REVISION_UNITS as readonly string[]).includes(value)) throw revisionError('REVISION_SYLLABUS_UNIT_INVALID', { allowed: REVISION_UNITS });
  return value as RevisionUnit;
}

/** 0.93.0: the amount of a syllabus portion: a whole number from 1 to MAX_SYLLABUS_AMOUNT. */
function parseSyllabusAmount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_SYLLABUS_AMOUNT) {
    throw revisionError('REVISION_SYLLABUS_AMOUNT_INVALID', { max: MAX_SYLLABUS_AMOUNT }, { max: MAX_SYLLABUS_AMOUNT });
  }
  return value;
}

/** 0.93.0: whose repeat: [null] for a GROUP-mode group (no students may be sent), the distinct students for an INDIVIDUAL group (at least one). */
function parseRepeatSubjects(mode: string, raw: unknown): Array<string | null> {
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) throw revisionError('REVISION_STUDENT_IDS_INVALID');
  const list = (raw ?? []) as unknown[];
  if (list.some((x) => typeof x !== 'string' || x.trim() === '') || list.length > MAX_BATCH_RECORDS) throw revisionError('REVISION_STUDENT_IDS_INVALID');
  if (mode === 'GROUP') {
    if (list.length > 0) throw revisionError('REVISION_GROUP_ASSIGNMENT_NO_STUDENT');
    return [null];
  }
  if (list.length === 0) throw revisionError('REVISION_STUDENT_REQUIRED');
  return [...new Set(list as string[])];
}

/** Validates the batch before anything else: 1..200 records, each `{ studentId, range }`. A student may appear more than once (records are independent). */
function parseRecordItems(records: unknown): Array<{ studentId: string; range: unknown }> {
  if (!Array.isArray(records) || records.length === 0) throw revisionError('REVISION_RECORDS_REQUIRED');
  if (records.length > MAX_BATCH_RECORDS) throw revisionError('REVISION_TOO_MANY_RECORDS', { max: MAX_BATCH_RECORDS }, { max: MAX_BATCH_RECORDS });
  return records.map((item: unknown) => {
    const rec = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    if (typeof rec.studentId !== 'string' || rec.studentId.trim() === '') throw revisionError('REVISION_INVALID_RECORD');
    return { studentId: rec.studentId, range: rec.range };
  });
}

/** The read-only aggregate Module 38 (Reports) depends on. */
export type RevisionReportLookup = Pick<RevisionService, 'summarizeForReport'>;
