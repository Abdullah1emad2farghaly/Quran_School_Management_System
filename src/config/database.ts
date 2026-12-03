import type { Sequelize } from 'sequelize';
import type { UnitOfWork } from '../modules/00-shared-kernel/public';
import {
  SequelizeUnitOfWork,
  checkConnection,
  createSequelize,
  databaseConfigurationWarnings,
} from '../modules/02-database/public';
import { env } from './env';
import { logger } from './logger';

let instance: Sequelize | undefined;
let unitOfWork: UnitOfWork | undefined;

/** Lazily creates the single Sequelize connection pool. */
export function getSequelize(): Sequelize {
  if (!instance) instance = createSequelize(env.database);
  return instance;
}

/** The application-wide UnitOfWork (inject it into use cases). */
export function getUnitOfWork(): UnitOfWork {
  if (!unitOfWork) unitOfWork = new SequelizeUnitOfWork(getSequelize());
  return unitOfWork;
}

export async function checkDatabase(): Promise<boolean> {
  return checkConnection(getSequelize());
}

export async function closeDatabase(): Promise<void> {
  if (instance) {
    await instance.close();
    instance = undefined;
    unitOfWork = undefined;
  }
}

/**
 * Startup check (server only): logs the database configuration warnings (never a blocker) and builds the connection pool now, so an
 * unusable DATABASE_SSL_CA stops the start with a clear message instead of failing later inside a background job.
 */
export function initializeDatabaseConfiguration(): void {
  for (const warning of databaseConfigurationWarnings(env.database, env.nodeEnv)) {
    logger.warn(warning.message, { code: warning.code });
  }
  getSequelize();
}
