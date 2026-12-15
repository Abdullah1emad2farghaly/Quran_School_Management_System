import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { Parent } from '../../domain/entities/parent';

/** One row of the Parent Address history (§28): never deleted; exactly one row is CURRENT per Parent. */
export interface ParentAddressEntry {
  readonly id: string;
  readonly parentId: string;
  /**
   * The Module 41 administrative unit of the school the Parent was registered through (a Parent's address follows the school's address).
   * Null only for history rows stored before that rule existed (they carried a Module 14 governorate that is no longer read).
   */
  readonly administrativeUnitId: string | null;
  /** The free-text last section of the address (village / locality, whatever the country's division calls it), already normalized. */
  readonly villageName: string | null;
  readonly createdBy: string;
  readonly createdAt: Date;
  /** Null for the current address; set when it was replaced. */
  readonly endedAt: Date | null;
}

/** The personal name lives on the account (Module 08), so a Parent list cannot be sorted by it without reading another module's table. */
export type ParentSortKey = 'createdAt';

export interface ParentListQuery {
  readonly schoolId: string;
  readonly sort: ParentSortKey;
  readonly direction: 'asc' | 'desc';
  /** 0.86.0 (the search): ONLY these Parent ids (an empty list matches nothing), in the SAME query that counts and pages. */
  readonly ids?: readonly string[];
  readonly page: PageRequest;
}

/** 0.74.0 (Parent list report): the Parents with an ACTIVE link to ANY of the schools, one row per Parent (never one per link). */
export interface ParentSchoolsListQuery {
  readonly schoolIds: readonly string[];
  readonly sort: ParentSortKey;
  readonly direction: 'asc' | 'desc';
  readonly page: PageRequest;
}

export interface ParentRepository {
  /** Inserts a new Parent. The unique index on `user_id` is the final guard: one Parent record per account. */
  insert(parent: Parent, tx: TransactionContext): Promise<void>;
  /** Optimistic lock on `parent.version`. Throws PARENT_CONCURRENT_MODIFICATION when it is stale. */
  update(parent: Parent, tx: TransactionContext): Promise<void>;
  findById(id: string, tx?: TransactionContext): Promise<Parent | undefined>;
  findByUserId(userId: string, tx?: TransactionContext): Promise<Parent | undefined>;
  /** The account ids of every Parent of the organization (a read for the organization's user list). */
  listUserIdsByOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]>;
  /** Locks the row (FOR UPDATE) so two concurrent registrations of the same phone are serialized. */
  lockByUserId(userId: string, tx: TransactionContext): Promise<Parent | undefined>;
  lockById(id: string, tx: TransactionContext): Promise<Parent | undefined>;
  /** Parents with an ACTIVE link to the school. */
  listBySchool(query: ParentListQuery, tx?: TransactionContext): Promise<{ items: Parent[]; total: number }>;
  /** 0.86.0 (the search): every Parent with an ACTIVE link to the school and its login account (the name and phone live on the account, Module 08). */
  listAccountsOfSchool(schoolId: string, tx?: TransactionContext): Promise<Array<{ readonly parentId: string; readonly userId: string }>>;
  /** 0.74.0: Parents with an ACTIVE link to at least one of `schoolIds` (an EXISTS condition in SQL, so a Parent linked to several of them is ONE row and counted once). Counted and paged by the database. */
  listBySchools(query: ParentSchoolsListQuery, tx?: TransactionContext): Promise<{ items: Parent[]; total: number }>;

  /** Stores the FIRST address of a new Parent. */
  insertAddress(entry: ParentAddressEntry, tx: TransactionContext): Promise<void>;
  /** Ends the current address (if any) and stores `entry` as the new current one, in the caller's transaction. */
  replaceCurrentAddress(entry: ParentAddressEntry, tx: TransactionContext): Promise<void>;
  findCurrentAddress(parentId: string, tx?: TransactionContext): Promise<ParentAddressEntry | undefined>;
  findCurrentAddresses(parentIds: readonly string[], tx?: TransactionContext): Promise<Map<string, ParentAddressEntry>>;
  listAddressHistory(parentId: string, tx?: TransactionContext): Promise<ParentAddressEntry[]>;
}
