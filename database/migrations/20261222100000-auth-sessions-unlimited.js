'use strict';

/**
 * Module 10 (Sessions & JWT), Master Specification §25, approved AMENDMENT of 2026-12-22 (0.95.0): the number of concurrent active sessions
 * (devices) per account is NO LONGER LIMITED (it was three, migration 20261105100000, which is left untouched: history is never rewritten).
 *
 * Design kept: each ACTIVE session still occupies its own slot (1, 2, 3, ...) and a revoked session has slot NULL. Kept unchanged:
 *   - UNIQUE (user_id, slot)                     (two racing logins of one account can never take the same slot; the loser is retried)
 *   - CHECK state: active <=> slot IS NOT NULL   (a session holds a slot exactly while it is active)
 * Changed:
 *   - CHECK slot IS NULL OR slot BETWEEN 1 AND 3  ->  CHECK slot IS NULL OR slot >= 1
 *   - column slot TINYINT UNSIGNED (max 255)      ->  INT UNSIGNED
 *
 * Data: NOTHING is rewritten or deleted; every existing session keeps its slot (1..3) and state.
 * Order: the old range CHECK is dropped first (MariaDB checks it when the column is modified), then the column is widened, then the new CHECK is added.
 */
module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('ALTER TABLE auth_sessions DROP CONSTRAINT ck_auth_sessions_slot');
    await q('ALTER TABLE auth_sessions MODIFY slot INT UNSIGNED NULL');
    await q('ALTER TABLE auth_sessions ADD CONSTRAINT ck_auth_sessions_slot CHECK (slot IS NULL OR slot >= 1)');
  },

  /**
   * Going back to the three-session limit is only possible without revoking anyone. It REFUSES (and changes nothing) while any active session holds a
   * slot above 3: revoke those sessions (or let them expire) first.
   */
  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    const [above] = await q('SELECT id FROM auth_sessions WHERE slot > 3 LIMIT 1');
    if (above.length > 0) {
      throw new Error('Cannot revert: an account has more than three active sessions (a slot above 3). Revoke the extra sessions first (nothing was changed).');
    }
    await q('ALTER TABLE auth_sessions DROP CONSTRAINT ck_auth_sessions_slot');
    await q('ALTER TABLE auth_sessions MODIFY slot TINYINT UNSIGNED NULL');
    await q('ALTER TABLE auth_sessions ADD CONSTRAINT ck_auth_sessions_slot CHECK (slot IS NULL OR slot BETWEEN 1 AND 3)');
  },
};
