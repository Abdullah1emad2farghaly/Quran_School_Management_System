/**
 * Real-database checks for Module 41 (Administrative Geography) and the `schools.administrative_unit_id` column. NOT part of `npm test`.
 * Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Every test runs inside ONE outer transaction that is ALWAYS rolled back, so no existing data (including the seeded Egypt data) is changed.
 * It also proves that the existing Address tables (countries, governorates, centers, villages) are not altered by the new migrations.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import { AppError } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import {
  AdministrativeGeographyService,
  EGYPT_SEED,
  SeedCountryGeography,
  SequelizeAdministrativeGeographyRepository,
  administrativeSubtreeCte,
  type CountrySeedModule,
} from '../../src/modules/41-administrative-geography/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
class Rollback extends Error {}
const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `OTHER:${(e as Error).message}`));

interface Fx {
  q: <T extends object>(sql: string, r?: Record<string, unknown>) => Promise<T[]>;
  run: (sql: string, r?: Record<string, unknown>) => Promise<void>;
  fails: (sql: string, r?: Record<string, unknown>) => Promise<void>;
  seeder: SeedCountryGeography;
  service: AdministrativeGeographyService;
}
async function withFixture(work: (f: Fx) => Promise<void>): Promise<void> {
  try {
    await uow.run(async (tx) => {
      const transaction = sequelizeTransactionOf(tx) ?? null;
      const q: Fx['q'] = (sql, r = {}) => sequelize.query(sql, { replacements: r, type: QueryTypes.SELECT, transaction });
      const run: Fx['run'] = async (sql, r = {}) => {
        await sequelize.query(sql, { replacements: r, transaction });
      };
      let sp = 0;
      const fails: Fx['fails'] = async (sql, r = {}) => {
        const name = `sp_${++sp}`;
        await run(`SAVEPOINT ${name}`);
        await expect(run(sql, r)).rejects.toThrow();
        await run(`ROLLBACK TO SAVEPOINT ${name}`);
      };
      const repository = new SequelizeAdministrativeGeographyRepository(sequelize);
      // The service does not take a transaction, and the fixture rows are uncommitted (rolled back at the end). So the
      // service is given a view of the repository that passes the fixture transaction as each method's last argument.
      const base = repository;
      const inFixture = new Proxy(base, {
        get(target, prop, receiver) {
          const member = Reflect.get(target, prop, receiver) as unknown;
          if (typeof member !== 'function') return member;
          return (...args: unknown[]) => {
            const padded = args.slice(0, Math.max(member.length - 1, 0));
            while (padded.length < member.length - 1) padded.push(undefined);
            return (member as (...a: unknown[]) => unknown).apply(target, [...padded, tx]);
          };
        },
      });
      await work({ q, run, fails, seeder: new SeedCountryGeography({ repository, unitOfWork: uow, clock: { now: () => new Date() } }), service: new AdministrativeGeographyService({ repository: inFixture }) });
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}
afterAll(async () => {
  await sequelize.close();
});

const TEST_SEED: CountrySeedModule = {
  iso2: 'QZ',
  country: { iso3: 'QZT', phoneCode: null, defaultLocale: 'en', currencyCode: null, translations: [{ locale: 'en', name: 'Quizland' }] },
  scheme: { code: 'default', name: 'Quizland default', version: 'v1' },
  divisionTypes: [
    { code: 'region', level: 1, isTerminal: false, translations: [{ locale: 'en', name: 'Region', pluralName: 'Regions' }] },
    { code: 'town', level: 2, isTerminal: true, translations: [{ locale: 'en', name: 'Town' }] },
  ],
  rules: [{ parent: 'region', child: 'town' }],
  units: [{ name: 'R1', type: 'region', children: [{ name: 'T1', type: 'town' }] }],
};

describe('administrative geography schema', () => {
  it('has the tables, the generated keys and the nullable school column with its RESTRICT foreign key', async () => {
    await withFixture(async ({ q }) => {
      const tables = (await q<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'administrative\\_%'`)).map((r) => r.t).sort();
      expect(tables).toEqual([
        'administrative_countries', 'administrative_country_translations', 'administrative_division_type_rules', 'administrative_division_type_translations',
        'administrative_division_types', 'administrative_schemes', 'administrative_unit_identifiers', 'administrative_unit_translations', 'administrative_units',
      ]);
      const col = await q<{ is_nullable: string }>(`SELECT is_nullable FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'schools' AND column_name = 'administrative_unit_id'`);
      expect(col[0]?.is_nullable).toBe('YES');
      const fk = await q<{ delete_rule: string }>(`SELECT delete_rule FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND constraint_name = 'fk_schools_administrative_unit'`);
      expect(fk[0]?.delete_rule).toBe('RESTRICT');
    });
  });
});

describe('constraints', () => {
  const now = 'UTC_TIMESTAMP(3)';
  const country = (id: string, iso2: string, iso3: string) =>
    `INSERT INTO administrative_countries (id, iso2, iso3, default_locale, is_active, created_at, updated_at) VALUES ('${id}', '${iso2}', '${iso3}', 'en', 1, ${now}, ${now})`;
  const scheme = (id: string, countryId: string, code: string, isDefault: number) =>
    `INSERT INTO administrative_schemes (id, country_id, code, name, version, is_default, is_active, created_at, updated_at) VALUES ('${id}', '${countryId}', '${code}', 'n', 'v1', ${isDefault}, 1, ${now}, ${now})`;

  it('unique iso2/iso3, format checks, and at most ONE default scheme per country', async () => {
    await withFixture(async ({ run, fails }) => {
      const [a, b, s1, s2, s3] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await run(country(a, 'QA', 'QAA'));
      await fails(country(b, 'QA', 'QBB'));
      await fails(country(b, 'QB', 'QAA'));
      await fails(country(b, 'qb', 'QBB'));
      await run(scheme(s1, a, 'default', 1));
      await fails(scheme(s2, a, 'other', 1)); // a second default
      await run(scheme(s3, a, 'other', 0));
    });
  });

  it('rejects a parent from another scheme/country, a unit whose type is of another scheme, a self parent, duplicate sibling names; RESTRICT blocks deletes', async () => {
    await withFixture(async ({ run, fails, seeder, q }) => {
      await seeder.run(TEST_SEED);
      const other: CountrySeedModule = { ...TEST_SEED, iso2: 'QY', country: { ...TEST_SEED.country, iso3: 'QYT' } };
      await seeder.run(other);
      const [region] = await q<{ id: string; scheme_id: string; country_id: string }>(
        `SELECT u.id, u.scheme_id, u.country_id FROM administrative_units u JOIN administrative_countries c ON c.id = u.country_id WHERE c.iso2 = 'QZ' AND u.name = 'R1'`,
      );
      const [town] = await q<{ id: string }>(`SELECT t.id FROM administrative_division_types t JOIN administrative_schemes s ON s.id = t.scheme_id JOIN administrative_countries c ON c.id = s.country_id WHERE c.iso2 = 'QZ' AND t.code = 'town'`);
      const [otherTown] = await q<{ id: string }>(`SELECT t.id FROM administrative_division_types t JOIN administrative_schemes s ON s.id = t.scheme_id JOIN administrative_countries c ON c.id = s.country_id WHERE c.iso2 = 'QY' AND t.code = 'town'`);
      const [otherScheme] = await q<{ id: string; country_id: string }>(`SELECT s.id, s.country_id FROM administrative_schemes s JOIN administrative_countries c ON c.id = s.country_id WHERE c.iso2 = 'QY'`);
      const insert = (id: string, schemeId: string, countryId: string, typeId: string, parentId: string | null, name: string) =>
        `INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, name, status, created_at, updated_at)
         VALUES ('${id}', '${countryId}', '${schemeId}', '${typeId}', ${parentId ? `'${parentId}'` : 'NULL'}, '${name}', 'ACTIVE', ${now}, ${now})`;
      // parent in another scheme
      await fails(insert(randomUUID(), otherScheme!.id, otherScheme!.country_id, otherTown!.id, region!.id, 'X'));
      // type of another scheme
      await fails(insert(randomUUID(), region!.scheme_id, region!.country_id, otherTown!.id, region!.id, 'X'));
      // scheme/country mismatch
      await fails(insert(randomUUID(), region!.scheme_id, otherScheme!.country_id, town!.id, region!.id, 'X'));
      // self parent
      const self = randomUUID();
      await fails(insert(self, region!.scheme_id, region!.country_id, town!.id, self, 'S'));
      // duplicate sibling name (same parent, same type)
      await fails(insert(randomUUID(), region!.scheme_id, region!.country_id, town!.id, region!.id, 'T1'));
      // RESTRICT
      await fails(`DELETE FROM administrative_units WHERE id = '${region!.id}'`);
      await fails(`DELETE FROM administrative_division_types WHERE id = '${town!.id}'`);
      await run(`SELECT 1`);
    });
  });

  it('schools.administrative_unit_id is indexed (the FK itself is checked in the schema test)', async () => {
    await withFixture(async ({ q }) => {
      const [{ n }] = await q<{ n: number }>(`SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name = 'ix_schools_administrative_unit'`);
      expect(Number(n)).toBeGreaterThan(0);
    });
  });
});

describe('seeding and queries on MariaDB', () => {
  it('seeds a country idempotently and serves structure, roots, children and details from the database', async () => {
    await withFixture(async ({ seeder, service }) => {
      const first = await seeder.run(TEST_SEED);
      expect(first).toMatchObject({ countryCreated: true, unitsCreated: 2 });
      expect(await seeder.run(TEST_SEED)).toMatchObject({ countryCreated: false, unitsCreated: 0, unitsAlreadyPresent: 2 });
      const qz = (await service.listCountries({ locale: 'en', search: 'Quizland' })).items[0]!;
      const structure = await service.getAdministrativeStructure(qz.id, 'en');
      expect(structure.divisionTypes.map((t) => t.name).sort()).toEqual(['Region', 'Town']);
      const roots = await service.listRootUnits(qz.id, { locale: 'en' });
      expect(roots.items.map((u) => u.name)).toEqual(['R1']);
      const kids = await service.listChildren(roots.items[0]!.id, { locale: 'en' });
      expect(kids.items.map((u) => u.name)).toEqual(['T1']);
      expect((await service.getUnit(kids.items[0]!.id, 'en')).path.map((p) => p.name)).toEqual(['R1']);
      expect(await codeOf(service.getUnit(randomUUID(), 'en'))).toBe('ADMINISTRATIVE_UNIT_NOT_FOUND');
    });
  });

  it('seeds Egypt (27 governorates, Arabic and English names) without touching the Address tables', async () => {
    await withFixture(async ({ seeder, q }) => {
      const before = await q<{ c: number }>(`SELECT (SELECT COUNT(*) FROM countries) + (SELECT COUNT(*) FROM governorates) + (SELECT COUNT(*) FROM centers) + (SELECT COUNT(*) FROM villages) AS c`);
      await seeder.run(EGYPT_SEED);
      const [{ n }] = await q<{ n: number }>(`SELECT COUNT(*) AS n FROM administrative_units u JOIN administrative_countries c ON c.id = u.country_id WHERE c.iso2 = 'EG' AND u.parent_id IS NULL`);
      expect(Number(n)).toBe(27);
      // Minya: nine markaz + New Minya City directly under the governorate, nothing below them, no localities.
      const minya = await q<{ name: string; code: string }>(
        `SELECT u.name, t.code FROM administrative_units u JOIN administrative_division_types t ON t.id = u.division_type_id
         JOIN administrative_units p ON p.id = u.parent_id JOIN administrative_countries c ON c.id = u.country_id
         WHERE c.iso2 = 'EG' AND p.name = 'المنيا' AND p.parent_id IS NULL ORDER BY u.name`,
      );
      expect(minya).toHaveLength(10);
      expect(minya.filter((r) => r.code === 'markaz')).toHaveLength(9);
      expect(minya.filter((r) => r.code === 'city').map((r) => r.name)).toEqual(['المنيا الجديدة']);
      const [{ below }] = await q<{ below: number }>(`SELECT COUNT(*) AS below FROM administrative_units u JOIN administrative_units p ON p.id = u.parent_id WHERE p.parent_id IS NOT NULL AND p.country_id = u.country_id AND p.name IN ('سمالوط','المنيا الجديدة')`);
      expect(Number(below)).toBe(0);
      const [{ villages }] = await q<{ villages: number }>(`SELECT COUNT(*) AS villages FROM administrative_division_types t JOIN administrative_schemes s ON s.id = t.scheme_id JOIN administrative_countries c ON c.id = s.country_id WHERE c.iso2 = 'EG' AND t.code = 'village'`);
      expect(Number(villages)).toBe(0);
      const after = await q<{ c: number }>(`SELECT (SELECT COUNT(*) FROM countries) + (SELECT COUNT(*) FROM governorates) + (SELECT COUNT(*) FROM centers) + (SELECT COUNT(*) FROM villages) AS c`);
      expect(Number(after[0]!.c)).toBe(Number(before[0]!.c));
    });
  });

  it('the subtree CTE returns the unit and all its descendants (and nothing else)', async () => {
    await withFixture(async ({ seeder, q }) => {
      await seeder.run(TEST_SEED);
      const [{ id }] = await q<{ id: string }>(`SELECT u.id FROM administrative_units u WHERE u.name = 'R1' AND u.parent_id IS NULL AND u.country_id = (SELECT id FROM administrative_countries WHERE iso2 = 'QZ')`);
      const rows = await q<{ name: string }>(`${administrativeSubtreeCte('root')} SELECT u.name FROM administrative_units u JOIN admin_subtree s ON s.id = u.id ORDER BY u.name`, { root: id });
      expect(rows.map((r) => r.name)).toEqual(['R1', 'T1']);
    });
  });
});

/**
 * The two generated keys that enforce "one default scheme per country" and "unique unit names per parent / scheme root".
 * MariaDB (>= 10.5) rejects generated-column expressions that read a CHAR(n) column through IF / COALESCE / IS NULL, so the keys are
 * built from the numeric is_default and a comparison of parent_id with a constant (see the migration header). These tests pin the
 * exact integrity guarantees on the real engine.
 */
