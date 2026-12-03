import type { PageRequest, TransactionContext } from '../../../00-shared-kernel/public';
import type { School } from '../../domain/entities/school';
import type { GpsFix } from '../../domain/value-objects/gps';
import type { SchoolStatus } from '../../domain/value-objects/school-status';

/** One row of the append-only status history (creation, approval, rejection, deactivation, reactivation). */
export interface SchoolStatusHistoryEntry {
  readonly id: string;
  readonly schoolId: string;
  readonly fromStatus: SchoolStatus | null;
  readonly toStatus: SchoolStatus;
  readonly changedBy: string;
  /** The rejection reason for a rejection; otherwise null. */
  readonly reason: string | null;
  readonly changedAt: Date;
}

/** One row of the append-only GPS correction history (the creation GPS is on the school itself). */
export interface SchoolGpsHistoryEntry {
  readonly id: string;
  readonly schoolId: string;
  readonly previous: GpsFix;
  readonly current: GpsFix;
  readonly changedBy: string;
  readonly changedAt: Date;
}

export type SchoolSortKey = 'createdAt' | 'code' | 'name' | 'status';

export interface SchoolListQuery {
  /** Schools this user ACTIVELY MANAGES (school manager link)... */
  readonly managerUserId?: string;
  /** ...plus every school of these organizations (the ones the user manages). Deny by default: with neither, NOTHING is returned. */
  readonly organizationIds?: readonly string[];
  readonly statuses?: readonly SchoolStatus[];
  /** Filter by the school's country (a Module 14 country id; a real column, no name comparison). */
  readonly countryId?: string;
  /**
   * Filter by administrative unit through the foreign key. With `includeDescendants` the schools of the unit's whole subtree match, resolved by
   * the database (a recursive query), never by loading the tree. Does NOT widen visibility: the organization / manager rules above still apply.
   */
  readonly administrativeUnit?: { readonly id: string; readonly includeDescendants: boolean };
  /** ENTITY scope: when present the result is further restricted to exactly these schools (the selected school of a School Manager or Teacher). Never widens visibility. */
  readonly schoolIds?: readonly string[];
  /** ENTITY scope: when present the result is further restricted to the schools of this administrative unit AND its descendants (a Region Manager's assigned area). Never widens visibility. */
  readonly scopeUnitId?: string;
  /** Optional free text: a substring of the school NAME or of its CODE. Applied in the same WHERE as the visibility rules, before counting and paging (it never widens visibility). */
  readonly search?: string;
  readonly sort: SchoolSortKey;
  readonly direction: 'asc' | 'desc';
  readonly page: PageRequest;
}

export interface SchoolRepository {
  /** Throws SCHOOL_NAME_ALREADY_EXISTS when another non-rejected school of the organization has the same name. */
  insert(school: School, tx: TransactionContext): Promise<void>;
  /** Optimistic: throws SCHOOL_CONCURRENT_MODIFICATION when the stored version changed. */
  update(school: School, tx: TransactionContext): Promise<void>;
  findById(id: string, tx?: TransactionContext): Promise<School | undefined>;
  /** Same as `findById` but locks the row (`FOR UPDATE`) for the rest of the transaction. */
  findByIdForUpdate(id: string, tx: TransactionContext): Promise<School | undefined>;
  findByCode(code: string, tx?: TransactionContext): Promise<School | undefined>;
  list(query: SchoolListQuery, tx?: TransactionContext): Promise<{ items: School[]; total: number }>;
  appendStatusHistory(entry: SchoolStatusHistoryEntry, tx: TransactionContext): Promise<void>;
  appendGpsHistory(entry: SchoolGpsHistoryEntry, tx: TransactionContext): Promise<void>;
  listStatusHistory(schoolId: string, tx?: TransactionContext): Promise<SchoolStatusHistoryEntry[]>;
  listGpsHistory(schoolId: string, tx?: TransactionContext): Promise<SchoolGpsHistoryEntry[]>;
}
