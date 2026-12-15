import { nameMatchesSearch, nameSearchWords, type TransactionContext } from '../../../00-shared-kernel/public';
import type { StudentListQuery, StudentRepository } from '../../application/ports/student-repository';
import { Student, type StudentSnapshot } from '../../domain/entities/student';
import type { StudentHistoryEntry } from '../../domain/entities/student-history-entry';
import { studentError } from '../../domain/errors/student-errors';

/** In-memory StudentRepository with the same uniqueness, ordering and optimistic-lock behavior as the SQL one. For tests of this and other modules. */
export class InMemoryStudentRepository implements StudentRepository {
  readonly rows = new Map<string, StudentSnapshot>();
  readonly history: StudentHistoryEntry[] = [];

  async insert(student: Student, _tx: TransactionContext): Promise<void> {
    for (const row of this.rows.values()) if (row.nationalId === student.snapshot.nationalId) throw studentError('STUDENT_NATIONAL_ID_CONFLICT');
    this.rows.set(student.id, { ...student.snapshot, version: 1 });
  }
  async update(student: Student, _tx: TransactionContext): Promise<void> {
    const row = this.rows.get(student.id);
    if (!row || row.version !== student.version) throw studentError('STUDENT_CONCURRENT_MODIFICATION');
    const s = student.snapshot;
    // Same columns as the SQL update: the parent and the school never change; the National ID can be corrected (0.81.0) and stays unique (the unique index).
    for (const other of this.rows.values()) if (other.id !== student.id && other.nationalId === s.nationalId) throw studentError('STUDENT_NATIONAL_ID_CONFLICT');
    this.rows.set(student.id, { ...row, fullName: s.fullName, nationalId: s.nationalId, gender: s.gender, joinDate: s.joinDate, status: s.status, updatedAt: s.updatedAt, version: row.version + 1 });
  }
  async insertHistory(entries: readonly StudentHistoryEntry[], _tx: TransactionContext): Promise<void> {
    this.history.push(...entries.map((e) => ({ ...e })));
  }
  async findById(id: string, _tx?: TransactionContext): Promise<Student | undefined> {
    const row = this.rows.get(id);
    return row ? Student.rehydrate(row) : undefined;
  }
  lockById(id: string, tx: TransactionContext): Promise<Student | undefined> {
    return this.findById(id, tx);
  }
  async findByNationalId(nationalId: string, _tx?: TransactionContext): Promise<Student | undefined> {
    for (const row of this.rows.values()) if (row.nationalId === nationalId) return Student.rehydrate(row);
    return undefined;
  }

  async listBySchool(schoolId: string, query: StudentListQuery, _tx?: TransactionContext): Promise<{ items: Student[]; total: number }> {
    return this.list((r) => r.schoolId === schoolId, query);
  }
  async countActiveByOrganizationSchools(organizationId: string, schoolIds: readonly string[], _tx?: TransactionContext): Promise<number> {
    return [...this.rows.values()].filter((r) => r.organizationId === organizationId && schoolIds.includes(r.schoolId) && r.status === 'ACTIVE').length;
  }
  async listActiveIdsInSchool(schoolId: string, studentIds: readonly string[], _tx?: TransactionContext): Promise<string[]> {
    return [...new Set(studentIds)].filter((id) => {
      const r = this.rows.get(id);
      return r !== undefined && r.schoolId === schoolId && r.status === 'ACTIVE';
    });
  }
  async listByParent(parentId: string, query: StudentListQuery, _tx?: TransactionContext): Promise<{ items: Student[]; total: number }> {
    return this.list((r) => r.parentId === parentId, query);
  }
  async listByParentInSchools(parentId: string, schoolIds: readonly string[], query: StudentListQuery, _tx?: TransactionContext): Promise<{ items: Student[]; total: number }> {
    return this.list((r) => r.parentId === parentId && schoolIds.includes(r.schoolId), query);
  }
  async listByParentsInSchools(parentIds: readonly string[], schoolIds: readonly string[], query: StudentListQuery, _tx?: TransactionContext): Promise<{ items: Student[]; total: number }> {
    return this.list((r) => r.parentId !== null && parentIds.includes(r.parentId) && schoolIds.includes(r.schoolId), query);
  }
  async countByParentsInSchool(parentIds: readonly string[], schoolId: string, _tx?: TransactionContext): Promise<Array<{ parentId: string; total: number }>> {
    const counts = new Map<string, number>();
    const wanted = new Set(parentIds);
    for (const r of this.rows.values()) if (wanted.has(r.parentId) && r.schoolId === schoolId) counts.set(r.parentId, (counts.get(r.parentId) ?? 0) + 1);
    return [...counts].map(([parentId, total]) => ({ parentId, total }));
  }
  async countByParentInSchool(parentId: string, schoolId: string, _tx: TransactionContext): Promise<number> {
    return [...this.rows.values()].filter((r) => r.parentId === parentId && r.schoolId === schoolId).length;
  }
  async listHistory(studentId: string, _tx?: TransactionContext): Promise<StudentHistoryEntry[]> {
    return this.history.filter((h) => h.studentId === studentId).map((h) => ({ ...h }));
  }

  private list(match: (row: StudentSnapshot) => boolean, query: StudentListQuery): { items: Student[]; total: number } {
    const sign = query.direction === 'asc' ? 1 : -1;
    const key = (r: StudentSnapshot): string | number => (query.sort === 'createdAt' ? r.createdAt.getTime() : query.sort === 'joinDate' ? r.joinDate : r.fullName);
    const all = [...this.rows.values()]
      .filter((r) => match(r) && (!query.status || query.status.length === 0 || query.status.includes(r.status)))
      // Same optional narrowing as the SQL query (organization, case-insensitive name substring, id list), applied before counting and paging.
      .filter((r) => query.organizationId === undefined || r.organizationId === query.organizationId)
      .filter((r) => !query.search || nameSearchWords(query.search).length === 0 || nameMatchesSearch(r.fullName, query.search)) // 0.86.0: the shared search rule
      .filter((r) => query.ids === undefined || query.ids.includes(r.id))
      .sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        return ka < kb ? -sign : ka > kb ? sign : a.id < b.id ? -1 : 1;
      });
    const start = (query.page.page - 1) * query.page.pageSize;
    return { items: all.slice(start, start + query.page.pageSize).map((r) => Student.rehydrate(r)), total: all.length };
  }

  snapshot(): { rows: Array<[string, StudentSnapshot]>; history: StudentHistoryEntry[] } {
    return { rows: [...this.rows], history: [...this.history] };
  }
  restore(saved: { rows: Array<[string, StudentSnapshot]>; history: StudentHistoryEntry[] }): void {
    this.rows.clear();
    saved.rows.forEach(([k, v]) => this.rows.set(k, v));
    this.history.splice(0, this.history.length, ...saved.history);
  }
}
