import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { Teacher } from '../../domain/entities/teacher';

/** The personal name lives on the account (Module 08), so a Teacher list cannot be sorted by it without reading another module's table. */
export type TeacherSortKey = 'createdAt';

export interface TeacherListQuery {
  readonly schoolId: string;
  readonly sort: TeacherSortKey;
  readonly direction: 'asc' | 'desc';
  /** 0.86.0 (the search): ONLY these Teacher ids (an empty list matches nothing), in the SAME query that counts and pages. */
  readonly ids?: readonly string[];
  readonly page: PageRequest;
}

/** The Teachers of ONE organization (0.72.0), optionally only those with an ACTIVE link to one of its schools. */
export interface TeacherOrganizationListQuery {
  readonly organizationId: string;
  readonly schoolId?: string;
  readonly sort: TeacherSortKey;
  readonly direction: 'asc' | 'desc';
  /** 0.86.0 (the search): ONLY these Teacher ids (an empty list matches nothing). */
  readonly ids?: readonly string[];
  readonly page: PageRequest;
}

export interface TeacherRepository {
  /** Inserts a new Teacher. The unique index on `user_id` is the final guard: one Teacher record per account. */
  insert(teacher: Teacher, tx: TransactionContext): Promise<void>;
  findById(id: string, tx?: TransactionContext): Promise<Teacher | undefined>;
  findByUserId(userId: string, tx?: TransactionContext): Promise<Teacher | undefined>;
  /** The account ids of every Teacher of the organization (a read for the organization's user list). */
  listUserIdsByOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]>;
  /** Locks the row (FOR UPDATE) so two concurrent registrations of the same phone are serialized. */
  lockByUserId(userId: string, tx: TransactionContext): Promise<Teacher | undefined>;
  lockById(id: string, tx: TransactionContext): Promise<Teacher | undefined>;
  /** Teachers with an ACTIVE link to the school. */
  listBySchool(query: TeacherListQuery, tx?: TransactionContext): Promise<{ items: Teacher[]; total: number }>;
  /** Read-only `COUNT(*)`: the Teachers with an ACTIVE link to the school (the same set `listBySchool` lists). */
  countBySchool(schoolId: string, tx?: TransactionContext): Promise<number>;
  /** Teachers whose record belongs to the organization (one row per Teacher, so never duplicated), with or without school links; `schoolId` narrows to an ACTIVE link. Counted and paged by the database. */
  listByOrganization(query: TeacherOrganizationListQuery, tx?: TransactionContext): Promise<{ items: Teacher[]; total: number }>;
  /**
   * 0.86.0 (the search): the Teachers of the same set as `listBySchool` (`schoolId` only) or `listByOrganization` (`organizationId`, optional `schoolId`) with their login account
   * (the name and phone live on the account, Module 08).
   */
  listAccounts(scope: { readonly schoolId?: string; readonly organizationId?: string }, tx?: TransactionContext): Promise<Array<{ readonly teacherId: string; readonly userId: string }>>;
}
