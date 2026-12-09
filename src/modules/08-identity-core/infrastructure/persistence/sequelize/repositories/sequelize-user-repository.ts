import { QueryTypes, UniqueConstraintError, type Sequelize } from 'sequelize';
import type { TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { UserRepository } from '../../../../application/ports/user-repository';
import { User } from '../../../../domain/entities/user';
import { identityError } from '../../../../domain/errors/identity-errors';
import type { UserStatus } from '../../../../domain/value-objects/user-status';

type Queryable = Pick<Sequelize, 'query'>;

interface UserRow {
  id: string;
  phone: string;
  passwordHash: string;
  status: UserStatus;
  statusChangedAt: Date | string;
  mustChangePassword: number | boolean;
  fullName: string | null;
  version: number | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

const SELECT_USER = `
  SELECT id, phone, password_hash AS passwordHash, status, status_changed_at AS statusChangedAt,
         must_change_password AS mustChangePassword, full_name AS fullName, version, created_at AS createdAt, updated_at AS updatedAt
    FROM users`;

const asDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

export class SequelizeUserRepository implements UserRepository {
  constructor(private readonly db: Queryable) {}

  async insert(user: User, tx: TransactionContext): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO users
           (id, phone, password_hash, status, status_changed_at, must_change_password, full_name, version, created_at, updated_at)
         VALUES
           (:id, :phone, :passwordHash, :status, :statusChangedAt, :mustChangePassword, :fullName, 1, :createdAt, :updatedAt)`,
        {
          replacements: {
            id: user.id,
            phone: user.phone,
            passwordHash: user.passwordHash,
            status: user.status,
            statusChangedAt: user.statusChangedAt,
            mustChangePassword: user.mustChangePassword ? 1 : 0,
            fullName: user.fullName,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
          },
          transaction: sequelizeTransactionOf(tx) ?? null,
        },
      );
    } catch (error) {
      // The unique index on phone is the final guard against concurrent creation of the same phone.
      if (error instanceof UniqueConstraintError) throw identityError('USER_PHONE_ALREADY_EXISTS');
      throw error;
    }
  }

  async update(user: User, tx: TransactionContext): Promise<void> {
    let affectedRows: unknown;
    try {
      // 0.81.0: the phone is written too (a manager can correct it); the unique index on phone stays the final guard against a race.
      [, affectedRows] = await this.db.query(
        `UPDATE users
            SET phone = :phone, password_hash = :passwordHash, status = :status, status_changed_at = :statusChangedAt,
                must_change_password = :mustChangePassword, full_name = :fullName, updated_at = :updatedAt, version = version + 1
          WHERE id = :id AND version = :version`,
        {
          replacements: {
            id: user.id,
            version: user.version,
            phone: user.phone,
            passwordHash: user.passwordHash,
            status: user.status,
            statusChangedAt: user.statusChangedAt,
            mustChangePassword: user.mustChangePassword ? 1 : 0,
            fullName: user.fullName,
            updatedAt: user.updatedAt,
          },
          type: QueryTypes.UPDATE,
          transaction: sequelizeTransactionOf(tx) ?? null,
        },
      );
    } catch (error) {
      if (error instanceof UniqueConstraintError) throw identityError('USER_PHONE_ALREADY_EXISTS');
      throw error;
    }
    if (Number(affectedRows) !== 1) throw identityError('USER_CONCURRENT_MODIFICATION');
  }

  findById(id: string, tx?: TransactionContext): Promise<User | undefined> {
    return this.findOne(`${SELECT_USER} WHERE id = :id`, { id }, tx);
  }

  async findByIds(ids: readonly string[], tx?: TransactionContext): Promise<User[]> {
    const unique = [...new Set(ids)];
    const found: User[] = [];
    for (let i = 0; i < unique.length; i += 1000) {
      const rows = await this.db.query<UserRow>(`${SELECT_USER} WHERE id IN (:ids)`, { replacements: { ids: unique.slice(i, i + 1000) }, type: QueryTypes.SELECT, transaction: sequelizeTransactionOf(tx) ?? null });
      found.push(...rows.map((r) => this.toUser(r)));
    }
    return found;
  }

  findByPhone(phone: string, tx?: TransactionContext): Promise<User | undefined> {
    return this.findOne(`${SELECT_USER} WHERE phone = :phone`, { phone }, tx);
  }

  private async findOne(sql: string, replacements: Record<string, string>, tx?: TransactionContext): Promise<User | undefined> {
    const rows = await this.db.query<UserRow>(sql, {
      replacements,
      type: QueryTypes.SELECT,
      transaction: sequelizeTransactionOf(tx) ?? null,
    });
    const r = rows[0];
    return r ? this.toUser(r) : undefined;
  }

  private toUser(r: UserRow): User {
    return User.rehydrate({
      id: r.id,
      phone: r.phone,
      passwordHash: r.passwordHash,
      status: r.status,
      statusChangedAt: asDate(r.statusChangedAt),
      mustChangePassword: Number(r.mustChangePassword) === 1,
      fullName: r.fullName,
      version: Number(r.version),
      createdAt: asDate(r.createdAt),
      updatedAt: asDate(r.updatedAt),
    });
  }
}
