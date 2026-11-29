import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { RegionManagerRepository } from '../../application/ports/region-manager-repository';
import { RegionManagerAssignment } from '../../domain/entities/region-manager-assignment';
import { schoolError } from '../../domain/errors/school-errors';

/** Test double with the same observable rules as the database (exact-duplicate guard, version check, history kept). The lock is a no-op: real serialization is proven against MariaDB in tests/db. */
export class InMemoryRegionManagerRepository implements RegionManagerRepository {
  private rows: RegionManagerAssignment[] = [];

  async insert(a: RegionManagerAssignment, _tx: TransactionContext): Promise<void> {
    if (this.rows.some((r) => r.isActive && r.userId === a.userId && r.organizationId === a.organizationId && r.administrativeUnitId === a.administrativeUnitId)) {
      throw schoolError('REGION_ASSIGNMENT_OVERLAP');
    }
    this.rows.push(a);
  }

  async update(a: RegionManagerAssignment, _tx: TransactionContext): Promise<void> {
    const index = this.rows.findIndex((r) => r.snapshot.id === a.snapshot.id);
    if (index < 0 || this.rows[index]!.version !== a.version) throw schoolError('SCHOOL_CONCURRENT_MODIFICATION');
    this.rows[index] = RegionManagerAssignment.rehydrate({ ...a.snapshot, version: a.version + 1 });
  }

  async lockUserInOrganization(): Promise<void> {}

  async lockActiveInOrganization(assignmentId: string, organizationId: string): Promise<RegionManagerAssignment | undefined> {
    const found = this.rows.find((r) => r.snapshot.id === assignmentId && r.organizationId === organizationId && r.isActive);
    return found ? RegionManagerAssignment.rehydrate(found.snapshot) : undefined;
  }

  async findActiveById(assignmentId: string): Promise<RegionManagerAssignment | undefined> {
    return this.rows.find((r) => r.snapshot.id === assignmentId && r.isActive);
  }

  async listActiveByUserInOrganization(userId: string, organizationId: string): Promise<RegionManagerAssignment[]> {
    return this.rows.filter((r) => r.isActive && r.userId === userId && r.organizationId === organizationId);
  }

  async listActiveByUser(userId: string): Promise<RegionManagerAssignment[]> {
    return this.rows.filter((r) => r.isActive && r.userId === userId);
  }

  async countActiveByUser(userId: string): Promise<number> {
    return this.rows.filter((r) => r.isActive && r.userId === userId).length;
  }

  async listActiveUserIdsByOrganization(organizationId: string): Promise<string[]> {
    return [...new Set(this.rows.filter((r) => r.isActive && r.organizationId === organizationId).map((r) => r.userId))];
  }

  async listActiveByOrganization(organizationId: string, page: { page: number; pageSize: number }): Promise<{ items: RegionManagerAssignment[]; total: number }> {
    const all = this.rows.filter((r) => r.isActive && r.organizationId === organizationId).reverse();
    return { items: all.slice((page.page - 1) * page.pageSize, page.page * page.pageSize), total: all.length };
  }

  async listHistoryByOrganization(organizationId: string): Promise<RegionManagerAssignment[]> {
    return this.rows.filter((r) => r.organizationId === organizationId);
  }
}
