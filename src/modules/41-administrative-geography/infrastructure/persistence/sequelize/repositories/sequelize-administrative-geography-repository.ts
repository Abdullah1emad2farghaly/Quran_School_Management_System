import { QueryTypes, UniqueConstraintError, ForeignKeyConstraintError, type Sequelize } from 'sequelize';
import type { TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { CountryRecord, DivisionTypeRecord, RuleRecord, SchemeRecord, UnitRecord } from '../../../../application/dto/administrative-geography-dto';
import type { AdministrativeGeographyRepository, NewUnit, UnitListFilter } from '../../../../application/ports/administrative-geography-repository';
import { administrativeGeographyError } from '../../../../domain/errors/administrative-geography-errors';
import { newUuid } from '../../../../../00-shared-kernel/public';

type Queryable = Pick<Sequelize, 'query'>;
type Row = Record<string, unknown>;

/** Usable = ACTIVE and inside the validity window (`:today` is a business date, YYYY-MM-DD). */
const USABLE = (alias: string) => `${alias}.status = 'ACTIVE' AND (${alias}.valid_from IS NULL OR ${alias}.valid_from <= :today) AND (${alias}.valid_to IS NULL OR ${alias}.valid_to >= :today)`;
const MAX_DEPTH = 50;
const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (c) => `\\${c}`);
const asDate = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const bool = (v: unknown): boolean => v === true || v === 1 || v === '1';

/**
 * The recursive CTE that selects a unit and ALL its descendants, for OTHER modules to filter their own tables in ONE database round trip
 * (no tree is ever loaded into application memory). `rootParam` is the name of the named replacement holding the unit id. Depth is bounded.
 */
export function administrativeSubtreeCte(rootParam: string): string {
  return `WITH RECURSIVE admin_subtree (id, depth) AS (
    SELECT id, 0 FROM administrative_units WHERE id = :${rootParam}
    UNION ALL
    SELECT u.id, t.depth + 1 FROM administrative_units u JOIN admin_subtree t ON u.parent_id = t.id WHERE t.depth < ${MAX_DEPTH}
  )`;
}

export class SequelizeAdministrativeGeographyRepository implements AdministrativeGeographyRepository {
  constructor(private readonly db: Queryable) {}

  private select<T = Row>(sql: string, replacements: Record<string, unknown>, tx?: TransactionContext): Promise<T[]> {
    return this.db.query(sql, { replacements, type: QueryTypes.SELECT, transaction: sequelizeTransactionOf(tx) ?? null }) as Promise<T[]>;
  }

  private async run(sql: string, replacements: Record<string, unknown>, tx: TransactionContext): Promise<void> {
    try {
      await this.db.query(sql, { replacements, transaction: sequelizeTransactionOf(tx) ?? null });
    } catch (error) {
      // The unique indexes and composite foreign keys are the final guard (the use case validates first).
      if (error instanceof UniqueConstraintError || error instanceof ForeignKeyConstraintError) throw administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
      throw error;
    }
  }

  // ---- mappers ----
  private async countries(rows: Row[], tx?: TransactionContext): Promise<CountryRecord[]> {
    if (rows.length === 0) return [];
    const translations = await this.select('SELECT country_id, locale, name, native_name FROM administrative_country_translations WHERE country_id IN (:ids) ORDER BY locale', { ids: rows.map((r) => r.id) }, tx);
    return rows.map((r) => ({
      id: String(r.id), iso2: String(r.iso2), iso3: String(r.iso3), phoneCode: (r.phone_code as string | null) ?? null, defaultLocale: String(r.default_locale),
      currencyCode: (r.currency_code as string | null) ?? null, legacyCountryId: (r.legacy_country_id as string | null) ?? null, isActive: bool(r.is_active),
      translations: translations.filter((t) => t.country_id === r.id).map((t) => ({ locale: String(t.locale), name: String(t.name), nativeName: (t.native_name as string | null) ?? null })),
    }));
  }

