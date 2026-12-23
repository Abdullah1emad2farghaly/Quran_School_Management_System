/**
 * Real-database checks for Module 43 Phase 2 (AI conversations): the schema (message shape CHECK, unique sequence, no foreign keys) and the SQL repository (owner listing,
 * append + context, quota count, deletion, retention). NOT part of `npm test`. Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Safe on any database: everything runs in ONE outer transaction that is ALWAYS rolled back, using random identifiers.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import type { TransactionContext } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { SequelizeConversationRepository, type StoredMessage } from '../../src/modules/43-intelligence/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const repo = new SequelizeConversationRepository(sequelize);
class Rollback extends Error {}
afterAll(async () => {
  await sequelize.close();
});

async function rolledBack(work: (tx: TransactionContext, fails: (sql: string, r?: Record<string, unknown>) => Promise<void>) => Promise<void>): Promise<void> {
  try {
    await uow.run(async (tx) => {
      const transaction = sequelizeTransactionOf(tx) ?? null;
      let sp = 0;
      const fails = async (sql: string, replacements: Record<string, unknown> = {}) => {
        const name = `sp_${++sp}`;
        await sequelize.query(`SAVEPOINT ${name}`, { transaction });
        await expect(sequelize.query(sql, { replacements, transaction })).rejects.toThrow();
        await sequelize.query(`ROLLBACK TO SAVEPOINT ${name}`, { transaction });
      };
      await work(tx, fails);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

const message = (conversationId: string, userId: string, seq: number, role: 'USER' | 'ASSISTANT', at: Date, aiInvoked = role === 'USER'): StoredMessage => ({
  id: randomUUID(), conversationId, userId, seq, role, text: role === 'USER' ? 'سؤال' : null, language: 'ar', status: role === 'USER' ? null : 'ANSWERED',
  toolName: role === 'USER' ? null : 'rankings', toolArgsJson: role === 'USER' ? null : '{"entityType":"STUDENT"}', errorCode: null, aiInvoked, durationMs: role === 'USER' ? null : 12, createdAt: at,
});

describe('Module 43 conversations (real database)', () => {
  it('has no foreign key to another module', async () => {
    const fks = await sequelize.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('intelligence_conversations', 'intelligence_messages') AND REFERENCED_TABLE_NAME IS NOT NULL",
      { type: QueryTypes.SELECT },
    );
    expect(Number(fks[0]!.n)).toBe(0);
  });

  it('stores, lists per owner, counts the quota, enforces the message shape and deletes', async () => {
    await rolledBack(async (tx, fails) => {
      const userId = randomUUID();
      const owner = { userId, role: 'SCHOOL_MANAGER', entityId: randomUUID() };
      const id = randomUUID();
      const t0 = new Date('2026-12-23T10:00:00.000Z');
      await repo.create({ id, ...owner, title: null, contextJson: '{"version":1}', messageCount: 0, createdAt: t0, lastMessageAt: t0 }, tx);
      await repo.create({ id: randomUUID(), ...owner, entityId: randomUUID(), title: 'other entity', contextJson: '{}', messageCount: 0, createdAt: t0, lastMessageAt: t0 }, tx);
      await repo.append(id, [message(id, userId, 1, 'USER', t0), message(id, userId, 2, 'ASSISTANT', t0)], '{"version":1,"x":1}', 'سؤال', t0, tx);
      const list = await repo.list(owner, { page: 1, pageSize: 20 }, tx);
      expect(list.total).toBe(1);
      expect(list.items[0]).toMatchObject({ id, title: 'سؤال', messageCount: 2, contextJson: '{"version":1,"x":1}' });
      expect((await repo.messages(id, tx)).map((m) => [m.seq, m.role, m.aiInvoked])).toEqual([[1, 'USER', true], [2, 'ASSISTANT', false]]);
      expect(await repo.countAiQuestionsSince(userId, new Date('2026-12-23T00:00:00Z'), tx)).toBe(1);
      expect(await repo.countAiQuestionsSince(userId, new Date('2026-12-23T11:00:00Z'), tx)).toBe(0);
      await fails(`INSERT INTO intelligence_messages (id, conversation_id, user_id, seq, role, text, language, status, ai_invoked, created_at) VALUES (UUID(), :id, :userId, 1, 'USER', 'x', 'ar', NULL, 1, NOW(3))`, { id, userId }); // repeated seq
      await fails(`INSERT INTO intelligence_messages (id, conversation_id, user_id, seq, role, text, language, status, ai_invoked, created_at) VALUES (UUID(), :id, :userId, 9, 'ASSISTANT', 'text', 'ar', 'ANSWERED', 0, NOW(3))`, { id, userId }); // an assistant text is never stored
      expect(await repo.deleteInactiveSince(new Date('2026-12-24T00:00:00Z'), userId, tx)).toBe(2);
      expect(await repo.find(id, tx)).toBeUndefined();
      expect(await repo.messages(id, tx)).toEqual([]);
    });
  });
});
