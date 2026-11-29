# Administrative Geography (Module 41)

Status: IMPLEMENTED, **UNVERIFIED** (nothing was executed; see the 0.61.0 changelog entry). Additive: the existing Address system (Modules 14 and 15) is not modified.

## Principles
- **Data, not code.** No country, type name or depth is hard-coded in backend logic. Structure, rules, names and units are database rows; a country is added by a seed module only.
- **Side by side with Module 14.** Module 14 (`countries`, `governorates`, `centers`, `villages`) keeps serving addresses. New tables are prefixed `administrative_*`; `administrative_countries.legacy_country_id` optionally links a country to the Module 14 country (used to check that a school's unit belongs to its organization's country).
- **Localization.** Names come from translation tables. Fallback chain: requested locale → country default → `ar` → `en` → any translation. Type names are real names (Governorate / محافظة), never "Level N".

## Tables (migration `20261125100000-create-administrative-geography.js`)
| Table | Purpose |
|---|---|
| `administrative_countries` (+`_translations`) | ISO2/ISO3 unique, default locale, phone code, currency, `legacy_country_id` |
| `administrative_schemes` | versioned structure per country; exactly one default scheme per country (generated unique key) |
| `administrative_division_types` (+`_translations`) | types of a scheme (`governorate`, `markaz`…); `level` is presentation order only; `is_terminal` |
| `administrative_division_type_rules` | allowed parent type → child type (composite FKs keep both types in the scheme) |
| `administrative_units` (+`_translations`) | the tree; composite FKs force the same scheme/country for type, parent and unit; unique (parent, type, name); no own parent |
| `administrative_unit_identifiers` | official codes (type, value, source). None are seeded; not exposed publicly |
All foreign keys are RESTRICT; the migration only creates tables and its `down` drops only them. `20261125110000-schools-administrative-unit.js` adds the nullable `schools.administrative_unit_id` (index + RESTRICT FK); existing rows stay NULL.

Hierarchy is enforced twice: by `assertUnitPlacement` (root type, rule exists, same scheme/country, non-terminal parent, no self/ancestor parent) and by the database constraints. A unit's parent is immutable (no move operation), which prevents cycles.

## APIs (public, read-only, NOT paginated: list endpoints return every matching record; `Accept-Language`/`req.locale` selects names)
| Endpoint | Returns |
|---|---|
| `GET /api/v1/countries` | active countries (search over any translation) |
| `GET /api/v1/countries/:countryId/administrative-structure` | default scheme, localized division types, rules, root type ids |
| `GET /api/v1/countries/:countryId/administrative-units` | root units, `filter[divisionTypeId]`, `search`, `childTypes` (with `hasUnits`) |
| `GET /api/v1/administrative-units/:unitId` | unit, country, scheme, type, parent, ancestor `path`, allowed child types |
| `GET /api/v1/administrative-units/:unitId/children` | direct children only, same shape as roots |
Errors: `ADMINISTRATIVE_COUNTRY_NOT_FOUND` (404), `_COUNTRY_INACTIVE`, `_UNIT_NOT_FOUND` (404), `_UNIT_INACTIVE`, `_UNIT_COUNTRY_MISMATCH`, `_UNIT_SCHEME_NOT_ACTIVE`, `_HIERARCHY_INVALID`, `_SEED_INVALID` (400/validation), messages in ar/en.

**Locality free text (0.62.0).** Official levels come from the database; everything after the last formal level is user-entered text. Each unit (summary and details) carries `nextStep`: `SELECT_UNIT` while usable child units exist, `ENTER_LOCALITY` when it is the last formal level. The client then shows ONE free-text field (village, ezba, nagaa, neighborhood or any local name) and never a village selector or registry. No country, type or depth is hard-coded: the last level is whatever the country's seeded hierarchy ends with (Egypt/Minya: Samalut; another country may have more levels). Persistence: the final unit goes to `schools.administrative_unit_id`; the locality text goes to the existing free-text `schools.village_name` (never into `administrative_unit_id`). The shared address contract requires a free-text center whenever a village text is given, so when a unit and a locality are sent without a center the school service fills `center_name` with the unit's own name (Module 15 is unchanged). Saved result for Egypt → Minya → Samalut + "أسطال": unit Samalut, `center_name` "سمالوط", `village_name` "أسطال", read as: مصر، محافظة المنيا، مركز سمالوط، قرية أسطال.

