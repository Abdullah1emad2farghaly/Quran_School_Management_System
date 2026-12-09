import { QueryTypes, UniqueConstraintError, type Sequelize } from 'sequelize';
import { pageOffset, type PageRequest, type TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { ClassSessionRepository, EndedSessionCursor, EndedSessionRow, SessionListFilter, SessionSubstitutionEntry, StartedSessionRow, SubstituteSessionReportQuery, SubstituteSessionReportRow } from '../../../../application/ports/session-repository';
import { ClassSession } from '../../../../domain/entities/class-session';
import type { CancelSource, SessionStatus, SlotRetirementReason, SubstitutionAction } from '../../../../domain/value-objects/session-status';

type Queryable = Pick<Sequelize, 'query'>;
type D = Date | string;

interface SessionRow {
  id: string; schoolId: string; groupId: string; teacherId: string; slotId: string; occurrenceDate: string; scheduledStart: D; scheduledEnd: D; status: SessionStatus;
  createdAt: D; startedAt: D | null; completedAt: D | null; cancelledAt: D | null; cancelledBy: string | null; cancelSource: CancelSource | null; cancelReason: string | null;
  slotRetireReason: SlotRetirementReason | null; substituteTeacherId: string | null;
}

const SESSION_SELECT = `
  SELECT id, school_id AS schoolId, group_id AS groupId, teacher_id AS teacherId, slot_id AS slotId, DATE_FORMAT(occurrence_date, '%Y-%m-%d') AS occurrenceDate,
         scheduled_start AS scheduledStart, scheduled_end AS scheduledEnd, status, created_at AS createdAt, started_at AS startedAt, completed_at AS completedAt,
         cancelled_at AS cancelledAt, cancelled_by AS cancelledBy, cancel_source AS cancelSource, cancel_reason AS cancelReason, slot_retire_reason AS slotRetireReason,
         substitute_teacher_id AS substituteTeacherId
    FROM class_sessions`;

/** A business date lasts at most 25 hours (a daylight-saving change), so every session of today that has started began within the last 26 hours. */
const STARTED_LOOKBACK_MS = 26 * 60 * 60 * 1000;

const asDate = (v: D): Date => (v instanceof Date ? v : new Date(v));
const asDateOrNull = (v: D | null): Date | null => (v === null ? null : asDate(v));

const toSession = (row: SessionRow): ClassSession =>
  ClassSession.rehydrate({
    id: row.id, schoolId: row.schoolId, groupId: row.groupId, teacherId: row.teacherId, slotId: row.slotId, occurrenceDate: row.occurrenceDate,
    scheduledStart: asDate(row.scheduledStart), scheduledEnd: asDate(row.scheduledEnd), status: row.status, createdAt: asDate(row.createdAt),
    startedAt: asDateOrNull(row.startedAt), completedAt: asDateOrNull(row.completedAt), cancelledAt: asDateOrNull(row.cancelledAt), cancelledBy: row.cancelledBy,
    cancelSource: row.cancelSource, cancelReason: row.cancelReason, slotRetireReason: row.slotRetireReason, substituteTeacherId: row.substituteTeacherId ?? null,
  });

/**
 * MariaDB ClassSessionRepository (table `class_sessions` of Module 24 only). There is NO delete. Timestamps are UTC. The unique (slot_id, occurrence_date)
 * index is what makes generation idempotent: a second insert for the same occurrence is simply "not inserted".
 */
export class SequelizeClassSessionRepository implements ClassSessionRepository {
  constructor(private readonly db: Queryable) {}

  private t(tx?: TransactionContext) {
    return sequelizeTransactionOf(tx) ?? null;
  }

  async insertIfAbsent(session: ClassSession, tx: TransactionContext): Promise<boolean> {
    const s = session.snapshot;
    try {
      await this.db.query(
        `INSERT INTO class_sessions (id, school_id, group_id, teacher_id, slot_id, occurrence_date, scheduled_start, scheduled_end, status, created_at)
         VALUES (:id, :schoolId, :groupId, :teacherId, :slotId, :occurrenceDate, :scheduledStart, :scheduledEnd, :status, :createdAt)`,
        { replacements: { id: s.id, schoolId: s.schoolId, groupId: s.groupId, teacherId: s.teacherId, slotId: s.slotId, occurrenceDate: s.occurrenceDate, scheduledStart: s.scheduledStart, scheduledEnd: s.scheduledEnd, status: s.status, createdAt: s.createdAt }, transaction: this.t(tx) },
      );
      return true;
    } catch (error) {
      if (error instanceof UniqueConstraintError) return false;
      throw error;
    }
  }

  async save(session: ClassSession, tx: TransactionContext): Promise<void> {
    const s = session.snapshot;
    const [, affected] = await this.db.query(
      `UPDATE class_sessions SET status = :status, started_at = :startedAt, completed_at = :completedAt, cancelled_at = :cancelledAt, cancelled_by = :cancelledBy,
              cancel_source = :cancelSource, cancel_reason = :cancelReason, slot_retire_reason = :slotRetireReason, substitute_teacher_id = :substituteTeacherId WHERE id = :id`,
      { replacements: { id: s.id, status: s.status, startedAt: s.startedAt, completedAt: s.completedAt, cancelledAt: s.cancelledAt, cancelledBy: s.cancelledBy, cancelSource: s.cancelSource, cancelReason: s.cancelReason, slotRetireReason: s.slotRetireReason, substituteTeacherId: s.substituteTeacherId ?? null }, type: QueryTypes.UPDATE, transaction: this.t(tx) },
    );
    if (Number(affected) < 1) throw new Error('class session not stored');
  }

  async lockById(id: string, tx: TransactionContext): Promise<ClassSession | undefined> {
    const rows = await this.db.query<SessionRow>(`${SESSION_SELECT} WHERE id = :id FOR UPDATE`, { replacements: { id }, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows[0] ? toSession(rows[0]) : undefined;
  }

  async findById(id: string, tx?: TransactionContext): Promise<ClassSession | undefined> {
    const rows = await this.db.query<SessionRow>(`${SESSION_SELECT} WHERE id = :id`, { replacements: { id }, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows[0] ? toSession(rows[0]) : undefined;
  }

  async lockOpenBySlot(slotId: string, tx: TransactionContext): Promise<ClassSession[]> {
    const rows = await this.db.query<SessionRow>(`${SESSION_SELECT} WHERE slot_id = :slotId AND status = 'OPEN' ORDER BY scheduled_start ASC FOR UPDATE`, { replacements: { slotId }, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows.map(toSession);
  }

  async listDueIds(now: Date, limit: number, tx?: TransactionContext): Promise<string[]> {
    const rows = await this.db.query<{ id: string }>(
      `SELECT id FROM class_sessions
        WHERE (status = 'OPEN' AND scheduled_start <= :now) OR (status = 'IN_PROGRESS' AND scheduled_end <= :now)
        ORDER BY scheduled_start ASC LIMIT :limit`,
      { replacements: { now, limit }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => r.id);
  }

  async listOpenSlotIds(tx?: TransactionContext): Promise<string[]> {
    const rows = await this.db.query<{ slotId: string }>(`SELECT DISTINCT slot_id AS slotId FROM class_sessions WHERE status = 'OPEN'`, { type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows.map((r) => r.slotId);
  }

  listByGroup(groupId: string, filter: SessionListFilter, page: PageRequest, tx?: TransactionContext) {
    return this.list('group_id', groupId, filter, page, tx);
  }

  /** 0.82.0: the Teacher's own sessions AND the sessions where they are the current substitute. */
  listByTeacher(teacherId: string, filter: SessionListFilter, page: PageRequest, tx?: TransactionContext) {
    return this.list('teacher_or_substitute', teacherId, filter, page, tx);
  }

  async insertSubstitution(entry: SessionSubstitutionEntry, tx: TransactionContext): Promise<void> {
    await this.db.query(
      `INSERT INTO class_session_substitutions (id, session_id, action, substitute_teacher_id, actor_id, reason, occurred_at)
       VALUES (:id, :sessionId, :action, :substituteTeacherId, :actorId, :reason, :occurredAt)`,
      { replacements: { ...entry }, transaction: this.t(tx) },
    );
  }

  async listSubstitutions(sessionId: string, tx?: TransactionContext): Promise<SessionSubstitutionEntry[]> {
    const rows = await this.db.query<{ id: string; sessionId: string; action: SubstitutionAction; substituteTeacherId: string; actorId: string; reason: string | null; occurredAt: D }>(
      `SELECT id, session_id AS sessionId, action, substitute_teacher_id AS substituteTeacherId, actor_id AS actorId, reason, occurred_at AS occurredAt
         FROM class_session_substitutions WHERE session_id = :sessionId ORDER BY seq ASC`,
      { replacements: { sessionId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => ({ ...r, occurredAt: asDate(r.occurredAt) }));
  }

  async lockSubstituteTeacher(teacherId: string, tx: TransactionContext): Promise<void> {
    await this.db.query('INSERT IGNORE INTO class_session_substitute_locks (teacher_id) VALUES (:teacherId)', { replacements: { teacherId }, transaction: this.t(tx) });
    await this.db.query('SELECT teacher_id FROM class_session_substitute_locks WHERE teacher_id = :teacherId FOR UPDATE', { replacements: { teacherId }, type: QueryTypes.SELECT, transaction: this.t(tx) });
  }

  /** Two indexed reads (`ix_class_sessions_teacher`, `ix_class_sessions_substitute`), each bounded by the start (a session lasts under a day). */
  async hasOverlappingSession(teacherId: string, start: Date, end: Date, excludeSessionId: string, tx?: TransactionContext): Promise<boolean> {
    const startFloor = new Date(start.getTime() - 24 * 60 * 60 * 1000);
    const rows = await this.db.query<{ id: string }>(
      `SELECT id FROM class_sessions
        WHERE (teacher_id = :teacherId OR substitute_teacher_id = :teacherId) AND id <> :excludeSessionId AND status <> 'CANCELLED'
          AND scheduled_start >= :startFloor AND scheduled_start < :end AND scheduled_end > :start
        LIMIT 1`,
      { replacements: { teacherId, excludeSessionId, startFloor, start, end }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.length > 0;
  }

  async listGroupIdsSubstitutedBy(teacherId: string, now: Date, leadMinutes: number, afterEndMinutes: number, tx?: TransactionContext): Promise<string[]> {
    const rows = await this.db.query<{ groupId: string }>(
      `SELECT DISTINCT group_id AS groupId FROM class_sessions
        WHERE substitute_teacher_id = :teacherId AND status IN ('OPEN', 'IN_PROGRESS', 'COMPLETED')
          AND scheduled_start <= :latestStart AND scheduled_end >= :earliestEnd`,
      {
        replacements: { teacherId, latestStart: new Date(now.getTime() + leadMinutes * 60_000), earliestEnd: new Date(now.getTime() - afterEndMinutes * 60_000) },
        type: QueryTypes.SELECT,
        transaction: this.t(tx),
      },
    );
    return rows.map((r) => r.groupId);
  }

  async countSubstituteSessionsForReport(query: SubstituteSessionReportQuery, tx?: TransactionContext): Promise<SubstituteSessionReportRow[]> {
    if (query.schoolIds.length === 0) return [];
    const range = `${query.from ? ' AND scheduled_start >= :from' : ''}${query.toExclusive ? ' AND scheduled_start < :toExclusive' : ''}`;
    const rows = await this.db.query<{ schoolId: string; groupId: string; sessions: number | string }>(
      `SELECT school_id AS schoolId, group_id AS groupId, COUNT(*) AS sessions FROM class_sessions
        WHERE substitute_teacher_id = :teacherId AND status <> 'CANCELLED' AND school_id IN (:schoolIds)${range}
        GROUP BY school_id, group_id ORDER BY school_id ASC, group_id ASC`,
      { replacements: { teacherId: query.teacherId, schoolIds: [...query.schoolIds], from: query.from ?? null, toExclusive: query.toExclusive ?? null }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => ({ schoolId: r.schoolId, groupId: r.groupId, sessions: Number(r.sessions) }));
  }

  /**
   * The sessions of one school on one business date whose scheduled start has arrived, every status (CANCELLED included). The status / start-time bounds let MariaDB use
   * `ix_class_sessions_status_start` (a range over the last 26 hours of starts); `occurrence_date` then keeps exactly the requested business date and `school_id` the school.
   */
  async listStartedOfSchoolOnDate(schoolId: string, occurrenceDate: string, now: Date, tx?: TransactionContext): Promise<StartedSessionRow[]> {
    const earliest = new Date(now.getTime() - STARTED_LOOKBACK_MS);
    const rows = await this.db.query<{ id: string; groupId: string; teacherId: string; scheduledStart: D; status: SessionStatus }>(
      `SELECT id, group_id AS groupId, teacher_id AS teacherId, scheduled_start AS scheduledStart, status
         FROM class_sessions
        WHERE status IN ('SCHEDULED', 'OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED') AND scheduled_start >= :earliest AND scheduled_start <= :now
          AND school_id = :schoolId AND occurrence_date = :occurrenceDate
        ORDER BY scheduled_start ASC, id ASC`,
      { replacements: { schoolId, occurrenceDate, now, earliest }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => ({ id: r.id, groupId: r.groupId, teacherId: r.teacherId, scheduledStart: asDate(r.scheduledStart), status: r.status }));
  }

  /** COMPLETED sessions ended at or before `endedAtOrBefore`, after the (scheduled end, id) cursor. The start floor (a session lasts under a day) keeps it on `ix_class_sessions_status_start`. */
  async listCompletedEndedBetween(after: EndedSessionCursor, endedAtOrBefore: Date, limit: number, tx?: TransactionContext): Promise<EndedSessionRow[]> {
    const startFloor = new Date(after.scheduledEnd.getTime() - 24 * 60 * 60 * 1000);
    const rows = await this.db.query<{ id: string; schoolId: string; groupId: string; teacherId: string; occurrenceDate: string; scheduledStart: D; scheduledEnd: D }>(
      `SELECT id, school_id AS schoolId, group_id AS groupId, teacher_id AS teacherId, DATE_FORMAT(occurrence_date, '%Y-%m-%d') AS occurrenceDate,
              scheduled_start AS scheduledStart, scheduled_end AS scheduledEnd
         FROM class_sessions
        WHERE status = 'COMPLETED' AND scheduled_start >= :startFloor AND scheduled_end <= :endedAtOrBefore
          AND (scheduled_end > :afterEnd OR (scheduled_end = :afterEnd AND id > :afterId))
        ORDER BY scheduled_end ASC, id ASC LIMIT :limit`,
      { replacements: { startFloor, endedAtOrBefore, afterEnd: after.scheduledEnd, afterId: after.id, limit }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => ({ id: r.id, schoolId: r.schoolId, groupId: r.groupId, teacherId: r.teacherId, occurrenceDate: r.occurrenceDate, scheduledStart: asDate(r.scheduledStart), scheduledEnd: asDate(r.scheduledEnd) }));
  }

  /** `status IN (OPEN, IN_PROGRESS)` is a short range of `ix_class_sessions_status_start` (only the sessions running now, all schools), then the group filter. */
  async listGroupIdsWithOpenSession(groupIds: readonly string[], tx?: TransactionContext): Promise<string[]> {
    const ids = [...new Set(groupIds)];
    if (ids.length === 0) return [];
    const rows = await this.db.query<{ groupId: string }>(
      "SELECT DISTINCT group_id AS groupId FROM class_sessions WHERE status IN ('OPEN', 'IN_PROGRESS') AND group_id IN (:ids)",
      { replacements: { ids }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => r.groupId);
  }

  /** `status = 'IN_PROGRESS'` is a short range of `ix_class_sessions_status_start` (only the sessions running now, all schools), then the school filter. */
  async countGroupsWithSessionInProgressOfSchool(schoolId: string, tx?: TransactionContext): Promise<number> {
    const rows = await this.db.query<{ total: number | string }>(
      "SELECT COUNT(DISTINCT group_id) AS total FROM class_sessions WHERE status = 'IN_PROGRESS' AND school_id = :schoolId",
      { replacements: { schoolId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return Number(rows[0]?.total ?? 0);
  }

  /** `column` is one of two constants of this class, never client input. */
  private async list(column: 'group_id' | 'teacher_or_substitute', value: string, filter: SessionListFilter, page: PageRequest, tx?: TransactionContext): Promise<{ items: ClassSession[]; total: number }> {
    const where = column === 'group_id' ? 'group_id = :value' : '(teacher_id = :value OR substitute_teacher_id = :value)';
    const statusClause = filter.status && filter.status.length > 0 ? ' AND status IN (:statuses)' : '';
    const replacements = { value, statuses: filter.status ? [...filter.status] : [], limit: page.pageSize, offset: pageOffset(page) };
    const direction = filter.direction === 'asc' ? 'ASC' : 'DESC';
    const rows = await this.db.query<SessionRow>(`${SESSION_SELECT} WHERE ${where}${statusClause} ORDER BY scheduled_start ${direction}, id ASC LIMIT :limit OFFSET :offset`, { replacements, type: QueryTypes.SELECT, transaction: this.t(tx) });
    const counted = await this.db.query<{ total: number | string }>(`SELECT COUNT(*) AS total FROM class_sessions WHERE ${where}${statusClause}`, { replacements, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return { items: rows.map(toSession), total: Number(counted[0]?.total ?? 0) };
  }
}