  private scheme(r: Row): SchemeRecord {
    return { id: String(r.id), countryId: String(r.country_id), code: String(r.code), name: String(r.name), version: String(r.version), isDefault: bool(r.is_default), isActive: bool(r.is_active), validFrom: asDate(r.valid_from), validTo: asDate(r.valid_to) };
  }

  private async types(rows: Row[], tx?: TransactionContext): Promise<DivisionTypeRecord[]> {
    if (rows.length === 0) return [];
    const translations = await this.select('SELECT division_type_id, locale, name, plural_name FROM administrative_division_type_translations WHERE division_type_id IN (:ids) ORDER BY locale', { ids: rows.map((r) => r.id) }, tx);
    return rows.map((r) => ({
      id: String(r.id), schemeId: String(r.scheme_id), code: String(r.code), level: Number(r.level), isTerminal: bool(r.is_terminal), isActive: bool(r.is_active),
      translations: translations.filter((t) => t.division_type_id === r.id).map((t) => ({ locale: String(t.locale), name: String(t.name), pluralName: (t.plural_name as string | null) ?? null })),
    }));
  }

  private async units(rows: Row[], tx?: TransactionContext): Promise<UnitRecord[]> {
    if (rows.length === 0) return [];
    const translations = await this.select('SELECT administrative_unit_id, locale, name, slug FROM administrative_unit_translations WHERE administrative_unit_id IN (:ids) ORDER BY locale', { ids: rows.map((r) => r.id) }, tx);
    return rows.map((r) => ({
      id: String(r.id), countryId: String(r.country_id), schemeId: String(r.scheme_id), divisionTypeId: String(r.division_type_id), parentId: (r.parent_id as string | null) ?? null,
      code: (r.code as string | null) ?? null, name: String(r.name), slug: (r.slug as string | null) ?? null, latitude: num(r.latitude), longitude: num(r.longitude),
      validFrom: asDate(r.valid_from), validTo: asDate(r.valid_to), status: r.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      translations: translations.filter((t) => t.administrative_unit_id === r.id).map((t) => ({ locale: String(t.locale), name: String(t.name), slug: (t.slug as string | null) ?? null })),
    }));
  }

  // ---- reads ----
  async listCountries(query: { search?: string; locale: string }, tx?: TransactionContext) {
    const search = query.search ? `%${escapeLike(query.search)}%` : null;
    const where = `c.is_active = 1 ${search ? `AND (c.iso2 LIKE :q OR c.iso3 LIKE :q OR EXISTS (SELECT 1 FROM administrative_country_translations x WHERE x.country_id = c.id AND (x.name LIKE :q OR x.native_name LIKE :q)))` : ''}`;
    const params = { q: search, locale: query.locale };
    const rows = await this.select(
      `SELECT c.* FROM administrative_countries c LEFT JOIN administrative_country_translations tl ON tl.country_id = c.id AND tl.locale = :locale
       WHERE ${where} ORDER BY COALESCE(tl.name, c.iso2), c.id`,
      params,
      tx,
    );
    return this.countries(rows, tx);
  }

  async findCountry(id: string, tx?: TransactionContext) {
    return (await this.countries(await this.select('SELECT * FROM administrative_countries WHERE id = :id', { id }, tx), tx))[0];
  }

  async findCountryByIso2(iso2: string, tx?: TransactionContext) {
    return (await this.countries(await this.select('SELECT * FROM administrative_countries WHERE iso2 = :iso2', { iso2 }, tx), tx))[0];
  }

  async findDefaultScheme(countryId: string, today: string, tx?: TransactionContext) {
    const rows = await this.select(
      `SELECT * FROM administrative_schemes WHERE country_id = :countryId AND is_default = 1 AND is_active = 1
       AND (valid_from IS NULL OR valid_from <= :today) AND (valid_to IS NULL OR valid_to >= :today) LIMIT 1`,
      { countryId, today },
      tx,
    );
    return rows[0] ? this.scheme(rows[0]) : undefined;
  }

  async findScheme(id: string, tx?: TransactionContext) {
    const rows = await this.select('SELECT * FROM administrative_schemes WHERE id = :id', { id }, tx);
    return rows[0] ? this.scheme(rows[0]) : undefined;
  }

