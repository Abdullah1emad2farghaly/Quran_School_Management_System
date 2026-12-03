import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { StudentHistoryEntry } from '../../domain/entities/student-history-entry';
import type { Student } from '../../domain/entities/student';
import type { StudentStatus } from '../../domain/value-objects/student-status';

export type StudentSortKey = 'createdAt' | 'joinDate' | 'fullName';

export interface StudentListQuery {
  readonly sort: StudentSortKey;
  readonly direction: 'asc' | 'desc';
  readonly status?: readonly StudentStatus[];
  /** Optional query-level guard: ALSO require the student's organization (a caller acting in one organization can never match another organization's student). */
  readonly organizationId?: string;
  /** Optional free-text search on the student's full name (substring, in the query, before counting and paging). */
  readonly search?: string;
  /** Optional: ONLY these student ids (an empty list matches nothing). */
  readonly ids?: readonly string[];
  readonly page: PageRequest;
}

export interface StudentRepository {
  /** Inserts a new Student. The unique index on `national_id` (global, every status) is the final guard: a duplicate is STUDENT_NATIONAL_ID_CONFLICT. */
  insert(student: Student, tx: TransactionContext): Promise<void>;
  /** Optimistic lock on `student.version`. Throws STUDENT_CONCURRENT_MODIFICATION when it is stale. */
  update(student: Student, tx: TransactionContext): Promise<void>;
  /** Appends history rows (never updated or deleted). */
  insertHistory(entries: readonly StudentHistoryEntry[], tx: TransactionContext): Promise<void>;
  findById(id: string, tx?: TransactionContext): Promise<Student | undefined>;
  /** Locks the row (FOR UPDATE) so two lifecycle changes or updates of the same student are serialized. */
  lockById(id: string, tx: TransactionContext): Promise<Student | undefined>;
  findByNationalId(nationalId: string, tx?: TransactionContext): Promise<Student | undefined>;
  listBySchool(schoolId: string, query: StudentListQuery, tx?: TransactionContext): Promise<{ items: Student[]; total: number }>;
  /** Read-only `COUNT(*)`: the ACTIVE students of `organizationId` whose school is one of `schoolIds` (an empty list counts nothing). */
  countActiveByOrganizationSchools(organizationId: string, schoolIds: readonly string[], tx?: TransactionContext): Promise<number>;
  /** Read-only (School Manager dashboard): those of `studentIds` that belong to `schoolId` and are ACTIVE now. An empty list matches nothing. */
  listActiveIdsInSchool(schoolId: string, studentIds: readonly string[], tx?: TransactionContext): Promise<string[]>;
  listByParent(parentId: string, query: StudentListQuery, tx?: TransactionContext): Promise<{ items: Student[]; total: number }>;
  /** The Parent's Students restricted to the given schools (never any other school). `schoolIds` must not be empty. */
  listByParentInSchools(parentId: string, schoolIds: readonly string[], query: StudentListQuery, tx?: TransactionContext): Promise<{ items: Student[]; total: number }>;
  /** 0.74.0 (Parent list report): the students of ANY of the Parents inside ANY of the schools, in ONE query per page (`parent_id IN (...) AND school_id IN (...)`). */
  listByParentsInSchools(parentIds: readonly string[], schoolIds: readonly string[], query: StudentListQuery, tx?: TransactionContext): Promise<{ items: Student[]; total: number }>;
  /** Students of the Parent in the school in EVERY status (an archived student still anchors the Parent-to-School relationship). */
  countByParentInSchool(parentId: string, schoolId: string, tx: TransactionContext): Promise<number>;
  /** Read-only (0.78.0, `GET /parents/schools/{schoolId}`): per Parent, how many students they have in `schoolId` (every status), ONE grouped query. A Parent without students is absent. */
  countByParentsInSchool(parentIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<Array<{ parentId: string; total: number }>>;
  listHistory(studentId: string, tx?: TransactionContext): Promise<StudentHistoryEntry[]>;
}
