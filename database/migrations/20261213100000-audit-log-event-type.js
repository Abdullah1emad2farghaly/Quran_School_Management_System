'use strict';

/**
 * 0.84.0 (owner decision of 2026-12-13), Module 35 (History & Audit): `audit_logs.event_type`, the audited domain event's type (for example `StudentStatusChanged`), so the
 * audit API can describe each record in a readable Arabic / English sentence.
 * Additive and nullable: the records written before this version keep NULL (they get a generic sentence). Nothing is back-filled: the audit trail is immutable (its
 * BEFORE UPDATE trigger rejects any change), and this migration changes no existing row. `down` refuses (and changes nothing) once a record carries an event type.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('audit_logs', 'event_type', { type: Sequelize.STRING(80), allowNull: true });
  },

  async down(queryInterface) {
    const [[row]] = await queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM audit_logs WHERE event_type IS NOT NULL');
    if (Number(row.n) > 0) throw new Error('Refusing to roll back 20261213100000: audit records carry an event type that would be lost.');
    await queryInterface.removeColumn('audit_logs', 'event_type');
  },
};
