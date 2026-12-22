import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { RevisionRepeatMark } from '../../domain/entities/revision-repeat-mark';
import type { RevisionSyllabus, SyllabusHistoryEntry } from '../../domain/entities/revision-syllabus';

/**
 * 0.93.0: persistence of the revision syllabi and of the repeats a Teacher marks (Module 28's own tables only). Nothing is ever deleted; the syllabus history is append-only
 * (INSERT only). At most ONE ACTIVE syllabus per group and subject (the student, or the whole GROUP-mode group) and at most one ACTIVE repeat mark per session and subject.
 */
export interface RevisionSyllabusRepository {
  /** Inserts the syllabus and its DEFINED history entry. false when the subject already has an ACTIVE syllabus in this group (unique index). */
  insertSyllabus(syllabus: RevisionSyllabus, entry: SyllabusHistoryEntry, tx: TransactionContext): Promise<boolean>;
  /** FOR UPDATE: the ACTIVE syllabus of the subject (studentId null = the GROUP-mode group's own). */
  lockActiveSyllabus(groupId: string, studentId: string | null, tx: TransactionContext): Promise<RevisionSyllabus | undefined>;
  /** FOR UPDATE, by id (any status). */
  lockSyllabus(id: string, tx: TransactionContext): Promise<RevisionSyllabus | undefined>;
  findActiveSyllabus(groupId: string, studentId: string | null, tx?: TransactionContext): Promise<RevisionSyllabus | undefined>;
  /** Every ACTIVE syllabus of the group (both subjects kinds), oldest first. */
  listActiveSyllabiOfGroup(groupId: string, tx?: TransactionContext): Promise<RevisionSyllabus[]>;
  /** Writes the syllabus's new state AND appends its history entry, together. */
  applySyllabusChange(syllabus: RevisionSyllabus, entry: SyllabusHistoryEntry, tx: TransactionContext): Promise<void>;
  listSyllabusHistory(syllabusId: string, tx?: TransactionContext): Promise<SyllabusHistoryEntry[]>;

  /** Inserts an ACTIVE mark. false when the subject already has an ACTIVE mark in this session (unique index). */
  insertRepeatMark(mark: RevisionRepeatMark, tx: TransactionContext): Promise<boolean>;
  /** FOR UPDATE: every mark of the session (all statuses), oldest first. */
  lockRepeatMarksOfSession(sessionId: string, tx: TransactionContext): Promise<RevisionRepeatMark[]>;
  /** Writes a mark's cancellation. */
  applyRepeatMarkChange(mark: RevisionRepeatMark, tx: TransactionContext): Promise<void>;
  /** Every mark of the session (all statuses), oldest first. */
  listRepeatMarksOfSession(sessionId: string, tx?: TransactionContext): Promise<RevisionRepeatMark[]>;
}
