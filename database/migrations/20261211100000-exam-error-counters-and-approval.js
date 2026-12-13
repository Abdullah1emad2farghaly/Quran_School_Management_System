'use strict';

/**
 * 0.83.0 (owner decision of 2026-12-09), Module 30 (Exams):
 * - `exam_result_scores.hidden_errors` / `clear_errors` / `prompts`: per question, how many hidden tajweed errors (لحن خفي), clear tajweed errors (لحن جلي) and
 *   prompts (استفتاح) the student had, next to the score the examiner types (the score is NOT derived from them). NULL only for results recorded before 0.83.0
 *   (no number is invented for them). CHECK: all three NULL or all three set, each 0..1000.
 * - `exams.results_approved_at` / `results_approved_by`: the School Manager's approval of the exam's results (once, for the whole exam, after COMPLETED). Before it a
 *   Parent only learns that the child was examined; at approval each Parent receives the child's final total (or the absence).
 *   Existing COMPLETED / ENDED exams are marked approved at their completion time (`results_approved_by` NULL = approved by this migration): their parents already received
 *   the scores when the results were recorded, under the previous rule. Exams not completed yet need the new approval.
 *
 * Additive: no row is deleted, no existing value changes except the new columns. `down` refuses (and changes nothing) while a counter or a manager's approval exists.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await queryInterface.addColumn('exam_result_scores', 'hidden_errors', { type: Sequelize.INTEGER, allowNull: true });
    await queryInterface.addColumn('exam_result_scores', 'clear_errors', { type: Sequelize.INTEGER, allowNull: true });
    await queryInterface.addColumn('exam_result_scores', 'prompts', { type: Sequelize.INTEGER, allowNull: true });
    await sql(
      'ALTER TABLE exam_result_scores ADD CONSTRAINT ck_exam_result_scores_errors CHECK ((hidden_errors IS NULL AND clear_errors IS NULL AND prompts IS NULL) OR ' +
        '(hidden_errors IS NOT NULL AND clear_errors IS NOT NULL AND prompts IS NOT NULL AND hidden_errors BETWEEN 0 AND 1000 AND clear_errors BETWEEN 0 AND 1000 AND prompts BETWEEN 0 AND 1000))',
    );

    await queryInterface.addColumn('exams', 'results_approved_at', { type: Sequelize.DATE(3), allowNull: true });
    await queryInterface.addColumn('exams', 'results_approved_by', { type: Sequelize.CHAR(36), allowNull: true });
    await sql("ALTER TABLE exams ADD CONSTRAINT ck_exams_results_approved CHECK (results_approved_at IS NULL OR status IN ('COMPLETED', 'ENDED'))");
    await sql("UPDATE exams SET results_approved_at = completed_at WHERE status IN ('COMPLETED', 'ENDED') AND completed_at IS NOT NULL AND results_approved_at IS NULL");
  },

  async down(queryInterface) {
    const [[counters]] = await queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM exam_result_scores WHERE hidden_errors IS NOT NULL');
    const [[approvals]] = await queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM exams WHERE results_approved_by IS NOT NULL');
    if (Number(counters.n) > 0 || Number(approvals.n) > 0) {
      throw new Error('Refusing to roll back 20261211100000: recorded error counters or result approvals exist and would be lost.');
    }
    await queryInterface.sequelize.query('ALTER TABLE exams DROP CONSTRAINT ck_exams_results_approved');
    await queryInterface.removeColumn('exams', 'results_approved_by');
    await queryInterface.removeColumn('exams', 'results_approved_at');
    await queryInterface.sequelize.query('ALTER TABLE exam_result_scores DROP CONSTRAINT ck_exam_result_scores_errors');
    for (const column of ['prompts', 'clear_errors', 'hidden_errors']) await queryInterface.removeColumn('exam_result_scores', column);
  },
};
