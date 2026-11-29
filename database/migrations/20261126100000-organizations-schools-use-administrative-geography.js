'use strict';

/**
 * Organizations and schools take their address from Module 41 (Administrative Geography) instead of Module 14 (Geography).
 *
 * - `organizations.country_id` / `schools.country_id` now hold an `administrative_countries.id` (they held a `countries.id`).
 *   Existing values are converted through `administrative_countries.legacy_country_id`; if any row cannot be converted the migration STOPS
 *   BEFORE changing anything and lists the rows (a business decision, never guessed).
 * - `organizations.administrative_unit_id` is new. Both tables reference the unit with a COMPOSITE foreign key (unit, country) ->
 *   `administrative_units (id, country_id)`, so a unit of another country can never be stored, whatever the application does.
 *   Nullable only so that rows stored before this change stay valid; the application requires a unit for every new organization and school.
 * - The Module 14 links are dropped from these two tables: foreign keys to `governorates` / `countries`, and the
 *   village-needs-center check. The columns `governorate_id` (schools) / `governorate_id`, `center_name` (both) are kept as NULLABLE legacy
 *   columns that the application no longer reads or writes (nothing is deleted); `village_name` stays and holds the free-text locality.
 * - Module 14 / 15 tables, parents' and students' addresses are not touched.
 * Forward-only: the converted ids cannot be mapped back reliably.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);

    // 1. Preflight (nothing is changed when it fails): every country in use must have a Module 41 counterpart.
    for (const table of ['organizations', 'schools']) {
      const [unmapped] = await sql(
        `SELECT DISTINCT t.country_id AS country_id FROM ${table} t
          WHERE t.country_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM administrative_countries a WHERE a.legacy_country_id = t.country_id OR a.id = t.country_id)
          LIMIT 20`,
      );
      if (unmapped.length > 0) {
        throw new Error(
          `Migration stopped: ${table} use country id(s) without an administrative country (administrative_countries.legacy_country_id). ` +
            'Run npm run seed:administrative-geography first (it links the existing country), then run the migration again. First values: ' +
            JSON.stringify(unmapped),
        );
      }
    }

    // 2. Drop the Module 14 links of these two tables (the school -> organization composite key is re-created below).
    for (const [table, name] of [
      ['schools', 'fk_schools_org_country'],
      ['schools', 'fk_schools_gov_country'],
      ['schools', 'fk_schools_governorate'],
      ['schools', 'fk_schools_administrative_unit'],
      ['organizations', 'fk_organizations_country'],
      ['organizations', 'fk_organizations_governorate'],
    ]) {
      await sql(`ALTER TABLE ${table} DROP FOREIGN KEY ${name}`);
    }
    await sql('ALTER TABLE organizations DROP CONSTRAINT ck_organizations_village_needs_center');
    await sql('ALTER TABLE schools DROP CONSTRAINT ck_schools_village_needs_center');
    await sql('ALTER TABLE schools MODIFY governorate_id CHAR(36) NULL');

    // 3. Convert the stored country ids (Module 14 -> Module 41).
    for (const table of ['organizations', 'schools']) {
      await sql(`UPDATE ${table} t JOIN administrative_countries a ON a.legacy_country_id = t.country_id SET t.country_id = a.id`);
    }

    // 4. New references.
    await sql('ALTER TABLE administrative_units ADD UNIQUE KEY uq_admin_units_id_country (id, country_id)');
    await queryInterface.addColumn('organizations', 'administrative_unit_id', { type: Sequelize.CHAR(36), allowNull: true, after: 'country_id' });
    await sql('ALTER TABLE organizations ADD KEY ix_organizations_administrative_unit (administrative_unit_id)');
    await sql(
      'ALTER TABLE organizations ADD CONSTRAINT fk_organizations_country FOREIGN KEY (country_id) REFERENCES administrative_countries (id) ON DELETE RESTRICT ON UPDATE RESTRICT',
    );
    await sql(
      `ALTER TABLE organizations ADD CONSTRAINT fk_organizations_administrative_unit FOREIGN KEY (administrative_unit_id, country_id)
         REFERENCES administrative_units (id, country_id) ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
    await sql(
      `ALTER TABLE schools ADD CONSTRAINT fk_schools_org_country FOREIGN KEY (organization_id, country_id)
         REFERENCES organizations (id, country_id) ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
    await sql(
      `ALTER TABLE schools ADD CONSTRAINT fk_schools_administrative_unit FOREIGN KEY (administrative_unit_id, country_id)
         REFERENCES administrative_units (id, country_id) ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
  },

  async down() {
    throw new Error('Forward-only migration: organizations-schools-use-administrative-geography cannot be undone (the converted country ids cannot be mapped back reliably).');
  },
};
