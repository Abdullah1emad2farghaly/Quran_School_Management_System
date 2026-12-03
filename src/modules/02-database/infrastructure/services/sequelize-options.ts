import type { Options } from 'sequelize';
import type { AppConfig } from '../../../01-configuration/public';

/** All tables/connections use utf8mb4 so Arabic text is stored correctly (MariaDB/MySQL). */
export const DB_CHARSET = 'utf8mb4';
export const DB_COLLATION = 'utf8mb4_unicode_ci';

export interface ConnectionOverrides {
  readonly poolMax?: number;
  /** PEM text of the optional CA (already loaded and validated by `loadDatabaseCa`). Only used when `db.ssl.enabled`. */
  readonly sslCa?: string;
}

const DEFAULT_POOL_MAX = 10;
/** The mysql2 default. At this value nothing is passed to the driver, so the local setup is exactly what it always was. */
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

/**
 * Pure builder for Sequelize options.
 * - timestamps are exchanged in UTC (business timezone conversion happens in the app)
 * - snake_case column names via `underscored`
 * - dialect "mysql" works with MariaDB 10.4 (XAMPP)
 * - TLS only when `db.ssl.enabled`: always with certificate and hostname verification (`rejectUnauthorized: true` + `verifyIdentity: true`: mysql2 only checks the hostname when verifyIdentity is set), no way to turn it off
 */
export function buildSequelizeOptions(
  db: AppConfig['database'],
  overrides: ConnectionOverrides = {},
): Options {
  const ssl = db.ssl.enabled
    ? { ssl: { rejectUnauthorized: true, verifyIdentity: true, ...(overrides.sslCa !== undefined ? { ca: overrides.sslCa } : {}) } }
    : {};
  const connectTimeout = db.connectTimeoutMs !== DEFAULT_CONNECT_TIMEOUT_MS ? { connectTimeout: db.connectTimeoutMs } : {};
  return {
    dialect: 'mysql',
    host: db.host,
    port: db.port,
    timezone: '+00:00',
    logging: false,
    pool: { max: overrides.poolMax ?? DEFAULT_POOL_MAX, min: 0, acquire: 30_000, idle: 10_000 },
    dialectOptions: { charset: DB_COLLATION.toUpperCase(), ...connectTimeout, ...ssl },
    define: { charset: DB_CHARSET, collate: DB_COLLATION, underscored: true },
  };
}
