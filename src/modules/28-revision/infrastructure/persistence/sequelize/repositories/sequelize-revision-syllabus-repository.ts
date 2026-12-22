import { QueryTypes, UniqueConstraintError, type Sequelize } from 'sequelize';
import type { TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { RevisionSyllabusRepository } from '../../../../application/ports/revision-syllabus-repository';
import { subjectKeyOf } from '../../../../domain/entities/revision-assignment';
import { RevisionRepeatMark, type RepeatMarkStatus } from '../../../../domain/entities/revision-repeat-mark';
import { RevisionSyllabus, type SyllabusAction, type SyllabusHistoryEntry, type SyllabusState, type SyllabusStatus } from '../../../../domain/entities/revision-syllabus';
import type { RevisionRange, RevisionUnit } from '../../../../domain/value-objects/revision-range';

type Queryable = Pick<Sequelize, 'query'>;
type D = Date | string;

interface SyllabusRow {
  id: string; schoolId: string; groupId: string; studentId: string | null; rangeJson: string; unit: RevisionUnit; amount: number | string; position: number | string;
  totalAyahs: number | string; cycle: number | string; status: SyllabusStatus; createdBy: string; createdAt: D; updatedBy: string; updatedAt: D;
}
interface HistoryRow {
  id: string; syllabusId: string; action: SyllabusAction; sessionId: string | null; assignmentId: string | null; previousJson: string | null; nextJson: string | null;
  changedBy: string | null; changedAt: D;
}
interface MarkRow {
  id: string; sessionId: string; schoolId: string; groupId: string; studentId: string | null; status: RepeatMarkStatus; markedBy: string; markedAt: D; cancelledBy: string | null;
  cancelledAt: D | null;
}

const SYLLABUS_SELECT = `
  SELECT id, school_id AS schoolId, group_id AS groupId, student_id AS studentId, range_json AS rangeJson, unit, amount, next_position AS position, total_ayahs AS totalAyahs,
         cycles_completed AS cycle, status, created_by AS createdBy, created_at AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt
    FROM revision_syllabi`;
const MARK_SELECT = `
  SELECT id, session_id AS sessionId, school_id AS schoolId, group_id AS groupId, student_id AS studentId, status, marked_by AS markedBy, marked_at AS markedAt,
         cancelled_by AS cancelledBy, cancelled_at AS cancelledAt
    FROM revision_repeat_marks`;

const asDate = (v: D): Date => (v instanceof Date ? v : new Date(v));
const state = (text: string | null): SyllabusState | null => (text === null ? null : (JSON.parse(text) as SyllabusState));

const toSyllabus = (r: SyllabusRow): RevisionSyllabus =>
  RevisionSyllabus.rehydrate({
    id: r.id, schoolId: r.schoolId, groupId: r.groupId, studentId: r.studentId, range: JSON.parse(r.rangeJson) as RevisionRange, unit: r.unit, amount: Number(r.amount),
    position: Number(r.position), totalAyahs: Number(r.totalAyahs), cycle: Number(r.cycle), status: r.status, createdBy: r.createdBy, createdAt: asDate(r.createdAt),
    updatedBy: r.updatedBy, updatedAt: asDate(r.updatedAt),
  });
const toMark = (r: MarkRow): RevisionRepeatMark =>
  RevisionRepeatMark.rehydrate({
    id: r.id, sessionId: r.sessionId, schoolId: r.schoolId, groupId: r.groupId, studentId: r.studentId, status: r.status, markedBy: r.markedBy, markedAt: asDate(r.markedAt),
    cancelledBy: r.cancelledBy, cancelledAt: r.cancelledAt === null ? null : asDate(r.cancelledAt),
  });

/**
 * 0.93.0: MariaDB RevisionSyllabusRepository (tables `revision_syllabi`, `revision_syllabus_history`, `revision_repeat_marks`, Module 28 only). There is NO delete. The history
 * table is APPEND-ONLY: this class only ever INSERTs into it. The unique (group, subject, active_slot) and (session, subject, active_slot) indexes make a second ACTIVE syllabus
 * or mark for the same subject impossible. Timestamps are UTC.
 */
export class SequelizeRevisionSyllabusRepository implements RevisionSyllabusRepository {
  constructor(private readonly db: Queryable) {}

  private t(tx?: TransactionContext) {
    return sequelizeTransactionOf(tx) ?? null;
  }

  async insertSyllabus(syllabus: RevisionSyllabus, entry: SyllabusHistoryEntry, tx: TransactionContext): Promise<boolean> {
    const s = syllabus.snapshot;
    try {
      await this.db.query(
        `INSERT INTO revision_syllabi (id, school_id, group_id, student_id, subject_key, range_json, unit, amount, next_position, total_ayahs, cycles_completed, status, active_slot,
                                       created_by, created_at, updated_by, updated_at)
         VALUES (:id, :schoolId, :groupId, :studentId, :subjectKey, :rangeJson, :unit, :amount, :position, :totalAyahs, :cycle, 'ACTIVE', 1, :createdBy, :createdAt, :updatedBy, :updatedAt)`,
        { replacements: { ...s, subjectKey: subjectKeyOf(s.studentId), rangeJson: JSON.stringify(s.range) }, transaction: this.t(tx) },
      );
    } catch (error) {
      if (error instanceof UniqueConstraintError) return false;
      throw error;
    }
    await this.insertHistory(entry, tx);
    return true;
  }

  async lockActiveSyllabus(groupId: string, studentId: string | null, tx: TransactionContext): Promise<RevisionSyllabus | undefined> {
    const rows = await this.db.query<SyllabusRow>(`${SYLLABUS_SELECT} WHERE group_id = :groupId AND subject_key = :subjectKey AND status = 'ACTIVE' FOR UPDATE`, {
      replacements: { groupId, subjectKey: subjectKeyOf(studentId) }, type: QueryTypes.SELECT, transaction: this.t(tx),
    });
    return rows[0] ? toSyllabus(rows[0]) : undefined;
  }

  async lockSyllabus(id: string, tx: TransactionContext): Promise<RevisionSyllabus | undefined> {
    const rows = await this.db.query<SyllabusRow>(`${SYLLABUS_SELECT} WHERE id = :id FOR UPDATE`, { replacements: { id }, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows[0] ? toSyllabus(rows[0]) : undefined;
  }

  async findActiveSyllabus(groupId: string, studentId: string | null, tx?: TransactionContext): Promise<RevisionSyllabus | undefined> {
    const rows = await this.db.query<SyllabusRow>(`${SYLLABUS_SELECT} WHERE group_id = :groupId AND subject_key = :subjectKey AND status = 'ACTIVE'`, {
      replacements: { groupId, subjectKey: subjectKeyOf(studentId) }, type: QueryTypes.SELECT, transaction: this.t(tx),
    });
    return rows[0] ? toSyllabus(rows[0]) : undefined;
  }

  async listActiveSyllabiOfGroup(groupId: string, tx?: TransactionContext): Promise<RevisionSyllabus[]> {
    const rows = await this.db.query<SyllabusRow>(`${SYLLABUS_SELECT} WHERE group_id = :groupId AND status = 'ACTIVE' ORDER BY created_at ASC, id ASC`, {
      replacements: { groupId }, type: QueryTypes.SELECT, transaction: this.t(tx),
    });
    return rows.map(toSyllabus);
  }

  async applySyllabusChange(syllabus: RevisionSyllabus, entry: SyllabusHistoryEntry, tx: TransactionContext): Promise<void> {
    const s = syllabus.snapshot;
    const [, affected] = await this.db.query(
      `UPDATE revision_syllabi
          SET range_json = :rangeJson, unit = :unit, amount = :amount, next_position = :position, total_ayahs = :totalAyahs, cycles_completed = :cycle, status = :status,
              active_slot = :activeSlot, updated_by = :updatedBy, updated_at = :updatedAt
        WHERE id = :id`,
      {
        replacements: { ...s, rangeJson: JSON.stringify(s.range), activeSlot: s.status === 'ACTIVE' ? 1 : null },
        type: QueryTypes.UPDATE, transaction: this.t(tx),
      },
    );
    if (Number(affected) < 1) throw new Error('revision syllabus not stored');
    await this.insertHistory(entry, tx);
  }

  async listSyllabusHistory(syllabusId: string, tx?: TransactionContext): Promise<SyllabusHistoryEntry[]> {
    const rows = await this.db.query<HistoryRow>(
      `SELECT id, syllabus_id AS syllabusId, action, session_id AS sessionId, assignment_id AS assignmentId, previous_json AS previousJson, next_json AS nextJson,
              changed_by AS changedBy, changed_at AS changedAt
         FROM revision_syllabus_history WHERE syllabus_id = :syllabusId ORDER BY seq ASC`,
      { replacements: { syllabusId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => ({
      id: r.id, syllabusId: r.syllabusId, action: r.action, sessionId: r.sessionId, assignmentId: r.assignmentId, previous: state(r.previousJson), next: state(r.nextJson),
      changedBy: r.changedBy, changedAt: asDate(r.changedAt),
    }));
  }

  async insertRepeatMark(mark: RevisionRepeatMark, tx: TransactionContext): Promise<boolean> {
    const m = mark.snapshot;
    try {
      await this.db.query(
        `INSERT INTO revision_repeat_marks (id, session_id, school_id, group_id, student_id, subject_key, status, active_slot, marked_by, marked_at, cancelled_by, cancelled_at)
         VALUES (:id, :sessionId, :schoolId, :groupId, :studentId, :subjectKey, 'ACTIVE', 1, :markedBy, :markedAt, NULL, NULL)`,
        { replacements: { ...m, subjectKey: subjectKeyOf(m.studentId) }, transaction: this.t(tx) },
      );
    } catch (error) {
      if (error instanceof UniqueConstraintError) return false;
      throw error;
    }
    return true;
  }

  async lockRepeatMarksOfSession(sessionId: string, tx: TransactionContext): Promise<RevisionRepeatMark[]> {
    const rows = await this.db.query<MarkRow>(`${MARK_SELECT} WHERE session_id = :sessionId ORDER BY seq ASC FOR UPDATE`, {
      replacements: { sessionId }, type: QueryTypes.SELECT, transaction: this.t(tx),
    });
    return rows.map(toMark);
  }

  async applyRepeatMarkChange(mark: RevisionRepeatMark, tx: TransactionContext): Promise<void> {
    const m = mark.snapshot;
    const [, affected] = await this.db.query(
      `UPDATE revision_repeat_marks SET status = :status, active_slot = :activeSlot, cancelled_by = :cancelledBy, cancelled_at = :cancelledAt WHERE id = :id`,
      { replacements: { id: m.id, status: m.status, activeSlot: m.status === 'ACTIVE' ? 1 : null, cancelledBy: m.cancelledBy, cancelledAt: m.cancelledAt }, type: QueryTypes.UPDATE, transaction: this.t(tx) },
    );
    if (Number(affected) < 1) throw new Error('revision repeat mark not stored');
  }

  async listRepeatMarksOfSession(sessionId: string, tx?: TransactionContext): Promise<RevisionRepeatMark[]> {
    const rows = await this.db.query<MarkRow>(`${MARK_SELECT} WHERE session_id = :sessionId ORDER BY seq ASC`, { replacements: { sessionId }, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows.map(toMark);
  }

  private async insertHistory(entry: SyllabusHistoryEntry, tx: TransactionContext): Promise<void> {
    await this.db.query(
      `INSERT INTO revision_syllabus_history (id, syllabus_id, action, session_id, assignment_id, previous_json, next_json, changed_by, changed_at)
       VALUES (:id, :syllabusId, :action, :sessionId, :assignmentId, :previousJson, :nextJson, :changedBy, :changedAt)`,
      {
        replacements: {
          ...entry, previousJson: entry.previous === null ? null : JSON.stringify(entry.previous), nextJson: entry.next === null ? null : JSON.stringify(entry.next),
        },
        transaction: this.t(tx),
      },
    );
  }
}
