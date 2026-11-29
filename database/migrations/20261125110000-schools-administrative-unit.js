'use strict';

/**
 * Module 16 (Schools) x Module 41 (Administrative Geography): a school MAY reference one administrative unit.
 * Additive and backward compatible: a NULLABLE column, so every existing row stays valid and nothing is converted or backfilled;
 * `governorate_id`, `center_name`, `village_name` and the composite country keys are not touched (the Address rules stay as they are).
 * The foreign key is a real FK to `administrative_units` with RESTRICT (a unit used by a school can never be deleted).
 * The rule that the unit belongs to the school's country and to that country's default active scheme is a business rule checked by
 * the application (the school's country is a Module 14 id; the unit's country is linked to it through `administrative_countries.legacy_country_id`).
 * `down` is safe: it only drops the new column and its key.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await queryInterface.addColumn('schools', 'administrative_unit_id', { type: Sequelize.CHAR(36), allowNull: true });
    await sql('ALTER TABLE schools ADD KEY ix_schools_administrative_unit (administrative_unit_id)');
    await sql(
      'ALTER TABLE schools ADD CONSTRAINT fk_schools_administrative_unit FOREIGN KEY (administrative_unit_id) REFERENCES administrative_units (id) ON DELETE RESTRICT ON UPDATE RESTRICT',
    );
  },

  async down(queryInterface) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql('ALTER TABLE schools DROP FOREIGN KEY fk_schools_administrative_unit');
    await sql('ALTER TABLE schools DROP KEY ix_schools_administrative_unit');
    await queryInterface.removeColumn('schools', 'administrative_unit_id');
  },
};
