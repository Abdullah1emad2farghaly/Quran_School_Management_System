import type { TransactionContext, UnitOfWork } from '../../src/modules/00-shared-kernel/public';
import type { Logger } from '../../src/modules/05-logging-request-context/public';
import { PermissionRegistry } from '../../src/modules/09-roles-permissions/public';
import {
  AuthorizationPolicyRegistry,
  AuthorizationResolvers,
  AuthorizationService,
  createRequirePermission,
} from '../../src/modules/12-authorization-engine/public';
import {
  InMemoryOrganizationAdminRepository,
  InMemoryOrganizationRepository,
  OrganizationService,
  registerOrganizationAuthorization,
} from '../../src/modules/13-organization-core/public';
import { GeographyNode, GeographyService, InMemoryGeographyRepository } from '../../src/modules/14-geography/public';
import { UnifiedAddressService } from '../../src/modules/15-unified-address/public';
import {
  InMemorySchoolCodeSequence,
  InMemoryRegionManagerRepository,
  InMemorySchoolManagerRepository,
  RegionManagerService,
  SchoolManagementAccess,
  InMemorySchoolRepository,
  OrganizationRegistrationService,
  SchoolService,
  registerSchoolAuthorization,
} from '../../src/modules/16-schools/public';
import { AdministrativeGeographyService, InMemoryAdministrativeGeographyRepository, SeedCountryGeography, type CountrySeedModule } from '../../src/modules/41-administrative-geography/public';
import { createSessionHarness } from './session-harness';

const tx = {} as TransactionContext;

/** In-memory wiring of Modules 08-10 (real sessions and tokens), 12 (the real Authorization Engine with the Module 13 and 16 registrations) plus 13, 14, 15 and 16, for HTTP tests. */
/** A store whose state the harness unit of work saves and restores (for example the Module 17 repositories). */
export interface RollbackStore {
  snapshot(): unknown;
  restore(saved: never): void;
}