describe('generated keys: one default scheme per country, unique unit names per parent or root', () => {
  const now = 'UTC_TIMESTAMP(3)';
  const country = (id: string, iso2: string, iso3: string) =>
    `INSERT INTO administrative_countries (id, iso2, iso3, default_locale, is_active, created_at, updated_at) VALUES ('${id}', '${iso2}', '${iso3}', 'en', 1, ${now}, ${now})`;
  const scheme = (id: string, countryId: string, code: string, isDefault: number) =>
    `INSERT INTO administrative_schemes (id, country_id, code, name, version, is_default, is_active, created_at, updated_at) VALUES ('${id}', '${countryId}', '${code}', 'n', 'v1', ${isDefault}, 1, ${now}, ${now})`;
  const type = (id: string, schemeId: string, code: string, level: number) =>
    `INSERT INTO administrative_division_types (id, scheme_id, code, level, is_terminal, is_active, created_at, updated_at) VALUES ('${id}', '${schemeId}', '${code}', ${level}, 0, 1, ${now}, ${now})`;
  const unit = (id: string, schemeId: string, countryId: string, typeId: string, parentId: string | null, name: string) =>
    `INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, name, status, created_at, updated_at)
     VALUES ('${id}', '${countryId}', '${schemeId}', '${typeId}', ${parentId ? `'${parentId}'` : 'NULL'}, '${name}', 'ACTIVE', ${now}, ${now})`;

  it('schemes: several non-default schemes and ONE default are allowed; a second default is rejected by the database; other countries are independent', async () => {
    await withFixture(async ({ run, fails, q }) => {
      const [a, b] = [randomUUID(), randomUUID()];
      await run(country(a, 'QA', 'QAA'));
      await run(country(b, 'QB', 'QBB'));
      await run(scheme(randomUUID(), a, 'n1', 0));
      await run(scheme(randomUUID(), a, 'n2', 0));
      await run(scheme(randomUUID(), a, 'n3', 0)); // many non-default schemes for one country
      const defaultA = randomUUID();
      await run(scheme(defaultA, a, 'def', 1)); // one default
      await fails(scheme(randomUUID(), a, 'def2', 1)); // a second default for the same country
      await run(scheme(randomUUID(), a, 'n4', 0)); // non-default after the default is still fine
      await run(scheme(randomUUID(), b, 'def', 1)); // a default for ANOTHER country
      await fails(`UPDATE administrative_schemes SET is_default = 1 WHERE country_id = '${a}' AND code = 'n1'`); // promoting a second one
      await run(`UPDATE administrative_schemes SET is_default = 0 WHERE id = '${defaultA}'`); // switching the default: demote ...
      await run(`UPDATE administrative_schemes SET is_default = 1 WHERE country_id = '${a}' AND code = 'n1'`); // ... then promote
      const flags = await q<{ code: string; default_flag: number | null }>(`SELECT code, default_flag FROM administrative_schemes WHERE country_id = '${a}' ORDER BY code`);
      expect(flags.find((r) => r.code === 'n1')?.default_flag).toBe(1);
      expect(flags.find((r) => r.code === 'n2')?.default_flag).toBeNull();
      expect(flags.filter((r) => r.default_flag === 1)).toHaveLength(1);
    });
  });

  it('units: roots and children are unique per (parent or scheme root, type, name); the same name under different parents is allowed', async () => {
    await withFixture(async ({ run, fails, q }) => {
      const [c1, s1, c2, s2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const [region, town, otherRegion] = [randomUUID(), randomUUID(), randomUUID()];
      await run(country(c1, 'QA', 'QAA'));
      await run(scheme(s1, c1, 'def', 1));
      await run(type(region, s1, 'region', 1));
      await run(type(town, s1, 'town', 2));
      await run(country(c2, 'QB', 'QBB'));
      await run(scheme(s2, c2, 'def', 1));
      await run(type(otherRegion, s2, 'region', 1));
      // several roots (different names) are allowed
      const [p1, p2] = [randomUUID(), randomUUID()];
      await run(unit(p1, s1, c1, region, null, 'P1'));
      await run(unit(p2, s1, c1, region, null, 'P2'));
      await run(unit(randomUUID(), s1, c1, region, null, 'P3'));
      // a duplicate root (same scheme, same type, same name) is rejected, even though parent_id is NULL
      await fails(unit(randomUUID(), s1, c1, region, null, 'P1'));
      // the same root name in another scheme/country is a different root space
      await run(unit(randomUUID(), s2, c2, otherRegion, null, 'P1'));
      // the same child name under DIFFERENT parents is allowed; under the SAME parent and type it is rejected
      await run(unit(randomUUID(), s1, c1, town, p1, 'Same'));
      await run(unit(randomUUID(), s1, c1, town, p2, 'Same'));
      await fails(unit(randomUUID(), s1, c1, town, p1, 'Same'));
      // a child may carry the name of a root of the same scheme (different key space, as before)
      await run(unit(randomUUID(), s1, c1, town, p2, 'P1'));
      // the key flag: 1 for a root, NULL for a child
      const rows = await q<{ name: string; parent_id: string | null; root_flag: number | null }>(`SELECT name, parent_id, root_flag FROM administrative_units WHERE scheme_id = '${s1}'`);
      expect(rows.filter((r) => r.parent_id === null).every((r) => r.root_flag === 1)).toBe(true);
      expect(rows.filter((r) => r.parent_id !== null).every((r) => r.root_flag === null)).toBe(true);
    });
  });

  it('indexes, generated columns and constraints exist exactly as designed (no CHAR generated column left)', async () => {
    await withFixture(async ({ q }) => {
      const generated = await q<{ table_name: string; column_name: string; extra: string }>(
        `SELECT table_name, column_name, extra FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name LIKE 'administrative\\_%' AND extra LIKE '%GENERATED%' ORDER BY table_name, column_name`,
      );
      expect(generated.map((g) => `${g.table_name}.${g.column_name}`)).toEqual(['administrative_schemes.default_flag', 'administrative_units.root_flag']);
      const keyColumns = async (table: string, key: string) =>
        (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = '${table}' AND index_name = '${key}' AND non_unique = 0 ORDER BY seq_in_index`)).map((r) => r.c);
      expect(await keyColumns('administrative_schemes', 'uq_admin_schemes_one_default')).toEqual(['country_id', 'default_flag']);
      expect(await keyColumns('administrative_units', 'uq_admin_units_root_name')).toEqual(['scheme_id', 'division_type_id', 'name', 'root_flag']);
      expect(await keyColumns('administrative_units', 'uq_admin_units_child_name')).toEqual(['parent_id', 'division_type_id', 'name']);
      const fks = await q<{ n: string; rule: string }>(
        `SELECT constraint_name AS n, delete_rule AS rule FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND constraint_name IN ('fk_admin_units_scheme', 'fk_admin_units_type', 'fk_admin_units_parent', 'fk_admin_schemes_country', 'fk_admin_rules_parent', 'fk_admin_rules_child') ORDER BY constraint_name`,
      );
      expect(fks).toHaveLength(6);
      expect(fks.every((f) => f.rule === 'RESTRICT')).toBe(true);
      const checks = await q<{ n: string }>(`SELECT constraint_name AS n FROM information_schema.check_constraints WHERE constraint_schema = DATABASE() AND constraint_name LIKE 'ck\\_admin\\_%'`);
      expect(checks.length).toBeGreaterThanOrEqual(12);
    });
  });
});
