import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppConfig } from '../../../01-configuration/public';

/** A CA bundle is a few KB; anything this large is not a certificate file. */
export const MAX_CA_FILE_BYTES = 1024 * 1024;
const PEM_CERTIFICATE_MARKER = '-----BEGIN CERTIFICATE-----';

/** Raised when `DATABASE_SSL_CA` cannot be used. Messages name the path only, never file contents. */
export class DatabaseSslConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseSslConfigurationError';
  }
}

/**
 * Reads and validates the optional CA file (`DATABASE_SSL_CA`). A relative path is resolved against the working directory.
 * Returns the PEM text. Never logs or echoes the file contents.
 */
export function loadDatabaseCa(caPath: string): string {
  const absolute = resolve(caPath);
  const fail = (reason: string): never => {
    throw new DatabaseSslConfigurationError(`DATABASE_SSL_CA: ${reason} (${absolute})`);
  };
  let size = 0;
  try {
    const stats = statSync(absolute);
    if (!stats.isFile()) return fail('the path is not a file');
    size = stats.size;
  } catch (error) {
    if (error instanceof DatabaseSslConfigurationError) throw error;
    return fail('the file does not exist or cannot be accessed');
  }
  if (size === 0) return fail('the file is empty');
  if (size > MAX_CA_FILE_BYTES) return fail(`the file is larger than ${MAX_CA_FILE_BYTES} bytes`);
  let pem: string;
  try {
    pem = readFileSync(absolute, 'utf8');
  } catch {
    return fail('the file cannot be read');
  }
  if (!pem.includes(PEM_CERTIFICATE_MARKER)) return fail('the file does not contain a PEM certificate');
  return pem;
}

/** Loopback hosts: a database on the same machine (the local XAMPP/MariaDB setup). */
export function isLoopbackDatabaseHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h) || h === '::ffff:127.0.0.1';
}

export interface DatabaseConfigurationWarning {
  readonly code: 'DATABASE_SSL_DISABLED_REMOTE_PRODUCTION' | 'DATABASE_SSL_CA_IGNORED';
  readonly message: string;
}

/** Warnings only: none of these stops the application from starting. */
export function databaseConfigurationWarnings(
  db: AppConfig['database'],
  nodeEnv: AppConfig['nodeEnv'],
): DatabaseConfigurationWarning[] {
  const warnings: DatabaseConfigurationWarning[] = [];
  if (nodeEnv === 'production' && !db.ssl.enabled && !isLoopbackDatabaseHost(db.host)) {
    warnings.push({
      code: 'DATABASE_SSL_DISABLED_REMOTE_PRODUCTION',
      message:
        'DATABASE_SSL is false but the database host is not local: the connection to the database is NOT encrypted. Set DATABASE_SSL=true (managed database providers usually require it).',
    });
  }
  if (!db.ssl.enabled && db.ssl.caPath !== undefined) {
    warnings.push({
      code: 'DATABASE_SSL_CA_IGNORED',
      message: 'DATABASE_SSL_CA is set but DATABASE_SSL is not "true": the CA file is ignored.',
    });
  }
  return warnings;
}