**Cascading selector contract:** call `administrative-structure` once, then `administrative-units` for the roots; after each choice call `/:unitId/children`. Use `childTypes` to label the next selector ("Markaz", "Village"…) and `hasUnits` to tell "allowed but not populated" from "nothing here"; an empty `items` with no `childTypes` means a terminal unit. Depth is whatever the country defines.

## Schools integration
- `schools.administrative_unit_id` nullable; validated server-side (exists, ACTIVE and in validity window, belongs to the country's default scheme, country matches the organization's country via `legacy_country_id`). Type and scheme are never accepted from the client.
- Accepted on create/submit (`administrativeUnitId`); `PUT /schools/:id/administrative-unit` sets/clears it (not for REJECTED schools); responses carry `administrativeUnitId` and a localized `administrativeUnit` (type, country, path).
- Filtering: `GET /schools?filter[countryId]=…&filter[administrativeUnitId]=…&filter[includeDescendants]=true` — descendants via a recursive CTE in the database (depth ≤ 50); `includeDescendants` without a unit is 400. Authorization is unchanged: the list is still limited to the caller's own organizations/school.
- Boundaries: Module 16 defines a port (`AdministrativeUnitPort`, `AdministrativeUnitDescriber`) and imports nothing from Module 41; `src/config/schools.ts` wires Module 41's service and the CTE.

## Seeding
`npm run seed:administrative-geography -- EG` (see `src/app/cli/seed-administrative-geography-cli.ts`). `SeedCountryGeography` validates the module without a database first (a malformed module writes nothing), then upserts by natural keys inside one unit of work: country (ISO2), scheme (code+version), types (code), rules, units (parent+type+name), translations and identifiers. Re-running creates nothing and never overwrites existing rows (including `legacy_country_id`).

### Egypt coverage and gaps (honest)
Seeded: country EG/EGY/+20/EGP, one default scheme, types governorate, markaz, qism (code `police_section`), city, district (hayy) — there is deliberately NO village type — with rules (governorate → markaz | qism | city; markaz → city; qism → district; city → district), the **27 governorates** and, for Minya only, its units (below) (Arabic names from the list already approved in Module 14; English names are conventional transliterations, not verified official translations).
NOT seeded: markaz/qism/cities of the other 26 governorates, districts, localities and official codes — nothing was invented. The type rules are configuration that still needs confirmation against the CAPMAS classification. To add data later, extend `units` (or merge a second file) in `src/modules/41-administrative-geography/domain/reference/seeds/egypt.ts` and re-run the seed.

## How to add a new country (seed module only)
1. Create `src/modules/41-administrative-geography/domain/reference/seeds/<country>.ts` exporting a `CountrySeedModule`: `iso2`, `country` (iso3, default locale, translations, optional `legacyCountryName`), `scheme`, `divisionTypes` (code, level, isTerminal, translated names), `rules` (parent → child) and `units` (nested `children`). Use only verified data; add `code`/`identifiers` only with a source.
2. Register it in `seeds/index.ts`.
3. Run `npm run seed:administrative-geography -- <ISO2>`.
No service, handler, migration or route changes are needed; the APIs, structure endpoint, selectors and school validation work from the rows. (Tests use synthetic countries to prove this.)

## Tests (written, NOT executed)
`tests/unit/administrative-geography/*` (locale chain, hierarchy rules, seed validation/idempotency, service), `tests/unit/schools/school-administrative-unit.test.ts` (school integration, descendants filter, isolation), `tests/api-docs/conformance/administrative-geography.test.ts`, `tests/db/administrative-geography.test.ts` (constraints, CTE, Address tables unchanged). Run `npm test`, `npm run api:verify`, `npm run test:db`.

