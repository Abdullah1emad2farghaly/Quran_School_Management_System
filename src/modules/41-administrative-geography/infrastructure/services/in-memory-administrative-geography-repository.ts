import { newUuid, type TransactionContext } from '../../../00-shared-kernel/public';
import type { CountryRecord, DivisionTypeRecord, RuleRecord, SchemeRecord, UnitRecord } from '../../application/dto/administrative-geography-dto';
import type { AdministrativeGeographyRepository, NewUnit, UnitListFilter } from '../../application/ports/administrative-geography-repository';
import { administrativeGeographyError } from '../../domain/errors/administrative-geography-errors';
import { isUnitUsable } from '../../domain/services/unit-hierarchy';

const contains = (haystack: readonly string[], needle: string | undefined): boolean => needle === undefined || haystack.some((h) => h.toLocaleLowerCase().includes(needle.toLocaleLowerCase()));

/**
 * In-memory implementation for unit tests (same rules as the SQL one, including the database's integrity: unique natural keys, the same
 * country/scheme for a parent, and RESTRICT-like behaviour). Not for production.
 */
export class InMemoryAdministrativeGeographyRepository implements AdministrativeGeographyRepository {
  readonly countries = new Map<string, CountryRecord>();
  readonly schemes = new Map<string, SchemeRecord>();
  readonly types = new Map<string, DivisionTypeRecord>();
  readonly rules = new Map<string, RuleRecord>();
  readonly units = new Map<string, UnitRecord>();
  readonly identifiers: { unitId: string; type: string; value: string; source: string; isPrimary: boolean }[] = [];

  // ---- reads ----
  async listCountries(query: { search?: string; locale: string }) {
    const rows = [...this.countries.values()]
      .filter((c) => c.isActive && contains([c.iso2, c.iso3, ...c.translations.flatMap((t) => [t.name, t.nativeName ?? ''])], query.search))
      .sort((a, b) => (a.translations.find((t) => t.locale === query.locale)?.name ?? a.iso2).localeCompare(b.translations.find((t) => t.locale === query.locale)?.name ?? b.iso2) || a.id.localeCompare(b.id));
    return rows;
  }
  async findCountry(id: string) {
    return this.countries.get(id);
  }
  async findDefaultScheme(countryId: string, today: string) {
    return [...this.schemes.values()].find((s) => s.countryId === countryId && s.isDefault && s.isActive && (s.validFrom === null || s.validFrom <= today) && (s.validTo === null || s.validTo >= today));
  }
  async findScheme(id: string) {
    return this.schemes.get(id);
  }
  async listDivisionTypes(schemeId: string) {
    return [...this.types.values()].filter((t) => t.schemeId === schemeId);
  }
  async listRules(schemeId: string) {
    return [...this.rules.values()].filter((r) => r.schemeId === schemeId);
  }
  private matching(units: UnitRecord[], q: UnitListFilter) {
    const rows = units
      .filter((u) => isUnitUsable(u, q.today))
      .filter((u) => q.divisionTypeId === undefined || u.divisionTypeId === q.divisionTypeId)
      .filter((u) => contains([u.name, ...u.translations.map((t) => t.name)], q.search))
      .sort((a, b) => (a.translations.find((t) => t.locale === q.locale)?.name ?? a.name).localeCompare(b.translations.find((t) => t.locale === q.locale)?.name ?? b.name) || a.id.localeCompare(b.id));
    return rows;
  }
  async listRootUnits(query: UnitListFilter & { schemeId: string }) {
    return this.matching([...this.units.values()].filter((u) => u.schemeId === query.schemeId && u.parentId === null), query);
  }
  async listChildUnits(query: UnitListFilter & { parentId: string }) {
    return this.matching([...this.units.values()].filter((u) => u.parentId === query.parentId), query);
  }
  async findUnit(id: string) {
    return this.units.get(id);
  }
  async findUnits(ids: readonly string[]) {
    return ids.map((id) => this.units.get(id)).filter((u): u is UnitRecord => u !== undefined);
  }
  async unitIdsWithChildren(ids: readonly string[], today: string) {
    const wanted = new Set(ids);
    return new Set([...this.units.values()].filter((u) => u.parentId !== null && wanted.has(u.parentId) && isUnitUsable(u, today)).map((u) => u.parentId as string));
  }
  async typeIdsWithUnits(scope: { parentId: string } | { rootOfSchemeId: string }, today: string) {
    const rows = [...this.units.values()].filter((u) => isUnitUsable(u, today) && ('parentId' in scope ? u.parentId === scope.parentId : u.parentId === null && u.schemeId === scope.rootOfSchemeId));
    return new Set(rows.map((u) => u.divisionTypeId));
  }
  async listAncestors(unitId: string) {
    const chain: UnitRecord[] = [];
    let cursor = this.units.get(unitId);
    for (let guard = 0; cursor?.parentId && guard < 50; guard += 1) {
      cursor = this.units.get(cursor.parentId);
      if (cursor) chain.unshift(cursor);
    }
    return chain;
  }

