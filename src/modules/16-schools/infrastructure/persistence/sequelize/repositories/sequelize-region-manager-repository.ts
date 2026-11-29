import { QueryTypes, UniqueConstraintError, type Sequelize } from 'sequelize';
import type { TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { RegionManagerRepository } from '../../../../application/ports/region-manager-repository';
import { RegionManagerAssignment } from '../../../../domain/entities/region-manager-assignment';
import { schoolError } from '../../../../domain/errors/school-errors';

type Queryable = Pick<Sequelize, 'query'>;

interface Row {
  id: string;
  userId: string;
  organizationId: string;
  administrativeUnitId: string;
  assignedAt: Date | string;
  assignedBy: string;
  revokedAt: Date | string | null;
  revokedBy: string | null;
  version: number | string;
}

const SELECT = `
  SELECT id, user_id AS userId, organization_id AS organizationId, administrative_unit_id AS administrativeUnitId,
         assigned_at AS assignedAt, assigned_by AS assignedBy, revoked_at AS revokedAt, revoked_by AS revokedBy, version
    FROM region_manager_assignments`;

const asDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

export class SequelizeRegionManagerRepository implements RegionManagerRepository {
  constructor(private readonly db: Queryable) {}

  async insert(a: RegionManagerAssignment, tx: TransactionContext): Promise<void> {
    const s = a.snapshot;
    try {
      await this.db.query(
        `INSERT INTO region_manager_assignments
           (id, user_id, organization_id, administrative_unit_id, assigned_at, assigned_by, revoked_at, revoked_by, active, version, created_at, updated_at)
         VALUES (:id, :userId, :organizationId, :unitId, :assignedAt, :assignedBy, NULL, NULL, 1, 1, :assignedAt, :assignedAt)`,
        {
          replacements: { id: s.id, userId: s.userId, organizationId: s.organizationId, unitId: s.administrativeUnitId, assignedAt: s.assignedAt, assignedBy: s.assignedBy },
          transaction: sequelizeTransactionOf(tx) ?? null,
        },
      );
    } catch (error) {
      // The unique (user, organization, unit, active) index is the final guard against the exact duplicate.
      if (error instanceof UniqueConstraintError) throw schoolError('REGION_ASSIGNMENT_OVERLAP');
      throw error;
    }
  }

  async update(a: RegionManagerAssignment, tx: TransactionContext): Promise<void> {
    const s = a.snapshot;
    const [, affected] = await this.db.query(
      `UPDATE region_manager_assignments
          SET revoked_at = :revokedAt, revoked_by = :revokedBy,
              active = IF(:revokedAt IS NULL, 1, NULL), updated_at = :updatedAt, version = version + 1
        WHERE id = :id AND version = :version`,
      {
        replacements: { id: s.id, version: s.version, revokedAt: s.revokedAt, revokedBy: s.revokedBy, updatedAt: s.revokedAt ?? s.assignedAt },
        type: QueryTypes.UPDATE,
        transaction: sequelizeTransactionOf(tx) ?? null,
      },
    );
    if (Number(affected) !== 1) throw schoolError('SCHOOL_CONCURRENT_MODIFICATION');
  }

  async lockUserInOrganization(userId: string, organizationId: string, tx: TransactionContext): Promise<void> {
    // ONE statement that takes an EXCLUSIVE lock on the (user, organization) anchor row, creating it on first use. Concurrent attempts queue on it. Do not split it
    // into INSERT IGNORE + SELECT ... FOR UPDATE: that takes a shared lock first and then upgrades it, which deadlocks when several attempts race.
    await this.db.query('INSERT INTO region_manager_locks (user_id, organization_id) VALUES (:userId, :organizationId) ON DUPLICATE KEY UPDATE user_id = user_id', {
      replacements: { userId, organizationId },
      transaction: sequelizeTransactionOf(tx) ?? null,
    });
  }

  async lockActiveInOrganization(assignmentId: string, organizationId: string, tx: TransactionContext): Promise<RegionManagerAssignment | undefined> {
    return (await this.find(`${SELECT} WHERE id = :a AND organization_id = :b AND active = 1 FOR UPDATE`, { a: assignmentId, b: organizationId }, tx))[0];
  }

  async findActiveById(assignmentId: string, tx?: TransactionContext): Promise<RegionManagerAssignment | undefined> {
    return (await this.find(`${SELECT} WHERE id = :a AND active = 1`, { a: assignmentId }, tx))[0];
  }

  listActiveByUserInOrganization(userId: string, organizationId: string, tx?: TransactionContext): Promise<RegionManagerAssignment[]> {
    // A plain read on purpose: the service takes `lockUserInOrganization` BEFORE its first read, so this transaction's snapshot is created after the lock wait
    // and already contains what a concurrent attempt committed. (A FOR UPDATE here would add gap locks and deadlock concurrent inserts.)
    return this.find(`${SELECT} WHERE user_id = :a AND organization_id = :b AND active = 1 ORDER BY assigned_at, id`, { a: userId, b: organizationId }, tx);
  }

  listActiveByUser(userId: string, tx?: TransactionContext): Promise<RegionManagerAssignment[]> {
    return this.find(`${SELECT} WHERE user_id = :a AND active = 1 ORDER BY assigned_at, id`, { a: userId }, tx);
  }

  async countActiveByUser(userId: string, tx?: TransactionContext): Promise<number> {
    const rows = await this.db.query<{ total: number | string }>('SELECT COUNT(*) AS total FROM region_manager_assignments WHERE user_id = :userId AND active = 1', {
      replacements: { userId },
      type: QueryTypes.SELECT,
      transaction: sequelizeTransactionOf(tx) ?? null,
    });
    return Number(rows[0]?.total ?? 0);
  }

  async listActiveUserIdsByOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]> {
    const rows = await this.db.query<{ userId: string }>('SELECT DISTINCT user_id AS userId FROM region_manager_assignments WHERE organization_id = :organizationId AND active = 1', {
      replacements: { organizationId }, type: QueryTypes.SELECT, transaction: sequelizeTransactionOf(tx) ?? null,
    });
    return rows.map((r) => r.userId);
  }

  async listActiveByOrganization(organizationId: string, page: { page: number; pageSize: number }, tx?: TransactionContext): Promise<{ items: RegionManagerAssignment[]; total: number }> {
    const transaction = sequelizeTransactionOf(tx) ?? null;
    const counted = await this.db.query<{ total: number | string }>('SELECT COUNT(*) AS total FROM region_manager_assignments WHERE organization_id = :organizationId AND active = 1', {
      replacements: { organizationId },
      type: QueryTypes.SELECT,
      transaction,
    });
    const items = await this.find(
      `${SELECT} WHERE organization_id = :a AND active = 1 ORDER BY assigned_at DESC, id ASC LIMIT :limit OFFSET :offset`,
      { a: organizationId, limit: page.pageSize, offset: (page.page - 1) * page.pageSize },
      tx,
    );
    return { items, total: Number(counted[0]?.total ?? 0) };
  }

  listHistoryByOrganization(organizationId: string, tx?: TransactionContext): Promise<RegionManagerAssignment[]> {
    return this.find(`${SELECT} WHERE organization_id = :a ORDER BY assigned_at, id`, { a: organizationId }, tx);
  }

  private async find(sql: string, replacements: Record<string, unknown>, tx?: TransactionContext): Promise<RegionManagerAssignment[]> {
    const rows = await this.db.query<Row>(sql, { replacements, type: QueryTypes.SELECT, transaction: sequelizeTransactionOf(tx) ?? null });
    return rows.map((r) =>
      RegionManagerAssignment.rehydrate({
        id: r.id,
        userId: r.userId,
        organizationId: r.organizationId,
        administrativeUnitId: r.administrativeUnitId,
        assignedAt: asDate(r.assignedAt),
        assignedBy: r.assignedBy,
        revokedAt: r.revokedAt === null ? null : asDate(r.revokedAt),
        revokedBy: r.revokedBy,
        version: Number(r.version),
      }),
    );
  }
}
