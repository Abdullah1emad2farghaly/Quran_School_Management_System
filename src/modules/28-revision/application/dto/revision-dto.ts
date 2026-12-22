import type { RevisionAssignment } from '../../domain/entities/revision-assignment';
import type { RevisionRecord } from '../../domain/entities/revision-record';
import type { AssignmentOrigin, AssignmentStatus, RevisionRange, RevisionUnit } from '../../domain/value-objects/revision-range';
import type { RevisionRepeatMark } from '../../domain/entities/revision-repeat-mark';
import type { RevisionSyllabus, SyllabusStatus } from '../../domain/entities/revision-syllabus';

export interface AssignmentDto {
  readonly id: string;
  readonly schoolId: string;
  readonly groupId: string;
  /** null = the shared assignment of a GROUP-mode group. */
  readonly studentId: string | null;
  readonly definedInSessionId: string;
  readonly definedByUserId: string;
  readonly range: RevisionRange;
  readonly status: AssignmentStatus;
  /** 0.93.0: MANUAL, SYLLABUS or SYLLABUS_REPEAT (shown as «إعادة»). */
  readonly origin: AssignmentOrigin;
  readonly syllabusId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface RecordDto {
  readonly id: string;
  readonly sessionId: string;
  readonly schoolId: string;
  readonly groupId: string;
  readonly studentId: string;
  readonly assignmentId: string | null;
  readonly range: RevisionRange;
  readonly matchesAssignment: boolean | null;
  readonly recordedBy: string;
  readonly recordedAt: Date;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export const toAssignmentDto = (a: RevisionAssignment): AssignmentDto => ({ ...a.snapshot });
export const toRecordDto = (r: RevisionRecord): RecordDto => ({ ...r.snapshot });

/** What a session holds: the assignments scheduled FOR it (defined before it started), the assignments defined DURING it (for the next session) and its records. */
export interface SessionRevisionDto {
  readonly sessionId: string;
  readonly scheduled: readonly AssignmentDto[];
  readonly defined: readonly AssignmentDto[];
  readonly records: readonly RecordDto[];
  /** 0.93.0: the ACTIVE revision syllabi that drive this session's group (the shared one of a GROUP-mode group, the students' own in an INDIVIDUAL group). Empty = the Teacher defines the next assignment. */
  readonly syllabi: readonly SyllabusDto[];
  /** 0.93.0: the repeats the Teacher has marked in this session (studentId null = the whole GROUP-mode group). */
  readonly repeats: readonly RepeatMarkDto[];
}

/** 0.93.0: a revision syllabus (defined by the School Manager): the whole range to revise and the portion given each session, from `position` on. */
export interface SyllabusDto {
  readonly id: string;
  readonly schoolId: string;
  readonly groupId: string;
  /** null = the syllabus of a GROUP-mode group (one for the whole group); otherwise the student of an INDIVIDUAL group. */
  readonly studentId: string | null;
  readonly range: RevisionRange;
  readonly unit: RevisionUnit;
  readonly amount: number;
  /** How many ayahs of the syllabus (in its order) have already been given; the next portion starts there. Back to 0 after the end. */
  readonly position: number;
  readonly totalAyahs: number;
  /** How many times the whole syllabus was finished and started again. */
  readonly cycle: number;
  readonly status: SyllabusStatus;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export const toSyllabusDto = (s: RevisionSyllabus): SyllabusDto => ({ ...s.snapshot });

/** 0.93.0: a repeat the Teacher marked in a session (only the ACTIVE marks are listed). */
export interface RepeatMarkDto {
  readonly studentId: string | null;
  readonly markedBy: string;
  readonly markedAt: Date;
}

export const toRepeatMarkDto = (m: RevisionRepeatMark): RepeatMarkDto => ({ studentId: m.snapshot.studentId, markedBy: m.snapshot.markedBy, markedAt: m.snapshot.markedAt });

/** 0.93.0: the result of setting a syllabus: CREATED, CHANGED, or UNCHANGED (the same range, unit and amount were sent again). */
export interface SetSyllabusResultDto {
  readonly outcome: 'CREATED' | 'CHANGED' | 'UNCHANGED';
  readonly syllabus: SyllabusDto;
}

export interface RecordBatchResultDto {
  readonly sessionId: string;
  readonly results: ReadonlyArray<{ readonly studentId: string; readonly outcome: 'RECORDED'; readonly record: RecordDto }>;
}

/** 0.90.0: what recording a student "as assigned" (requested by Module 29's evaluation batch) did for that student. */
export type AsAssignedOutcome = 'RECORDED' | 'ALREADY_RECORDED';

/**
 * 0.90.0: the result of `recordAsAssigned`. When `studentsWithoutAssignment` is NOT empty, NOTHING was written and `results` is empty (the caller decides how to refuse).
 * Otherwise one result per requested student, in the order requested: RECORDED (a new record with the assignment's own range, `matchesAssignment = true`) or
 * ALREADY_RECORDED (the student already has a record of the session that fulfils the same assignment: nothing new is written and that record is returned).
 */
export interface AsAssignedResultDto {
  readonly sessionId: string;
  readonly studentsWithoutAssignment: readonly string[];
  readonly results: ReadonlyArray<{ readonly studentId: string; readonly outcome: AsAssignedOutcome; readonly record: RecordDto }>;
}

export interface RecordCorrectionResultDto {
  readonly outcome: 'CORRECTED' | 'UNCHANGED';
  readonly record: RecordDto;
}

/**
 * The public READ contract for the future Notifications modules (31-34, the half-session reminder, Master Specification §63): for a session, whether revision was
 * SCHEDULED for it (a specific assignment explicitly defined before it started) and which revision records exist. Nothing here creates or changes anything.
 */
export interface ScheduledRevisionDto {
  readonly sessionId: string;
  readonly groupId: string;
  readonly teacherId: string;
  readonly status: string;
  readonly scheduledStart: Date;
  readonly scheduledEnd: Date;
  /** true when at least one assignment is scheduled for the session. false: nothing is scheduled (no reminder, whatever the records). */
  readonly scheduled: boolean;
  readonly assignments: readonly AssignmentDto[];
  readonly records: readonly RecordDto[];
  /** Students that have at least one record in the session. */
  readonly studentsWithRecords: readonly string[];
  /** GROUP mode: the shared assignment has no record yet. INDIVIDUAL mode: the students whose scheduled assignment has no record in the session yet. */
  readonly unrecordedAssignmentIds: readonly string[];
}
