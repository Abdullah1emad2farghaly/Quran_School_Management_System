'use strict';
const { TABLE_OPTIONS, uuidPrimaryKey, uuidColumn } = require('../helpers.cjs');

/**
 * 0.82.0 (owner decision of 2026-12-09), Module 24 (Class Sessions): a School Manager may assign a SUBSTITUTE Teacher to ONE session (the group's own Teacher did not come) and
 * remove it again (the group's Teacher arrived late).
 * - `class_sessions.substitute_teacher_id`: the CURRENT substitute of the session (NULL = none). While set, the substitute is the session's acting Teacher. A plain reference to
 *   Module 18 data (no foreign key to another module's table, §14). CHECK: never the group's own Teacher. Index for the Teacher's sessions and the reports.
 * - `class_session_substitutions`: the append-only history (ASSIGNED / REMOVED, the substitute, the manager, the optional reason, when). Never updated or deleted.
 * - `class_session_substitute_locks`: one lock row per Teacher (created on demand), so two concurrent assignments can never give the same Teacher two overlapping sessions.
 *
 * Additive and non-destructive: no existing row changes (every session starts without a substitute). `down` refuses (and changes nothing) while a substitution exists.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql('ALTER TABLE class_sessions ADD COLUMN substitute_teacher_id CHAR(36) NULL AFTER teacher_id');
    await sql('ALTER TABLE class_sessions ADD CONSTRAINT ck_class_sessions_substitute CHECK (substitute_teacher_id IS NULL OR substitute_teacher_id <> teacher_id)');
    await queryInterface.addIndex('class_sessions', ['substitute_teacher_id', 'scheduled_start'], { name: 'ix_class_sessions_substitute' });

    await queryInterface.createTable(
      'class_session_substitutions',
      {
        id: uuidPrimaryKey(Sequelize),
        session_id: uuidColumn(Sequelize, { references: { model: 'class_sessions', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }),
        action: { type: Sequelize.STRING(16), allowNull: false },
        substitute_teacher_id: uuidColumn(Sequelize),
        actor_id: uuidColumn(Sequelize),
        reason: { type: Sequelize.STRING(500), allowNull: true },
        occurred_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await sql('ALTER TABLE class_session_substitutions ADD COLUMN seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY uq_class_session_substitutions_seq (seq)');
    await queryInterface.addIndex('class_session_substitutions', ['session_id', 'seq'], { name: 'ix_class_session_substitutions_session' });
    await sql("ALTER TABLE class_session_substitutions ADD CONSTRAINT ck_class_session_substitutions_action CHECK (action IN ('ASSIGNED', 'REMOVED'))");

    await queryInterface.createTable('class_session_substitute_locks', { teacher_id: uuidPrimaryKey(Sequelize) }, TABLE_OPTIONS);
  },

  async down(queryInterface) {
    const [rows] = await queryInterface.sequelize.query('SELECT id FROM class_session_substitutions LIMIT 1');
    if (rows.length > 0) throw new Error('Cannot revert: session substitutions exist (their history would be lost). Nothing was changed.');
    await queryInterface.dropTable('class_session_substitute_locks');
    await queryInterface.dropTable('class_session_substitutions');
    await queryInterface.removeIndex('class_sessions', 'ix_class_sessions_substitute');
    await queryInterface.sequelize.query('ALTER TABLE class_sessions DROP CONSTRAINT ck_class_sessions_substitute');
    await queryInterface.sequelize.query('ALTER TABLE class_sessions DROP COLUMN substitute_teacher_id');
  },
};