export async function createSchoolsApiHarness(options: { extraStores?: readonly RollbackStore[] } = {}) {
  const extraStores = options.extraStores ?? [];
  const h = createSessionHarness();
  const orgRepo = new InMemoryOrganizationRepository();
  const adminRepo = new InMemoryOrganizationAdminRepository();
  const schools = new InMemorySchoolRepository();
  const managers = new InMemorySchoolManagerRepository();
  const codes = new InMemorySchoolCodeSequence();
  /** Like a database transaction: a failed unit of work restores accounts, roles, organizations, schools and outbox messages. */
  const unitOfWork: UnitOfWork = {
    run: async (work) => {
      const saved = {
        u: [...h.users.rows], r: [...h.roleRepo.rows], g: [...orgRepo.rows], a: [...adminRepo.rows], s: schools.snapshot(), m: managers.snapshot(), c: codes.last, o: [...h.store.messages], x: extraStores.map((e) => e.snapshot()),
      };
      try {
        return await work(tx);
      } catch (error) {
        h.users.rows.clear();
        saved.u.forEach(([k, v]) => h.users.rows.set(k, v));
        h.roleRepo.rows.clear();
        saved.r.forEach(([k, v]) => h.roleRepo.rows.set(k, v));
        orgRepo.rows.clear();
        saved.g.forEach(([k, v]) => orgRepo.rows.set(k, v));
        adminRepo.rows.clear();
        saved.a.forEach(([k, v]) => adminRepo.rows.set(k, v));
        schools.restore(saved.s);
        managers.restore(saved.m);
        codes.last = saved.c;
        extraStores.forEach((e, i) => e.restore(saved.x[i] as never));
        h.store.messages.splice(0, h.store.messages.length, ...saved.o);
        throw error;
      }
    },
  };
  const organizations = new OrganizationService({
    repository: orgRepo,
    admins: adminRepo,
    unitOfWork,
    outbox: h.outbox,
    clock: h.clock,
  });

  const geoRepo = new InMemoryGeographyRepository();
  const geography = new GeographyService(geoRepo);
  let n = 0;
  const add = async (level: 'COUNTRY' | 'GOVERNORATE' | 'CENTER' | 'VILLAGE', name: string, parentId: string | null) => {
    const prefix = { COUNTRY: 'CNT', GOVERNORATE: 'GOV', CENTER: 'CTR', VILLAGE: 'VIL' }[level];
    const node = GeographyNode.create({ level, name, parentId, kind: level === 'CENTER' ? 'CENTER' : undefined, code: `${prefix}-${String(600000 + ++n)}`, clock: h.clock });
    await geoRepo.insert(node, tx);
    return node;
  };
  const country = await add('COUNTRY', 'مصر', null);
  const france = await add('COUNTRY', 'France', null);
  const gov = await add('GOVERNORATE', 'المنيا', country.id);
  const paris = await add('GOVERNORATE', 'Paris', france.id);
  const center = await add('CENTER', 'سمالوط', gov.id);

  schools.managedSchoolIds = (userId) => [...managers.rows.values()].filter((r) => r.userId === userId && r.revokedAt === null).map((r) => r.schoolId);
  let passwords = 0;
  const generateApplicantPassword = () => `Gen${String(++passwords).padStart(4, '0')}Pass9`;
  const unitRepo = new InMemoryAdministrativeGeographyRepository();
  const unitSeed = (iso2: string, iso3: string, legacyCountryName: string): CountrySeedModule => ({
    iso2,
    country: { iso3, phoneCode: null, defaultLocale: 'ar', currencyCode: null, translations: [{ locale: 'ar', name: legacyCountryName }, { locale: 'en', name: iso2 }], legacyCountryName },
    scheme: { code: 'default', name: 'default', version: 'v1' },
    divisionTypes: [
      { code: 'province', level: 1, isTerminal: false, translations: [{ locale: 'ar', name: 'محافظة' }, { locale: 'en', name: 'Province' }] },
      { code: 'district', level: 2, isTerminal: false, translations: [{ locale: 'ar', name: 'قرية' }, { locale: 'en', name: 'District' }] },
      { code: 'village', level: 3, isTerminal: true, translations: [{ locale: 'ar', name: 'قرية' }, { locale: 'en', name: 'Village' }] },
    ],
    rules: [{ parent: 'province', child: 'district' }, { parent: 'district', child: 'village' }, { parent: 'province', child: 'village' }],
    units: [
      { name: 'P1', type: 'province', children: [{ name: 'V1', type: 'village' }] },
      // A second tree for region-scope tests: RP1 > RD1 > RV1 (village), RP1 > RD2, RP2 > RD3.
      { name: 'RP1', type: 'province', children: [{ name: 'RD1', type: 'district', children: [{ name: 'RV1', type: 'village' }] }, { name: 'RD2', type: 'district' }] },
      { name: 'RP2', type: 'province', children: [{ name: 'RD3', type: 'district' }] },
    ],
  });
  const legacyByName = new Map([['مصر', country.id], ['France', france.id]]);
  const unitSeeder = new SeedCountryGeography({ repository: unitRepo, unitOfWork, clock: h.clock, legacyCountries: { findCountryIdByName: async (n) => legacyByName.get(n) } });
  await unitSeeder.run(unitSeed('ZZ', 'ZZZ', 'مصر'));
  await unitSeeder.run(unitSeed('FR', 'FRA', 'France'));
  const administrativeUnits = new AdministrativeGeographyService({ repository: unitRepo, clock: h.clock });
  const unitIdOf = (name: string, iso2 = 'ZZ'): string => {
    const countryId = [...unitRepo.countries.values()].find((c) => c.iso2 === iso2)!.id;
    return [...unitRepo.units.values()].find((u) => u.name === name && u.countryId === countryId)!.id;
  };
  // 0.73.0: the in-memory school list resolves `includeDescendants` through this hook (the SQL repository uses a recursive query over the Module 41 tree); without it only the
  // exact unit matched. Same walk as `schools-harness.ts`. A test may still replace it.
  schools.unitAncestors = (unitId) => {
    const out: string[] = [];
    for (let cur = unitRepo.units.get(unitId)?.parentId ?? null; cur; cur = unitRepo.units.get(cur)?.parentId ?? null) out.push(cur);
    return out;
  };
  // Parents, students and teachers still use Module 14 governorates: their address contract sees the Module 14 country linked to the organization's Module 41 country.
  const address = new UnifiedAddressService({
    geography,
    organizations: {
      requireOrganizationCountryId: async (organizationId, transaction) => (await administrativeUnits.legacyCountryIdOf(await organizations.requireOrganizationCountryId(organizationId, transaction), transaction))!,
    },
  });
  const regionRepo = new InMemoryRegionManagerRepository();
  const regions = new RegionManagerService({ repository: regionRepo, schools, unitOfWork, outbox: h.outbox, organizations, identity: h.identity, roles: h.roles, hierarchy: administrativeUnits, clock: h.clock });
  const service = new SchoolService({
    administrativeUnits,
    regions,
    repository: schools,
    managers,
    codes,
    unitOfWork,
    outbox: h.outbox,
    organizations,
    identity: h.identity,
    roles: h.roles,
    generateApplicantPassword,
    clock: h.clock,
  });
  const registration = new OrganizationRegistrationService({
    organizations,
    administrativeUnits,
    identity: h.identity,
    roles: h.roles,
    unitOfWork,
    generateApplicantPassword,
    clock: h.clock,
  });

  const silent: Logger = { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined, child: () => silent };
  const permissions = new PermissionRegistry();
  const policies = new AuthorizationPolicyRegistry(permissions);
  const resolvers = new AuthorizationResolvers();
  const access = new SchoolManagementAccess({ schools: service, regions });
  registerOrganizationAuthorization({
    policies, resolvers, organizations,
    delegatedCovers: async ({ userId, role, target, activeEntityId }) => role === 'REGION_MANAGER' && typeof activeEntityId === 'string' && (await regions.coversOrganization(userId, activeEntityId, target.id)),
  });
  registerSchoolAuthorization({ policies, resolvers, schools: service, organizations, access });
  const engine = new AuthorizationService({ identity: h.identity, roles: h.roles, permissions, policies, resolvers, logger: silent });
  const requirePermission = createRequirePermission(() => engine);

  const adminCountryOf = (iso2: string): string => [...unitRepo.countries.values()].find((c) => c.iso2 === iso2)!.id;
  const adminCountry = adminCountryOf('ZZ');
  const adminFrance = adminCountryOf('FR');
  const defaultUnitId = unitIdOf('V1');
  const org = await organizations.createOrganization({ name: 'Al-Noor', countryId: adminCountry, administrativeUnitId: defaultUnitId });
  /** A user (with credentials) holding ORGANIZATION_MANAGER AND linked as manager of `organizationId`. */
  const newOrgAdmin = async (organizationId: string) => {
    const user = await h.createUser({ role: 'ORGANIZATION_MANAGER' });
    await organizations.assignOrganizationAdmin({ organizationId, userId: user.id, assignedBy: null });
    return user;
  };
  return { regions, regionRepo, access, administrativeUnits, unitIdOf, adminCountry, adminFrance, defaultUnitId, h, service, registration, organizations, orgRepo, schools, managers, engine, requirePermission, permissions, country, france, gov, paris, center, org, newOrgAdmin, policies, resolvers, unitOfWork, address };
}
