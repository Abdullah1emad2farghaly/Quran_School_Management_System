import { SystemClock, businessDateOf, type Clock, type TransactionContext } from '../../../00-shared-kernel/public';
import { administrativeGeographyError } from '../../domain/errors/administrative-geography-errors';
import { allowedChildrenOf, isUnitUsable, rootTypeIdsOf } from '../../domain/services/unit-hierarchy';
import { buildLocaleChain, pickTranslation } from '../../domain/value-objects/locale-chain';
import type {
  AdministrativeStructureDto,
  ChildrenListDto,
  ChildTypeDto,
  CountryDto,
  CountryListDto,
  CountryRecord,
  DivisionTypeDto,
  DivisionTypeRecord,
  DivisionTypeSummaryDto,
  UnitDetailsDto,
  UnitListDto,
  UnitRecord,
  UnitReferenceDto,
  UnitSummaryDto,
} from '../dto/administrative-geography-dto';
import type { AdministrativeGeographyRepository } from '../ports/administrative-geography-repository';

export interface UnitListRequest {
  readonly locale: string;
  readonly search?: string;
  readonly divisionTypeId?: string;
}

/** The read-only contract other modules depend on (Schools validates and describes units through it). */
export interface AdministrativeUnitLookup {
  /**
   * A school (or any business record) may reference a unit only when: the unit exists, is ACTIVE and inside its validity window, belongs to
   * its country's DEFAULT ACTIVE scheme, and that country is the required one (`administrative_countries.id`; Module 14 is not involved).
   * Throws ADMINISTRATIVE_UNIT_NOT_FOUND / _INACTIVE / _SCHEME_NOT_ACTIVE / _COUNTRY_MISMATCH. The caller never supplies type or scheme: they are resolved here.
   */
  assertUsableUnitForCountry(unitId: string, requiredCountryId: string, tx?: TransactionContext): Promise<{ readonly name: string }>;
  legacyCountryIdOf(countryId: string, tx?: TransactionContext): Promise<string | undefined>;
  /** The unit (same rules) with its country, for callers that do not know the country yet (an organization chooses a unit; its country follows). */
  resolveUsableUnit(unitId: string, tx?: TransactionContext, requiredCountryId?: string): Promise<{ readonly id: string; readonly name: string; readonly countryId: string }>;
  /** Localized descriptions of the referenced units (ONE set-based read for any number of ids); unknown ids are simply absent. */
  describeUnits(unitIds: readonly string[], locale: string, tx?: TransactionContext): Promise<Map<string, UnitReferenceDto>>;
}

export interface AdministrativeGeographyServiceDeps {
  readonly repository: AdministrativeGeographyRepository;
  readonly clock?: Clock;
}

/**
 * Administrative geography reads (Module 41). It knows NO country: structure, type names, allowed child types and units all come from the
 * database; localization uses the translation tables with the standard fallback (requested -> country default -> ar -> en -> any).
 */
export class AdministrativeGeographyService implements AdministrativeUnitLookup {
  private readonly clock: Clock;
  private readonly repository: AdministrativeGeographyRepository;

  constructor(deps: AdministrativeGeographyServiceDeps) {
    this.repository = deps.repository;
    this.clock = deps.clock ?? new SystemClock();
  }

  private today(): string {
    return businessDateOf(this.clock.now());
  }

  // ---- countries ----
  async listCountries(request: { locale: string; search?: string }): Promise<CountryListDto> {
    const countries = await this.repository.listCountries({ ...(request.search ? { search: request.search } : {}), locale: request.locale });
    return { items: countries.map((c) => this.toCountryDto(c, request.locale)) };
  }

  private toCountryDto(country: CountryRecord, locale: string): CountryDto {
    const tr = pickTranslation(country.translations, buildLocaleChain(locale, country.defaultLocale));
    return {
      id: country.id,
      iso2: country.iso2,
      iso3: country.iso3,
      name: tr?.name ?? country.iso2,
      nativeName: tr?.nativeName ?? null,
      phoneCode: country.phoneCode,
      defaultLocale: country.defaultLocale,
      currencyCode: country.currencyCode,
    };
  }

  private async requireActiveCountry(countryId: string): Promise<CountryRecord> {
    const country = await this.repository.findCountry(countryId);
    if (!country) throw administrativeGeographyError('ADMINISTRATIVE_COUNTRY_NOT_FOUND');
    if (!country.isActive) throw administrativeGeographyError('ADMINISTRATIVE_COUNTRY_INACTIVE');
    return country;
  }

  private async requireDefaultScheme(country: CountryRecord) {
    const scheme = await this.repository.findDefaultScheme(country.id, this.today());
    if (!scheme) throw administrativeGeographyError('ADMINISTRATIVE_SCHEME_NOT_FOUND');
    return scheme;
  }

