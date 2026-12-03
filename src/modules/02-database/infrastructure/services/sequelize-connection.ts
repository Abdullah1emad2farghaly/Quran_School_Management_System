import { Sequelize } from 'sequelize';
import type { AppConfig } from '../../../01-configuration/public';
import { buildSequelizeOptions, type ConnectionOverrides } from './sequelize-options';
import { loadDatabaseCa } from './database-ssl';
import { installUtcReplacements } from './utc-replacements';

export function createSequelize(db: AppConfig['database'], overrides?: ConnectionOverrides): Sequelize {
  // The CA file (optional) is read and validated here, so a bad DATABASE_SSL_CA fails at startup with a clear message.
  const sslCa = db.ssl.enabled && db.ssl.caPath !== undefined ? loadDatabaseCa(db.ssl.caPath) : undefined;
  const sequelize = new Sequelize(
    db.name,
    db.user,
    db.password,
    buildSequelizeOptions(db, { ...overrides, ...(sslCa !== undefined ? { sslCa } : {}) }),
  );
  installUtcReplacements(sequelize); // timestamps are always written in UTC, whatever the server's time zone
  return sequelize;
}

export async function checkConnection(sequelize: Pick<Sequelize, 'authenticate'>): Promise<boolean> {
  try {
    await sequelize.authenticate();
    return true;
  } catch {
    return false;
  }
}