  async listDivisionTypes(schemeId: string, tx?: TransactionContext) {
    return this.types(await this.select('SELECT * FROM administrative_division_types WHERE scheme_id = :schemeId ORDER BY level, code', { schemeId }, tx), tx);
  }

  async listRules(schemeId: string, tx?: TransactionContext): Promise<RuleRecord[]> {
    const rows = await this.select('SELECT id, scheme_id, parent_type_id, child_type_id FROM administrative_division_type_rules WHERE scheme_id = :schemeId', { schemeId }, tx);
    return rows.map((r) => ({ id: String(r.id), schemeId: String(r.scheme_id), parentTypeId: String(r.parent_type_id), childTypeId: String(r.child_type_id) }));
  }

  private async unitsOf(scopeSql: string, scope: Record<string, unknown>, q: UnitListFilter, tx?: TransactionContext) {
    const search = q.search ? `%${escapeLike(q.search)}%` : null;
    const where = `${scopeSql} AND ${USABLE('u')} ${q.divisionTypeId ? 'AND u.division_type_id = :typeId' : ''} ${
      search ? 'AND (u.name LIKE :q OR EXISTS (SELECT 1 FROM administrative_unit_translations x WHERE x.administrative_unit_id = u.id AND x.name LIKE :q))' : ''
    }`;
    const params = { ...scope, today: q.today, typeId: q.divisionTypeId ?? null, q: search, locale: q.locale };
    const rows = await this.select(
      `SELECT u.* FROM administrative_units u LEFT JOIN administrative_unit_translations tl ON tl.administrative_unit_id = u.id AND tl.locale = :locale
       WHERE ${where} ORDER BY COALESCE(tl.name, u.name), u.id`,
      params,
      tx,
    );
    return this.units(rows, tx);
  }

  listRootUnits(query: UnitListFilter & { schemeId: string }, tx?: TransactionContext) {
    return this.unitsOf('u.parent_id IS NULL AND u.scheme_id = :schemeId', { schemeId: query.schemeId }, query, tx);
  }

  listChildUnits(query: UnitListFilter & { parentId: string }, tx?: TransactionContext) {
    return this.unitsOf('u.parent_id = :parentId', { parentId: query.parentId }, query, tx);
  }

  async findUnit(id: string, tx?: TransactionContext) {
    return (await this.units(await this.select('SELECT * FROM administrative_units WHERE id = :id', { id }, tx), tx))[0];
  }

  async findUnits(ids: readonly string[], tx?: TransactionContext) {
    if (ids.length === 0) return [];
    return this.units(await this.select('SELECT * FROM administrative_units WHERE id IN (:ids)', { ids: [...ids] }, tx), tx);
  }

  async unitIdsWithChildren(ids: readonly string[], today: string, tx?: TransactionContext) {
    if (ids.length === 0) return new Set<string>();
    const rows = await this.select<{ parent_id: string }>(`SELECT DISTINCT u.parent_id FROM administrative_units u WHERE u.parent_id IN (:ids) AND ${USABLE('u')}`, { ids: [...ids], today }, tx);
    return new Set(rows.map((r) => String(r.parent_id)));
  }

  async typeIdsWithUnits(scope: { parentId: string } | { rootOfSchemeId: string }, today: string, tx?: TransactionContext) {
    const where = 'parentId' in scope ? 'u.parent_id = :scope' : 'u.parent_id IS NULL AND u.scheme_id = :scope';
    const rows = await this.select<{ division_type_id: string }>(`SELECT DISTINCT u.division_type_id FROM administrative_units u WHERE ${where} AND ${USABLE('u')}`, { scope: 'parentId' in scope ? scope.parentId : scope.rootOfSchemeId, today }, tx);
    return new Set(rows.map((r) => String(r.division_type_id)));
  }