  // ---- structure ----
  async getAdministrativeStructure(countryId: string, locale: string): Promise<AdministrativeStructureDto> {
    const country = await this.requireActiveCountry(countryId);
    const scheme = await this.requireDefaultScheme(country);
    const [types, rules] = await Promise.all([this.repository.listDivisionTypes(scheme.id), this.repository.listRules(scheme.id)]);
    const activeTypes = types.filter((t) => t.isActive);
    const chain = buildLocaleChain(locale, country.defaultLocale);
    return {
      country: { id: country.id, iso2: country.iso2, name: this.toCountryDto(country, locale).name },
      scheme: { id: scheme.id, code: scheme.code, name: scheme.name, version: scheme.version },
      divisionTypes: [...activeTypes].sort((a, b) => a.level - b.level || a.code.localeCompare(b.code)).map((t) => this.toTypeDto(t, chain)),
      rules: rules.map((r) => ({ parentTypeId: r.parentTypeId, childTypeId: r.childTypeId })),
      rootDivisionTypeIds: [...rootTypeIdsOf(activeTypes.map((t) => t.id), rules)],
    };
  }

  private toTypeSummary(type: DivisionTypeRecord, chain: readonly string[]): DivisionTypeSummaryDto {
    const tr = pickTranslation(type.translations, chain);
    return { id: type.id, code: type.code, name: tr?.name ?? type.code, pluralName: tr?.pluralName ?? null };
  }

  private toTypeDto(type: DivisionTypeRecord, chain: readonly string[]): DivisionTypeDto {
    return {
      ...this.toTypeSummary(type, chain),
      level: type.level,
      isTerminal: type.isTerminal,
      translations: Object.fromEntries(type.translations.map((t) => [t.locale, { name: t.name, pluralName: t.pluralName }])),
    };
  }

  // ---- units ----
  async listRootUnits(countryId: string, request: UnitListRequest): Promise<UnitListDto> {
    const country = await this.requireActiveCountry(countryId);
    const scheme = await this.requireDefaultScheme(country);
    const today = this.today();
    const [types, rules, units, available] = await Promise.all([
      this.repository.listDivisionTypes(scheme.id),
      this.repository.listRules(scheme.id),
      this.repository.listRootUnits({ schemeId: scheme.id, ...this.filterOf(request, today) }),
      this.repository.typeIdsWithUnits({ rootOfSchemeId: scheme.id }, today),
    ]);
    const chain = buildLocaleChain(request.locale, country.defaultLocale);
    const typeById = new Map(types.map((t) => [t.id, t]));
    const rootIds = rootTypeIdsOf(types.filter((t) => t.isActive).map((t) => t.id), rules);
    return {
      items: await this.toSummaries(units, typeById, chain, today),
      childTypes: [...rootIds].map((id) => this.toChildType(typeById.get(id) as DivisionTypeRecord, chain, available.has(id))),
    };
  }

  async listChildren(unitId: string, request: UnitListRequest): Promise<ChildrenListDto> {
    const parent = await this.requireVisibleUnit(unitId);
    const country = await this.requireActiveCountry(parent.countryId);
    const today = this.today();
    const [types, rules, units, available] = await Promise.all([
      this.repository.listDivisionTypes(parent.schemeId),
      this.repository.listRules(parent.schemeId),
      this.repository.listChildUnits({ parentId: parent.id, ...this.filterOf(request, today) }),
      this.repository.typeIdsWithUnits({ parentId: parent.id }, today),
    ]);
    const chain = buildLocaleChain(request.locale, country.defaultLocale);
    const typeById = new Map(types.map((t) => [t.id, t]));
    const parentType = typeById.get(parent.divisionTypeId) as DivisionTypeRecord;
    const allowed = parentType.isTerminal ? new Set<string>() : (allowedChildrenOf(rules).get(parentType.id) ?? new Set<string>());
    return {
      parent: { id: parent.id, name: this.unitName(parent, chain), divisionType: this.toTypeSummary(parentType, chain) },
      items: await this.toSummaries(units, typeById, chain, today),
      childTypes: [...allowed].filter((id) => typeById.get(id)?.isActive).map((id) => this.toChildType(typeById.get(id) as DivisionTypeRecord, chain, available.has(id))),
    };
  }

