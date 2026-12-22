'use strict';
const { TABLE_OPTIONS, uuidPrimaryKey, uuidColumn } = require('../helpers.cjs');

/**
 * 0.93.0 (owner decisions of 2026-12-20), Module 28 (Revision): the revision SYLLABUS and the Teacher's REPEAT marks. No foreign keys to other modules' tables (§14).
 * - `revision_assignments.origin` / `syllabus_id`: where an assignment comes from: MANUAL (the Teacher; every existing row), SYLLABUS (the next portion of a syllabus, given by
 *   the system when a session is COMPLETED) or SYLLABUS_REPEAT (the same assignment again: the Teacher marked a repeat). CHECK: MANUAL has no syllabus, the others have one.
 * - `revision_syllabi`: the syllabus of a group (`student_id` NULL, GROUP mode) or of one student of an INDIVIDUAL group (`subject_key` = the student id, or 'GROUP'), defined only by
 *   the School Manager. `range_json` = the whole range (one or several parts) as Module 22 calculated it; each session is given `amount` units of `unit` from `next_position` (ayahs
 *   already given, in the syllabus order); `cycles_completed` counts the restarts. `active_slot` is 1 while ACTIVE and NULL once STOPPED, so UNIQUE (group_id, subject_key,
 *   active_slot) allows ONE active syllabus per subject and keeps every stopped one. Never deleted.
 * - `revision_syllabus_history`: APPEND-ONLY (DEFINED / CHANGED / STOPPED by the manager; ADVANCED / REPEATED by the system, `changed_by` NULL, with the session and the
 *   assignment). `seq` is the insertion order.
 * - `revision_repeat_marks`: the repeats the session's Teacher marked (`student_id` NULL = the whole GROUP-mode group). One ACTIVE mark per session and subject; a withdrawn one is
 *   kept as CANCELLED. Never deleted.
 *
 * Additive and non-destructive: existing assignments become MANUAL, nothing else changes. `down` refuses (and changes nothing) once a syllabus or a repeat mark exists.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql("ALTER TABLE revision_assignments ADD COLUMN origin VARCHAR(16) NOT NULL DEFAULT 'MANUAL' AFTER status, ADD COLUMN syllabus_id CHAR(36) NULL AFTER origin");
    await sql("ALTER TABLE revision_assignments ADD CONSTRAINT ck_revision_assignment_origin CHECK (origin IN ('MANUAL', 'SYLLABUS', 'SYLLABUS_REPEAT'))");
    await sql("ALTER TABLE revision_assignments ADD CONSTRAINT ck_revision_assignment_syllabus CHECK ((origin = 'MANUAL') = (syllabus_id IS NULL))");
    await queryInterface.addIndex('revision_assignments', ['syllabus_id'], { name: 'ix_revision_assignment_syllabus' });

    await queryInterface.createTable(
      'revision_syllabi',
      {
        id: uuidPrimaryKey(Sequelize),
        school_id: uuidColumn(Sequelize),
        group_id: uuidColumn(Sequelize),
        student_id: { type: Sequelize.CHAR(36), allowNull: true },
        subject_key: { type: Sequelize.CHAR(36), allowNull: false },
        range_json: { type: Sequelize.TEXT('long'), allowNull: false },
        unit: { type: Sequelize.STRING(16), allowNull: false },
        amount: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        next_position: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        total_ayahs: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        cycles_completed: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        status: { type: Sequelize.STRING(16), allowNull: false },
        active_slot: { type: Sequelize.TINYINT, allowNull: true },
        created_by: uuidColumn(Sequelize),
        created_at: { type: Sequelize.DATE(3), allowNull: false },
        updated_by: uuidColumn(Sequelize),
        updated_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex('revision_syllabi', ['group_id', 'subject_key', 'active_slot'], { unique: true, name: 'uq_revision_syllabus_active' });
    await queryInterface.addIndex('revision_syllabi', ['group_id', 'status'], { name: 'ix_revision_syllabus_group' });
    await sql("ALTER TABLE revision_syllabi ADD CONSTRAINT ck_revision_syllabus_status CHECK (status IN ('ACTIVE', 'STOPPED'))");
    await sql("ALTER TABLE revision_syllabi ADD CONSTRAINT ck_revision_syllabus_slot CHECK ((status = 'ACTIVE' AND COALESCE(active_slot, 0) = 1) OR (status = 'STOPPED' AND active_slot IS NULL))");
    await sql("ALTER TABLE revision_syllabi ADD CONSTRAINT ck_revision_syllabus_unit CHECK (unit IN ('AYAHS', 'PAGES', 'QUARTERS', 'SURAHS'))");
    await sql('ALTER TABLE revision_syllabi ADD CONSTRAINT ck_revision_syllabus_amount CHECK (amount >= 1 AND total_ayahs >= 1 AND next_position < total_ayahs)');

    await queryInterface.createTable(
      'revision_syllabus_history',
      {
        id: uuidPrimaryKey(Sequelize),
        syllabus_id: uuidColumn(Sequelize),
        action: { type: Sequelize.STRING(16), allowNull: false },
        session_id: { type: Sequelize.CHAR(36), allowNull: true },
        assignment_id: { type: Sequelize.CHAR(36), allowNull: true },
        previous_json: { type: Sequelize.TEXT('long'), allowNull: true },
        next_json: { type: Sequelize.TEXT('long'), allowNull: true },
        changed_by: { type: Sequelize.CHAR(36), allowNull: true },
        changed_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await sql('ALTER TABLE revision_syllabus_history ADD COLUMN seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY uq_revision_syllabus_history_seq (seq)');
    await queryInterface.addIndex('revision_syllabus_history', ['syllabus_id', 'seq'], { name: 'ix_revision_syllabus_history_syllabus' });
    await sql("ALTER TABLE revision_syllabus_history ADD CONSTRAINT ck_revision_syllabus_history_action CHECK (action IN ('DEFINED', 'CHANGED', 'STOPPED', 'ADVANCED', 'REPEATED'))");

    await queryInterface.createTable(
      'revision_repeat_marks',
      {
        id: uuidPrimaryKey(Sequelize),
        session_id: uuidColumn(Sequelize),
        school_id: uuidColumn(Sequelize),
        group_id: uuidColumn(Sequelize),
        student_id: { type: Sequelize.CHAR(36), allowNull: true },
        subject_key: { type: Sequelize.CHAR(36), allowNull: false },
        status: { type: Sequelize.STRING(16), allowNull: false },
        active_slot: { type: Sequelize.TINYINT, allowNull: true },
        marked_by: uuidColumn(Sequelize),
        marked_at: { type: Sequelize.DATE(3), allowNull: false },
        cancelled_by: { type: Sequelize.CHAR(36), allowNull: true },
        cancelled_at: { type: Sequelize.DATE(3), allowNull: true },
      },
      TABLE_OPTIONS,
    );
    await sql('ALTER TABLE revision_repeat_marks ADD COLUMN seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY uq_revision_repeat_marks_seq (seq)');
    await queryInterface.addIndex('revision_repeat_marks', ['session_id', 'subject_key', 'active_slot'], { unique: true, name: 'uq_revision_repeat_mark_active' });
    await sql("ALTER TABLE revision_repeat_marks ADD CONSTRAINT ck_revision_repeat_mark_slot CHECK ((status = 'ACTIVE' AND COALESCE(active_slot, 0) = 1 AND cancelled_at IS NULL) OR (status = 'CANCELLED' AND active_slot IS NULL AND cancelled_at IS NOT NULL))");
  },

  async down(queryInterface) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    const [syllabi] = await sql('SELECT id FROM revision_syllabi LIMIT 1');
    const [marks] = await sql('SELECT id FROM revision_repeat_marks LIMIT 1');
    if (syllabi.length > 0 || marks.length > 0) throw new Error('Cannot revert: revision syllabi or repeat marks exist (their history would be lost). Nothing was changed.');
    await queryInterface.dropTable('revision_repeat_marks');
    await queryInterface.dropTable('revision_syllabus_history');
    await queryInterface.dropTable('revision_syllabi');
    await queryInterface.removeIndex('revision_assignments', 'ix_revision_assignment_syllabus');
    await sql('ALTER TABLE revision_assignments DROP CONSTRAINT ck_revision_assignment_syllabus');
    await sql('ALTER TABLE revision_assignments DROP CONSTRAINT ck_revision_assignment_origin');
    await sql('ALTER TABLE revision_assignments DROP COLUMN syllabus_id, DROP COLUMN origin');
  },
};
