import { describe, expect, it } from 'vitest';
import { AppError, type TransactionContext, type UnitOfWork } from '../../../src/modules/00-shared-kernel/public';
import {
  AdministrativeGeographyService,
  EGYPT_SEED,
  InMemoryAdministrativeGeographyRepository,
  SeedCountryGeography,
  validateCountrySeed,
  type CountrySeedModule,
} from '../../../src/modules/41-administrative-geography/public';
import { buildLocaleChain, pickTranslation } from '../../../src/modules/41-administrative-geography/domain/value-objects/locale-chain';
import { assertUnitPlacement, isUnitUsable } from '../../../src/modules/41-administrative-geography/domain/services/unit-hierarchy';

const tx = {} as TransactionContext;
const unitOfWork: UnitOfWork = { run: (work) => work(tx) };
const clock = { now: () => new Date('2026-11-25T10:00:00Z') };
const codeOf = (p: Promise<unknown> | (() => unknown)): Promise<string> =>
  Promise.resolve()
    .then(() => (typeof p === 'function' ? p() : p))
    .then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

/** A made-up country used to prove that nothing in the code base is specific to Egypt: its own type names, depth and locales. */
const TESTLAND: CountrySeedModule = {
  iso2: 'TL',
  country: { iso3: 'TLD', phoneCode: '+999', defaultLocale: 'en', currencyCode: null, translations: [{ locale: 'en', name: 'Testland' }, { locale: 'fr', name: 'Terrenia' }] },
  scheme: { code: 'default', name: 'Testland default', version: 'v1' },
  divisionTypes: [
    { code: 'province', level: 1, isTerminal: false, translations: [{ locale: 'en', name: 'Province', pluralName: 'Provinces' }, { locale: 'fr', name: 'Province' }] },
    { code: 'commune', level: 2, isTerminal: false, translations: [{ locale: 'en', name: 'Commune', pluralName: 'Communes' }] },
    { code: 'hamlet', level: 3, isTerminal: true, translations: [{ locale: 'en', name: 'Hamlet' }] },
  ],
  rules: [{ parent: 'province', child: 'commune' }, { parent: 'commune', child: 'hamlet' }],
  units: [
    { name: 'North', type: 'province', translations: [{ locale: 'fr', name: 'Nord' }], children: [{ name: 'Alpha', type: 'commune', children: [{ name: 'Tiny', type: 'hamlet' }] }] },
    { name: 'South', type: 'province' },
  ],
};

async function seeded(...seeds: CountrySeedModule[]) {
  const repository = new InMemoryAdministrativeGeographyRepository();
  const seeder = new SeedCountryGeography({ repository, unitOfWork, clock });
  const summaries = [];
  for (const seed of seeds) summaries.push(await seeder.run(seed));
  const service = new AdministrativeGeographyService({ repository, clock });
  return { repository, seeder, service, summaries };
}

describe('locale chain', () => {
  it('requested, country default, ar, en without duplicates', () => {
    expect(buildLocaleChain('fr', 'en')).toEqual(['fr', 'en', 'ar']);
    expect(buildLocaleChain('ar', 'ar')).toEqual(['ar', 'en']);
  });
  it('falls back through the chain, then to any translation, never loses a name', () => {
    const t = [{ locale: 'de', name: 'D' }, { locale: 'en', name: 'E' }];
    expect(pickTranslation(t, ['fr', 'en'])?.name).toBe('E');
    expect(pickTranslation(t, ['fr', 'ar'])?.name).toBe('D');
    expect(pickTranslation([], ['en'])).toBeUndefined();
  });
});

