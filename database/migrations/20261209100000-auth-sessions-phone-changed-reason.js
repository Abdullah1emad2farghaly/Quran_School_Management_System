'use strict';

/**
 * 0.81.0 (owner decision of 2026-12-09): a School Manager can correct the login phone of a Parent / Teacher account that belongs only to their schools. Every session of the
 * account is then revoked with the NEW revoke reason `PHONE_CHANGED` (Module 10). This migration only widens the CHECK of `auth_sessions.revoked_reason` to allow it.
 *
 * Additive and non-destructive: no row is changed. The constraint is dropped and re-added in the same way as 20261105100000 (MariaDB 10.2+ / MySQL 8.0.19+).
 * `down` refuses (and changes nothing) while a session revoked for PHONE_CHANGED exists, because the old CHECK would reject that row.
 */
const REASONS = ['LOGIN_REPLACED', 'LOGOUT', 'LOGOUT_ALL', 'USER_DEACTIVATED', 'PASSWORD_RESET', 'REFRESH_TOKEN_REUSE', 'SESSION_EXPIRED', 'DEVICE_REVOKED', 'PASSWORD_CHANGED'];
const NEW_REASON = 'PHONE_CHANGED';
const list = (values) => values.map((v) => `'${v}'`).join(',');

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('ALTER TABLE auth_sessions DROP CONSTRAINT ck_auth_sessions_reason');
    await q(`ALTER TABLE auth_sessions ADD CONSTRAINT ck_auth_sessions_reason CHECK (revoked_reason IS NULL OR revoked_reason IN (${list([...REASONS, NEW_REASON])}))`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    const [rows] = await q(`SELECT id FROM auth_sessions WHERE revoked_reason = '${NEW_REASON}' LIMIT 1`);
    if (rows.length > 0) {
      throw new Error('Cannot revert: sessions exist that were revoked for PHONE_CHANGED. Resolve them manually first (nothing was changed).');
    }
    await q('ALTER TABLE auth_sessions DROP CONSTRAINT ck_auth_sessions_reason');
    await q(`ALTER TABLE auth_sessions ADD CONSTRAINT ck_auth_sessions_reason CHECK (revoked_reason IS NULL OR revoked_reason IN (${list(REASONS)}))`);
  },
};
