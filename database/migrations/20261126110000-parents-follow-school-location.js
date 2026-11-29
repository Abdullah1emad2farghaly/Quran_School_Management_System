'use strict';

/**
 * A Parent's address now follows the school's administrative address (Module 41): the administrative unit is the unit of the school the Parent
 * is registered through, and only the last section (village / locality) is free text typed per Parent.
 *
 * - `parent_addresses.administrative_unit_id` (new, nullable CHAR(36)) with a RESTRICT foreign key to `administrative_units (id)`. Nullable only
 *   so that history rows stored before this change stay valid; the application always stores a unit for every new address.
 * - `governorate_id` / `governorate_name` (Module 14) become NULLABLE legacy columns that the application no longer reads or writes; `center_name`
 *   is likewise unused. Nothing is deleted or converted (the previous Module 14 governorate cannot be mapped to a unit reliably).
 * - the check `ck_parent_addresses_village` (a village only under a center) is dropped: the locality no longer needs a center text.
 * Forward-only.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement, replacements) => queryInterface.sequelize.query(statement, { replacements });
    const count = async (statement, replacements) => {
      const [rows] = await sql(statement, replacements);
      return Number(Object.values(rows[0])[0]);
    };
    // Idempotent: MariaDB DDL is not transactional, so a run that stopped half-way must be re-runnable.
    const hasColumn = (name) =>
      count("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parent_addresses' AND COLUMN_NAME = ?", [name]);
    const hasIndex = (name) =>
      count("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parent_addresses' AND INDEX_NAME = ?", [name]);
    const hasConstraint = (name) =>
      count("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parent_addresses' AND CONSTRAINT_NAME = ?", [name]);

    if (!(await hasColumn('administrative_unit_id'))) {
      await queryInterface.addColumn('parent_addresses', 'administrative_unit_id', { type: Sequelize.CHAR(36), allowNull: true, after: 'parent_id' });
    }
    if (!(await hasIndex('ix_parent_addresses_administrative_unit'))) {
      await sql('ALTER TABLE parent_addresses ADD KEY ix_parent_addresses_administrative_unit (administrative_unit_id)');
    }
    if (!(await hasConstraint('fk_parent_addresses_administrative_unit'))) {
      await sql(
        `ALTER TABLE parent_addresses ADD CONSTRAINT fk_parent_addresses_administrative_unit FOREIGN KEY (administrative_unit_id)
           REFERENCES administrative_units (id) ON DELETE RESTRICT ON UPDATE RESTRICT`,
      );
    }
    await sql('ALTER TABLE parent_addresses MODIFY governorate_id CHAR(36) NULL');
    await sql('ALTER TABLE parent_addresses MODIFY governorate_name VARCHAR(200) NULL');
    if (await hasConstraint('ck_parent_addresses_village')) {
      await sql('ALTER TABLE parent_addresses DROP CONSTRAINT ck_parent_addresses_village');
    }
  },

  async down() {
    throw new Error('Forward-only migration: parents-follow-school-location cannot be undone.');
  },
};
