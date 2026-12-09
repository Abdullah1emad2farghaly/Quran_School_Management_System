'use strict';

/**
 * 0.81.0 (owner decision of 2026-12-09): the School Manager can CORRECT a student's National ID (a typing mistake), with a mandatory reason. The new value must still be
 * 14 digits and unique across the whole system (the existing CHECK `ck_students_national_id` and the existing unique index on `students.national_id` already guarantee
 * both; nothing changes on `students`).
 *
 * - `student_history.previous_national_id` / `new_national_id`: the history of a National ID correction (same pattern as the name, gender and join date), CHECKed to be
 *   NULL or 14 digits.
 *
 * Additive and non-destructive: no row is changed or deleted. `down` drops the two columns (the correction history of National IDs is lost on rollback).
 */
module.exports = {
  async up(queryInterface) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql('ALTER TABLE student_history ADD COLUMN previous_national_id CHAR(14) NULL, ADD COLUMN new_national_id CHAR(14) NULL');
    await sql(
      "ALTER TABLE student_history ADD CONSTRAINT ck_student_history_national_id CHECK ((previous_national_id IS NULL OR (CHAR_LENGTH(previous_national_id) = 14 AND previous_national_id REGEXP '^[0-9]+$')) AND (new_national_id IS NULL OR (CHAR_LENGTH(new_national_id) = 14 AND new_national_id REGEXP '^[0-9]+$')))",
    );
  },

  async down(queryInterface) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql('ALTER TABLE student_history DROP CONSTRAINT ck_student_history_national_id');
    await sql('ALTER TABLE student_history DROP COLUMN previous_national_id, DROP COLUMN new_national_id');
  },
};