describe('hierarchy rules (pure)', () => {
  const type = (id: string, isTerminal = false) => ({ id, schemeId: 's', isTerminal, isActive: true });
  const rules = { allowedChildren: new Map([['a', new Set(['b'])]]), rootTypeIds: new Set(['a']) };
  const unit = (over: Record<string, unknown>) => ({ id: 'u', countryId: 'c', schemeId: 's', type: type('a'), parent: null, ...over }) as never;
  it('accepts a root of a root type and a rule-allowed child', () => {
    expect(() => assertUnitPlacement(unit({}), rules)).not.toThrow();
    const parent = { id: 'p', countryId: 'c', schemeId: 's', type: type('a'), ancestorIds: [] };
    expect(() => assertUnitPlacement(unit({ type: type('b'), parent }), rules)).not.toThrow();
  });
  it('rejects a non-root type at the root, a child without a rule, another scheme, a terminal parent, itself or an ancestor as parent', () => {
    const parent = { id: 'p', countryId: 'c', schemeId: 's', type: type('a'), ancestorIds: [] };
    expect(() => assertUnitPlacement(unit({ type: type('b') }), rules)).toThrow();
    expect(() => assertUnitPlacement(unit({ type: type('a'), parent }), rules)).toThrow();
    expect(() => assertUnitPlacement(unit({ type: type('b'), parent: { ...parent, schemeId: 'other' } }), rules)).toThrow();
    expect(() => assertUnitPlacement(unit({ type: type('b'), parent: { ...parent, type: type('a', true) } }), rules)).toThrow();
    expect(() => assertUnitPlacement(unit({ type: type('b'), parent: { ...parent, id: 'u' } }), rules)).toThrow();
    expect(() => assertUnitPlacement(unit({ type: type('b'), parent: { ...parent, ancestorIds: ['u'] } }), rules)).toThrow();
  });
  it('validity window', () => {
    expect(isUnitUsable({ status: 'ACTIVE', validFrom: null, validTo: null }, '2026-11-25')).toBe(true);
    expect(isUnitUsable({ status: 'INACTIVE', validFrom: null, validTo: null }, '2026-11-25')).toBe(false);
    expect(isUnitUsable({ status: 'ACTIVE', validFrom: '2027-01-01', validTo: null }, '2026-11-25')).toBe(false);
    expect(isUnitUsable({ status: 'ACTIVE', validFrom: null, validTo: '2026-01-01' }, '2026-11-25')).toBe(false);
  });
});

describe('seed modules', () => {
  it('both bundled and synthetic seeds are structurally valid', () => {
    expect(() => validateCountrySeed(EGYPT_SEED)).not.toThrow();
    expect(() => validateCountrySeed(TESTLAND)).not.toThrow();
  });
  it('Egypt: 27 governorates, real localized type names, no invented codes or identifiers', () => {
    expect(EGYPT_SEED.units).toHaveLength(27);
    expect(EGYPT_SEED.units.every((u) => u.type === 'governorate' && u.code === undefined && u.identifiers === undefined)).toBe(true);
    for (const t of EGYPT_SEED.divisionTypes) expect(t.translations.every((x) => !/level\s*\d/i.test(x.name))).toBe(true);
  });
  it('rejects malformed modules without writing anything', async () => {
    const bad = (over: Partial<CountrySeedModule>) => ({ ...TESTLAND, ...over }) as CountrySeedModule;
    const cases: CountrySeedModule[] = [
      bad({ iso2: 'tl' }),
      bad({ units: [{ name: 'X', type: 'hamlet' }] }), // a terminal/non-root type at the root
      bad({ units: [{ name: 'X', type: 'province', children: [{ name: 'Y', type: 'hamlet' }] }] }), // no rule province -> hamlet
      bad({ units: [{ name: 'X', type: 'province' }, { name: 'X', type: 'province' }] }), // duplicate natural key
      bad({ units: [{ name: 'X', type: 'unknown_type' }] }),
      bad({ rules: [{ parent: 'province', child: 'nope' }] }),
    ];
    for (const seed of cases) {
      const repository = new InMemoryAdministrativeGeographyRepository();
      const code = await codeOf(new SeedCountryGeography({ repository, unitOfWork, clock }).run(seed));
      expect(code).toMatch(/^ADMINISTRATIVE_(SEED_INVALID|HIERARCHY_INVALID)$/);
      expect(repository.countries.size).toBe(0);
      expect(repository.units.size).toBe(0);
    }
  });
  it('is idempotent: a second run creates nothing and changes nothing', async () => {
    const { repository, seeder, summaries } = await seeded(EGYPT_SEED, TESTLAND);
    expect(summaries[0]!.unitsCreated).toBe(37); // 27 governorates + 9 Minya markaz + New Minya City
    expect(summaries[1]!.unitsCreated).toBe(4);
    const before = { c: repository.countries.size, s: repository.schemes.size, t: repository.types.size, r: repository.rules.size, u: repository.units.size };
    const again = await seeder.run(EGYPT_SEED);
    expect(again).toMatchObject({ countryCreated: false, schemeCreated: false, divisionTypesCreated: 0, rulesCreated: 0, unitsCreated: 0, unitsAlreadyPresent: 37 });
    await seeder.run(TESTLAND);
    expect({ c: repository.countries.size, s: repository.schemes.size, t: repository.types.size, r: repository.rules.size, u: repository.units.size }).toEqual(before);
  });
  it('links the legacy (Module 14) country when a resolver finds it, and never overwrites it afterwards', async () => {
    const repository = new InMemoryAdministrativeGeographyRepository();
    const legacy = { findCountryIdByName: async (name: string) => (name === 'مصر' ? 'legacy-eg' : undefined) };
    await new SeedCountryGeography({ repository, unitOfWork, clock, legacyCountries: legacy }).run(EGYPT_SEED);
    expect([...repository.countries.values()][0]!.legacyCountryId).toBe('legacy-eg');
    await new SeedCountryGeography({ repository, unitOfWork, clock, legacyCountries: { findCountryIdByName: async () => 'other' } }).run(EGYPT_SEED);
    expect([...repository.countries.values()][0]!.legacyCountryId).toBe('legacy-eg');
  });
});