  async getUnit(unitId: string, locale: string): Promise<UnitDetailsDto> {
    const unit = await this.requireVisibleUnit(unitId);
    const country = await this.requireActiveCountry(unit.countryId);
    const scheme = await this.repository.findScheme(unit.schemeId);
    if (!scheme) throw administrativeGeographyError('ADMINISTRATIVE_SCHEME_NOT_FOUND');
    const today = this.today();
    const [types, rules, ancestors, withChildren, available] = await Promise.all([
      this.repository.listDivisionTypes(unit.schemeId),
      this.repository.listRules(unit.schemeId),
      this.repository.listAncestors(unit.id),
      this.repository.unitIdsWithChildren([unit.id], today),
      this.repository.typeIdsWithUnits({ parentId: unit.id }, today),
    ]);
    const chain = buildLocaleChain(locale, country.defaultLocale);
    const typeById = new Map(types.map((t) => [t.id, t]));
    const type = typeById.get(unit.divisionTypeId) as DivisionTypeRecord;
    const allowed = type.isTerminal ? new Set<string>() : (allowedChildrenOf(rules).get(type.id) ?? new Set<string>());
    const path = ancestors.map((a) => ({ id: a.id, name: this.unitName(a, chain), divisionType: this.toTypeSummary(typeById.get(a.divisionTypeId) as DivisionTypeRecord, chain) }));
    const parent = path.length > 0 ? (path[path.length - 1] as (typeof path)[number]) : null;
    return {
      id: unit.id,
      code: unit.code,
      name: this.unitName(unit, chain),
      slug: unit.slug,
      divisionType: this.toTypeSummary(type, chain),
      hasChildren: withChildren.has(unit.id),
      nextStep: withChildren.has(unit.id) ? 'SELECT_UNIT' : 'ENTER_LOCALITY',
      isTerminal: type.isTerminal,
      latitude: unit.latitude,
      longitude: unit.longitude,
      country: { id: country.id, iso2: country.iso2, name: this.toCountryDto(country, locale).name },
      scheme: { id: scheme.id, code: scheme.code, name: scheme.name, version: scheme.version },
      parent: parent ? { id: parent.id, name: parent.name, divisionType: parent.divisionType } : null,
      path,
      allowedChildTypes: [...allowed].filter((id) => typeById.get(id)?.isActive).map((id) => this.toChildType(typeById.get(id) as DivisionTypeRecord, chain, available.has(id))),
      status: unit.status,
    };
  }

  // ---- contract for other modules ----
  /**
   * Resolves a unit that may be referenced by an organization or a school and tells its country. ONE place for the rules: the unit exists, its
   * country is ACTIVE, the unit is usable today and belongs to the country's default active scheme. When `requiredCountryId` is given (a school
   * must be in its organization's country) a different country is ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH.
   */
  async resolveUsableUnit(unitId: string, tx?: TransactionContext, requiredCountryId?: string): Promise<{ readonly id: string; readonly name: string; readonly countryId: string }> {
    const unit = await this.repository.findUnit(unitId, tx);
    if (!unit) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_NOT_FOUND');
    const country = await this.repository.findCountry(unit.countryId, tx);
    if (!country || !country.isActive || (requiredCountryId !== undefined && unit.countryId !== requiredCountryId)) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH');
    if (!isUnitUsable(unit, this.today())) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_INACTIVE');
    const scheme = await this.repository.findDefaultScheme(unit.countryId, this.today(), tx);
    if (!scheme || scheme.id !== unit.schemeId) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE');
    return { id: unit.id, name: unit.name, countryId: unit.countryId };
  }

  /**
   * A unit that may be a MANAGEMENT AREA (Region Manager assignment): usable exactly like `resolveUsableUnit` AND its division type is active and
   * NOT terminal. Which levels are manageable is therefore decided by the country's configured hierarchy (data), never by code: a terminal type
   * (for example a village/locality) can never be managed, and no level name or id is hard-coded here.
   */
  async resolveAssignableUnit(unitId: string, tx?: TransactionContext, requiredCountryId?: string): Promise<{ readonly id: string; readonly name: string; readonly countryId: string }> {
    const usable = await this.resolveUsableUnit(unitId, tx, requiredCountryId);
    const unit = await this.repository.findUnit(unitId, tx);
    if (!unit) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_NOT_FOUND');
    const type = (await this.repository.listDivisionTypes(unit.schemeId, tx)).find((t) => t.id === unit.divisionTypeId);
    if (!type || !type.isActive || type.isTerminal) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE');
    return usable;
  }

  /** The unit id followed by the ids of ALL its ancestors (nearest first). Unknown unit: just the id. Used to test ancestor/descendant relations without loading a tree. */
  async selfAndAncestorIds(unitId: string, tx?: TransactionContext): Promise<string[]> {
    const ancestors = await this.repository.listAncestors(unitId, tx);
    return [unitId, ...[...ancestors].reverse().map((u) => u.id)];
  }

  /**
   * The Module 14 country linked to an administrative country (`legacy_country_id`), or undefined when none is linked. Only for the
   * consumers that still use Module 14 governorates (parent, student and teacher addresses): the composition root adapts through it.
   */
  async legacyCountryIdOf(countryId: string, tx?: TransactionContext): Promise<string | undefined> {
    const country = await this.repository.findCountry(countryId, tx);
    return country?.legacyCountryId ?? undefined;
  }

