/**
 * Real-database fixture helper: creates an administrative country (optionally linked to a Module 14 country through
 * `legacy_country_id`), its default scheme, one terminal division type and one unit, using plain INSERTs inside the
 * caller's (rolled-back) transaction. Used by the DB tests that create organizations and schools.
 */
import { randomUUID } from 'node:crypto';

export interface AdminUnitFixture {
  readonly countryId: string;
  readonly schemeId: string;
  readonly typeId: string;
  readonly unitId: string;
}

type Run = (sql: string, replacements?: Record<string, unknown>) => Promise<void>;

/** `iso2`/`iso3` must be unique per call (two capital letters / three capital letters). */
export async function createAdministrativeUnitFixture(run: Run, options: { iso2: string; iso3: string; legacyCountryId?: string | null; unitName?: string }): Promise<AdminUnitFixture> {
  const f: AdminUnitFixture = { countryId: randomUUID(), schemeId: randomUUID(), typeId: randomUUID(), unitId: randomUUID() };
  const now = 'UTC_TIMESTAMP(3)';
  await run(
    `INSERT INTO administrative_countries (id, iso2, iso3, default_locale, legacy_country_id, is_active, created_at, updated_at)
     VALUES (:id, :iso2, :iso3, 'en', :legacy, 1, ${now}, ${now})`,
    { id: f.countryId, iso2: options.iso2, iso3: options.iso3, legacy: options.legacyCountryId ?? null },
  );
  await run(
    `INSERT INTO administrative_schemes (id, country_id, code, name, version, is_default, is_active, created_at, updated_at)
     VALUES (:id, :country, 'default', 'Test scheme', 'v1', 1, 1, ${now}, ${now})`,
    { id: f.schemeId, country: f.countryId },
  );
  await run(
    `INSERT INTO administrative_division_types (id, scheme_id, code, level, is_terminal, is_active, created_at, updated_at)
     VALUES (:id, :scheme, 'town', 1, 1, 1, ${now}, ${now})`,
    { id: f.typeId, scheme: f.schemeId },
  );
  await run(
    `INSERT INTO administrative_units (id, country_id, scheme_id, division_type_id, parent_id, name, status, created_at, updated_at)
     VALUES (:id, :country, :scheme, :type, NULL, :name, 'ACTIVE', ${now}, ${now})`,
    { id: f.unitId, country: f.countryId, scheme: f.schemeId, type: f.typeId, name: options.unitName ?? 'Test unit' },
  );
  return f;
}

/** Two random, valid ISO codes for a fixture (the columns are UNIQUE, and a rolled-back run leaves nothing behind). */
export function randomIso(): { iso2: string; iso3: string } {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const a = letter() + letter();
  return { iso2: a, iso3: `${a}${letter()}` };
}
