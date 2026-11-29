import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { RegionManagerAssignment } from '../../domain/entities/region-manager-assignment';

export interface RegionManagerRepository {
  /** Throws REGION_ASSIGNMENT_OVERLAP when the exact (user, organization, unit) is already ACTIVE (unique index is the final guard). */
  insert(assignment: RegionManagerAssignment, tx: TransactionContext): Promise<void>;
  /** Optimistic: throws SCHOOL_CONCURRENT_MODIFICATION when the stored version changed. */
  update(assignment: RegionManagerAssignment, tx: TransactionContext): Promise<void>;
  /**
   * Serializes every assignment attempt of one (user, organization): creates the anchor row when missing and locks it (`FOR UPDATE`) for the rest of the
   * transaction. Call BEFORE reading the user's active assignments, so two concurrent overlapping assignments cannot both pass the check.
   */
  lockUserInOrganization(userId: string, organizationId: string, tx: TransactionContext): Promise<void>;
  /** The ACTIVE assignment with this id inside this organization (never another organization's), locked for update. */
  lockActiveInOrganization(assignmentId: string, organizationId: string, tx: TransactionContext): Promise<RegionManagerAssignment | undefined>;
  findActiveById(assignmentId: string, tx?: TransactionContext): Promise<RegionManagerAssignment | undefined>;
  listActiveByUserInOrganization(userId: string, organizationId: string, tx?: TransactionContext): Promise<RegionManagerAssignment[]>;
  listActiveByUser(userId: string, tx?: TransactionContext): Promise<RegionManagerAssignment[]>;
  countActiveByUser(userId: string, tx?: TransactionContext): Promise<number>;
  /** Active assignments of the organization, newest first, paged. */
  listActiveByOrganization(organizationId: string, page: { page: number; pageSize: number }, tx?: TransactionContext): Promise<{ items: RegionManagerAssignment[]; total: number }>;
  /** Full history of the organization (active and revoked), oldest first. */
  /** The users with an ACTIVE assignment in the organization (a read for the organization's user list). */
  listActiveUserIdsByOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]>;
  listHistoryByOrganization(organizationId: string, tx?: TransactionContext): Promise<RegionManagerAssignment[]>;
}