## Minya Governorate seed (0.62.0)
Under governorate المنيا (Minya), parent = the governorate for all ten:
| Unit (ar / en) | Division type | Parent |
|---|---|---|
| العدوة / Al-Adwa | markaz | Minya Governorate |
| مغاغة / Maghagha | markaz | Minya Governorate |
| بني مزار / Beni Mazar | markaz | Minya Governorate |
| مطاي / Matai | markaz | Minya Governorate |
| سمالوط / Samalut (ONE markaz) | markaz | Minya Governorate |
| المنيا / Minya | markaz | Minya Governorate |
| أبو قرقاص / Abu Qurqas | markaz | Minya Governorate |
| ملوي / Mallawi | markaz | Minya Governorate |
| دير مواس / Deir Mawas | markaz | Minya Governorate |
| المنيا الجديدة / New Minya | city | Minya Governorate (NOT a markaz) |

**Sources.** (1) Minya Governorate portal, investment page (minia.gov.eg/New_Investment/Minia_requirements.aspx): the governorate is divided into 9 markaz (the nine names above), "in addition to مدينة المنيا الجديدة". (2) State Information Service (sis.gov.eg, Minya page): 9 markaz, 9 cities, 61 rural local units. (3) New Urban Communities Authority (newcities.gov.eg, New Minya page): second-generation new city, established by Prime Minister decree 278 of 1986, administered by an NUCA city agency. (4) Presidential decree 422/2022 (Minya Ahlia University) refers to "مدينة المنيا الجديدة بمحافظة المنيا". Discovery aids only (not definitive): CAPMAS census tables, Wikipedia, citypopulation.de, police and electoral news.

**New Minya.** Seeded once, as a `city` whose parent is the governorate: the governorate portal lists it as a city beside (not inside) the markaz, and NUCA/decree 278/1986 created it as a city. CAPMAS statistical tables and the 2025 constituency tables call it "قسم المنيا الجديدة"; that is a statistical/police-station/electoral unit, not proof of a local-administration Qism (the Local Administration Law's units are governorate, markaz, city, hayy, village), so no Qism record was created and there is no duplicate. **Needs confirmation with the Ministry of Local Development**; if a Qism classification is later confirmed, change the record's type instead of adding a second one.

**Not seeded (insufficient verification):** Qism أول/ثان/ثالث المنيا and Qism ملوي (known only from CAPMAS statistical and police lists); the nine markaz-seat cities (they are the markaz capitals, seeding them would force a duplicate level); any hayy (none verified); shiyakha/neighborhoods; Samalut East/West; all official codes. **Never seeded by design:** villages, ezbas, kafr, nagaa/hamlets, tabi' units and the earlier 54-village list.


## Organizations and schools (0.63.0)
Organizations and schools use this module as their only address system: a required `administrativeUnitId` plus a free-text `villageName`. An organization's `countryId` is an `administrative_countries.id`; a school's country is its organization's, and its unit must belong to that country's default active scheme. Composite foreign keys `(administrative_unit_id, country_id) -> administrative_units(id, country_id)` enforce this in the database. `administrative_countries.legacy_country_id` remains only so that parents/students/teachers (Module 15 + Module 14) keep working. Run order: `npm run db:migrate`, `npm run seed:administrative-geography`, then the organization bootstrap.

## Assignable units and ancestor chains (0.65.0)
`AdministrativeGeographyService.resolveAssignableUnit(unitId, tx, requiredCountryId)` = `resolveUsableUnit` plus: the unit's division type is active and NOT terminal (`ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE` otherwise). Which levels can be management areas is therefore configured data of the country's hierarchy; villages/localities are terminal and can never be managed. `selfAndAncestorIds(unitId, tx)` returns the unit and its ancestors, used by Module 16 to decide ancestor/descendant overlap and whether a school's unit lies inside an assigned area. No Egyptian level, name or id is referenced by this code.
