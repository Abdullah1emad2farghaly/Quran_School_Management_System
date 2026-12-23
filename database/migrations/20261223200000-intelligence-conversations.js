'use strict';
const { TABLE_OPTIONS, uuidPrimaryKey, uuidColumn } = require('../helpers.cjs');

/**
 * 0.97.0 (owner decisions of 2026-12-23), Module 43 (QSMS Intelligence, Phase 2): the AI conversations. No foreign keys to other modules' tables (§14).
 * - `intelligence_conversations`: one conversation of ONE user in ONE role and ONE active entity (`role_code`, `entity_id`); `context_json` = the aliases of the entities
 *   shown (ids and one-way name keys, never names or figures) and the last executed request. Deleted with its messages by the user, or after
 *   QSMS_AI_CONVERSATION_RETENTION_DAYS (default 90) without activity.
 * - `intelligence_messages`: the user's question (`text`) and, for the assistant, only `status`, `tool_name` and `tool_args_json` (owner decision: the answer is recomputed
 *   with the current permissions). `ai_invoked` counts the question in the daily quota. UNIQUE (conversation_id, seq).
 *
 * Additive only. `down` refuses (and changes nothing) once any conversation exists.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const sql = (statement) => queryInterface.sequelize.query(statement);
    await queryInterface.createTable(
      'intelligence_conversations',
      {
        id: uuidPrimaryKey(Sequelize),
        user_id: uuidColumn(Sequelize),
        role_code: { type: Sequelize.STRING(32), allowNull: false },
        entity_id: uuidColumn(Sequelize),
        title: { type: Sequelize.STRING(120), allowNull: true },
        context_json: { type: Sequelize.TEXT('medium'), allowNull: false },
        message_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        created_at: { type: Sequelize.DATE(3), allowNull: false },
        last_message_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex('intelligence_conversations', ['user_id', 'role_code', 'entity_id', 'last_message_at'], { name: 'ix_intelligence_conversation_owner' });
    await queryInterface.addIndex('intelligence_conversations', ['last_message_at'], { name: 'ix_intelligence_conversation_activity' });

    await queryInterface.createTable(
      'intelligence_messages',
      {
        id: uuidPrimaryKey(Sequelize),
        conversation_id: uuidColumn(Sequelize),
        user_id: uuidColumn(Sequelize),
        seq: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        role: { type: Sequelize.STRING(16), allowNull: false },
        text: { type: Sequelize.TEXT, allowNull: true },
        language: { type: Sequelize.STRING(2), allowNull: false },
        status: { type: Sequelize.STRING(32), allowNull: true },
        tool_name: { type: Sequelize.STRING(32), allowNull: true },
        tool_args_json: { type: Sequelize.TEXT, allowNull: true },
        error_code: { type: Sequelize.STRING(64), allowNull: true },
        ai_invoked: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        duration_ms: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        created_at: { type: Sequelize.DATE(3), allowNull: false },
      },
      TABLE_OPTIONS,
    );
    await queryInterface.addIndex('intelligence_messages', ['conversation_id', 'seq'], { unique: true, name: 'uq_intelligence_message_seq' });
    await queryInterface.addIndex('intelligence_messages', ['user_id', 'created_at'], { name: 'ix_intelligence_message_user_time' });
    await sql("ALTER TABLE intelligence_messages ADD CONSTRAINT ck_intelligence_message_role CHECK (role IN ('USER', 'ASSISTANT'))");
    await sql("ALTER TABLE intelligence_messages ADD CONSTRAINT ck_intelligence_message_language CHECK (language IN ('ar', 'en'))");
    await sql("ALTER TABLE intelligence_messages ADD CONSTRAINT ck_intelligence_message_shape CHECK ((role = 'USER' AND text IS NOT NULL AND status IS NULL) OR (role = 'ASSISTANT' AND text IS NULL AND status IS NOT NULL))");
  },

  async down(queryInterface) {
    const [[row]] = await queryInterface.sequelize.query('SELECT COUNT(*) AS n FROM intelligence_conversations');
    if (Number(row.n) > 0) throw new Error('Cannot revert: QSMS Intelligence conversations exist. Nothing was changed.');
    await queryInterface.dropTable('intelligence_messages');
    await queryInterface.dropTable('intelligence_conversations');
  },
};
