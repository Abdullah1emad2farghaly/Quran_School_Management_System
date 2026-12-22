import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { RevisionSyllabusRepository } from '../../application/ports/revision-syllabus-repository';
import { RevisionRepeatMark, type RevisionRepeatMarkSnapshot } from '../../domain/entities/revision-repeat-mark';
import { RevisionSyllabus, type RevisionSyllabusSnapshot, type SyllabusHistoryEntry } from '../../domain/entities/revision-syllabus';

/** 0.93.0: in-memory RevisionSyllabusRepository with the same uniqueness and ordering as the SQL one. For tests of this and other modules. */
export class InMemoryRevisionSyllabusRepository implements RevisionSyllabusRepository {
  readonly syllabi = new Map<string, RevisionSyllabusSnapshot>();
  readonly history: SyllabusHistoryEntry[] = [];
  readonly marks = new Map<string, RevisionRepeatMarkSnapshot>();
  private seq = 0;
  private readonly order = new Map<string, number>();

  async insertSyllabus(syllabus: RevisionSyllabus, entry: SyllabusHistoryEntry, _tx: TransactionContext): Promise<boolean> {
    const s = syllabus.snapshot;
    for (const x of this.syllabi.values()) if (x.status === 'ACTIVE' && x.groupId === s.groupId && x.studentId === s.studentId) return false;
    this.syllabi.set(s.id, { ...s });
    this.order.set(s.id, (this.seq += 1));
    this.history.push({ ...entry });
    return true;
  }
  async lockActiveSyllabus(groupId: string, studentId: string | null, _tx: TransactionContext) {
    return this.findActiveSyllabus(groupId, studentId);
  }
  async lockSyllabus(id: string, _tx: TransactionContext) {
    const row = this.syllabi.get(id);
    return row ? RevisionSyllabus.rehydrate({ ...row }) : undefined;
  }
  async findActiveSyllabus(groupId: string, studentId: string | null, _tx?: TransactionContext) {
    const row = [...this.syllabi.values()].find((x) => x.status === 'ACTIVE' && x.groupId === groupId && x.studentId === studentId);
    return row ? RevisionSyllabus.rehydrate({ ...row }) : undefined;
  }
  async listActiveSyllabiOfGroup(groupId: string, _tx?: TransactionContext) {
    return [...this.syllabi.values()]
      .filter((x) => x.status === 'ACTIVE' && x.groupId === groupId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (this.order.get(a.id) ?? 0) - (this.order.get(b.id) ?? 0))
      .map((x) => RevisionSyllabus.rehydrate({ ...x }));
  }
  async applySyllabusChange(syllabus: RevisionSyllabus, entry: SyllabusHistoryEntry, _tx: TransactionContext): Promise<void> {
    const s = syllabus.snapshot;
    if (!this.syllabi.has(s.id)) throw new Error('revision syllabus not stored');
    this.syllabi.set(s.id, { ...s });
    this.history.push({ ...entry });
  }
  async listSyllabusHistory(syllabusId: string, _tx?: TransactionContext) {
    return this.history.filter((h) => h.syllabusId === syllabusId).map((h) => ({ ...h }));
  }

  async insertRepeatMark(mark: RevisionRepeatMark, _tx: TransactionContext): Promise<boolean> {
    const m = mark.snapshot;
    for (const x of this.marks.values()) if (x.status === 'ACTIVE' && x.sessionId === m.sessionId && x.studentId === m.studentId) return false;
    this.marks.set(m.id, { ...m });
    this.order.set(m.id, (this.seq += 1));
    return true;
  }
  async lockRepeatMarksOfSession(sessionId: string, _tx: TransactionContext) {
    return this.listRepeatMarksOfSession(sessionId);
  }
  async applyRepeatMarkChange(mark: RevisionRepeatMark, _tx: TransactionContext): Promise<void> {
    const m = mark.snapshot;
    if (!this.marks.has(m.id)) throw new Error('revision repeat mark not stored');
    this.marks.set(m.id, { ...m });
  }
  async listRepeatMarksOfSession(sessionId: string, _tx?: TransactionContext) {
    return [...this.marks.values()]
      .filter((m) => m.sessionId === sessionId)
      .sort((a, b) => a.markedAt.getTime() - b.markedAt.getTime() || (this.order.get(a.id) ?? 0) - (this.order.get(b.id) ?? 0))
      .map((m) => RevisionRepeatMark.rehydrate({ ...m }));
  }
}
