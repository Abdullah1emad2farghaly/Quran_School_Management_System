'use strict';
const { TABLE_OPTIONS, uuidPrimaryKey, uuidColumn } = require('../helpers.cjs');

/**
 * 0.96.0 (owner decisions of 2026-12-23), Module 43 (QSMS Intelligence, Phase 1): the CONFIGURABLE alert settings. No foreign keys to other modules' tables (§14). No data of
 * any other module is copied here: the analytics are computed from the owning modules on every request.
 * - `intelligence_alert_policies`: one row per organization that configured it; `allow_school_override` = may the School Managers customise the rules of their school (an
 *   organization without a row: not allowed).
 * - `intelligence_alert_rules`: the organization DEFAULTS (`school_id` NULL, `scope_key` 'ORGANIZATION') and the school OVERRIDES (`scope_key` = the school id), one row per rule
 *   code and level: UNIQUE (organization_id, scope_key, rule_code). `params_json` holds the parameter VALUES the manager chose (validated against the rule catalog in code).
 *   CHECK: `scope_key` is 'ORGANIZATION' exactly when `school_id` is NULL, otherwise it equals `school_id`.
 *
 * Additive only. `down` refuses (and changes nothing) once any policy or rule was saved; otherwise it drops the two new tables.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await queryInterface.createTable(
      'intelligence_alert_policies',
      {
        organization_id: { type: Sequelize.CHAR(36), allowNull: false, primaryKey: true },
        allow_school_override: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        updated_by: uuidColumn(Sequelize),
        created_at: { type: Sequelize.DATE(3), allowNull: false },
        updated_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );

    await queryInterface.createTable(
      'intelligence_alert_rules',
      {
        id: uuidPrimaryKey(Sequelize),
        organization_id: uuidColumn(Sequelize),
        school_id: { type: Sequelize.CHAR(36), allowNull: true },
        scope_key: { type: Sequelize.CHAR(36), allowNull: false },
        rule_code: { type: Sequelize.STRING(48), allowNull: false },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false },
        params_json: { type: Sequelize.TEXT, allowNull: false },
        created_by: uuidColumn(Sequelize),
        created_at: { type: Sequelize.DATE(3), allowNull: false },
        updated_by: uuidColumn(Sequelize),
        updated_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex('intelligence_alert_rules', ['organization_id', 'scope_key', 'rule_code'], { unique: true, name: 'uq_intelligence_alert_rule' });
    await queryInterface.addIndex('intelligence_alert_rules', ['school_id'], { name: 'ix_intelligence_alert_rule_school' });
    await sql(
      "ALTER TABLE intelligence_alert_rules ADD CONSTRAINT ck_intelligence_alert_rule_scope CHECK ((school_id IS NULL AND scope_key = 'ORGANIZATION') OR (school_id IS NOT NULL AND scope_key = school_id))",
    );
    await sql(
      "ALTER TABLE intelligence_alert_rules ADD CONSTRAINT ck_intelligence_alert_rule_code CHECK (rule_code IN ('EVALUATION_DECLINE', 'EVALUATION_IMPROVEMENT', 'HIGH_ABSENCE_RATE', 'ABSENCES_IN_PERIOD', 'ATTENDED_WITHOUT_EVALUATION'))",
    );
  },

  async down(queryInterface) {
    const [[policies], [rules]] = await Promise.all([
      queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM intelligence_alert_policies'),
      queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM intelligence_alert_rules'),
    ]);
    if (Number(policies[0].n) > 0 || Number(rules[0].n) > 0) {
      throw new Error('Cannot revert: QSMS Intelligence alert settings were saved. Nothing was changed.');
    }
    await queryInterface.dropTable('intelligence_alert_rules');
    await queryInterface.dropTable('intelligence_alert_policies');
  },
};
