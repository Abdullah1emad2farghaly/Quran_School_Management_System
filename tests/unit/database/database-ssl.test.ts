import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigurationError, loadConfig, redactConfig } from '../../../src/modules/01-configuration/public';
import {
  DatabaseSslConfigurationError,
  MAX_CA_FILE_BYTES,
  buildSequelizeOptions,
  createSequelize,
  databaseConfigurationWarnings,
  isLoopbackDatabaseHost,
  loadDatabaseCa,
} from '../../../src/modules/02-database/public';

const PEM = '-----BEGIN CERTIFICATE-----\nZmFrZS1jZXJ0LWZvci10ZXN0cw==\n-----END CERTIFICATE-----\n';
const strong = (c: string) => c.repeat(40);
const prod = {
  NODE_ENV: 'production',
  DATABASE_NAME: 'db',
  DATABASE_USER: 'u',
  DATABASE_PASSWORD: 'p',
  JWT_ACCESS_SECRET: strong('a'),
  JWT_REFRESH_SECRET: strong('b'),
  OTP_HMAC_SECRET: strong('c'),
};

function issuesOf(source: Record<string, string>): readonly string[] {
  try {
    loadConfig(source);
  } catch (e) {
    if (e instanceof ConfigurationError) return e.issues;
    throw e;
  }
  return [];
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'qsms-ca-'));
  writeFileSync(join(dir, 'ca.pem'), PEM);
  writeFileSync(join(dir, 'empty.pem'), '');
  writeFileSync(join(dir, 'not-a-cert.pem'), 'SECRET-TOKEN-should-never-be-echoed');
  writeFileSync(join(dir, 'huge.pem'), PEM + 'x'.repeat(MAX_CA_FILE_BYTES));
  mkdirSync(join(dir, 'a-directory'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('DATABASE_SSL / DATABASE_SSL_CA / DATABASE_CONNECT_TIMEOUT_MS in loadConfig', () => {
  it('defaults: SSL off, no CA, timeout 10000 (the mysql2 default)', () => {
    const c = loadConfig({});
    expect(c.database.ssl).toEqual({ enabled: false, caPath: undefined });
    expect(c.database.connectTimeoutMs).toBe(10000);
  });
  it('accepts only "true" or "false" for DATABASE_SSL', () => {
    expect(loadConfig({ DATABASE_SSL: 'true' }).database.ssl.enabled).toBe(true);
    expect(loadConfig({ DATABASE_SSL: 'false' }).database.ssl.enabled).toBe(false);
    for (const bad of ['1', 'yes', 'TRUE', 'on']) {
      expect(issuesOf({ DATABASE_SSL: bad })).toContain('DATABASE_SSL: must be "true" or "false"');
    }
  });
  it('keeps the CA path as given and treats an empty value as unset', () => {
    expect(loadConfig({ DATABASE_SSL: 'true', DATABASE_SSL_CA: ' /etc/ca.pem ' }).database.ssl.caPath).toBe('/etc/ca.pem');
    expect(loadConfig({ DATABASE_SSL: 'true', DATABASE_SSL_CA: '' }).database.ssl.caPath).toBeUndefined();
  });
  it('rejects a CA value that cannot be a path', () => {
    expect(issuesOf({ DATABASE_SSL_CA: 'a'.repeat(1025) })).toContain('DATABASE_SSL_CA: must be a file path');
    expect(issuesOf({ DATABASE_SSL_CA: 'a\0b' })).toContain('DATABASE_SSL_CA: must be a file path');
  });
  it('validates DATABASE_CONNECT_TIMEOUT_MS (integer, 1000..120000)', () => {
    expect(loadConfig({ DATABASE_CONNECT_TIMEOUT_MS: '30000' }).database.connectTimeoutMs).toBe(30000);
    expect(loadConfig({ DATABASE_CONNECT_TIMEOUT_MS: '1000' }).database.connectTimeoutMs).toBe(1000);
    expect(loadConfig({ DATABASE_CONNECT_TIMEOUT_MS: '120000' }).database.connectTimeoutMs).toBe(120000);
    expect(issuesOf({ DATABASE_CONNECT_TIMEOUT_MS: 'abc' }).join()).toContain('DATABASE_CONNECT_TIMEOUT_MS');
    expect(issuesOf({ DATABASE_CONNECT_TIMEOUT_MS: '999' }).join()).toContain('DATABASE_CONNECT_TIMEOUT_MS');
    expect(issuesOf({ DATABASE_CONNECT_TIMEOUT_MS: '120001' }).join()).toContain('DATABASE_CONNECT_TIMEOUT_MS');
    expect(issuesOf({ DATABASE_CONNECT_TIMEOUT_MS: '-5' }).join()).toContain('DATABASE_CONNECT_TIMEOUT_MS');
  });
  it('production with SSL off or on is not a configuration error (the warning is only a warning)', () => {
    expect(issuesOf({ ...prod, DATABASE_HOST: 'db.example.com' })).toEqual([]);
    expect(issuesOf({ ...prod, DATABASE_HOST: 'db.example.com', DATABASE_SSL: 'true' })).toEqual([]);
  });
  it('the redacted view keeps the password masked and does not break', () => {
    const r = redactConfig(loadConfig({ DATABASE_PASSWORD: 'secret', DATABASE_SSL: 'true' }));
    expect(r.database.password).toBe('[REDACTED]');
    expect(r.database.ssl.enabled).toBe(true);
  });
});

describe('buildSequelizeOptions: SSL disabled preserves the existing local configuration', () => {
  const local = loadConfig({}).database;
  it('has no ssl key and the same options as before', () => {
    const o = buildSequelizeOptions(local);
    expect(o).toEqual({
      dialect: 'mysql',
      host: '127.0.0.1',
      port: 3306,
      timezone: '+00:00',
      logging: false,
      pool: { max: 10, min: 0, acquire: 30_000, idle: 10_000 },
      dialectOptions: { charset: 'UTF8MB4_UNICODE_CI' },
      define: { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', underscored: true },
    });
    expect(Object.keys(o.dialectOptions as object)).not.toContain('ssl');
  });
  it('ignores a CA that is set while SSL is off', () => {
    const o = buildSequelizeOptions(loadConfig({ DATABASE_SSL_CA: '/x.pem' }).database, { sslCa: PEM });
    expect((o.dialectOptions as { ssl?: unknown }).ssl).toBeUndefined();
  });
});

describe('buildSequelizeOptions: SSL enabled', () => {
  const on = loadConfig({ DATABASE_HOST: 'x.db.example.com', DATABASE_SSL: 'true' }).database;
  it('always verifies the certificate and the hostname', () => {
    const ssl = (buildSequelizeOptions(on).dialectOptions as { ssl: Record<string, unknown> }).ssl;
    expect(ssl.rejectUnauthorized).toBe(true);
    expect(ssl.verifyIdentity).toBe(true);
    expect(ssl.ca).toBeUndefined(); // no CA: Node's trusted roots
  });
  it('adds the CA when one is provided, still verifying', () => {
    const ssl = (buildSequelizeOptions(on, { sslCa: PEM }).dialectOptions as { ssl: Record<string, unknown> }).ssl;
    expect(ssl).toEqual({ rejectUnauthorized: true, verifyIdentity: true, ca: PEM });
  });
  it('offers no way to disable verification (no override accepts it)', () => {
    const o = buildSequelizeOptions(on, { sslCa: PEM, ...({ rejectUnauthorized: false } as object) });
    expect((o.dialectOptions as { ssl: { rejectUnauthorized: boolean } }).ssl.rejectUnauthorized).toBe(true);
  });
  it('applies the configured connect timeout and leaves the pool alone', () => {
    const o = buildSequelizeOptions(loadConfig({ DATABASE_SSL: 'true', DATABASE_CONNECT_TIMEOUT_MS: '45000' }).database);
    expect((o.dialectOptions as { connectTimeout: number }).connectTimeout).toBe(45000);
    expect(o.pool).toEqual({ max: 10, min: 0, acquire: 30_000, idle: 10_000 });
  });
});

describe('loadDatabaseCa', () => {
  it('loads a valid PEM file', () => {
    expect(loadDatabaseCa(join(dir, 'ca.pem'))).toBe(PEM);
  });
  it('reports each problem clearly, naming the path and never the contents', () => {
    const cases: Array<[string, string]> = [
      [join(dir, 'missing.pem'), 'does not exist or cannot be accessed'],
      [join(dir, 'a-directory'), 'not a file'],
      [join(dir, 'empty.pem'), 'empty'],
      [join(dir, 'huge.pem'), 'larger than'],
      [join(dir, 'not-a-cert.pem'), 'does not contain a PEM certificate'],
    ];
    for (const [path, reason] of cases) {
      let error: unknown;
      try {
        loadDatabaseCa(path);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(DatabaseSslConfigurationError);
      const message = (error as Error).message;
      expect(message).toContain('DATABASE_SSL_CA');
      expect(message).toContain(reason);
      expect(message).toContain(path);
      expect(message).not.toContain('SECRET-TOKEN');
    }
  });
  it('createSequelize fails fast on a bad CA when SSL is on, and ignores the path when SSL is off', () => {
    const bad = join(dir, 'missing.pem');
    expect(() => createSequelize(loadConfig({ DATABASE_SSL: 'true', DATABASE_SSL_CA: bad }).database)).toThrow(
      DatabaseSslConfigurationError,
    );
    expect(() => createSequelize(loadConfig({ DATABASE_SSL: 'false', DATABASE_SSL_CA: bad }).database)).not.toThrow();
    expect(() => createSequelize(loadConfig({ DATABASE_SSL: 'true', DATABASE_SSL_CA: join(dir, 'ca.pem') }).database)).not.toThrow();
    expect(() => createSequelize(loadConfig({ DATABASE_SSL: 'true' }).database)).not.toThrow();
  });
});

describe('databaseConfigurationWarnings', () => {
  const codes = (env: Record<string, string>, nodeEnv: 'production' | 'development' | 'test') =>
    databaseConfigurationWarnings(loadConfig({ ...env, NODE_ENV: nodeEnv, ...(nodeEnv === 'production' ? prodSecrets : {}) }).database, nodeEnv).map((w) => w.code);
  const { NODE_ENV: _ignored, ...prodSecrets } = prod;
  void _ignored;

  it('warns in production on a non-loopback host without SSL', () => {
    expect(codes({ DATABASE_HOST: 'db.example.com' }, 'production')).toEqual(['DATABASE_SSL_DISABLED_REMOTE_PRODUCTION']);
    expect(codes({ DATABASE_HOST: '10.0.0.5', DATABASE_SSL: 'false' }, 'production')).toEqual(['DATABASE_SSL_DISABLED_REMOTE_PRODUCTION']);
  });
  it('does not warn on loopback hosts, with SSL on, or outside production', () => {
    for (const host of ['127.0.0.1', 'localhost', '::1', '127.0.1.1']) expect(codes({ DATABASE_HOST: host }, 'production')).toEqual([]);
    expect(codes({ DATABASE_HOST: 'db.example.com', DATABASE_SSL: 'true' }, 'production')).toEqual([]);
    expect(codes({ DATABASE_HOST: 'db.example.com' }, 'development')).toEqual([]);
    expect(codes({ DATABASE_HOST: 'db.example.com' }, 'test')).toEqual([]);
  });
  it('warns when a CA is configured but SSL is off', () => {
    expect(codes({ DATABASE_SSL_CA: '/ca.pem' }, 'development')).toEqual(['DATABASE_SSL_CA_IGNORED']);
  });
  it('is only a warning: the configuration still loads', () => {
    expect(() => loadConfig({ ...prod, DATABASE_HOST: 'db.example.com' })).not.toThrow();
  });
  it('recognises loopback hosts', () => {
    expect(isLoopbackDatabaseHost('LOCALHOST')).toBe(true);
    expect(isLoopbackDatabaseHost('[::1]')).toBe(true);
    expect(isLoopbackDatabaseHost('127.0.0.1')).toBe(true);
    expect(isLoopbackDatabaseHost('localhost.example.com')).toBe(false);
    expect(isLoopbackDatabaseHost('db.enzonic.com')).toBe(false);
  });
});
