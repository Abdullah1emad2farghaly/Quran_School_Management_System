'use strict';

/**
 * 0.94.0 (owner decision of 2026-12-21), Module 30 (Exams): the points each error costs. When the School Manager creates an exam they set how much one hidden error
 * (لحن خفي), one clear error (لحن جلي) and one prompt (استفتاح) take off a question; the system then computes each question's score from the examiner's counters
 * (maximum - deductions, never below 0). The three columns are NULL for an exam created before 0.94.0 (its scores stay the ones the examiner typed).
 * Additive and non-destructive; CHECK: the three together, each 0..max_score. `down` refuses (changes nothing) once an exam has deductions.
 */
module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('ALTER TABLE exams ADD COLUMN hidden_error_deduction DECIMAL(6,2) NULL, ADD COLUMN clear_error_deduction DECIMAL(6,2) NULL, ADD COLUMN prompt_deduction DECIMAL(6,2) NULL');
    await q(`ALTER TABLE exams ADD CONSTRAINT ck_exams_error_deductions CHECK (
      (hidden_error_deduction IS NULL AND clear_error_deduction IS NULL AND prompt_deduction IS NULL)
      OR (hidden_error_deduction IS NOT NULL AND clear_error_deduction IS NOT NULL AND prompt_deduction IS NOT NULL
          AND hidden_error_deduction >= 0 AND clear_error_deduction >= 0 AND prompt_deduction >= 0
          AND hidden_error_deduction <= max_score AND clear_error_deduction <= max_score AND prompt_deduction <= max_score))`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    const [rows] = await q('SELECT id FROM exams WHERE hidden_error_deduction IS NOT NULL LIMIT 1');
    if (rows.length > 0) throw new Error('Cannot revert: exams already have error deductions (their scores depend on them). Nothing was changed.');
    await q('ALTER TABLE exams DROP CONSTRAINT ck_exams_error_deductions');
    await q('ALTER TABLE exams DROP COLUMN prompt_deduction, DROP COLUMN clear_error_deduction, DROP COLUMN hidden_error_deduction');
  },
};
