import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { ClassSession } from '../../domain/entities/class-session';
import type { SessionStatus } from '../../domain/value-objects/session-status';

export interface SessionListFilter {
  readonly status?: readonly SessionStatus[];
  readonly direction: 'asc' | 'desc';
}

/** Persistence of class sessions (the table of Module 24 only). Sessions are never deleted. */
export interface ClassSessionRepository {
  /** Inserts the session unless this slot already has one for this date (the unique (slot, date) index). Returns whether it was inserted. */
  insertIfAbsent(session: ClassSession, tx: TransactionContext): Promise<boolean>;
  /** Persists the changing columns (status, transition times, cancellation) of a session loaded with `lockById` or `lockOpenBySlot`. Never changes identity, slot, group, teacher or times. */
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
  listByTeacher(teacherId: string, filter: SessionListFilter, page: PageRequest, tx?: TransactionContext): Promise<{ items: ClassSession[]; total: number }>;
  /**
   * Read-only (School Manager dashboard): the sessions of ONE school on ONE business date whose scheduled start is at or before `now`, CANCELLED ones included (0.77.2: the
   * dashboard counts a persisted Teacher ABSENT of a cancelled session and leaves cancelled sessions out of the student figures), oldest start first, with their status.
   * Plain read, nothing is locked or written.
   */
  listStartedOfSchoolOnDate(schoolId: string, occurrenceDate: string, now: Date, tx?: TransactionContext): Promise<StartedSessionRow[]>;
  /** Read-only (0.77.0): those of `groupIds` that have a session whose status is OPEN or IN_PROGRESS right now. An empty list matches nothing. */
  listGroupIdsWithOpenSession(groupIds: readonly string[], tx?: TransactionContext): Promise<string[]>;
  /** Read-only (0.77.2): `COUNT(DISTINCT group_id)` of the school's sessions whose status is IN_PROGRESS right now (OPEN, COMPLETED and CANCELLED are not counted). */
  countGroupsWithSessionInProgressOfSchool(schoolId: string, tx?: TransactionContext): Promise<number>;
}

/** The columns the dashboard needs of a session whose scheduled start has arrived (any status, CANCELLED included). */
export interface StartedSessionRow {
  readonly id: string;
  readonly groupId: string;
  readonly teacherId: string;
  readonly scheduledStart: Date;
  readonly status: SessionStatus;
}
