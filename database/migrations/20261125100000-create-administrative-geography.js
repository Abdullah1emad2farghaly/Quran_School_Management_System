'use strict';
const { TABLE_OPTIONS } = require('../helpers.cjs');

/**
 * Module 41 (Administrative Geography): a data-driven, country-agnostic administrative hierarchy. ADDITIVE and side by side with
 * Module 14 (Geography): no existing table, column, constraint or row is touched (the Address / Parent Address / Organization / School
 * geography keeps using Module 14). Nothing here knows any country: schemes, division types, their translations, the allowed
 * parent -> child type rules and the units themselves are rows.
 *
 * Names: the Module 14 tables `countries` / `governorates` / `centers` / `villages` already exist, so the new country tables are
 * `administrative_countries` / `administrative_country_translations`; the other tables use the logical names of the task.
 * Ids are CHAR(36) UUIDs (the project convention, helpers.cjs). `administrative_countries.legacy_country_id` optionally links a country
 * to its Module 14 row (real FK, RESTRICT) so a school's organization country (a Module 14 id) can be compared with a unit's country.
 *
 * Integrity is enforced by the database, not only by services:
 *  - one DEFAULT scheme per country: UNIQUE (country_id, default_flag) where default_flag = NULLIF(is_default, 0) is 1 for the default
 *    scheme and NULL otherwise (NULLs never collide, so any number of non-default schemes stays allowed); valid_to >= valid_from;
 *  - a division type belongs to one scheme; a rule's parent and child type must belong to the rule's scheme (composite foreign keys);
 *  - a unit's scheme must belong to the unit's country, its type to the unit's scheme (composite foreign keys), and its parent must be in
 *    the SAME scheme (self composite foreign key; hence also the same country). The allowed parent -> child TYPE rule, terminal types and
 *    cycles cannot be expressed as a foreign key: they are enforced by the application (`UnitHierarchyValidator`) and parent_id is never
 *    updated (units are inserted under an existing parent; there is no move operation), so a cycle cannot arise;
 *  - a unit cannot be its own parent; names are unique per (parent or scheme root, type): UNIQUE (parent_id, type, name) for children
 *    and UNIQUE (scheme_id, type, name, root_flag) for roots, where root_flag is 1 for a root (parent_id NULL) and NULL for a child;
 *  - GENERATED COLUMNS: MariaDB (10.5 and later, verified on 10.11 and 11.4) rejects, with error 1901, any generated-column expression
 *    that reads a CHAR(n) column through IF / COALESCE / IS NULL / CONCAT, although MariaDB 10.4 and MySQL accept it. The ids are CHAR(36)
 *    and are foreign-key targets, so the generated columns only use the numeric is_default and a plain comparison of parent_id with a
 *    constant (a NULL parent_id gives NULL, hence the ELSE branch), which every supported engine accepts;
 *  - RETRYABLE: this migration is not transactional (DDL auto-commits). If a run fails halfway, the tables it created are dropped
 *    before the error is rethrown; and a retry first removes the leftovers of an earlier failed run (see prepareRetry): only this
 *    migration's own nine tables, only if they are empty and no other table references them. Nothing else is touched;
 *  - nothing is ever physically deleted by the application: every foreign key is RESTRICT, retirement is status = INACTIVE.
 */

/** The nine tables this migration creates, in creation order (dropped in reverse order). Nothing else is ever dropped here. */
const OWNED_TABLES = [
  'administrative_countries',
  'administrative_country_translations',
  'administrative_schemes',
  'administrative_division_types',
  'administrative_division_type_translations',
  'administrative_division_type_rules',
  'administrative_units',
  'administrative_unit_translations',
  'administrative_unit_identifiers',
];

/**
 * A failed earlier run (DDL is not transactional) can leave some of OWNED_TABLES behind, which would make a retry fail with "table
 * already exists". Remove them, but only when that is provably lossless: every leftover is empty and no table outside the set refers to
 * one of them. Otherwise stop with a clear message instead of dropping anything.
 */
async function prepareRetry(queryInterface) {
  const q = (statement, replacements) => queryInterface.sequelize.query(statement, { replacements, type: 'SELECT' });
  const existing = (
    await q('SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (:tables)', { tables: OWNED_TABLES })
  ).map((row) => row.name);
  if (existing.length === 0) return;
  for (const table of existing) {
    const [row] = await q(`SELECT COUNT(*) AS total FROM \`${table}\``);
    if (Number(row.total) > 0) {
      throw new Error(`Migration 20261125100000: table ${table} already exists and contains rows; refusing to drop it. Resolve it manually.`);
    }
  }
  const outside = await q(
    'SELECT table_name AS name FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND referenced_table_name IN (:tables) AND table_name NOT IN (:tables)',
    { tables: OWNED_TABLES },
  );
  if (outside.length > 0) {
    throw new Error(`Migration 20261125100000: ${outside[0].name} references the leftover tables; refusing to drop them. Resolve it manually.`);
  }
  for (const table of [...OWNED_TABLES].reverse()) {
    if (existing.includes(table)) await queryInterface.dropTable(table);
  }
}

