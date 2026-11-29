import { newUuid, type Clock, type UnitOfWork } from '../../../00-shared-kernel/public';
import { administrativeGeographyError } from '../../domain/errors/administrative-geography-errors';
import type { CountrySeedModule, SeedUnit } from '../../domain/reference/seeds/country-seed-module';
import { allowedChildrenOf, assertUnitPlacement, rootTypeIdsOf, type SchemeRuleFacts, type TypeFacts } from '../../domain/services/unit-hierarchy';
import { isLocaleTag } from '../../domain/value-objects/locale-chain';
import type { DivisionTypeRecord } from '../dto/administrative-geography-dto';
import type { AdministrativeGeographyRepository } from '../ports/administrative-geography-repository';

export interface SeedSummary {
  readonly iso2: string;
  readonly countryCreated: boolean;
  readonly schemeCreated: boolean;
  readonly divisionTypesCreated: number;
  readonly rulesCreated: number;
  readonly unitsCreated: number;
  readonly unitsAlreadyPresent: number;
  readonly translationsCreated: number;
  readonly identifiersCreated: number;
}

export interface LegacyCountryResolver {
  /** The Module 14 country id with this name, if any (wired in the composition root; this module never reads Module 14's tables). */
  findCountryIdByName(name: string): Promise<string | undefined>;
}

export interface SeedCountryGeographyDeps {
  readonly repository: AdministrativeGeographyRepository;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly legacyCountries?: LegacyCountryResolver;
}

const CODE = /^[a-z0-9_]+$/;

/**
 * Pure structural validation of a seed module (no database). Throws ADMINISTRATIVE_SEED_INVALID or ADMINISTRATIVE_HIERARCHY_INVALID, so a
 * malformed module writes nothing. It simulates the placement of every unit with the SAME rules the database-backed run uses.
 */
export function validateCountrySeed(seed: CountrySeedModule): void {
  const invalid = () => administrativeGeographyError('ADMINISTRATIVE_SEED_INVALID');
  if (!/^[A-Z]{2}$/.test(seed.iso2) || !/^[A-Z]{3}$/.test(seed.country.iso3)) throw invalid();
  if (!isLocaleTag(seed.country.defaultLocale) || seed.country.translations.length === 0 || !seed.country.translations.some((t) => t.locale === seed.country.defaultLocale)) throw invalid();
  if (!CODE.test(seed.scheme.code) || seed.scheme.version.trim() === '') throw invalid();
  const codes = new Set<string>();
  for (const type of seed.divisionTypes) {
    if (!CODE.test(type.code) || codes.has(type.code) || type.translations.length === 0 || type.translations.some((t) => !isLocaleTag(t.locale) || t.name.trim() === '')) throw invalid();
    codes.add(type.code);
  }
  const ruleKeys = new Set<string>();
  for (const rule of seed.rules) {
    const key = `${rule.parent}>${rule.child}`;
    if (!codes.has(rule.parent) || !codes.has(rule.child) || ruleKeys.has(key)) throw invalid();
    ruleKeys.add(key);
  }
  const facts = new Map<string, TypeFacts>(seed.divisionTypes.map((t) => [t.code, { id: t.code, schemeId: 'scheme', isTerminal: t.isTerminal, isActive: true }]));
  const asRules = seed.rules.map((r) => ({ parentTypeId: r.parent, childTypeId: r.child }));
  const rules: SchemeRuleFacts = { allowedChildren: allowedChildrenOf(asRules), rootTypeIds: rootTypeIdsOf([...codes], asRules) };
  const walk = (units: readonly SeedUnit[], parent: { id: string; type: TypeFacts; ancestors: string[] } | null, path: string): void => {
    const names = new Set<string>();
    for (const unit of units) {
      const type = facts.get(unit.type);
      const key = `${unit.type}|${unit.name}`;
      if (!type || unit.name.trim() === '' || names.has(key)) throw invalid();
      names.add(key);
      if (unit.translations?.some((t) => !isLocaleTag(t.locale) || t.name.trim() === '')) throw invalid();
      if (unit.identifiers?.some((i) => i.source.trim() === '' || i.value.trim() === '')) throw invalid();
      const id = `${path}/${unit.type}:${unit.name}`;
      assertUnitPlacement(
        { id, countryId: 'country', schemeId: 'scheme', type, parent: parent ? { id: parent.id, countryId: 'country', schemeId: 'scheme', type: parent.type, ancestorIds: parent.ancestors } : null },
        rules,
      );
      walk(unit.children ?? [], { id, type, ancestors: parent ? [...parent.ancestors, parent.id] : [] }, id);
    }
  };
  walk(seed.units, null, '');
}

