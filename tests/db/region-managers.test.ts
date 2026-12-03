/**
 * Real-database checks for Region Manager assignments (Module 16) and the Role + Entity migration `20261127100000-region-manager-model`.
 * NOT part of `npm test`. Prerequisite: `npm run db:migrate` on a MariaDB/MySQL test database. Run: npm run test:db
 *
 * PART A (constraints) runs inside ONE outer transaction that is ALWAYS rolled back.
 * PART B (concurrency) MUST commit its fixtures, because the whole point is two real connections racing on the same rows; it creates its own
 * organizations, units and users (names and phones prefixed with RMTEST / +2010995) and deletes everything it created in `afterAll`.
 *
 * What part B proves (the lock-row design is NOT claimed safe until this file has passed on MariaDB):
 *   - two concurrent, OVERLAPPING assignments of one user in one organization (parent vs child, child vs parent, the exact same unit): exactly one succeeds,
 *     the other fails with REGION_ASSIGNMENT_OVERLAP, over many rounds;
 *   - two concurrent NON-overlapping assignments (siblings) both succeed, and geographically overlapping ones in DIFFERENT organizations both succeed.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import { AppError, SystemClock, type UnitOfWork } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { OutboxService, SequelizeOutboxStore } from '../../src/modules/06-domain-events-outbox/public';
import { BcryptPasswordHasher, IdentityService, SequelizeUserRepository } from '../../src/modules/08-identity-core/public';
import { PermissionRegistry, RoleService, SequelizeRoleAssignmentRepository } from '../../src/modules/09-roles-permissions/public';
import { OrganizationService, SequelizeOrganizationAdminRepository, SequelizeOrganizationRepository } from '../../src/modules/13-organization-core/public';
import { RegionManagerService, SequelizeRegionManagerRepository, SequelizeSchoolRepository } from '../../src/modules/16-schools/public';
import { AdministrativeGeographyService, SequelizeAdministrativeGeographyRepository, administrativeSubtreeCte } from '../../src/modules/41-administrative-geography/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const outbox = new OutboxService(new SequelizeOutboxStore(sequelize));
const identity = new IdentityService({ repository: new SequelizeUserRepository(sequelize), hasher: new BcryptPasswordHasher(4), unitOfWork: uow, outbox });
const roles = new RoleService({ repository: new SequelizeRoleAssignmentRepository(sequelize), identity, permissions: new PermissionRegistry(), unitOfWork: uow, outbox });
const organizations = new OrganizationService({
  repository: new SequelizeOrganizationRepository(sequelize),
  admins: new SequelizeOrganizationAdminRepository(sequelize),
  unitOfWork: uow,
  outbox,
  clock: new SystemClock(),
});
const hierarchy = new AdministrativeGeographyService({ repository: new SequelizeAdministrativeGeographyRepository(sequelize) });
const regions = new RegionManagerService({
  repository: new SequelizeRegionManagerRepository(sequelize),
  schools: new SequelizeSchoolRepository(sequelize, administrativeSubtreeCte),
  unitOfWork: uow,
  outbox,
  organizations,
  identity,
  roles,
  hierarchy,
  clock: new SystemClock(),
});

const codeOf = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e instanceof AppError ? e.code : `OTHER:${(e as Error).message}`));
const run = (sql: string, replacements: Record<string, unknown> = {}, transaction: unknown = null) => sequelize.query(sql, { replacements, transaction: transaction as never });
const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}, transaction: unknown = null) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction as never });
const NOW = 'UTC_TIMESTAMP(3)';

/** country > scheme > types (region level 1, area level 2: both NON-terminal, plus a terminal "village") > units P, C1, C2 (children of P), V (child of C1). */
async function insertGeography(exec: (sql: string, r?: Record<string, unknown>) => Promise<unknown>, tag: string) {
  const ids = { country: randomUUID(), scheme: randomUUID(), region: randomUUID(), area: randomUUID(), village: randomUUID(), p: randomUUID(), c1: randomUUID(), c2: randomUUID(), v: randomUUID() };
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const iso2 = `${letter()}${letter()}`;
  await exec(`INSERT INTO administrative_countries (id, iso2, iso3, default_locale, legacy_country_id, is_active, created_at, updated_at) VALUES (:id, :iso2, :iso3, 'en', NULL, 1, ${NOW}, ${NOW})`, { id: ids.country, iso2, iso3: `${iso2}${letter()}` });
  await exec(`INSERT INTO administrative_schemes (id, country_id, code, name, version, is_default, is_active, created_at, updated_at) VALUES (:id, :c, 'default', 'RMTEST', 'v1', 1, 1, ${NOW}, ${NOW})`, { id: ids.scheme, c: ids.country });
  for (const [id, code, level, terminal] of [[ids.region, 'region', 1, 0], [ids.area, 'area', 2, 0], [ids.village, 'village', 3, 1]] as const) {
    await exec(`INSERT INTO administrative_division_types (id, scheme_id, code, level, is_terminal, is_active, created_at, updated_at) VALUES (:id, :s, :code, :level, :t, 1, ${NOW}, ${NOW})`, { id, s: ids.scheme, code, level, t: terminal });
  }
  const unit = (id: string, type: string, parent: string | null, name: string) =>
    exec(`INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, name, status, created_at, updated_at) VALUES (:id, :c, :s, :t, :p, :n, 'ACTIVE', ${NOW}, ${NOW})`, { id, c: ids.country, s: ids.scheme, t: type, p: parent, n: `RMTEST ${tag} ${name}` });
  await unit(ids.p, ids.region, null, 'P');
  await unit(ids.c1, ids.area, ids.p, 'C1');
  await unit(ids.c2, ids.area, ids.p, 'C2');
  await unit(ids.v, ids.village, ids.c1, 'V');
  return ids;
}

