/**
 * Real-database checks for migration 20261125100000-create-administrative-geography (Module 41): rollback, re-run, recovery from a
 * failed run (DDL is not transactional, so a failure used to leave tables behind and block every retry) and the engine-level
 * integrity errors. NOT part of `npm test`. Run: npm run test:db
 *
 * The migration runs in its OWN scratch database (created here, dropped at the end), never in the shared test database, so the other
 * DB tests are unaffected. The database user therefore needs CREATE on `<DATABASE_NAME>_mig_*` (the usual local root/XAMPP user has
 * it); without it these tests are skipped with a message, they never pass silently.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import { createSequelize } from '../../src/modules/02-database/public';

const migration = createRequire(__filename)(path.resolve(__dirname, '../../database/migrations/20261125100000-create-administrative-geography.js')) as {
  up: (qi: unknown) => Promise<void>;
  down: (qi: unknown) => Promise<void>;
};
const OWNED = [
  'administrative_countries', 'administrative_country_translations', 'administrative_schemes', 'administrative_division_types',
  'administrative_division_type_translations', 'administrative_division_type_rules', 'administrative_units', 'administrative_unit_translations',
  'administrative_unit_identifiers',
];
const scratchName = `${env.database.name}_mig_${randomUUID().slice(0, 8)}`;
let admin: Sequelize;
let scratch: Sequelize | undefined;
let skipReason: string | undefined;

const tables = async (): Promise<string[]> =>
  (await scratch!.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'administrative\\_%'`, { type: QueryTypes.SELECT })).map((r) => r.t).sort();
const qi = () => scratch!.getQueryInterface();
const errnoOf = (p: Promise<unknown>) => p.then(() => 0, (e: { original?: { errno?: number } }) => e.original?.errno ?? -1);
const now = 'UTC_TIMESTAMP(3)';

beforeAll(async () => {
  admin = createSequelize(env.database);
  try {
    await admin.query(`CREATE DATABASE \`${scratchName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } catch (error) {
    skipReason = `cannot create the scratch database ${scratchName}: ${(error as Error).message}`;
    return;
  }
  scratch = createSequelize({ ...env.database, name: scratchName });
  // the only thing the migration needs from earlier migrations: the Module 14 `countries` table (legacy_country_id foreign key)
  await scratch.query('CREATE TABLE countries (id CHAR(36) NOT NULL, PRIMARY KEY (id)) ENGINE=InnoDB');
  await scratch.query(`CREATE TABLE sentinel (id INT NOT NULL PRIMARY KEY, note VARCHAR(20) NOT NULL) ENGINE=InnoDB`);
  await scratch.query(`INSERT INTO sentinel VALUES (1, 'untouched')`);
});

afterAll(async () => {
  if (scratch) await scratch.close();
  if (!skipReason) await admin.query(`DROP DATABASE IF EXISTS \`${scratchName}\``);
  await admin.close();
});

const needsScratch = (ctx: { skip: (note?: string) => unknown }) => {
  if (skipReason) ctx.skip(skipReason);
};
const sentinelIntact = async () => {
  const rows = await scratch!.query<{ note: string }>('SELECT note FROM sentinel WHERE id = 1', { type: QueryTypes.SELECT });
  expect(rows).toEqual([{ note: 'untouched' }]);
};

describe('migration 20261125100000 on the real engine', () => {
  it('runs, rolls back and runs again; unrelated objects are never touched', async (ctx) => {
    needsScratch(ctx);
    await migration.up(qi());
    expect(await tables()).toEqual([...OWNED].sort());
    await migration.down(qi());
    expect(await tables()).toEqual([]);
    await migration.up(qi());
    expect(await tables()).toEqual([...OWNED].sort());
    await sentinelIntact();
  });

  it('recovers from the state a failed run left on production (first two tables created, the rest missing) and can be retried', async (ctx) => {
    needsScratch(ctx);
    for (const t of [...OWNED].reverse().slice(0, 7)) await qi().dropTable(t); // leaves administrative_countries + its translations only
    expect(await tables()).toEqual(['administrative_countries', 'administrative_country_translations']);
    await migration.up(qi());
    expect(await tables()).toEqual([...OWNED].sort());
    await sentinelIntact();
  });

  it('a run that fails halfway drops the tables it created, so the next run starts clean and succeeds', async (ctx) => {
    needsScratch(ctx);
    await migration.down(qi());
    const real = qi();
    const failing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'sequelize') {
          return {
            query: (statement: string, ...rest: unknown[]) =>
              /^CREATE TABLE administrative_units \(/.test(statement) ? Promise.reject(new Error('simulated failure')) : (target.sequelize.query as (...a: unknown[]) => Promise<unknown>)(statement, ...rest),
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    await expect(migration.up(failing)).rejects.toThrow('simulated failure');
    expect(await tables()).toEqual([]); // nothing left behind
    await migration.up(qi());
    expect(await tables()).toEqual([...OWNED].sort());
    await sentinelIntact();
  });

  it('refuses to drop leftover tables that contain rows, or that another table references; nothing is dropped', async (ctx) => {
    needsScratch(ctx);
    await migration.down(qi());
    await qi().sequelize.query('CREATE TABLE administrative_countries (id CHAR(36) NOT NULL PRIMARY KEY, iso2 CHAR(2) NOT NULL) ENGINE=InnoDB');
    await qi().sequelize.query(`INSERT INTO administrative_countries VALUES ('${randomUUID()}', 'QZ')`);
    await expect(migration.up(qi())).rejects.toThrow(/refusing to drop it/);
    const [{ total }] = await scratch!.query<{ total: number }>('SELECT COUNT(*) AS total FROM administrative_countries', { type: QueryTypes.SELECT });
    expect(Number(total)).toBe(1);
    await qi().dropTable('administrative_countries');

    await qi().sequelize.query('CREATE TABLE administrative_countries (id CHAR(36) NOT NULL PRIMARY KEY) ENGINE=InnoDB');
    await qi().sequelize.query('CREATE TABLE outsider (id INT PRIMARY KEY, country_id CHAR(36) NOT NULL, CONSTRAINT fk_outsider FOREIGN KEY (country_id) REFERENCES administrative_countries (id)) ENGINE=InnoDB');
    await expect(migration.up(qi())).rejects.toThrow(/references the leftover tables/);
    expect(await tables()).toEqual(['administrative_countries']);
    await qi().dropTable('outsider');
    await qi().dropTable('administrative_countries');
    await migration.up(qi()); // empty + unreferenced leftovers would have been dropped; here it is a clean start
    expect(await tables()).toEqual([...OWNED].sort());
    await sentinelIntact();
  });

  it('the engine itself rejects a second default scheme and duplicate unit names (duplicate-key error 1062)', async (ctx) => {
    needsScratch(ctx);
    const [c, s, t1, t2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const run = (sql: string) => scratch!.query(sql);
    await run(`INSERT INTO administrative_countries (id, iso2, iso3, default_locale, is_active, created_at, updated_at) VALUES ('${c}', 'QA', 'QAA', 'en', 1, ${now}, ${now})`);
    const scheme = (id: string, code: string, isDefault: number) =>
      run(`INSERT INTO administrative_schemes (id, country_id, code, name, version, is_default, is_active, created_at, updated_at) VALUES ('${id}', '${c}', '${code}', 'n', 'v1', ${isDefault}, 1, ${now}, ${now})`);
    await scheme(s, 'def', 1);
    expect(await errnoOf(scheme(randomUUID(), 'def2', 1))).toBe(1062);
    await run(`INSERT INTO administrative_division_types (id, scheme_id, code, level, is_terminal, is_active, created_at, updated_at) VALUES ('${t1}', '${s}', 'region', 1, 0, 1, ${now}, ${now})`);
    await run(`INSERT INTO administrative_division_types (id, scheme_id, code, level, is_terminal, is_active, created_at, updated_at) VALUES ('${t2}', '${s}', 'town', 2, 0, 1, ${now}, ${now})`);
    const unit = (id: string, type: string, parent: string | null, name: string) =>
      run(`INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, name, status, created_at, updated_at) VALUES ('${id}', '${c}', '${s}', '${type}', ${parent ? `'${parent}'` : 'NULL'}, '${name}', 'ACTIVE', ${now}, ${now})`);
    const root = randomUUID();
    await unit(root, t1, null, 'R');
    expect(await errnoOf(unit(randomUUID(), t1, null, 'R'))).toBe(1062); // duplicate root
    await unit(randomUUID(), t2, root, 'X');
    expect(await errnoOf(unit(randomUUID(), t2, root, 'X'))).toBe(1062); // duplicate child under the same parent
    expect(await errnoOf(unit(randomUUID(), t2, randomUUID(), 'X'))).toBe(1452); // parent that does not exist: composite foreign key
  });
});