/**
 * Loads ONE country seed module, idempotently and non-destructively, in one transaction: rows are matched by natural keys (ISO2; scheme
 * code+version; type code; rule pair; unit parent+type+name; translation locale), never by id; existing rows are left exactly as they are
 * (nothing is updated, renamed or deleted), missing ones are added, parents are always written before their children. Country-agnostic.
 */
export class SeedCountryGeography {
  constructor(private readonly deps: SeedCountryGeographyDeps) {}

  async run(seed: CountrySeedModule): Promise<SeedSummary> {
    validateCountrySeed(seed);
    const { repository: repo } = this.deps;
    return this.deps.unitOfWork.run(async (tx) => {
      const summary = { countryCreated: false, schemeCreated: false, divisionTypesCreated: 0, rulesCreated: 0, unitsCreated: 0, unitsAlreadyPresent: 0, translationsCreated: 0, identifiersCreated: 0 };

      let country = await repo.findCountryByIso2(seed.iso2, tx);
      if (!country) {
        const legacyCountryId = seed.country.legacyCountryName ? await this.deps.legacyCountries?.findCountryIdByName(seed.country.legacyCountryName) : undefined;
        await repo.insertCountry(
          { id: newUuid(), iso2: seed.iso2, iso3: seed.country.iso3, phoneCode: seed.country.phoneCode, defaultLocale: seed.country.defaultLocale, currencyCode: seed.country.currencyCode, legacyCountryId: legacyCountryId ?? null, isActive: true },
          tx,
        );
        summary.countryCreated = true;
        country = await repo.findCountryByIso2(seed.iso2, tx);
      } else if (country.legacyCountryId === null && seed.country.legacyCountryName) {
        const legacyCountryId = await this.deps.legacyCountries?.findCountryIdByName(seed.country.legacyCountryName);
        if (legacyCountryId) await repo.setLegacyCountryIfMissing(country.id, legacyCountryId, tx);
      }
      if (!country) throw administrativeGeographyError('ADMINISTRATIVE_SEED_INVALID');
      for (const t of seed.country.translations) {
        if (await repo.ensureCountryTranslation(country.id, { locale: t.locale, name: t.name, nativeName: t.nativeName ?? null }, tx)) summary.translationsCreated += 1;
      }

      let scheme = await repo.findSchemeByKey(country.id, seed.scheme.code, seed.scheme.version, tx);
      if (!scheme) {
        const hasDefault = await repo.hasDefaultScheme(country.id, tx);
        await repo.insertScheme(
          {
            id: newUuid(), countryId: country.id, code: seed.scheme.code, name: seed.scheme.name, version: seed.scheme.version,
            // Never take the default over from another scheme: a country has exactly one default.
            isDefault: !hasDefault, isActive: true, validFrom: seed.scheme.validFrom ?? null, validTo: seed.scheme.validTo ?? null,
          },
          tx,
        );
        summary.schemeCreated = true;
        scheme = await repo.findSchemeByKey(country.id, seed.scheme.code, seed.scheme.version, tx);
      }
      if (!scheme) throw administrativeGeographyError('ADMINISTRATIVE_SEED_INVALID');

      const typeByCode = new Map<string, DivisionTypeRecord>();
      for (const t of seed.divisionTypes) {
        let type = await repo.findDivisionTypeByCode(scheme.id, t.code, tx);
        if (!type) {
          await repo.insertDivisionType({ id: newUuid(), schemeId: scheme.id, code: t.code, level: t.level, isTerminal: t.isTerminal, isActive: true }, tx);
          summary.divisionTypesCreated += 1;
          type = await repo.findDivisionTypeByCode(scheme.id, t.code, tx);
        }
        if (!type) throw administrativeGeographyError('ADMINISTRATIVE_SEED_INVALID');
        typeByCode.set(t.code, type);
        for (const tr of t.translations) {
          if (await repo.ensureDivisionTypeTranslation(type.id, { locale: tr.locale, name: tr.name, pluralName: tr.pluralName ?? null }, tx)) summary.translationsCreated += 1;
        }
      }
      for (const rule of seed.rules) {
        const parent = typeByCode.get(rule.parent) as DivisionTypeRecord;
        const child = typeByCode.get(rule.child) as DivisionTypeRecord;
        if (await repo.ensureRule({ id: newUuid(), schemeId: scheme.id, parentTypeId: parent.id, childTypeId: child.id }, tx)) summary.rulesCreated += 1;
      }

      // Units: parents first (depth-first over the nested tree); placement is validated again against the STORED rules.
      const [storedTypes, storedRules] = [[...typeByCode.values()], await repo.listRules(scheme.id, tx)];
      const rules: SchemeRuleFacts = { allowedChildren: allowedChildrenOf(storedRules), rootTypeIds: rootTypeIdsOf(storedTypes.map((t) => t.id), storedRules) };
      const place = async (units: readonly SeedUnit[], parent: { id: string; type: DivisionTypeRecord; ancestors: string[] } | null): Promise<void> => {
        for (const u of units) {
          const type = typeByCode.get(u.type) as DivisionTypeRecord;
          let unit = await repo.findUnitByNaturalKey({ schemeId: scheme.id, parentId: parent?.id ?? null, divisionTypeId: type.id, name: u.name }, tx);
          if (unit) {
            summary.unitsAlreadyPresent += 1;
          } else {
            const id = newUuid();
            assertUnitPlacement(
              {
                id, countryId: country.id, schemeId: scheme.id, type,
                parent: parent ? { id: parent.id, countryId: country.id, schemeId: scheme.id, type: parent.type, ancestorIds: parent.ancestors } : null,
              },
              rules,
            );
            await repo.insertUnit(
              {
                id, countryId: country.id, schemeId: scheme.id, divisionTypeId: type.id, parentId: parent?.id ?? null, code: u.code ?? null, name: u.name, slug: u.slug ?? null,
                latitude: u.latitude ?? null, longitude: u.longitude ?? null, validFrom: null, validTo: null, status: 'ACTIVE',
                translations: (u.translations ?? []).map((t) => ({ locale: t.locale, name: t.name, slug: t.slug ?? null })),
              },
              tx,
            );
            summary.unitsCreated += 1;
            summary.translationsCreated += (u.translations ?? []).length;
            unit = await repo.findUnitByNaturalKey({ schemeId: scheme.id, parentId: parent?.id ?? null, divisionTypeId: type.id, name: u.name }, tx);
          }
          if (!unit) throw administrativeGeographyError('ADMINISTRATIVE_SEED_INVALID');
          for (const tr of u.translations ?? []) {
            // For an existing unit, only a MISSING locale is added (newly created units already hold theirs: ensure is then a no-op).
            if (await repo.ensureUnitTranslation(unit.id, { locale: tr.locale, name: tr.name, slug: tr.slug ?? null }, tx)) summary.translationsCreated += 1;
          }
          for (const identifier of u.identifiers ?? []) {
            if (await repo.ensureUnitIdentifier(unit.id, { type: identifier.type, value: identifier.value, source: identifier.source, isPrimary: identifier.isPrimary ?? false }, tx)) summary.identifiersCreated += 1;
          }
          await place(u.children ?? [], { id: unit.id, type, ancestors: parent ? [...parent.ancestors, parent.id] : [] });
        }
      }
      await place(seed.units, null);
      return { iso2: seed.iso2, ...summary };
    });
  }
}
