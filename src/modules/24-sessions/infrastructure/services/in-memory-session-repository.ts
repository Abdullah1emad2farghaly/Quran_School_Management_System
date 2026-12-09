import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import { pageOffset } from '../../../00-shared-kernel/public';
import type { ClassSessionRepository, EndedSessionCursor, EndedSessionRow, SessionListFilter, SessionSubstitutionEntry, StartedSessionRow, SubstituteSessionReportQuery, SubstituteSessionReportRow } from '../../application/ports/session-repository';
import { ClassSession, type ClassSessionSnapshot } from '../../domain/entities/class-session';

/** In-memory ClassSessionRepository with the same uniqueness and ordering as the SQL one. For tests of this and other modules. */
export class InMemoryClassSessionRepository implements ClassSessionRepository {
  readonly rows = new Map<string, ClassSessionSnapshot>();
  /** 0.82.0: the substitution history (append-only). */
  readonly substitutions: SessionSubstitutionEntry[] = [];

  async insertIfAbsent(session: ClassSession, _tx: TransactionContext): Promise<boolean> {
    const s = session.snapshot;
    for (const row of this.rows.values()) if (row.slotId === s.slotId && row.occurrenceDate === s.occurrenceDate) return false;
    this.rows.set(s.id, { ...s });
    return true;
  }

  async save(session: ClassSession, _tx: TransactionContext): Promise<void> {
    const s = session.snapshot;
    const row = this.rows.get(s.id);
    if (!row) throw new Error('session not stored');
    // Only the changing columns are written; identity, slot, group, Teacher and times never change.
    this.rows.set(s.id, { ...row, status: s.status, startedAt: s.startedAt, completedAt: s.completedAt, cancelledAt: s.cancelledAt, cancelledBy: s.cancelledBy, cancelSource: s.cancelSource, cancelReason: s.cancelReason, slotRetireReason: s.slotRetireReason, ...(s.substituteTeacherId !== undefined || row.substituteTeacherId !== undefined ? { substituteTeacherId: s.substituteTeacherId ?? null } : {}) });
  }

  async lockById(id: string, _tx: TransactionContext): Promise<ClassSession | undefined> {
    return this.findById(id);
  }

  async findById(id: string, _tx?: TransactionContext): Promise<ClassSession | undefined> {
    const row = this.rows.get(id);
    return row ? ClassSession.rehydrate({ ...row }) : undefined;
  }

  async lockOpenBySlot(slotId: string, _tx: TransactionContext): Promise<ClassSession[]> {
    return [...this.rows.values()].filter((r) => r.slotId === slotId && r.status === 'OPEN').map((r) => ClassSession.rehydrate({ ...r }));
  }

  async listDueIds(now: Date, limit: number, _tx?: TransactionContext): Promise<string[]> {
    return [...this.rows.values()]
      .filter((r) => (r.status === 'OPEN' && r.scheduledStart <= now) || (r.status === 'IN_PROGRESS' && r.scheduledEnd <= now))
      .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      .slice(0, limit)
      .map((r) => r.id);
  }

  async listOpenSlotIds(_tx?: TransactionContext): Promise<string[]> {
    return [...new Set([...this.rows.values()].filter((r) => r.status === 'OPEN').map((r) => r.slotId))];
  }

  async listByGroup(groupId: string, filter: SessionListFilter, page: PageRequest, _tx?: TransactionContext) {
    return this.list((r) => r.groupId === groupId, filter, page);
  }

  async listByTeacher(teacherId: string, filter: SessionListFilter, page: PageRequest, _tx?: TransactionContext) {
    return this.list((r) => r.teacherId === teacherId || r.substituteTeacherId === teacherId, filter, page);
  }

  async insertSubstitution(entry: SessionSubstitutionEntry, _tx: TransactionContext): Promise<void> {
    this.substitutions.push({ ...entry });
  }

  async listSubstitutions(sessionId: string, _tx?: TransactionContext): Promise<SessionSubstitutionEntry[]> {
    return this.substitutions.filter((e) => e.sessionId === sessionId).map((e) => ({ ...e }));
  }

  async lockSubstituteTeacher(_teacherId: string, _tx: TransactionContext): Promise<void> {
    // single-threaded in memory: nothing to lock
  }

  async hasOverlappingSession(teacherId: string, start: Date, end: Date, excludeSessionId: string, _tx?: TransactionContext): Promise<boolean> {
    return [...this.rows.values()].some(
      (r) => r.id !== excludeSessionId && r.status !== 'CANCELLED' && (r.teacherId === teacherId || r.substituteTeacherId === teacherId) && r.scheduledStart < end && r.scheduledEnd > start,
    );
  }