  async listAncestors(unitId: string, tx?: TransactionContext) {
    const chain = await this.select<{ id: string; depth: number }>(
      `WITH RECURSIVE chain (id, parent_id, depth) AS (
         SELECT id, parent_id, 0 FROM administrative_units WHERE id = :unitId
         UNION ALL
         SELECT u.id, u.parent_id, c.depth + 1 FROM administrative_units u JOIN chain c ON u.id = c.parent_id WHERE c.depth < ${MAX_DEPTH}
       ) SELECT id, depth FROM chain WHERE depth > 0 ORDER BY depth DESC`,
      { unitId },
      tx,
    );
    if (chain.length === 0) return [];
    const byId = new Map((await this.findUnits(chain.map((c) => String(c.id)), tx)).map((u) => [u.id, u]));
    return chain.map((c) => byId.get(String(c.id))).filter((u): u is UnitRecord => u !== undefined);
  }

  // ---- idempotent writes ----
  insertCountry(c: Omit<CountryRecord, 'translations'>, tx: TransactionContext) {
    return this.run(
      `INSERT INTO administrative_countries (id, iso2, iso3, phone_code, default_locale, currency_code, legacy_country_id, is_active, created_at, updated_at)
       VALUES (:id, :iso2, :iso3, :phoneCode, :defaultLocale, :currencyCode, :legacyCountryId, :isActive, :now, :now)`,
      { ...c, isActive: c.isActive ? 1 : 0, now: new Date() },
      tx,
    );
  }

  async setLegacyCountryIfMissing(countryId: string, legacyCountryId: string, tx: TransactionContext) {
    await this.run('UPDATE administrative_countries SET legacy_country_id = :legacyCountryId, updated_at = :now WHERE id = :countryId AND legacy_country_id IS NULL', { countryId, legacyCountryId, now: new Date() }, tx);
  }

  async ensureCountryTranslation(countryId: string, t: { locale: string; name: string; nativeName: string | null }, tx: TransactionContext) {
    const exists = await this.select('SELECT 1 AS x FROM administrative_country_translations WHERE country_id = :countryId AND locale = :locale', { countryId, locale: t.locale }, tx);
    if (exists.length > 0) return false;
    await this.run('INSERT INTO administrative_country_translations (id, country_id, locale, name, native_name, created_at, updated_at) VALUES (:id, :countryId, :locale, :name, :nativeName, :now, :now)', { id: newUuid(), countryId, ...t, now: new Date() }, tx);
    return true;
  }

  async findSchemeByKey(countryId: string, code: string, version: string, tx?: TransactionContext) {
    const rows = await this.select('SELECT * FROM administrative_schemes WHERE country_id = :countryId AND code = :code AND version = :version', { countryId, code, version }, tx);
    return rows[0] ? this.scheme(rows[0]) : undefined;
  }

  async hasDefaultScheme(countryId: string, tx?: TransactionContext) {
    return (await this.select('SELECT 1 AS x FROM administrative_schemes WHERE country_id = :countryId AND is_default = 1 LIMIT 1', { countryId }, tx)).length > 0;
  }

  insertScheme(s: SchemeRecord, tx: TransactionContext) {
    return this.run(
      `INSERT INTO administrative_schemes (id, country_id, code, name, version, is_default, is_active, valid_from, valid_to, created_at, updated_at)
       VALUES (:id, :countryId, :code, :name, :version, :isDefault, :isActive, :validFrom, :validTo, :now, :now)`,
      { ...s, isDefault: s.isDefault ? 1 : 0, isActive: s.isActive ? 1 : 0, now: new Date() },
      tx,
    );
  }

  async findDivisionTypeByCode(schemeId: string, code: string, tx?: TransactionContext) {
    return (await this.types(await this.select('SELECT * FROM administrative_division_types WHERE scheme_id = :schemeId AND code = :code', { schemeId, code }, tx), tx))[0];
  }

  insertDivisionType(t: Omit<DivisionTypeRecord, 'translations'>, tx: TransactionContext) {
    return this.run(
      'INSERT INTO administrative_division_types (id, scheme_id, code, level, is_terminal, is_active, created_at, updated_at) VALUES (:id, :schemeId, :code, :level, :isTerminal, :isActive, :now, :now)',
      { ...t, isTerminal: t.isTerminal ? 1 : 0, isActive: t.isActive ? 1 : 0, now: new Date() },
      tx,
    );
  }

