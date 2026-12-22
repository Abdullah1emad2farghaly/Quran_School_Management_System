import { QueryTypes, UniqueConstraintError, type Sequelize } from 'sequelize';
import type { TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { ActiveSessionView, SessionRepository } from '../../../../application/ports/session-repository';
import { AuthSession } from '../../../../domain/entities/auth-session';
import { RefreshTokenRecord } from '../../../../domain/entities/refresh-token-record';
import { sessionError } from '../../../../domain/errors/session-errors';
import type { SessionRevokeReason } from '../../../../domain/value-objects/session-revoke-reason';

type Queryable = Pick<Sequelize, 'query'>;
type DateLike = Date | string;
const asDate = (v: DateLike): Date => (v instanceof Date ? v : new Date(v));
const asNullableDate = (v: DateLike | null): Date | null => (v === null ? null : asDate(v));

interface SessionRow {
  id: string;
  userId: string;
  createdAt: DateLike;
  revokedAt: DateLike | null;
  revokedReason: SessionRevokeReason | null;
  slot: number | string | null;
  deviceLabel: string | null;
  activeRole: string | null;
  activeEntityId: string | null;
  version: number | string;
}
interface ActiveViewRow extends SessionRow {
  lastActiveAt: DateLike;
  tokenExpiresAt: DateLike;
}
interface TokenRow {
  id: string;
  sessionId: string;
  userId: string;
  tokenHash: string;
  issuedAt: DateLike;
  expiresAt: DateLike;
  revokedAt: DateLike | null;
  replacedById: string | null;
  version: number | string;
}

interface DriverError {
  errno?: number;
  code?: string;
}
/**
 * MySQL/MariaDB InnoDB deadlock (ER_LOCK_DEADLOCK, 1213). Two simultaneous logins of the same user both run
 * `SELECT ... FOR UPDATE` on an empty range and then insert, which InnoDB resolves by rolling one of them back
 * with a deadlock error instead of a unique violation. It is the same race as a unique violation, so it is
 * reported with the same retryable code.
 */
export function isDeadlockError(error: unknown): boolean {
  const e = error as (DriverError & { parent?: DriverError; original?: DriverError }) | null | undefined;
  return [e, e?.parent, e?.original].some((c) => c != null && (c.errno === 1213 || c.code === 'ER_LOCK_DEADLOCK'));
}

const SELECT_SESSION = `
  SELECT id, user_id AS userId, created_at AS createdAt, revoked_at AS revokedAt,
         revoked_reason AS revokedReason, slot, device_label AS deviceLabel, active_role AS activeRole, active_entity_id AS activeEntityId, version
    FROM auth_sessions`;
const SELECT_TOKEN = `
  SELECT id, session_id AS sessionId, user_id AS userId, token_hash AS tokenHash, issued_at AS issuedAt,
         expires_at AS expiresAt, revoked_at AS revokedAt, replaced_by_id AS replacedById, version
    FROM refresh_tokens`;

function toSession(r: SessionRow): AuthSession {
  return AuthSession.rehydrate({
    id: r.id,
    userId: r.userId,
    createdAt: asDate(r.createdAt),
    revokedAt: asNullableDate(r.revokedAt),
    revokedReason: r.revokedReason,
    slot: r.slot === null ? null : Number(r.slot),
    deviceLabel: r.deviceLabel,
    activeRole: r.activeRole ?? null,
    activeEntityId: r.activeEntityId ?? null,
    version: Number(r.version),
  });
}

export class SequelizeSessionRepository implements SessionRepository {
  constructor(private readonly db: Queryable) {}

  async insertSession(s: AuthSession, tx: TransactionContext): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO auth_sessions (id, user_id, revoked_at, revoked_reason, active, slot, device_label, active_role, active_entity_id, version, created_at, updated_at)
         VALUES (:id, :userId, NULL, NULL, 1, :slot, :deviceLabel, :activeRole, :activeEntityId, 1, :createdAt, :createdAt)`,
        { replacements: { id: s.id, userId: s.userId, slot: s.slot, deviceLabel: s.deviceLabel, activeRole: s.activeRole, activeEntityId: s.activeEntityId, createdAt: s.createdAt }, transaction: sequelizeTransactionOf(tx) ?? null },
      );
    } catch (error) {
      // The unique (user_id, slot) index keeps two racing logins from taking the same slot (no session limit since 0.95.0); the loser is retried.
      if (error instanceof UniqueConstraintError || isDeadlockError(error)) throw sessionError('SESSION_CONCURRENT_MODIFICATION');
      throw error;
    }
  }

  async updateSession(s: AuthSession, tx: TransactionContext): Promise<void> {
    const [, affected] = await this.guarded(() => this.db.query(
      `UPDATE auth_sessions
          SET revoked_at = :revokedAt, revoked_reason = :reason, active = IF(:revokedAt IS NULL, 1, NULL),
              slot = IF(:revokedAt IS NULL, :slot, NULL), active_role = :activeRole, active_entity_id = :activeEntityId, updated_at = :updatedAt, version = version + 1
        WHERE id = :id AND version = :version`,
      {
        replacements: {
          id: s.id,
          version: s.version,
          revokedAt: s.revokedAt,
          reason: s.revokedReason,
          slot: s.slot,
          activeRole: s.activeRole,
          activeEntityId: s.activeEntityId,
          updatedAt: s.revokedAt ?? s.createdAt,
        },
        type: QueryTypes.UPDATE,
        transaction: sequelizeTransactionOf(tx) ?? null,
      },
    ));
    if (Number(affected) !== 1) throw sessionError('SESSION_CONCURRENT_MODIFICATION');
  }

  async lockActiveSessionsByUser(userId: string, tx: TransactionContext): Promise<AuthSession[]> {
    const rows = await this.guarded(() =>
      this.db.query<SessionRow>(`${SELECT_SESSION} WHERE user_id = :v AND active = 1 ORDER BY slot FOR UPDATE`, {
        replacements: { v: userId },
        type: QueryTypes.SELECT,
        transaction: sequelizeTransactionOf(tx) ?? null,
      }),
    );
    return rows.map(toSession);
  }

  async listActiveSessionViews(userId: string, now: Date, tx?: TransactionContext): Promise<ActiveSessionView[]> {
    const rows = await this.guarded(() =>
      this.db.query<ActiveViewRow>(
        `SELECT s.id, s.user_id AS userId, s.created_at AS createdAt, s.revoked_at AS revokedAt, s.revoked_reason AS revokedReason,
                s.slot, s.device_label AS deviceLabel, s.active_role AS activeRole, s.active_entity_id AS activeEntityId, s.version, t.issued_at AS lastActiveAt, t.expires_at AS tokenExpiresAt
           FROM auth_sessions s
           JOIN refresh_tokens t ON t.session_id = s.id AND t.active = 1
          WHERE s.user_id = :userId AND s.active = 1 AND t.expires_at > :now
          ORDER BY s.created_at ASC, s.slot ASC`,
        { replacements: { userId, now }, type: QueryTypes.SELECT, transaction: sequelizeTransactionOf(tx) ?? null },
      ),
    );
    return rows.map((r) => ({ session: toSession(r), lastActiveAt: asDate(r.lastActiveAt), expiresAt: asDate(r.tokenExpiresAt) }));
  }

  async findExpiredActiveSessionIds(now: Date, limit: number, tx?: TransactionContext): Promise<string[]> {
    const rows = await this.guarded(() =>
      this.db.query<{ id: string }>(
        `SELECT s.id
           FROM auth_sessions s
           LEFT JOIN refresh_tokens t ON t.session_id = s.id AND t.active = 1
          WHERE s.active = 1 AND (t.id IS NULL OR t.expires_at <= :now)
          ORDER BY s.created_at ASC
          LIMIT :limit`,
        { replacements: { now, limit: Math.max(1, Math.floor(limit)) }, type: QueryTypes.SELECT, transaction: sequelizeTransactionOf(tx) ?? null },
      ),
    );
    return rows.map((r) => r.id);
  }

  lockSession(sessionId: string, tx: TransactionContext): Promise<AuthSession | undefined> {
    return this.oneSession(`${SELECT_SESSION} WHERE id = :v FOR UPDATE`, sessionId, tx);
  }

  findSessionById(sessionId: string, tx?: TransactionContext): Promise<AuthSession | undefined> {
    return this.oneSession(`${SELECT_SESSION} WHERE id = :v`, sessionId, tx);
  }

  async insertRefreshToken(t: RefreshTokenRecord, tx: TransactionContext): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO refresh_tokens
           (id, session_id, user_id, token_hash, issued_at, expires_at, revoked_at, replaced_by_id, active, version, created_at, updated_at)
         VALUES
           (:id, :sessionId, :userId, :tokenHash, :issuedAt, :expiresAt, NULL, NULL, 1, 1, :issuedAt, :issuedAt)`,
        {
          replacements: {
            id: t.id,
            sessionId: t.sessionId,
            userId: t.userId,
            tokenHash: t.tokenHash,
            issuedAt: t.issuedAt,
            expiresAt: t.expiresAt,
          },
          transaction: sequelizeTransactionOf(tx) ?? null,
        },
      );
    } catch (error) {
      if (error instanceof UniqueConstraintError || isDeadlockError(error)) throw sessionError('SESSION_CONCURRENT_MODIFICATION');
      throw error;
    }
  }

  async updateRefreshToken(t: RefreshTokenRecord, tx: TransactionContext): Promise<void> {
    const [, affected] = await this.guarded(() => this.db.query(
      `UPDATE refresh_tokens
          SET revoked_at = :revokedAt, replaced_by_id = :replacedById, active = IF(:revokedAt IS NULL, 1, NULL),
              updated_at = :updatedAt, version = version + 1
        WHERE id = :id AND version = :version`,
      {
        replacements: {
          id: t.id,
          version: t.version,
          revokedAt: t.revokedAt,
          replacedById: t.replacedById,
          updatedAt: t.revokedAt ?? t.issuedAt,
        },
        type: QueryTypes.UPDATE,
        transaction: sequelizeTransactionOf(tx) ?? null,
      },
    ));
    if (Number(affected) !== 1) throw sessionError('SESSION_CONCURRENT_MODIFICATION');
  }

  findRefreshTokenByHash(tokenHash: string, tx: TransactionContext): Promise<RefreshTokenRecord | undefined> {
    return this.oneToken(`${SELECT_TOKEN} WHERE token_hash = :v`, tokenHash, tx);
  }

  lockRefreshToken(id: string, tx: TransactionContext): Promise<RefreshTokenRecord | undefined> {
    return this.oneToken(`${SELECT_TOKEN} WHERE id = :v FOR UPDATE`, id, tx);
  }

  lockActiveRefreshTokenBySession(sessionId: string, tx: TransactionContext): Promise<RefreshTokenRecord | undefined> {
    return this.oneToken(`${SELECT_TOKEN} WHERE session_id = :v AND active = 1 FOR UPDATE`, sessionId, tx);
  }

  /** Reports an InnoDB deadlock as the retryable SESSION_CONCURRENT_MODIFICATION; every other error passes through. */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isDeadlockError(error)) throw sessionError('SESSION_CONCURRENT_MODIFICATION');
      throw error;
    }
  }

  private async oneSession(sql: string, value: string, tx?: TransactionContext): Promise<AuthSession | undefined> {
    const rows = await this.guarded(() =>
      this.db.query<SessionRow>(sql, {
        replacements: { v: value },
        type: QueryTypes.SELECT,
        transaction: sequelizeTransactionOf(tx) ?? null,
      }),
    );
    const r = rows[0];
    return r ? toSession(r) : undefined;
  }

  private async oneToken(sql: string, value: string, tx?: TransactionContext): Promise<RefreshTokenRecord | undefined> {
    const rows = await this.guarded(() =>
      this.db.query<TokenRow>(sql, {
        replacements: { v: value },
        type: QueryTypes.SELECT,
        transaction: sequelizeTransactionOf(tx) ?? null,
      }),
    );
    const r = rows[0];
    if (!r) return undefined;
    return RefreshTokenRecord.rehydrate({
      id: r.id,
      sessionId: r.sessionId,
      userId: r.userId,
      tokenHash: r.tokenHash,
      issuedAt: asDate(r.issuedAt),
      expiresAt: asDate(r.expiresAt),
      revokedAt: asNullableDate(r.revokedAt),
      replacedById: r.replacedById,
      version: Number(r.version),
    });
  }
}
