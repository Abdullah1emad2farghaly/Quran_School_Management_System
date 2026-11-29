'use strict';
const { TABLE_OPTIONS, uuidPrimaryKey, uuidColumn, auditTimestamps } = require('../helpers.cjs');

/**
 * Role + Entity + Permissions model (0.65.0).
 *
 * 1. `region_manager_assignments` (Module 16): ONE row per (user, organization, administrative unit) period, never deleted.
 *    `active` is 1 while current and NULL once revoked, so (user, organization, unit, active) allows ONE active row per exact unit and any
 *    number of revoked ones (same pattern as school_managers / teacher_schools). The unit is a Module 41 unit; its eligibility (not a
 *    terminal division type, country of the organization) is validated by the service through Module 41, and the composite rule that no
 *    two ACTIVE units of one user in one organization are ancestor/descendant of each other cannot be a plain constraint, so it is
 *    enforced by the service INSIDE a transaction that first locks the `region_manager_locks` row of (user, organization).
 * 2. `region_manager_locks`: one anchor row per (user, organization), created on first use (INSERT IGNORE) and locked FOR UPDATE by every
 *    assignment attempt, so two concurrent overlapping assignments are serialized and the second one sees the first.
 * 3. `auth_sessions.active_entity_id` (Module 10): the ACTIVE ENTITY of the session, validated against the account's CURRENT assignments on
 *    every request. NULL = none selected. What the id means follows from the active role (organization id, school id, region assignment id).
 * 4. Legacy roles GOVERNORATE_MANAGER / CENTER_MANAGER / VILLAGE_MANAGER are retired. No module ever stored the organization or the area
 *    of such a manager, so NO legacy assignment can be mapped to REGION_MANAGER without inventing data. Every ACTIVE legacy role row is
 *    therefore REVOKED (history kept: the rows stay, role_code unchanged) and written to `legacy_role_migration_exceptions` so the owner can
 *    re-assign the right people through the new assignment API. The role CHECK now lists the live roles and accepts a legacy code ONLY on a
 *    revoked row, so history stays valid while no new legacy assignment is possible. Sessions whose active_role is a retired code are
 *    cleared (the backend would ignore them anyway).
 *
 * Forward-only: the legacy rows are revoked, not deleted; `down` refuses (it would have to resurrect revoked roles).
 */
const LEGACY = ['GOVERNORATE_MANAGER', 'CENTER_MANAGER', 'VILLAGE_MANAGER'];
const LIVE = ['MAIN_ADMIN', 'ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER', 'PARENT', 'SUBSCRIPTION_COLLECTOR'];
const list = (codes) => codes.map((c) => `'${c}'`).join(',');

module.exports = {
  LEGACY,
  LIVE,

  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);

    await queryInterface.createTable(
      'region_manager_assignments',
      {
        id: uuidPrimaryKey(Sequelize),
        user_id: uuidColumn(Sequelize),
        organization_id: uuidColumn(Sequelize),
        administrative_unit_id: uuidColumn(Sequelize, { references: { model: 'administrative_units', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }),
        assigned_at: { type: Sequelize.DATE(3), allowNull: false },
        assigned_by: uuidColumn(Sequelize),
        revoked_at: { type: Sequelize.DATE(3), allowNull: true },
        revoked_by: uuidColumn(Sequelize, { allowNull: true }),
        active: { type: Sequelize.TINYINT, allowNull: true },
        version: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
        ...auditTimestamps(Sequelize),
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex('region_manager_assignments', ['user_id', 'organization_id', 'administrative_unit_id', 'active'], {
      unique: true,
      name: 'uq_region_assignments_active_unit',
    });
    await queryInterface.addIndex('region_manager_assignments', ['organization_id', 'active'], { name: 'ix_region_assignments_organization' });
    await queryInterface.addIndex('region_manager_assignments', ['user_id', 'active'], { name: 'ix_region_assignments_user' });
    await sql(
      `ALTER TABLE region_manager_assignments ADD CONSTRAINT ck_region_assignments_state CHECK (
         (active <=> 1 AND revoked_at IS NULL AND revoked_by IS NULL) OR (active IS NULL AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL))`,
    );

    await queryInterface.createTable(
      'region_manager_locks',
      {
        user_id: { ...uuidColumn(Sequelize), primaryKey: true },
        organization_id: { ...uuidColumn(Sequelize), primaryKey: true },
        created_at: { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP(3)') },
      },
      TABLE_OPTIONS,
    );

    await queryInterface.addColumn('auth_sessions', 'active_entity_id', { type: Sequelize.CHAR(36), allowNull: true });

    await queryInterface.createTable(
      'legacy_role_migration_exceptions',
      {
        id: uuidPrimaryKey(Sequelize),
        user_id: uuidColumn(Sequelize),
        legacy_role_code: { type: Sequelize.STRING(32), allowNull: false },
        source_assignment_id: uuidColumn(Sequelize),
        reason: { type: Sequelize.STRING(64), allowNull: false },
        migrated_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex('legacy_role_migration_exceptions', ['user_id'], { name: 'ix_legacy_role_exceptions_user' });

    // Record, then revoke, every ACTIVE legacy role row (nothing is deleted; the unmappable ones are reported, never guessed).
    await sql(
      `INSERT INTO legacy_role_migration_exceptions (id, user_id, legacy_role_code, source_assignment_id, reason, migrated_at)
       SELECT UUID(), r.user_id, r.role_code, r.id, 'NO_ORGANIZATION_OR_AREA_RECORDED', UTC_TIMESTAMP(3)
         FROM user_roles r WHERE r.role_code IN (${list(LEGACY)}) AND r.active = 1`,
    );
    await sql(
      `UPDATE user_roles
          SET revoked_at = UTC_TIMESTAMP(3), revoked_by = NULL, active = NULL, updated_at = UTC_TIMESTAMP(3), version = version + 1
        WHERE role_code IN (${list(LEGACY)}) AND active = 1`,
    );
    await sql(`UPDATE auth_sessions SET active_role = NULL WHERE active_role IN (${list(LEGACY)})`);

    await sql('ALTER TABLE user_roles DROP CONSTRAINT ck_user_roles_role');
    await sql(
      `ALTER TABLE user_roles ADD CONSTRAINT ck_user_roles_role CHECK (
         role_code IN (${list(LIVE)}) OR (role_code IN (${list(LEGACY)}) AND revoked_at IS NOT NULL))`,
    );
  },

  async down() {
    throw new Error('Forward-only migration: the legacy administrative roles were revoked and recorded in legacy_role_migration_exceptions; they are not resurrected.');
  },
};
