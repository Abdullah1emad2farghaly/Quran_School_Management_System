import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { AttendanceCorrection, AttendanceRecord } from '../../domain/entities/attendance-record';
import type { AttendanceStatus, SubjectType } from '../../domain/value-objects/attendance-status';

/** Persistence of attendance (Module 26's own tables only). Records and corrections are NEVER deleted; the correction history is append-only. */
export interface AttendanceRepository {
  /** Inserts the record unless (session, subject) already has one (unique index). Returns whether it was inserted. */
  insertIfAbsent(record: AttendanceRecord, tx: TransactionContext): Promise<boolean>;
  /** FOR UPDATE: the existing records of these subjects for the session. */
  lockSubjects(sessionId: string, subjectType: SubjectType, subjectIds: readonly string[], tx: TransactionContext): Promise<AttendanceRecord[]>;
  /** Writes the new status of a record AND appends its correction entry, together (never one without the other). */
  applyCorrection(record: AttendanceRecord, correction: AttendanceCorrection, tx: TransactionContext): Promise<void>;
  listBySession(sessionId: string, tx?: TransactionContext): Promise<AttendanceRecord[]>;
  /** A student's records, by session date (newest first by default). */
  listByStudent(studentId: string, direction: 'asc' | 'desc', page: PageRequest, tx?: TransactionContext): Promise<{ items: AttendanceRecord[]; total: number }>;
  /** The correction history of a session (oldest first). Read by tests now and by the History & Audit module later. */
  listCorrectionsOfSession(sessionId: string, tx?: TransactionContext): Promise<AttendanceCorrection[]>;
  /**
   * Read-only aggregate for reports (Module 38): the records matching EVERY given filter, counted per school, group (the group of the record, i.e. the group at the time), subject and status.
   * An omitted list or date is not a filter; an empty list matches nothing.
   */
  summarizeForReport(query: AttendanceReportQuery): Promise<AttendanceReportRow[]>;
  /**
   * Read-only (School Manager dashboard): the CURRENT status of every persisted record (Teacher and students) of the given sessions. A subject without a row has no record (unmarked);
   * nothing is inferred. An empty list matches nothing. Plain read.
   */
  listStatusesOfSessions(sessionIds: readonly string[], tx?: TransactionContext): Promise<SessionAttendanceStatusRow[]>;
}

/** One persisted attendance record, reduced to what a count needs. */
export interface SessionAttendanceStatusRow {
  readonly sessionId: string;
  readonly subjectType: SubjectType;
  readonly subjectId: string;
  readonly status: AttendanceStatus;
}

export interface AttendanceReportQuery {
  readonly schoolIds?: readonly string[];
  readonly groupIds?: readonly string[];
  /** Student ids: the matching STUDENT records only (use `subjectTypes: ['STUDENT']` together with it). */
  readonly studentIds?: readonly string[];
  readonly subjectTypes: readonly SubjectType[];
  /** First business date included (`YYYY-MM-DD`, Africa/Cairo). */
  readonly fromDate?: string;
  /** Last business date included. */
  readonly toDate?: string;
}

export interface AttendanceReportRow {
  readonly schoolId: string;
  readonly groupId: string;
  readonly subjectType: SubjectType;
  readonly subjectId: string;
  readonly status: AttendanceStatus;
  readonly count: number;
  /** The earliest business date among the counted records (lets the report prove a student's records start on or after the join date, §67). */
  readonly firstDate: string;
}
