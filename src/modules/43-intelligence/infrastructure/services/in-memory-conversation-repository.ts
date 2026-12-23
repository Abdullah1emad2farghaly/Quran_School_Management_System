import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { ConversationOwner, ConversationRepository, StoredConversation, StoredMessage } from '../../application/ports/conversation-repository';

/** In-memory ConversationRepository (tests and the database-less mode). */
export class InMemoryConversationRepository implements ConversationRepository {
  readonly conversations = new Map<string, StoredConversation>();
  readonly stored: StoredMessage[] = [];

  async create(c: StoredConversation, _tx?: TransactionContext): Promise<void> {
    this.conversations.set(c.id, { ...c });
  }
  async find(id: string): Promise<StoredConversation | undefined> {
    const c = this.conversations.get(id);
    return c ? { ...c } : undefined;
  }
  async list(owner: ConversationOwner, page: { page: number; pageSize: number }) {
    const all = [...this.conversations.values()]
      .filter((c) => c.userId === owner.userId && c.role === owner.role && c.entityId === owner.entityId)
      .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime() || b.id.localeCompare(a.id));
    return { items: all.slice((page.page - 1) * page.pageSize, page.page * page.pageSize).map((c) => ({ ...c })), total: all.length };
  }
  async append(conversationId: string, messages: readonly StoredMessage[], contextJson: string, title: string | null, at: Date): Promise<void> {
    const c = this.conversations.get(conversationId);
    if (!c) return;
    this.stored.push(...messages.map((m) => ({ ...m })));
    this.conversations.set(conversationId, { ...c, contextJson, title: c.title ?? title, messageCount: c.messageCount + messages.length, lastMessageAt: at });
  }
  async messages(conversationId: string): Promise<StoredMessage[]> {
    return this.stored.filter((m) => m.conversationId === conversationId).sort((a, b) => a.seq - b.seq).map((m) => ({ ...m }));
  }
  async delete(conversationId: string): Promise<void> {
    this.conversations.delete(conversationId);
    for (let i = this.stored.length - 1; i >= 0; i -= 1) if (this.stored[i]!.conversationId === conversationId) this.stored.splice(i, 1);
  }
  async deleteInactiveSince(cutoff: Date, userId?: string): Promise<number> {
    let n = 0;
    for (const c of [...this.conversations.values()]) {
      if (c.lastMessageAt.getTime() < cutoff.getTime() && (userId === undefined || c.userId === userId)) {
        await this.delete(c.id);
        n += 1;
      }
    }
    return n;
  }
  async countAiQuestionsSince(userId: string, since: Date): Promise<number> {
    return this.stored.filter((m) => m.userId === userId && m.role === 'USER' && m.aiInvoked && m.createdAt.getTime() >= since.getTime()).length;
  }
}
