import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { ClassSession } from '../../domain/entities/class-session';
import type { SessionStatus, SubstitutionAction } from '../../domain/value-objects/session-status';

export interface SessionListFilter {
  readonly status?: readonly SessionStatus[];
  readonly direction: 'asc' | 'desc';
}

/** Persistence of class sessions (the table of Module 24 only). Sessions are never deleted. */
export interface ClassSessionRepository {
  /** Inserts the session unless this slot already has one for this date (the unique (slot, date) index). Returns whether it was inserted. */
  insertIfAbsent(session: ClassSession, tx: TransactionContext): Promise<boolean>;
  /**
   * Persists the changing columns (status, transition times, cancellation and, since 0.82.0, the substitute Teacher) of a session loaded with `lockById` or `lockOpenBySlot`.
   * Never changes identity, slot, group, the group's Teacher or times.
   */
  save(session: ClassSession, tx: TransactionContext): Promise<void>;
  /** FOR UPDATE. */
  lockById(id: string, tx: TransactionContext): Promise<ClassSession | undefined>;
  findById(id: string, tx?: TransactionContext): Promise<ClassSession | undefined>;
  /** FOR UPDATE: the OPEN sessions of one slot. */
  lockOpenBySlot(slotId: string, tx: TransactionContext): Promise<ClassSession[]>;
  /** Ids of the sessions with an automatic transition due at `now` (OPEN at/after its start, IN_PROGRESS at/after its end), oldest first. Plain read. */
  listDueIds(now: Date, limit: number, tx?: TransactionContext): Promise<string[]>;
  /** The distinct slot ids of the OPEN sessions (to find the ones whose slot has been retired). Plain read. */
  listOpenSlotIds(tx?: TransactionContext): Promise<string[]>;
  listByGroup(groupId: string, filter: SessionListFilter, page: PageRequest, tx?: TransactionContext): Promise<{ items: ClassSession[]; total: number }>;
  /** The sessions of a Teacher: those of their groups AND (0.82.0) those where they are the current substitute. */
  listByTeacher(teacherId: string, filter: SessionListFilter, page: PageRequest, tx?: TransactionContext): Promise<{ items: ClassSession[]; total: number }>;
  /** 0.82.0: appends one row to the substitution history (append-only). */
  insertSubstitution(entry: SessionSubstitutionEntry, tx: TransactionContext): Promise<void>;
  /** 0.82.0: the substitution history of a session, oldest first. */
  listSubstitutions(sessionId: string, tx?: TransactionContext): Promise<SessionSubstitutionEntry[]>;
  /**
   * 0.82.0: serializes the substitute assignments of ONE Teacher across sessions (the lock-row pattern of the project: the row is created if absent, then locked FOR UPDATE until
   * the end of the transaction), so two managers can never give the same Teacher two overlapping sessions at the same moment.
   */
  lockSubstituteTeacher(teacherId: string, tx: TransactionContext): Promise<void>;
  /**
   * 0.82.0: does the Teacher have a session (as the group's Teacher or as its current substitute), other than `excludeSessionId`, that is not CANCELLED and overlaps
   * [start, end) (touching is not overlapping)?
   */
  hasOverlappingSession(teacherId: string, start: Date, end: Date, excludeSessionId: string, tx?: TransactionContext): Promise<boolean>;
  /**
   * 0.82.0: the group ids where the Teacher is the current substitute of a session whose window is open at `now`: OPEN, IN_PROGRESS or COMPLETED, with
   * scheduled start - `leadMinutes` <= now <= scheduled end + `afterEndMinutes`.
   */
  listGroupIdsSubstitutedBy(teacherId: string, now: Date, leadMinutes: number, afterEndMinutes: number, tx?: TransactionContext): Promise<string[]>;
  /**
   * 0.82.0 (Teacher report): the sessions a Teacher covered as the substitute that STANDS (assigned and not removed) and that are not CANCELLED, limited to `schoolIds`
   * (an empty list: nothing) and to sessions whose scheduled start lies in [from, toExclusive) when given. Counted per school and group.
   */
  countSubstituteSessionsForReport(query: SubstituteSessionReportQuery, tx?: TransactionContext): Promise<SubstituteSessionReportRow[]>;
  /**
   * Read-only (School Manager dashboard): the sessions of ONE school on ONE business date whose scheduled start is at or before `now`, CANCELLED ones included (0.77.2: the
   * dashboard counts a persisted Teacher ABSENT of a cancelled session and leaves cancelled sessions out of the student figures), oldest start first, with their status.
   * Plain read, nothing is locked or written.
   */
  listStartedOfSchoolOnDate(schoolId: string, occurrenceDate: string, now: Date, tx?: TransactionContext): Promise<StartedSessionRow[]>;
  /**
   * Read-only (0.79.0, Module 26's delayed Teacher-absence rule): COMPLETED sessions whose scheduled end is at or before `endedAtOrBefore`, strictly AFTER `after` in the order
   * (scheduled end, id), oldest first. A session lasts less than a day, so the read stays inside the `ix_class_sessions_status_start` range (start >= after.scheduledEnd - 24 h).
   * Plain read, nothing is locked or written.
   */
  listCompletedEndedBetween(after: EndedSessionCursor, endedAtOrBefore: Date, limit: number, tx?: TransactionContext): Promise<EndedSessionRow[]>;
  /** Read-only (0.77.0): those of `groupIds` that have a session whose status is OPEN or IN_PROGRESS right now. An empty list matches nothing. */
  listGroupIdsWithOpenSession(groupIds: readonly string[], tx?: TransactionContext): Promise<string[]>;
  /** Read-only (0.77.2): `COUNT(DISTINCT group_id)` of the school's sessions whose status is IN_PROGRESS right now (OPEN, COMPLETED and CANCELLED are not counted). */
  countGroupsWithSessionInProgressOfSchool(schoolId: string, tx?: TransactionContext): Promise<number>;
}

/** 0.82.0: one row of the substitution history of a session. */
export interface SessionSubstitutionEntry {
  readonly id: string;
  readonly sessionId: string;
  readonly action: SubstitutionAction;
  readonly substituteTeacherId: string;
  /** The manager's user id. */
  readonly actorId: string;
  readonly reason: string | null;
  readonly occurredAt: Date;
}

export interface SubstituteSessionReportQuery {
  readonly teacherId: string;
  readonly schoolIds: readonly string[];
  readonly from?: Date;
  readonly toExclusive?: Date;
}

export interface SubstituteSessionReportRow {
  readonly schoolId: string;
  readonly groupId: string;
  readonly sessions: number;
}

/** Position in the (scheduled end, id) order of `listCompletedEndedBetween`. */
export interface EndedSessionCursor {
  readonly scheduledEnd: Date;
  readonly id: string;
}

/** What the delayed Teacher-absence rule needs of a COMPLETED session. */
export interface EndedSessionRow {
  readonly id: string;
  readonly schoolId: string;
  readonly groupId: string;
  readonly teacherId: string;
  readonly occurrenceDate: string;
  readonly scheduledStart: Date;
  readonly scheduledEnd: Date;
}

/** The columns the dashboard needs of a session whose scheduled start has arrived (any status, CANCELLED included). */
export interface StartedSessionRow {
  readonly id: string;
  readonly groupId: string;
  readonly teacherId: string;
  readonly scheduledStart: Date;
  readonly status: SessionStatus;
}