  // ---- writes ----
  async findCountryByIso2(iso2: string) {
    return [...this.countries.values()].find((c) => c.iso2 === iso2);
  }
  async insertCountry(country: Omit<CountryRecord, 'translations'>) {
    if ([...this.countries.values()].some((c) => c.iso2 === country.iso2 || c.iso3 === country.iso3)) throw administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
    this.countries.set(country.id, { ...country, translations: [] });
  }
  async setLegacyCountryIfMissing(countryId: string, legacyCountryId: string) {
    const c = this.countries.get(countryId);
    if (c && c.legacyCountryId === null) this.countries.set(countryId, { ...c, legacyCountryId });
  }
  async ensureCountryTranslation(countryId: string, t: { locale: string; name: string; nativeName: string | null }) {
    const c = this.countries.get(countryId);
    if (!c || c.translations.some((x) => x.locale === t.locale)) return false;
    this.countries.set(countryId, { ...c, translations: [...c.translations, t] });
    return true;
  }
  async findSchemeByKey(countryId: string, code: string, version: string) {
    return [...this.schemes.values()].find((s) => s.countryId === countryId && s.code === code && s.version === version);
  }
  async hasDefaultScheme(countryId: string) {
    return [...this.schemes.values()].some((s) => s.countryId === countryId && s.isDefault);
  }
  async insertScheme(scheme: SchemeRecord) {
    if (scheme.isDefault && [...this.schemes.values()].some((s) => s.countryId === scheme.countryId && s.isDefault)) throw administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
    this.schemes.set(scheme.id, scheme);
  }
  async findDivisionTypeByCode(schemeId: string, code: string) {
    return [...this.types.values()].find((t) => t.schemeId === schemeId && t.code === code);
  }
  async insertDivisionType(type: Omit<DivisionTypeRecord, 'translations'>) {
    this.types.set(type.id, { ...type, translations: [] });
  }
  async ensureDivisionTypeTranslation(typeId: string, t: { locale: string; name: string; pluralName: string | null }) {
    const type = this.types.get(typeId);
    if (!type || type.translations.some((x) => x.locale === t.locale)) return false;
    this.types.set(typeId, { ...type, translations: [...type.translations, t] });
    return true;
  }
  async ensureRule(rule: RuleRecord) {
    if ([...this.rules.values()].some((r) => r.schemeId === rule.schemeId && r.parentTypeId === rule.parentTypeId && r.childTypeId === rule.childTypeId)) return false;
    this.rules.set(rule.id, rule);
    return true;
  }
  async findUnitByNaturalKey(key: { schemeId: string; parentId: string | null; divisionTypeId: string; name: string }) {
    return [...this.units.values()].find((u) => u.schemeId === key.schemeId && u.parentId === key.parentId && u.divisionTypeId === key.divisionTypeId && u.name === key.name);
  }
  async insertUnit(unit: NewUnit) {
    const parent = unit.parentId ? this.units.get(unit.parentId) : undefined;
    // The database's composite foreign keys: the parent must exist and be in the same scheme (hence the same country); the type in the same scheme.
    if (unit.parentId && (!parent || parent.schemeId !== unit.schemeId || parent.id === unit.id)) throw administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
    const scheme = this.schemes.get(unit.schemeId);
    const type = this.types.get(unit.divisionTypeId);
    if (!scheme || scheme.countryId !== unit.countryId || !type || type.schemeId !== unit.schemeId) throw administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
    if (await this.findUnitByNaturalKey({ schemeId: unit.schemeId, parentId: unit.parentId, divisionTypeId: unit.divisionTypeId, name: unit.name })) throw administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
    this.units.set(unit.id, { ...unit, translations: unit.translations.map((t) => ({ ...t })) });
  }
  async ensureUnitTranslation(unitId: string, t: { locale: string; name: string; slug: string | null }) {
    const unit = this.units.get(unitId);
    if (!unit || unit.translations.some((x) => x.locale === t.locale)) return false;
    this.units.set(unitId, { ...unit, translations: [...unit.translations, t] });
    return true;
  }
  async ensureUnitIdentifier(unitId: string, i: { type: string; value: string; source: string; isPrimary: boolean }) {
    if (this.identifiers.some((x) => x.unitId === unitId && x.type === i.type && x.value === i.value)) return false;
    this.identifiers.push({ unitId, ...i });
    return true;
  }

  // ---- test helpers (a deactivation is the only retirement; there is no delete) ----
  setUnitStatus(id: string, status: 'ACTIVE' | 'INACTIVE'): void {
    const u = this.units.get(id);
    if (u) this.units.set(id, { ...u, status });
  }
  setCountryActive(id: string, isActive: boolean): void {
    const c = this.countries.get(id);
    if (c) this.countries.set(id, { ...c, isActive });
  }
  static newId(): string {
    return newUuid();
  }
}
export type { TransactionContext };
