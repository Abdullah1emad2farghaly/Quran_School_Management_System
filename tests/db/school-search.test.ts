/**
 * Real-database checks of the `search` of `GET /api/v1/schools` (0.71.1): `SchoolService.listSchools` over the REAL `SequelizeSchoolRepository`
 * (`(name LIKE :search OR code LIKE :search)` with LIKE escaping, applied after the visibility rules, before counting and paging), for an Organization
 * Manager of TWO organizations acting in ONE of them (the session's active entity). NOT part of `npm test`.
 * Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Safe on any database: every test runs in ONE outer transaction that is ALWAYS rolled back (geography, organizations, users, roles and schools
 * are all created inside it; nothing is deleted), so existing data is never changed. Conventions follow tests/db/schools.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import type { TransactionContext } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { OutboxService, SequelizeOutboxStore } from '../../src/modules/06-domain-events-outbox/public';
import { BcryptPasswordHasher, IdentityService, SequelizeUserRepository } from '../../src/modules/08-identity-core/public';
import { PermissionRegistry, RoleService, SequelizeRoleAssignmentRepository } from '../../src/modules/09-roles-permissions/public';
import { OrganizationService, SequelizeOrganizationAdminRepository, SequelizeOrganizationRepository } from '../../src/modules/13-organization-core/public';
import { AdministrativeGeographyService, SequelizeAdministrativeGeographyRepository } from '../../src/modules/41-administrative-geography/public';
import { createAdministrativeUnitFixture } from '../helpers/db-administrative-unit';
import { SchoolService, SequelizeSchoolCodeSequence, SequelizeSchoolManagerRepository, SequelizeSchoolRepository } from '../../src/modules/16-schools/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const outbox = new OutboxService(new SequelizeOutboxStore(sequelize));
const identity = new IdentityService({ repository: new SequelizeUserRepository(sequelize), hasher: new BcryptPasswordHasher(4), unitOfWork: uow, outbox });
const roles = new RoleService({ repository: new SequelizeRoleAssignmentRepository(sequelize), identity, permissions: new PermissionRegistry(), unitOfWork: uow, outbox });
const organizations = new OrganizationService({ repository: new SequelizeOrganizationRepository(sequelize), admins: new SequelizeOrganizationAdminRepository(sequelize), unitOfWork: uow, outbox });
const administrativeUnits = new AdministrativeGeographyService({ repository: new SequelizeAdministrativeGeographyRepository(sequelize) });
const service = new SchoolService({
  repository: new SequelizeSchoolRepository(sequelize),
  managers: new SequelizeSchoolManagerRepository(sequelize),
  codes: new SequelizeSchoolCodeSequence(sequelize),
  unitOfWork: uow,
  outbox,
  organizations,
  administrativeUnits,
  identity,
  roles,
  generateApplicantPassword: () => 'Qx7mK2pL9vTn',
});

class Rollback extends Error {}
afterAll(async () => {
  await sequelize.close();
});

interface Fixture {
  tx: TransactionContext;
  /** Organization A (the active entity) and B (also administered by the same manager, never active here). */
  orgA: string;
  orgB: string;
  /** Two root units of the same country: `unit` and `unit2`. */
  unit: string;
  unit2: string;
  manager: string;
  stamp: string;
  /** Inserts an ACTIVE school (real row) and returns its id and code. */
  school: (organizationId: string, name: string, unitId: string) => Promise<{ id: string; code: string }>;
}

