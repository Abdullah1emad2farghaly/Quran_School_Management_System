'use strict';

/**
 * Student gender (0.80.0, owner decision of 2026-12-07).
 *
 * - `students.gender`: MALE or FEMALE. NULLABLE on purpose: the students registered before this change have no gender and none is invented for
 *   them; the application requires a gender for every NEW student (API and Excel import) and lets it be set later through the student update.
 *   A CHECK allows only NULL, 'MALE' or 'FEMALE'.
 * - `student_history.previous_gender` / `new_gender`: the history of a gender correction (same pattern as the name and the join date).
 *
 * Additive and non-destructive: no row is changed or deleted. `down` drops the three columns (the gender data is lost on rollback).
 */
module.exports = {
  async up(queryInterface) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql('ALTER TABLE students ADD COLUMN gender VARCHAR(6) NULL AFTER national_id');
    await sql("ALTER TABLE students ADD CONSTRAINT ck_students_gender CHECK (gender IS NULL OR gender IN ('MALE', 'FEMALE'))");
    await sql('ALTER TABLE student_history ADD COLUMN previous_gender VARCHAR(6) NULL, ADD COLUMN new_gender VARCHAR(6) NULL');
    await sql("ALTER TABLE student_history ADD CONSTRAINT ck_student_history_gender CHECK ((previous_gender IS NULL OR previous_gender IN ('MALE', 'FEMALE')) AND (new_gender IS NULL OR new_gender IN ('MALE', 'FEMALE')))");
  },

  async down(queryInterface) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await sql('ALTER TABLE student_history DROP CONSTRAINT ck_student_history_gender');
    await sql('ALTER TABLE student_history DROP COLUMN previous_gender, DROP COLUMN new_gender');
    await sql('ALTER TABLE students DROP CONSTRAINT ck_students_gender');
    await sql('ALTER TABLE students DROP COLUMN gender');
  },
};