describe('PART A: constraints of region_manager_assignments, the role CHECK and the session column (rolled-back transaction)', () => {
  async function withFixture(work: (f: { run: (sql: string, r?: Record<string, unknown>) => Promise<unknown>; q: <T extends object>(sql: string, r?: Record<string, unknown>) => Promise<T[]>; fails: (sql: string, r?: Record<string, unknown>) => Promise<void>; geo: Awaited<ReturnType<typeof insertGeography>>; user: string; org: string }) => Promise<void>) {
    class Rollback extends Error {}
    try {
      await uow.run(async (tx) => {
        const transaction = sequelizeTransactionOf(tx) ?? null;
        const exec = (sql: string, r: Record<string, unknown> = {}) => run(sql, r, transaction);
        const q = <T extends object>(sql: string, r: Record<string, unknown> = {}) => select<T>(sql, r, transaction);
        let sp = 0;
        const fails = async (sql: string, r: Record<string, unknown> = {}) => {
          const name = `rm_sp_${++sp}`;
          await exec(`SAVEPOINT ${name}`);
          await expect(exec(sql, r)).rejects.toThrow();
          await exec(`ROLLBACK TO SAVEPOINT ${name}`);
        };
        const geo = await insertGeography(exec, 'A');
        const user = (await identity.createUser({ phone: `+2010995${String(Math.floor(Math.random() * 90000) + 10000)}`, password: 'secret1' }, tx)).id;
        const org = randomUUID();
        await work({ run: exec, q, fails, geo, user, org });
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  }
  const insertAssignment = (f: { geo: { c1: string }; user: string; org: string }, over: { active?: number | null; revokedAt?: string | null; revokedBy?: string | null; unit?: string } = {}) => ({
    sql: `INSERT INTO region_manager_assignments (id, user_id, organization_id, administrative_unit_id, assigned_at, assigned_by, revoked_at, revoked_by, active, version, created_at, updated_at)
          VALUES (:id, :user, :org, :unit, ${NOW}, :by, ${over.revokedAt === undefined || over.revokedAt === null ? 'NULL' : NOW}, :revokedBy, ${over.active === undefined ? 1 : over.active === null ? 'NULL' : over.active}, 1, ${NOW}, ${NOW})`,
    r: { id: randomUUID(), user: f.user, org: f.org, unit: over.unit ?? f.geo.c1, by: f.user, revokedBy: over.revokedBy ?? null },
  });

  it('allows ONE active row per exact (user, organization, unit) and any number of revoked ones (history is never deleted)', async () => {
    await withFixture(async (f) => {
      const first = insertAssignment(f);
      await f.run(first.sql, first.r);
      const dup = insertAssignment(f);
      await f.fails(dup.sql, dup.r); // the unique index is the last guard against the exact duplicate
      const revoked = insertAssignment(f, { active: null, revokedAt: 'x', revokedBy: f.user });
      await f.run(revoked.sql, revoked.r);
      const again = insertAssignment(f, { active: null, revokedAt: 'x', revokedBy: f.user });
      await f.run(again.sql, again.r);
      const other = insertAssignment(f, { unit: f.geo.c2 });
      await f.run(other.sql, other.r);
    });
  });

  it('the state CHECK refuses inconsistent rows (active with a revocation, revoked without one)', async () => {
    await withFixture(async (f) => {
      const a = insertAssignment(f, { active: 1, revokedAt: 'x', revokedBy: f.user });
      await f.fails(a.sql, a.r);
      const b = insertAssignment(f, { active: null });
      await f.fails(b.sql, b.r);
    });
  });

  it('the unit is a real foreign key to administrative_units (RESTRICT): no unknown unit, and a referenced unit cannot be deleted', async () => {
    await withFixture(async (f) => {
      const bad = insertAssignment(f, { unit: randomUUID() });
      await f.fails(bad.sql, bad.r);
      const ok = insertAssignment(f);
      await f.run(ok.sql, ok.r);
      await f.fails('DELETE FROM administrative_units WHERE id = :id', { id: f.geo.c1 });
    });
  });

  it('the user_roles CHECK: REGION_MANAGER is accepted; the retired roles are accepted ONLY on revoked rows (history); STUDENT and unknown roles stay refused', async () => {
    await withFixture(async (f) => {
      const insertRole = (role: string, revoked: boolean) =>
        `INSERT INTO user_roles (id, user_id, role_code, assigned_at, revoked_at, revoked_by, active, version, created_at, updated_at) VALUES ('${randomUUID()}', '${f.user}', '${role}', ${NOW}, ${revoked ? NOW : 'NULL'}, NULL, ${revoked ? 'NULL' : '1'}, 1, ${NOW}, ${NOW})`;
      await f.run(insertRole('REGION_MANAGER', false));
      for (const retired of ['GOVERNORATE_MANAGER', 'CENTER_MANAGER', 'VILLAGE_MANAGER']) {
        await f.fails(insertRole(retired, false)); // no NEW legacy assignment can exist
        await f.run(insertRole(retired, true)); // the migrated history stays valid
      }
      await f.fails(insertRole('STUDENT', false));
      await f.fails(insertRole('SUPERVISOR', false));
    });
  });

  it('auth_sessions.active_entity_id exists, is nullable and has no foreign key (the entity is validated against live memberships on every request)', async () => {
    const [column] = await select<{ IS_NULLABLE: string; DATA_TYPE: string }>(
      "SELECT IS_NULLABLE, DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auth_sessions' AND COLUMN_NAME = 'active_entity_id'",
    );
    expect(column).toMatchObject({ IS_NULLABLE: 'YES', DATA_TYPE: 'char' });
    const fks = await select<{ CONSTRAINT_NAME: string }>("SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'auth_sessions' AND COLUMN_NAME = 'active_entity_id' AND REFERENCED_TABLE_NAME IS NOT NULL");
    expect(fks).toEqual([]);
  });

  it('the migration left NO active legacy role, and every unmappable legacy assignment is on record in legacy_role_migration_exceptions', async () => {
    const active = await select<{ total: number | string }>("SELECT COUNT(*) AS total FROM user_roles WHERE role_code IN ('GOVERNORATE_MANAGER','CENTER_MANAGER','VILLAGE_MANAGER') AND active = 1");
    expect(Number(active[0]?.total)).toBe(0);
    const unrecorded = await select<{ total: number | string }>(
      `SELECT COUNT(*) AS total FROM user_roles r
        WHERE r.role_code IN ('GOVERNORATE_MANAGER','CENTER_MANAGER','VILLAGE_MANAGER')
          AND NOT EXISTS (SELECT 1 FROM legacy_role_migration_exceptions e WHERE e.source_assignment_id = r.id)`,
    );
    expect(Number(unrecorded[0]?.total)).toBe(0); // nothing silently discarded
  });
});

describe('PART B: concurrent assignments (real MariaDB, committed fixtures, two real connections)', () => {
  const created = { users: [] as string[], orgs: [] as string[], countries: [] as string[] };
  let geo: Awaited<ReturnType<typeof insertGeography>>;
  let orgA = '';
  let orgB = '';
  let actor = '';
  let phone = Math.floor(Math.random() * 40000);

  const newUser = async () => {
    const user = await identity.createUser({ phone: `+2010995${String(++phone).padStart(5, '0')}`, password: 'secret1' });
    created.users.push(user.id);
    return user.id;
  };
  const assign = (organizationId: string, userId: string, administrativeUnitId: string) => regions.assign({ organizationId, userId, administrativeUnitId, actorId: actor });
  const race = (a: Promise<unknown>, b: Promise<unknown>) => Promise.all([codeOf(a), codeOf(b)]);

  beforeAll(async () => {
    geo = await insertGeography((sql, r) => run(sql, r), 'B');
    created.countries.push(geo.country);
    actor = await newUser();
    for (const name of ['RMTEST org A', 'RMTEST org B']) {
      const organization = await organizations.createOrganization({ name: `${name} ${Date.now()}`, countryId: geo.country, administrativeUnitId: geo.p });
      created.orgs.push(organization.id);
    }
    [orgA, orgB] = created.orgs as [string, string];
  });

  afterAll(async () => {
    const users = created.users.length > 0 ? created.users : ['none'];
    await run('DELETE FROM region_manager_assignments WHERE organization_id IN (:orgs)', { orgs: created.orgs.length > 0 ? created.orgs : ['none'] });
    await run('DELETE FROM region_manager_locks WHERE organization_id IN (:orgs)', { orgs: created.orgs.length > 0 ? created.orgs : ['none'] });
    await run('DELETE FROM user_roles WHERE user_id IN (:users)', { users });
    await run('DELETE FROM outbox_messages WHERE aggregate_id IN (:ids) OR aggregate_id IN (:users)', { ids: created.orgs.length > 0 ? created.orgs : ['none'], users });
    await run('DELETE FROM organizations WHERE id IN (:orgs)', { orgs: created.orgs.length > 0 ? created.orgs : ['none'] });
    await run('DELETE FROM users WHERE id IN (:users)', { users });
    // Leaf-first: the self-referencing FK (parent_id, scheme_id) is checked row by row, so one statement cannot delete a parent together with its children.
    for (let depth = 0; depth < 8; depth += 1) {
      await run('DELETE FROM administrative_units WHERE country_id IN (:c) AND id NOT IN (SELECT parent_id FROM (SELECT parent_id FROM administrative_units WHERE parent_id IS NOT NULL) AS referenced)', { c: created.countries });
    }
    await run('DELETE FROM administrative_division_types WHERE scheme_id IN (SELECT id FROM administrative_schemes WHERE country_id IN (:c))', { c: created.countries });
    await run('DELETE FROM administrative_schemes WHERE country_id IN (:c)', { c: created.countries });
    await run('DELETE FROM administrative_countries WHERE id IN (:c)', { c: created.countries });
    await sequelize.close();
  });

  const ROUNDS = 15;

  it(`parent vs child at the same time: exactly ONE succeeds, the other is REGION_ASSIGNMENT_OVERLAP (${ROUNDS} rounds, alternating who is "first")`, async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const user = await newUser();
      const [parentUnit, childUnit] = round % 2 === 0 ? [geo.p, geo.c1] : [geo.c1, geo.p];
      const outcome = await race(assign(orgA, user, parentUnit), assign(orgA, user, childUnit));
      expect([...outcome].sort(), `round ${round}: ${outcome.join(',')}`).toEqual(['OK', 'REGION_ASSIGNMENT_OVERLAP']);
      expect((await select<{ total: number | string }>('SELECT COUNT(*) AS total FROM region_manager_assignments WHERE user_id = :user AND organization_id = :org AND active = 1', { user, org: orgA }))[0]?.total).toBeDefined();
      expect(Number((await select<{ total: number | string }>('SELECT COUNT(*) AS total FROM region_manager_assignments WHERE user_id = :user AND organization_id = :org AND active = 1', { user, org: orgA }))[0]?.total)).toBe(1);
    }
  });

  it('three simultaneous attempts on the SAME unit: exactly one wins', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const user = await newUser();
      const outcome = await Promise.all([codeOf(assign(orgA, user, geo.c2)), codeOf(assign(orgA, user, geo.c2)), codeOf(assign(orgA, user, geo.c2))]);
      expect(outcome.filter((o) => o === 'OK')).toHaveLength(1);
      expect(outcome.filter((o) => o === 'REGION_ASSIGNMENT_OVERLAP')).toHaveLength(2);
    }
  });

  it('a unit and its VILLAGE-level descendant never get a second chance: the terminal unit is refused outright (no village-level management)', async () => {
    const user = await newUser();
    expect(await codeOf(assign(orgA, user, geo.v))).toBe('ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE');
  });

  it('siblings at the same time both succeed (the lock serializes, it does not over-reject)', async () => {
    for (let round = 0; round < 5; round += 1) {
      const user = await newUser();
      expect(await race(assign(orgA, user, geo.c1), assign(orgA, user, geo.c2))).toEqual(['OK', 'OK']);
    }
  });

  it('the same user, geographically overlapping, in DIFFERENT organizations at the same time: both succeed', async () => {
    for (let round = 0; round < 5; round += 1) {
      const user = await newUser();
      expect(await race(assign(orgA, user, geo.p), assign(orgB, user, geo.c1))).toEqual(['OK', 'OK']);
    }
  });

  it('revoked history does not block: revoke then assign the parent again succeeds, and both rows remain', async () => {
    const user = await newUser();
    const first = await assign(orgA, user, geo.c1);
    await regions.revoke({ organizationId: orgA, assignmentId: first.id, actorId: actor });
    await assign(orgA, user, geo.p);
    expect(Number((await select<{ total: number | string }>('SELECT COUNT(*) AS total FROM region_manager_assignments WHERE user_id = :user', { user }))[0]?.total)).toBe(2);
  });
});

export type _Unused = UnitOfWork; // keeps the shared-kernel type import explicit for readers of this file
