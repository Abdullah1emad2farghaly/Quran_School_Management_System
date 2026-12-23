import { QueryTypes, type Sequelize } from 'sequelize';
import type { TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { AssistantStatus, ConversationOwner, ConversationRepository, StoredConversation, StoredMessage } from '../../../../application/ports/conversation-repository';
import type { AiToolName } from '../../../../domain/ai/ai-intent';

type Queryable = Pick<Sequelize, 'query'>;
type D = Date | string;
const asDate = (v: D): Date => (v instanceof Date ? v : new Date(v));

interface ConversationRow { id: string; userId: string; role: string; entityId: string; title: string | null; contextJson: string; messageCount: number | string; createdAt: D; lastMessageAt: D }
interface MessageRow {
  id: string; conversationId: string; userId: string; seq: number | string; role: 'USER' | 'ASSISTANT'; text: string | null; language: 'ar' | 'en'; status: AssistantStatus | null;
  toolName: AiToolName | null; toolArgsJson: string | null; errorCode: string | null; aiInvoked: number | string; durationMs: number | string | null; createdAt: D;
}

const CONVERSATION_SELECT = `SELECT id, user_id AS userId, role_code AS role, entity_id AS entityId, title, context_json AS contextJson, message_count AS messageCount,
  created_at AS createdAt, last_message_at AS lastMessageAt FROM intelligence_conversations`;
const toConversation = (r: ConversationRow): StoredConversation => ({
  id: r.id, userId: r.userId, role: r.role, entityId: r.entityId, title: r.title, contextJson: r.contextJson, messageCount: Number(r.messageCount), createdAt: asDate(r.createdAt), lastMessageAt: asDate(r.lastMessageAt),
});

/**
 * 0.97.0: MariaDB ConversationRepository (tables `intelligence_conversations`, `intelligence_messages`, Module 43 only). Messages hold the user's question and, for the
 * assistant, only the executed tool and arguments (owner decision). Deleting a conversation (by the user, or after the retention period) deletes its messages.
 */
export class SequelizeConversationRepository implements ConversationRepository {
  constructor(private readonly db: Queryable) {}

  private t(tx?: TransactionContext) {
    return sequelizeTransactionOf(tx) ?? null;
  }

  async create(c: StoredConversation, tx?: TransactionContext): Promise<void> {
    await this.db.query(
      `INSERT INTO intelligence_conversations (id, user_id, role_code, entity_id, title, context_json, message_count, created_at, last_message_at)
       VALUES (:id, :userId, :role, :entityId, :title, :contextJson, :messageCount, :createdAt, :lastMessageAt)`,
      { replacements: { ...c }, type: QueryTypes.INSERT, transaction: this.t(tx) },
    );
  }

  async find(id: string, tx?: TransactionContext): Promise<StoredConversation | undefined> {
    const rows = await this.db.query<ConversationRow>(`${CONVERSATION_SELECT} WHERE id = :id`, { replacements: { id }, type: QueryTypes.SELECT, transaction: this.t(tx) });
    return rows[0] ? toConversation(rows[0]) : undefined;
  }

  async list(owner: ConversationOwner, page: { page: number; pageSize: number }, tx?: TransactionContext) {
    const where = 'WHERE user_id = :userId AND role_code = :role AND entity_id = :entityId';
    const replacements = { ...owner, limit: page.pageSize, offset: (page.page - 1) * page.pageSize };
    const [rows, count] = await Promise.all([
      this.db.query<ConversationRow>(`${CONVERSATION_SELECT} ${where} ORDER BY last_message_at DESC, id DESC LIMIT :limit OFFSET :offset`, { replacements, type: QueryTypes.SELECT, transaction: this.t(tx) }),
      this.db.query<{ n: number | string }>(`SELECT COUNT(*) AS n FROM intelligence_conversations ${where}`, { replacements, type: QueryTypes.SELECT, transaction: this.t(tx) }),
    ]);
    return { items: rows.map(toConversation), total: Number(count[0]?.n ?? 0) };
  }

  async append(conversationId: string, messages: readonly StoredMessage[], contextJson: string, title: string | null, at: Date, tx?: TransactionContext): Promise<void> {
    for (const m of messages) {
      await this.db.query(
        `INSERT INTO intelligence_messages (id, conversation_id, user_id, seq, role, text, language, status, tool_name, tool_args_json, error_code, ai_invoked, duration_ms, created_at)
         VALUES (:id, :conversationId, :userId, :seq, :role, :text, :language, :status, :toolName, :toolArgsJson, :errorCode, :aiInvoked, :durationMs, :createdAt)`,
        { replacements: { ...m, aiInvoked: m.aiInvoked ? 1 : 0 }, type: QueryTypes.INSERT, transaction: this.t(tx) },
      );
    }
    await this.db.query(
      `UPDATE intelligence_conversations SET context_json = :contextJson, title = COALESCE(title, :title), message_count = message_count + :n, last_message_at = :at WHERE id = :conversationId`,
      { replacements: { conversationId, contextJson, title, n: messages.length, at }, type: QueryTypes.UPDATE, transaction: this.t(tx) },
    );
  }

  async messages(conversationId: string, tx?: TransactionContext): Promise<StoredMessage[]> {
    const rows = await this.db.query<MessageRow>(
      `SELECT id, conversation_id AS conversationId, user_id AS userId, seq, role, text, language, status, tool_name AS toolName, tool_args_json AS toolArgsJson,
              error_code AS errorCode, ai_invoked AS aiInvoked, duration_ms AS durationMs, created_at AS createdAt
         FROM intelligence_messages WHERE conversation_id = :conversationId ORDER BY seq`,
      { replacements: { conversationId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.map((r) => ({ ...r, seq: Number(r.seq), aiInvoked: Number(r.aiInvoked) === 1, durationMs: r.durationMs === null ? null : Number(r.durationMs), createdAt: asDate(r.createdAt) }));
  }

  async delete(conversationId: string, tx?: TransactionContext): Promise<void> {
    await this.db.query('DELETE FROM intelligence_messages WHERE conversation_id = :conversationId', { replacements: { conversationId }, type: QueryTypes.DELETE, transaction: this.t(tx) });
    await this.db.query('DELETE FROM intelligence_conversations WHERE id = :conversationId', { replacements: { conversationId }, type: QueryTypes.DELETE, transaction: this.t(tx) });
  }

  async deleteInactiveSince(cutoff: Date, userId?: string, tx?: TransactionContext): Promise<number> {
    const rows = await this.db.query<{ id: string }>(
      `SELECT id FROM intelligence_conversations WHERE last_message_at < :cutoff ${userId !== undefined ? 'AND user_id = :userId' : ''} LIMIT 500`,
      { replacements: { cutoff, userId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    for (const r of rows) await this.delete(r.id, tx);
    return rows.length;
  }

  async countAiQuestionsSince(userId: string, since: Date, tx?: TransactionContext): Promise<number> {
    const rows = await this.db.query<{ n: number | string }>(
      "SELECT COUNT(*) AS n FROM intelligence_messages WHERE user_id = :userId AND role = 'USER' AND ai_invoked = 1 AND created_at >= :since",
      { replacements: { userId, since }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return Number(rows[0]?.n ?? 0);
  }
}