  async assertUsableUnitForCountry(unitId: string, requiredCountryId: string, tx?: TransactionContext): Promise<{ readonly name: string }> {
    const unit = await this.resolveUsableUnit(unitId, tx, requiredCountryId);
    return { name: unit.name };
  }

  async describeUnits(unitIds: readonly string[], locale: string, tx?: TransactionContext): Promise<Map<string, UnitReferenceDto>> {
    const result = new Map<string, UnitReferenceDto>();
    const ids = [...new Set(unitIds)];
    if (ids.length === 0) return result;
    const units = await this.repository.findUnits(ids, tx);
    if (units.length === 0) return result;
    // Ancestors: one recursive read per distinct unit would be N+1, so the ancestor chains are resolved by walking parents in batches (depth, not rows).
    const known = new Map<string, UnitRecord>(units.map((u) => [u.id, u]));
    let frontier = [...new Set(units.map((u) => u.parentId).filter((p): p is string => p !== null && !known.has(p)))];
    for (let depth = 0; frontier.length > 0 && depth < 50; depth += 1) {
      const parents = await this.repository.findUnits(frontier, tx);
      for (const p of parents) known.set(p.id, p);
      frontier = [...new Set(parents.map((p) => p.parentId).filter((p): p is string => p !== null && !known.has(p)))];
    }
    const schemeIds = [...new Set(units.map((u) => u.schemeId))];
    const typesByScheme = new Map(await Promise.all(schemeIds.map(async (id) => [id, new Map((await this.repository.listDivisionTypes(id, tx)).map((t) => [t.id, t]))] as const)));
    const countries = new Map<string, CountryRecord>();
    for (const countryId of new Set(units.map((u) => u.countryId))) {
      const c = await this.repository.findCountry(countryId, tx);
      if (c) countries.set(countryId, c);
    }
    for (const unit of units) {
      const country = countries.get(unit.countryId);
      const types = typesByScheme.get(unit.schemeId);
      if (!country || !types) continue;
      const chain = buildLocaleChain(locale, country.defaultLocale);
      const chainOf: UnitRecord[] = [];
      for (let cursor: UnitRecord | undefined = unit, guard = 0; cursor && guard < 50; guard += 1) {
        chainOf.unshift(cursor);
        cursor = cursor.parentId ? known.get(cursor.parentId) : undefined;
      }
      const describe = (u: UnitRecord) => ({ id: u.id, name: this.unitName(u, chain), divisionType: this.toTypeSummary(types.get(u.divisionTypeId) as DivisionTypeRecord, chain) });
      const self = describe(unit);
      result.set(unit.id, { ...self, country: { id: country.id, iso2: country.iso2, name: this.toCountryDto(country, locale).name }, path: chainOf.map(describe) });
    }
    return result;
  }

  // ---- helpers ----
  private async requireVisibleUnit(unitId: string): Promise<UnitRecord> {
    const unit = await this.repository.findUnit(unitId);
    // An inactive unit is not revealed by the public reads (same answer as an unknown id).
    if (!unit || !isUnitUsable(unit, this.today())) throw administrativeGeographyError('ADMINISTRATIVE_UNIT_NOT_FOUND');
    return unit;
  }

  private filterOf(request: UnitListRequest, today: string) {
    return {
      ...(request.search ? { search: request.search } : {}),
      ...(request.divisionTypeId ? { divisionTypeId: request.divisionTypeId } : {}),
      locale: request.locale,
      today,
    };
  }

  private unitName(unit: UnitRecord, chain: readonly string[]): string {
    return pickTranslation(unit.translations, chain)?.name ?? unit.name;
  }

  private toChildType(type: DivisionTypeRecord, chain: readonly string[], hasUnits: boolean): ChildTypeDto {
    return { ...this.toTypeSummary(type, chain), hasUnits };
  }

  private async toSummaries(units: readonly UnitRecord[], typeById: ReadonlyMap<string, DivisionTypeRecord>, chain: readonly string[], today: string): Promise<UnitSummaryDto[]> {
    const withChildren = await this.repository.unitIdsWithChildren(units.map((u) => u.id), today);
    return units.map((u) => {
      const type = typeById.get(u.divisionTypeId) as DivisionTypeRecord;
      return {
        id: u.id,
        code: u.code,
        name: this.unitName(u, chain),
        divisionType: this.toTypeSummary(type, chain),
        hasChildren: !type.isTerminal && withChildren.has(u.id),
        nextStep: !type.isTerminal && withChildren.has(u.id) ? 'SELECT_UNIT' : 'ENTER_LOCALITY',
        isTerminal: type.isTerminal,
        latitude: u.latitude,
        longitude: u.longitude,
      };
    });
  }
}