  async listGroupIdsSubstitutedBy(teacherId: string, now: Date, leadMinutes: number, afterEndMinutes: number, _tx?: TransactionContext): Promise<string[]> {
    const t = now.getTime();
    return [...new Set([...this.rows.values()]
      .filter((r) => r.substituteTeacherId === teacherId && (r.status === 'OPEN' || r.status === 'IN_PROGRESS' || r.status === 'COMPLETED'))
      .filter((r) => r.scheduledStart.getTime() - leadMinutes * 60_000 <= t && t <= r.scheduledEnd.getTime() + afterEndMinutes * 60_000)
      .map((r) => r.groupId))];
  }

  async countSubstituteSessionsForReport(query: SubstituteSessionReportQuery, _tx?: TransactionContext): Promise<SubstituteSessionReportRow[]> {
    const schools = new Set(query.schoolIds);
    const counts = new Map<string, SubstituteSessionReportRow>();
    for (const r of this.rows.values()) {
      if (r.substituteTeacherId !== query.teacherId || r.status === 'CANCELLED' || !schools.has(r.schoolId)) continue;
      if (query.from && r.scheduledStart < query.from) continue;
      if (query.toExclusive && r.scheduledStart >= query.toExclusive) continue;
      const key = `${r.schoolId}:${r.groupId}`;
      const prev = counts.get(key);
      counts.set(key, { schoolId: r.schoolId, groupId: r.groupId, sessions: (prev?.sessions ?? 0) + 1 });
    }
    return [...counts.values()].sort((a, b) => a.schoolId.localeCompare(b.schoolId) || a.groupId.localeCompare(b.groupId));
  }

  async listStartedOfSchoolOnDate(schoolId: string, occurrenceDate: string, now: Date, _tx?: TransactionContext): Promise<StartedSessionRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.schoolId === schoolId && r.occurrenceDate === occurrenceDate && r.scheduledStart.getTime() <= now.getTime())
      .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime() || a.id.localeCompare(b.id))
      .map((r) => ({ id: r.id, groupId: r.groupId, teacherId: r.teacherId, scheduledStart: new Date(r.scheduledStart.getTime()), status: r.status }));
  }

  async listCompletedEndedBetween(after: EndedSessionCursor, endedAtOrBefore: Date, limit: number, _tx?: TransactionContext): Promise<EndedSessionRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.status === 'COMPLETED' && r.scheduledEnd.getTime() <= endedAtOrBefore.getTime())
      .filter((r) => r.scheduledEnd.getTime() > after.scheduledEnd.getTime() || (r.scheduledEnd.getTime() === after.scheduledEnd.getTime() && r.id > after.id))
      .sort((a, b) => a.scheduledEnd.getTime() - b.scheduledEnd.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((r) => ({ id: r.id, schoolId: r.schoolId, groupId: r.groupId, teacherId: r.teacherId, occurrenceDate: r.occurrenceDate, scheduledStart: new Date(r.scheduledStart.getTime()), scheduledEnd: new Date(r.scheduledEnd.getTime()) }));
  }

  async listGroupIdsWithOpenSession(groupIds: readonly string[], _tx?: TransactionContext): Promise<string[]> {
    const wanted = new Set(groupIds);
    return [...new Set([...this.rows.values()].filter((r) => wanted.has(r.groupId) && (r.status === 'OPEN' || r.status === 'IN_PROGRESS')).map((r) => r.groupId))];
  }

  async countGroupsWithSessionInProgressOfSchool(schoolId: string, _tx?: TransactionContext): Promise<number> {
    return new Set([...this.rows.values()].filter((r) => r.schoolId === schoolId && r.status === 'IN_PROGRESS').map((r) => r.groupId)).size;
  }

  private list(match: (r: ClassSessionSnapshot) => boolean, filter: SessionListFilter, page: PageRequest) {
    const all = [...this.rows.values()]
      .filter((r) => match(r) && (!filter.status || filter.status.includes(r.status)))
      .sort((a, b) => (filter.direction === 'asc' ? 1 : -1) * (a.scheduledStart.getTime() - b.scheduledStart.getTime()) || a.id.localeCompare(b.id));
    return { items: all.slice(pageOffset(page), pageOffset(page) + page.pageSize).map((r) => ClassSession.rehydrate({ ...r })), total: all.length };
  }

  snapshot(): { rows: Array<[string, ClassSessionSnapshot]>; substitutions: SessionSubstitutionEntry[] } {
    return { rows: [...this.rows], substitutions: [...this.substitutions] };
  }
  restore(saved: { rows: Array<[string, ClassSessionSnapshot]>; substitutions: SessionSubstitutionEntry[] }): void {
    this.rows.clear();
    saved.rows.forEach(([k, v]) => this.rows.set(k, v));
    this.substitutions.splice(0, this.substitutions.length, ...saved.substitutions);
  }
}