describe('AdministrativeGeographyService (country-agnostic)', () => {
  it('lists active countries localized, with search over any translation', async () => {
    const { service } = await seeded(EGYPT_SEED, TESTLAND);
    const all = await service.listCountries({ locale: 'en' });
    expect(all.items.map((c) => c.iso2).sort()).toEqual(['EG', 'TL']);
    expect(all.items).toHaveLength(2);
    expect('pagination' in all).toBe(false);
    expect((await service.listCountries({ locale: 'en', search: 'Terrenia' })).items.map((c) => c.iso2)).toEqual(['TL']);
  });
  it('returns the structure of the country with real localized type names and the rules (no level labels)', async () => {
    const { service } = await seeded(EGYPT_SEED, TESTLAND);
    const countries = await service.listCountries({ locale: 'en' });
    const tl = countries.items.find((c) => c.iso2 === 'TL')!;
    const structure = await service.getAdministrativeStructure(tl.id, 'fr');
    expect(structure.divisionTypes.map((t) => t.code).sort()).toEqual(['commune', 'hamlet', 'province']);
    expect(structure.divisionTypes.find((t) => t.code === 'commune')!.name).toBe('Commune'); // fr missing -> country default en
    expect(structure.rules).toHaveLength(2);
    expect(structure.rootDivisionTypeIds).toHaveLength(1);
    const eg = countries.items.find((c) => c.iso2 === 'EG')!;
    const ar = await service.getAdministrativeStructure(eg.id, 'ar');
    expect(ar.divisionTypes.find((t) => t.code === 'governorate')!.name).toBe('محافظة');
  });
  it('root units, direct children only, details with path, terminal and hasUnits flags', async () => {
    const { service } = await seeded(TESTLAND);
    const tl = (await service.listCountries({ locale: 'en' })).items[0]!;
    const roots = await service.listRootUnits(tl.id, { locale: 'fr' });
    expect(roots.items.map((u) => u.name).sort()).toEqual(['Nord', 'South']); // translated where available, canonical otherwise
    expect(roots.childTypes.map((c) => c.code)).toEqual(['province']);
    const north = roots.items.find((u) => u.name === 'Nord')!;
    const kids = await service.listChildren(north.id, { locale: 'en' });
    expect(kids.items.map((u) => u.name)).toEqual(['Alpha']); // direct children only, not the grandchild
    expect(kids.childTypes).toEqual([expect.objectContaining({ code: 'commune', hasUnits: true })]);
    const south = roots.items.find((u) => u.name === 'South')!;
    expect((await service.listChildren(south.id, { locale: 'en' })).childTypes).toEqual([expect.objectContaining({ code: 'commune', hasUnits: false })]);
    const alpha = kids.items[0]!;
    const hamlets = await service.listChildren(alpha.id, { locale: 'en' });
    const details = await service.getUnit(hamlets.items[0]!.id, 'en');
    expect(details.path.map((p) => p.name)).toEqual(['Nord', 'Alpha']); // 'North' has only a French translation: the documented chain ends with ANY translation
    expect(details.allowedChildTypes).toEqual([]);
    expect(await codeOf(service.listChildren(hamlets.items[0]!.id, { locale: 'en' }))).toBe('NO_ERROR'); // terminal: empty, not an error
  });
  it('is NOT paginated: every root unit is returned, with no pagination block', async () => {
    const { service } = await seeded(EGYPT_SEED);
    const eg = (await service.listCountries({ locale: 'ar' })).items[0]!;
    const roots = await service.listRootUnits(eg.id, { locale: 'ar' });
    expect(roots.items).toHaveLength(27);
    expect('pagination' in roots).toBe(false);
    const governorateTypeId = roots.items[0]!.divisionType.id;
    expect((await service.listRootUnits(eg.id, { locale: 'ar', divisionTypeId: governorateTypeId })).items).toHaveLength(27);
    expect((await service.listRootUnits(eg.id, { locale: 'ar', search: 'المنيا' })).items.length).toBeGreaterThan(0);
  });
  it('unknown or inactive things are not found / rejected with stable codes', async () => {
    const { service, repository } = await seeded(TESTLAND);
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(await codeOf(service.getAdministrativeStructure(missing, 'en'))).toBe('ADMINISTRATIVE_COUNTRY_NOT_FOUND');
    expect(await codeOf(service.getUnit(missing, 'en'))).toBe('ADMINISTRATIVE_UNIT_NOT_FOUND');
    const country = [...repository.countries.values()][0]!;
    repository.countries.set(country.id, { ...country, isActive: false });
    expect(await codeOf(service.listRootUnits(country.id, { locale: 'en' }))).toBe('ADMINISTRATIVE_COUNTRY_INACTIVE');
  });
  it('assertUsableUnitForCountry / resolveUsableUnit: the unit must belong to the required country; inactive units are rejected; describeUnits is set-based', async () => {
    const repository = new InMemoryAdministrativeGeographyRepository();
    await new SeedCountryGeography({ repository, unitOfWork, clock, legacyCountries: { findCountryIdByName: async () => 'legacy-tl' } }).run({ ...TESTLAND, country: { ...TESTLAND.country, legacyCountryName: 'Testland' } });
    const service = new AdministrativeGeographyService({ repository, clock });
    const north = [...repository.units.values()].find((u) => u.name === 'North')!;
    expect(await codeOf(service.assertUsableUnitForCountry(north.id, north.countryId))).toBe('NO_ERROR');
    expect(await codeOf(service.assertUsableUnitForCountry(north.id, 'another-country-id'))).toBe('ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH');
    expect(await codeOf(service.assertUsableUnitForCountry('00000000-0000-4000-8000-000000000000', north.countryId))).toBe('ADMINISTRATIVE_UNIT_NOT_FOUND');
    expect(await service.resolveUsableUnit(north.id)).toEqual({ id: north.id, name: 'North', countryId: north.countryId });
    const described = await service.describeUnits([north.id, 'unknown-id'], 'fr');
    expect([...described.keys()]).toEqual([north.id]);
    expect(described.get(north.id)).toMatchObject({ name: 'Nord', divisionType: { code: 'province' }, country: { iso2: 'TL' } });
    repository.units.set(north.id, { ...north, status: 'INACTIVE' });
    expect(await codeOf(service.assertUsableUnitForCountry(north.id, north.countryId))).toBe('ADMINISTRATIVE_UNIT_INACTIVE');
  });
});