module.exports = {
  async up(queryInterface) {
    await prepareRetry(queryInterface);
    const created = [];
    try {
      await createTables(queryInterface, created);
    } catch (error) {
      for (const table of [...created].reverse()) await queryInterface.dropTable(table);
      throw error;
    }
  },

  async down(queryInterface) {
    for (const table of [...OWNED_TABLES].reverse()) {
      await queryInterface.dropTable(table);
    }
  },
};

async function createTables(queryInterface, created) {
    const sql = async (statement) => {
      await queryInterface.sequelize.query(statement);
      const match = /^CREATE TABLE (\w+)/.exec(statement);
      if (match) created.push(match[1]);
    };
    const options = `ENGINE=${TABLE_OPTIONS.engine} DEFAULT CHARSET=${TABLE_OPTIONS.charset} COLLATE=${TABLE_OPTIONS.collate}`;

    await sql(`CREATE TABLE administrative_countries (
      id CHAR(36) NOT NULL,
      iso2 CHAR(2) NOT NULL,
      iso3 CHAR(3) NOT NULL,
      phone_code VARCHAR(8) NULL,
      default_locale VARCHAR(10) NOT NULL,
      currency_code CHAR(3) NULL,
      legacy_country_id CHAR(36) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_countries_iso2 (iso2),
      UNIQUE KEY uq_admin_countries_iso3 (iso3),
      UNIQUE KEY uq_admin_countries_legacy (legacy_country_id),
      CONSTRAINT fk_admin_countries_legacy FOREIGN KEY (legacy_country_id) REFERENCES countries (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_countries_iso2 CHECK (BINARY iso2 REGEXP '^[A-Z]{2}$'),
      CONSTRAINT ck_admin_countries_iso3 CHECK (BINARY iso3 REGEXP '^[A-Z]{3}$'),
      CONSTRAINT ck_admin_countries_currency CHECK (currency_code IS NULL OR BINARY currency_code REGEXP '^[A-Z]{3}$'),
      CONSTRAINT ck_admin_countries_phone CHECK (phone_code IS NULL OR phone_code REGEXP '^\\\\+[0-9]{1,6}$')
    ) ${options}`);

    await sql(`CREATE TABLE administrative_country_translations (
      id CHAR(36) NOT NULL,
      country_id CHAR(36) NOT NULL,
      locale VARCHAR(10) NOT NULL,
      name VARCHAR(200) NOT NULL,
      native_name VARCHAR(200) NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_country_tr (country_id, locale),
      KEY ix_admin_country_tr_name (locale, name),
      CONSTRAINT fk_admin_country_tr_country FOREIGN KEY (country_id) REFERENCES administrative_countries (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_country_tr_name CHECK (CHAR_LENGTH(TRIM(name)) > 0)
    ) ${options}`);

    await sql(`CREATE TABLE administrative_schemes (
      id CHAR(36) NOT NULL,
      country_id CHAR(36) NOT NULL,
      code VARCHAR(64) NOT NULL,
      name VARCHAR(200) NOT NULL,
      version VARCHAR(32) NOT NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      valid_from DATE NULL,
      valid_to DATE NULL,
      default_flag TINYINT AS (NULLIF(is_default, 0)) STORED,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_schemes_code_version (country_id, code, version),
      UNIQUE KEY uq_admin_schemes_id_country (id, country_id),
      UNIQUE KEY uq_admin_schemes_one_default (country_id, default_flag),
      CONSTRAINT fk_admin_schemes_country FOREIGN KEY (country_id) REFERENCES administrative_countries (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_schemes_validity CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from),
      CONSTRAINT ck_admin_schemes_code CHECK (code REGEXP '^[a-z0-9_]+$')
    ) ${options}`);

    await sql(`CREATE TABLE administrative_division_types (
      id CHAR(36) NOT NULL,
      scheme_id CHAR(36) NOT NULL,
      code VARCHAR(64) NOT NULL,
      level SMALLINT NOT NULL,
      is_terminal TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_types_code (scheme_id, code),
      UNIQUE KEY uq_admin_types_id_scheme (id, scheme_id),
      CONSTRAINT fk_admin_types_scheme FOREIGN KEY (scheme_id) REFERENCES administrative_schemes (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_types_code CHECK (code REGEXP '^[a-z0-9_]+$'),
      CONSTRAINT ck_admin_types_level CHECK (level >= 0)
    ) ${options}`);

    await sql(`CREATE TABLE administrative_division_type_translations (
      id CHAR(36) NOT NULL,
      division_type_id CHAR(36) NOT NULL,
      locale VARCHAR(10) NOT NULL,
      name VARCHAR(200) NOT NULL,
      plural_name VARCHAR(200) NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_type_tr (division_type_id, locale),
      CONSTRAINT fk_admin_type_tr_type FOREIGN KEY (division_type_id) REFERENCES administrative_division_types (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_type_tr_name CHECK (CHAR_LENGTH(TRIM(name)) > 0)
    ) ${options}`);

    await sql(`CREATE TABLE administrative_division_type_rules (
      id CHAR(36) NOT NULL,
      scheme_id CHAR(36) NOT NULL,
      parent_type_id CHAR(36) NOT NULL,
      child_type_id CHAR(36) NOT NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_rules (scheme_id, parent_type_id, child_type_id),
      KEY ix_admin_rules_child (child_type_id),
      CONSTRAINT fk_admin_rules_parent FOREIGN KEY (parent_type_id, scheme_id) REFERENCES administrative_division_types (id, scheme_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT fk_admin_rules_child FOREIGN KEY (child_type_id, scheme_id) REFERENCES administrative_division_types (id, scheme_id) ON DELETE RESTRICT ON UPDATE RESTRICT
    ) ${options}`);

    await sql(`CREATE TABLE administrative_units (
      id CHAR(36) NOT NULL,
      country_id CHAR(36) NOT NULL,
      scheme_id CHAR(36) NOT NULL,
      division_type_id CHAR(36) NOT NULL,
      parent_id CHAR(36) NULL,
      code VARCHAR(64) NULL,
      name VARCHAR(200) NOT NULL,
      slug VARCHAR(220) NULL,
      latitude DECIMAL(9,6) NULL,
      longitude DECIMAL(9,6) NULL,
      valid_from DATE NULL,
      valid_to DATE NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
      root_flag TINYINT AS (IF(parent_id <> '', NULL, 1)) STORED,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_units_id_scheme (id, scheme_id),
      UNIQUE KEY uq_admin_units_root_name (scheme_id, division_type_id, name, root_flag),
      UNIQUE KEY uq_admin_units_child_name (parent_id, division_type_id, name),
      KEY ix_admin_units_country (country_id),
      KEY ix_admin_units_scheme_type (scheme_id, division_type_id),
      KEY ix_admin_units_parent (parent_id, status),
      KEY ix_admin_units_type (division_type_id),
      KEY ix_admin_units_status (status),
      KEY ix_admin_units_code (scheme_id, code),
      KEY ix_admin_units_name (name),
      CONSTRAINT fk_admin_units_scheme FOREIGN KEY (scheme_id, country_id) REFERENCES administrative_schemes (id, country_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT fk_admin_units_type FOREIGN KEY (division_type_id, scheme_id) REFERENCES administrative_division_types (id, scheme_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT fk_admin_units_parent FOREIGN KEY (parent_id, scheme_id) REFERENCES administrative_units (id, scheme_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_units_not_own_parent CHECK (parent_id IS NULL OR parent_id <> id),
      CONSTRAINT ck_admin_units_status CHECK (status IN ('ACTIVE', 'INACTIVE')),
      CONSTRAINT ck_admin_units_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
      CONSTRAINT ck_admin_units_validity CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from),
      CONSTRAINT ck_admin_units_latitude CHECK (latitude IS NULL OR (latitude BETWEEN -90 AND 90)),
      CONSTRAINT ck_admin_units_longitude CHECK (longitude IS NULL OR (longitude BETWEEN -180 AND 180))
    ) ${options}`);

    await sql(`CREATE TABLE administrative_unit_translations (
      id CHAR(36) NOT NULL,
      administrative_unit_id CHAR(36) NOT NULL,
      locale VARCHAR(10) NOT NULL,
      name VARCHAR(200) NOT NULL,
      slug VARCHAR(220) NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_unit_tr (administrative_unit_id, locale),
      KEY ix_admin_unit_tr_name (locale, name),
      CONSTRAINT fk_admin_unit_tr_unit FOREIGN KEY (administrative_unit_id) REFERENCES administrative_units (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_admin_unit_tr_name CHECK (CHAR_LENGTH(TRIM(name)) > 0)
    ) ${options}`);

    await sql(`CREATE TABLE administrative_unit_identifiers (
      id CHAR(36) NOT NULL,
      administrative_unit_id CHAR(36) NOT NULL,
      identifier_type VARCHAR(64) NOT NULL,
      identifier_value VARCHAR(128) NOT NULL,
      source VARCHAR(200) NOT NULL,
      is_primary TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_admin_unit_identifiers (administrative_unit_id, identifier_type, identifier_value),
      KEY ix_admin_unit_identifiers_value (identifier_type, identifier_value),
      CONSTRAINT fk_admin_unit_identifiers_unit FOREIGN KEY (administrative_unit_id) REFERENCES administrative_units (id) ON DELETE RESTRICT ON UPDATE RESTRICT
    ) ${options}`);
}