async function withFixture(work: (f: Fixture) => Promise<void>): Promise<void> {
  try {
    await uow.run(async (tx) => {
      const transaction = sequelizeTransactionOf(tx) ?? null;
      const run = async (sql: string, replacements: Record<string, unknown> = {}) => {
        await sequelize.query(sql, { replacements, transaction, type: QueryTypes.RAW });
      };
      const stamp = String(Math.floor(Math.random() * 90000) + 10000);
      const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
      const a = `S${letter()}`;
      const geo = await createAdministrativeUnitFixture(run, { iso2: a, iso3: `${a}${letter()}`, unitName: `وحدة بحث ${stamp}` });
      const unit2 = randomUUID();
      await run(
        `INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, name, status, created_at, updated_at)
         VALUES (:id, :country, :scheme, :type, NULL, :name, 'ACTIVE', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        { id: unit2, country: geo.countryId, scheme: geo.schemeId, type: geo.typeId, name: `وحدة بحث ثانية ${stamp}` },
      );
      const orgA = (await organizations.createOrganization({ name: `School search organization A ${stamp}`, countryId: geo.countryId, administrativeUnitId: geo.unitId }, tx)).id;
      const orgB = (await organizations.createOrganization({ name: `School search organization B ${stamp}`, countryId: geo.countryId, administrativeUnitId: geo.unitId }, tx)).id;

      const user = await identity.createUser({ phone: `+2010996${String(Math.floor(Math.random() * 99999)).padStart(5, '0')}`, password: 'secret1' }, tx);
      await roles.assignRole({ userId: user.id, roleCode: 'ORGANIZATION_MANAGER', assignedBy: null }, tx);
      await organizations.assignOrganizationAdmin({ organizationId: orgA, userId: user.id, assignedBy: null }, tx);
      await organizations.assignOrganizationAdmin({ organizationId: orgB, userId: user.id, assignedBy: null }, tx);

      let n = 0;
      const base = 700000 + Math.floor(Math.random() * 200000);
      const school: Fixture['school'] = async (organizationId, name, unitId) => {
        const id = randomUUID();
        const code = `SC-${String(base + ++n * 37).padStart(6, '0')}`;
        await run(
          `INSERT INTO schools (id, code, name, status, organization_id, country_id, administrative_unit_id, latitude, longitude, gps_accuracy_m, created_by, decided_by, decided_at, holds_name, version, created_at, updated_at)
           VALUES (:id, :code, :name, 'ACTIVE', :org, :country, :unit, 30, 31, 10, :creator, :creator, UTC_TIMESTAMP(3), 1, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, code, name, org: organizationId, country: geo.countryId, unit: unitId, creator: user.id },
        );
        return { id, code };
      };
      await work({ tx, orgA, orgB, unit: geo.unitId, unit2, manager: user.id, stamp, school });
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/** The list exactly as `GET /api/v1/schools` asks for it: the session's role and ACTIVE entity, then the client's search / filters / page. */
const list = (f: Fixture, over: { search?: string; administrativeUnit?: { id: string; includeDescendants: boolean }; page?: number; pageSize?: number; activeEntityId?: string | null } = {}) =>
  service.listSchools(
    {
      actorId: f.manager,
      actor: { role: 'ORGANIZATION_MANAGER', activeEntityId: over.activeEntityId === undefined ? f.orgA : over.activeEntityId },
      ...(over.search !== undefined ? { search: over.search } : {}),
      ...(over.administrativeUnit ? { administrativeUnit: over.administrativeUnit } : {}),
      sort: 'name',
      direction: 'asc',
      page: { page: over.page ?? 1, pageSize: over.pageSize ?? 20 },
    },
    f.tx,
  );

/** A: three «النور» schools (two in `unit`, one in `unit2`) and one «الهدى»; B: two «النور» schools that would match every search below. */
async function seed(f: Fixture) {
  const a1 = await f.school(f.orgA, `مدرسة النور ${f.stamp} أ`, f.unit);
  const a2 = await f.school(f.orgA, `مدرسة النور ${f.stamp} ب`, f.unit);
  const a3 = await f.school(f.orgA, `مدرسة النور ${f.stamp} ج`, f.unit2);
  const a4 = await f.school(f.orgA, `مدرسة الهدى ${f.stamp}`, f.unit);
  const b1 = await f.school(f.orgB, `مدرسة النور ${f.stamp} الأخرى`, f.unit);
  const b2 = await f.school(f.orgB, `مدرسة النور ${f.stamp} الثانية`, f.unit2);
  return { a1, a2, a3, a4, b1, b2, aIds: [a1.id, a2.id, a3.id, a4.id], bIds: [b1.id, b2.id] };
}
const ids = (page: { items: ReadonlyArray<{ id: string }> }) => page.items.map((s) => s.id);

describe('GET /api/v1/schools search (real MariaDB, SequelizeSchoolRepository)', () => {
  it('a partial NAME matches inside the active organization only, with the right total', async () => {
    await withFixture(async (f) => {
      const s = await seed(f);
      const page = await list(f, { search: `النور ${f.stamp}` });
      expect(ids(page).sort()).toEqual([s.a1.id, s.a2.id, s.a3.id].sort());
      expect(page.total).toBe(3);
      expect(page.items.every((school) => school.organizationId === f.orgA)).toBe(true);
      // a fragment in the middle of the name
      expect(ids(await list(f, { search: `الهدى ${f.stamp}` }))).toEqual([s.a4.id]);
      // no match at all
      expect((await list(f, { search: `لا توجد ${f.stamp}` })).total).toBe(0);
    });
  });

  it('a partial CODE matches the school with that code (and never B\'s school, even when B\'s code matches the prefix)', async () => {
    await withFixture(async (f) => {
      const s = await seed(f);
      const digits = s.a2.code.slice(3); // the code without «SC-»
      const byCode = await list(f, { search: digits }); // a partial code (the digits without the «SC-» prefix)
      expect(ids(byCode)).toEqual([s.a2.id]);
      expect(byCode.total).toBe(1);
      // B's exact code: B is not the active organization, so nothing
      expect((await list(f, { search: s.b1.code })).total).toBe(0);
      // «SC-» matches every code: only A's four schools are counted
      const all = await list(f, { search: 'SC-' });
      expect(ids(all).sort()).toEqual([...s.aIds].sort());
      expect(all.total).toBe(4);
    });
  });

  it('search combined with the administrative-unit filter', async () => {
    await withFixture(async (f) => {
      const s = await seed(f);
      const inUnit = await list(f, { search: `النور ${f.stamp}`, administrativeUnit: { id: f.unit, includeDescendants: false } });
      expect(ids(inUnit).sort()).toEqual([s.a1.id, s.a2.id].sort());
      expect(inUnit.total).toBe(2);
      const inUnit2 = await list(f, { search: `النور ${f.stamp}`, administrativeUnit: { id: f.unit2, includeDescendants: true } });
      expect(ids(inUnit2)).toEqual([s.a3.id]); // B's «النور» school in unit2 stays out
      expect(inUnit2.total).toBe(1);
      expect((await list(f, { search: `الهدى ${f.stamp}`, administrativeUnit: { id: f.unit2, includeDescendants: false } })).total).toBe(0);
    });
  });

  it('search combined with pagination: total counts every match, each page holds its own slice, nothing repeats', async () => {
    await withFixture(async (f) => {
      const s = await seed(f);
      const first = await list(f, { search: `النور ${f.stamp}`, page: 1, pageSize: 2 });
      const second = await list(f, { search: `النور ${f.stamp}`, page: 2, pageSize: 2 });
      const beyond = await list(f, { search: `النور ${f.stamp}`, page: 3, pageSize: 2 });
      expect([first.total, second.total, beyond.total]).toEqual([3, 3, 3]);
      expect(first.items).toHaveLength(2);
      expect(second.items).toHaveLength(1);
      expect(beyond.items).toHaveLength(0);
      expect([...ids(first), ...ids(second)].sort()).toEqual([s.a1.id, s.a2.id, s.a3.id].sort());
      expect(new Set([...ids(first), ...ids(second)]).size).toBe(3);
      // sorted by name across pages
      const names = [...first.items, ...second.items].map((school) => school.name);
      expect(names).toEqual([...names].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    });
  });

  it('strict active-organization isolation: B\'s matching schools never appear, switching to B shows only B, and no or a foreign entity shows nothing', async () => {
    await withFixture(async (f) => {
      const s = await seed(f);
      for (const search of [`النور ${f.stamp}`, 'مدرسة', 'SC-', s.b1.code, s.b2.code.slice(4), `${f.stamp} الأخرى`]) {
        const page = await list(f, { search });
        for (const id of s.bIds) expect(ids(page), search).not.toContain(id);
        expect(page.items.every((school) => school.organizationId === f.orgA), search).toBe(true);
      }
      const inB = await list(f, { search: `النور ${f.stamp}`, activeEntityId: f.orgB });
      expect(ids(inB).sort()).toEqual([...s.bIds].sort());
      expect(inB.total).toBe(2);
      for (const id of s.aIds) expect(ids(inB)).not.toContain(id);
      // no active entity, or one the manager does not administer: nothing (never the union of A and B)
      expect((await list(f, { search: `النور ${f.stamp}`, activeEntityId: null })).total).toBe(0);
      expect((await list(f, { search: `النور ${f.stamp}`, activeEntityId: randomUUID() })).total).toBe(0);
    });
  });

  it('LIKE wildcards in the search are literal (escaped): «%» and «_» do not match everything', async () => {
    await withFixture(async (f) => {
      await seed(f);
      expect((await list(f, { search: '%' })).total).toBe(0);
      expect((await list(f, { search: '_' })).total).toBe(0);
      expect((await list(f, { search: `النور%${f.stamp}` })).total).toBe(0);
    });
  });
});