  async ensureDivisionTypeTranslation(typeId: string, t: { locale: string; name: string; pluralName: string | null }, tx: TransactionContext) {
    const exists = await this.select('SELECT 1 AS x FROM administrative_division_type_translations WHERE division_type_id = :typeId AND locale = :locale', { typeId, locale: t.locale }, tx);
    if (exists.length > 0) return false;
    await this.run('INSERT INTO administrative_division_type_translations (id, division_type_id, locale, name, plural_name, created_at, updated_at) VALUES (:id, :typeId, :locale, :name, :pluralName, :now, :now)', { id: newUuid(), typeId, ...t, now: new Date() }, tx);
    return true;
  }

  async ensureRule(rule: RuleRecord, tx: TransactionContext) {
    const exists = await this.select('SELECT 1 AS x FROM administrative_division_type_rules WHERE scheme_id = :schemeId AND parent_type_id = :parentTypeId AND child_type_id = :childTypeId', rule as unknown as Record<string, unknown>, tx);
    if (exists.length > 0) return false;
    await this.run('INSERT INTO administrative_division_type_rules (id, scheme_id, parent_type_id, child_type_id, created_at, updated_at) VALUES (:id, :schemeId, :parentTypeId, :childTypeId, :now, :now)', { ...rule, now: new Date() }, tx);
    return true;
  }

  async findUnitByNaturalKey(key: { schemeId: string; parentId: string | null; divisionTypeId: string; name: string }, tx?: TransactionContext) {
    const rows = await this.select(
      'SELECT * FROM administrative_units WHERE scheme_id = :schemeId AND division_type_id = :divisionTypeId AND name = :name AND parent_key = COALESCE(:parentId, :schemeId)',
      key,
      tx,
    );
    return (await this.units(rows, tx))[0];
  }

  async insertUnit(u: NewUnit, tx: TransactionContext) {
    await this.run(
      `INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, code, name, slug, latitude, longitude, valid_from, valid_to, status, created_at, updated_at)
       VALUES (:id, :countryId, :schemeId, :divisionTypeId, :parentId, :code, :name, :slug, :latitude, :longitude, :validFrom, :validTo, :status, :now, :now)`,
      { ...u, now: new Date() },
      tx,
    );
    for (const t of u.translations) await this.ensureUnitTranslation(u.id, t, tx);
  }

  async ensureUnitTranslation(unitId: string, t: { locale: string; name: string; slug: string | null }, tx: TransactionContext) {
    const exists = await this.select('SELECT 1 AS x FROM administrative_unit_translations WHERE administrative_unit_id = :unitId AND locale = :locale', { unitId, locale: t.locale }, tx);
    if (exists.length > 0) return false;
    await this.run('INSERT INTO administrative_unit_translations (id, administrative_unit_id, locale, name, slug, created_at, updated_at) VALUES (:id, :unitId, :locale, :name, :slug, :now, :now)', { id: newUuid(), unitId, ...t, now: new Date() }, tx);
    return true;
  }

  async ensureUnitIdentifier(unitId: string, i: { type: string; value: string; source: string; isPrimary: boolean }, tx: TransactionContext) {
    const exists = await this.select('SELECT 1 AS x FROM administrative_unit_identifiers WHERE administrative_unit_id = :unitId AND identifier_type = :type AND identifier_value = :value', { unitId, type: i.type, value: i.value }, tx);
    if (exists.length > 0) return false;
    await this.run(
      'INSERT INTO administrative_unit_identifiers (id, administrative_unit_id, identifier_type, identifier_value, source, is_primary, created_at, updated_at) VALUES (:id, :unitId, :type, :value, :source, :isPrimary, :now, :now)',
      { id: newUuid(), unitId, type: i.type, value: i.value, source: i.source, isPrimary: i.isPrimary ? 1 : 0, now: new Date() },
      tx,
    );
    return true;
  }
}
