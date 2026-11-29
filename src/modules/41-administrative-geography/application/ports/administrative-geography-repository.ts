import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { CountryRecord, DivisionTypeRecord, RuleRecord, SchemeRecord, UnitRecord } from '../dto/administrative-geography-dto';

export interface UnitListFilter {
  readonly search?: string;
  readonly divisionTypeId?: string;
  /** Locale used to order by the localized name (canonical name when the locale has no translation). */
  readonly locale: string;
  /** Business date (YYYY-MM-DD): only units whose validity window contains it are listed. */
  readonly today: string;
}

export interface NewUnit extends Omit<UnitRecord, 'translations'> {
  readonly translations: readonly { readonly locale: string; readonly name: string; readonly slug: string | null }[];
}

/**
 * Reads (all public lookups: ACTIVE data only, set-based, no N+1) and the idempotent writes used by country seed modules.
 * The repository knows NO country: everything it returns or stores is data.
 */
export interface AdministrativeGeographyRepository {
  // ---- reads ----
  /** Every ACTIVE country matching the search (no pagination), ordered by localized name. */
  listCountries(query: { search?: string; locale: string }, tx?: TransactionContext): Promise<CountryRecord[]>;
  findCountry(id: string, tx?: TransactionContext): Promise<CountryRecord | undefined>;
  /** The ACTIVE default scheme of a country whose validity window contains `today`. */
  findDefaultScheme(countryId: string, today: string, tx?: TransactionContext): Promise<SchemeRecord | undefined>;
  findScheme(id: string, tx?: TransactionContext): Promise<SchemeRecord | undefined>;
  listDivisionTypes(schemeId: string, tx?: TransactionContext): Promise<DivisionTypeRecord[]>;
  listRules(schemeId: string, tx?: TransactionContext): Promise<RuleRecord[]>;
  /** ALL ACTIVE root units (no parent) of a scheme (no pagination). */
  listRootUnits(query: UnitListFilter & { schemeId: string }, tx?: TransactionContext): Promise<UnitRecord[]>;
  /** ALL ACTIVE DIRECT children of a unit (never descendants; no pagination). */
  listChildUnits(query: UnitListFilter & { parentId: string }, tx?: TransactionContext): Promise<UnitRecord[]>;
  findUnit(id: string, tx?: TransactionContext): Promise<UnitRecord | undefined>;
  findUnits(ids: readonly string[], tx?: TransactionContext): Promise<UnitRecord[]>;
  /** Of `ids`, those that have at least one usable child (one query for the whole page). */
  unitIdsWithChildren(ids: readonly string[], today: string, tx?: TransactionContext): Promise<Set<string>>;
  /** The division types that really have a usable unit directly under `parentId` (or at the root of `schemeId` when parentId is null). */
  typeIdsWithUnits(scope: { parentId: string } | { rootOfSchemeId: string }, today: string, tx?: TransactionContext): Promise<Set<string>>;
  /** Ancestors of a unit from the root down to its parent (self excluded). Bounded recursion. */
  listAncestors(unitId: string, tx?: TransactionContext): Promise<UnitRecord[]>;

  // ---- idempotent writes (seed modules); existing rows are never changed or deleted ----
  findCountryByIso2(iso2: string, tx?: TransactionContext): Promise<CountryRecord | undefined>;
  insertCountry(country: Omit<CountryRecord, 'translations'>, tx: TransactionContext): Promise<void>;
  /** Sets the Module 14 link only while it is still empty (never overwrites). */
  setLegacyCountryIfMissing(countryId: string, legacyCountryId: string, tx: TransactionContext): Promise<void>;
  /** Inserts the translation only when the locale is missing for the country; returns whether it inserted. */
  ensureCountryTranslation(countryId: string, translation: { locale: string; name: string; nativeName: string | null }, tx: TransactionContext): Promise<boolean>;
  findSchemeByKey(countryId: string, code: string, version: string, tx?: TransactionContext): Promise<SchemeRecord | undefined>;
  /** True when the country already has a scheme flagged default (whatever its validity window). */
  hasDefaultScheme(countryId: string, tx?: TransactionContext): Promise<boolean>;
  insertScheme(scheme: SchemeRecord, tx: TransactionContext): Promise<void>;
  findDivisionTypeByCode(schemeId: string, code: string, tx?: TransactionContext): Promise<DivisionTypeRecord | undefined>;
  insertDivisionType(type: Omit<DivisionTypeRecord, 'translations'>, tx: TransactionContext): Promise<void>;
  ensureDivisionTypeTranslation(typeId: string, translation: { locale: string; name: string; pluralName: string | null }, tx: TransactionContext): Promise<boolean>;
  ensureRule(rule: RuleRecord, tx: TransactionContext): Promise<boolean>;
  findUnitByNaturalKey(key: { schemeId: string; parentId: string | null; divisionTypeId: string; name: string }, tx?: TransactionContext): Promise<UnitRecord | undefined>;
  insertUnit(unit: NewUnit, tx: TransactionContext): Promise<void>;
  ensureUnitTranslation(unitId: string, translation: { locale: string; name: string; slug: string | null }, tx: TransactionContext): Promise<boolean>;
  ensureUnitIdentifier(unitId: string, identifier: { type: string; value: string; source: string; isPrimary: boolean }, tx: TransactionContext): Promise<boolean>;
}
