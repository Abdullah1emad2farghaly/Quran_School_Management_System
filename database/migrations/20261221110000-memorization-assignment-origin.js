'use strict';

/**
 * 0.94.0 (owner decision of 2026-12-21), Module 27 (Memorization): «إعادة» for memorization. `memorization_assignments.origin` = MANUAL (every existing row: the Teacher
 * defined it) or REPEAT (the Teacher pressed «إعادة»: the same range as the session's own assignment, given as the next session's assignment). Additive; `down` refuses
 * (changes nothing) once a REPEAT assignment exists.
 */
module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q("ALTER TABLE memorization_assignments ADD COLUMN origin VARCHAR(16) NOT NULL DEFAULT 'MANUAL' AFTER status");
    await q("ALTER TABLE memorization_assignments ADD CONSTRAINT ck_memorization_assignment_origin CHECK (origin IN ('MANUAL', 'REPEAT'))");
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    const [rows] = await q("SELECT id FROM memorization_assignments WHERE origin <> 'MANUAL' LIMIT 1");
    if (rows.length > 0) throw new Error('Cannot revert: repeat assignments exist (their origin would be lost). Nothing was changed.');
    await q('ALTER TABLE memorization_assignments DROP CONSTRAINT ck_memorization_assignment_origin');
    await q('ALTER TABLE memorization_assignments DROP COLUMN origin');
  },
};
