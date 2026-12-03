import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/modules/01-configuration/public';
import { buildSequelizeOptions, loadDatabaseCa } from '../../../src/modules/02-database/public';

// The application (TypeScript) and sequelize-cli (database/config.cjs -> database/ssl.cjs) must derive the same TLS and timeout settings
// from the same environment variables. Keep them in step.
const configPath = resolve(__dirname, '../../../database/config.cjs');
const sslPath = resolve(__dirname, '../../../database/ssl.cjs');
const PEM = '-----BEGIN CERTIFICATE-----\nZmFrZS1jZXJ0LWZvci10ZXN0cw==\n-----END CERTIFICATE-----\n';

let dir: string;
let caFile: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'qsms-parity-'));
  caFile = join(dir, 'ca.pem');
  writeFileSync(caFile, PEM);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What the application would pass to mysql2 (TLS + timeout part only, the shared part). */
function appSettings(env: Record<string, string>) {
  const db = loadConfig(env).database;
  const sslCa = db.ssl.enabled && db.ssl.caPath !== undefined ? loadDatabaseCa(db.ssl.caPath) : undefined;
  const d = buildSequelizeOptions(db, sslCa !== undefined ? { sslCa } : {}).dialectOptions as Record<string, unknown>;
  return { connectTimeout: d.connectTimeout, ssl: d.ssl };
}

/** What sequelize-cli would use: the real config file in a child process with ONLY these variables (no .env, no ambient env). */
function cliConfig(env: Record<string, string>) {
  const out = execFileSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(configPath)})))`], {
    cwd: dir,
    env: { PATH: process.env.PATH ?? '', ...env },
    encoding: 'utf8',
  });
  return JSON.parse(out) as Record<'development' | 'test' | 'production', Record<string, unknown> & { dialectOptions: Record<string, unknown> }>;
}

function cliFails(env: Record<string, string>): string {
  try {
    cliConfig(env);
  } catch (e) {
    return String((e as { stderr?: string }).stderr ?? e);
  }
  return '';
}

describe('application vs sequelize-cli: equivalent TLS and timeout configuration', () => {
  const matrix: Array<[string, Record<string, string>]> = [
    ['defaults (local XAMPP)', {}],
    ['SSL explicitly off', { DATABASE_SSL: 'false' }],
    ['SSL off with a CA set (ignored)', { DATABASE_SSL: 'false', DATABASE_SSL_CA: 'unused.pem' }],
    ['SSL on, Node trust store', { DATABASE_SSL: 'true' }],
    ['SSL on with a CA file', { DATABASE_SSL: 'true', DATABASE_SSL_CA: '' }],
    ['SSL on with a custom timeout', { DATABASE_SSL: 'true', DATABASE_CONNECT_TIMEOUT_MS: '30000' }],
    ['SSL off with a custom timeout', { DATABASE_CONNECT_TIMEOUT_MS: '2500' }],
  ];
  for (const [name, raw] of matrix) {
    it(name, () => {
      const env = { ...raw, ...(raw.DATABASE_SSL_CA === '' ? { DATABASE_SSL_CA: caFile } : {}) };
      const cli = cliConfig(env);
      const app = appSettings(env);
      for (const target of ['development', 'test', 'production'] as const) {
        expect(cli[target].dialectOptions.connectTimeout).toBe(app.connectTimeout); // both undefined at the default, the same number otherwise
        expect(cli[target].dialectOptions.ssl).toEqual(app.ssl);
      }
    });
  }

  it('SSL disabled: the CLI config is the existing local configuration (no TLS) unchanged (no TLS, no timeout override)', () => {
    const c = cliConfig({ DATABASE_HOST: '', DATABASE_USER: 'root', DATABASE_NAME: 'qsms' }).development;
    expect(c).toEqual({
      username: 'root',
      database: 'qsms',
      host: '127.0.0.1',
      port: 3306,
      dialect: 'mysql',
      timezone: '+00:00',
      logging: false,
      dialectOptions: {},
    });
  });

  it('both paths always verify certificate and hostname when SSL is on', () => {
    const cli = cliConfig({ DATABASE_SSL: 'true' }).production.dialectOptions.ssl;
    expect(cli).toEqual({ rejectUnauthorized: true, verifyIdentity: true });
    expect(appSettings({ DATABASE_SSL: 'true' }).ssl).toEqual(cli);
  });

  it('both paths reject the same invalid values', () => {
    expect(cliFails({ DATABASE_SSL: 'yes' })).toContain('DATABASE_SSL: must be "true" or "false"');
    expect(() => loadConfig({ DATABASE_SSL: 'yes' })).toThrow();
    for (const bad of ['abc', '999', '120001']) {
      expect(cliFails({ DATABASE_CONNECT_TIMEOUT_MS: bad })).toContain('DATABASE_CONNECT_TIMEOUT_MS');
      expect(() => loadConfig({ DATABASE_CONNECT_TIMEOUT_MS: bad })).toThrow();
    }
  });

  it('both paths reject a bad CA file with the same message and without echoing contents', () => {
    const bad = join(dir, 'bad.pem');
    writeFileSync(bad, 'SECRET-TOKEN');
    const missing = join(dir, 'nope.pem');
    for (const [file, reason] of [[missing, 'the file does not exist or cannot be accessed'], [bad, 'the file does not contain a PEM certificate']] as const) {
      const out = cliFails({ DATABASE_SSL: 'true', DATABASE_SSL_CA: file });
      expect(out).toContain(`DATABASE_SSL_CA: ${reason} (${file})`);
      expect(out).not.toContain('SECRET-TOKEN');
      expect(() => loadDatabaseCa(file)).toThrow(`DATABASE_SSL_CA: ${reason} (${file})`);
    }
  });

  it('the CLI helper is a standalone file next to the config', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const helper = require(sslPath) as { buildDatabaseDialectOptions: (env: Record<string, string>) => Record<string, unknown> };
    expect(helper.buildDatabaseDialectOptions({})).toEqual({});
  });
});
