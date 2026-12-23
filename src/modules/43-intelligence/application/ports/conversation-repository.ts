import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { AiToolName } from '../../domain/ai/ai-intent';

/** A conversation belongs to ONE user acting in ONE role and ONE active entity: another role or entity of the same user never sees it. */
export interface ConversationOwner {
  readonly userId: string;
  readonly role: string;
  readonly entityId: string;
}

export interface StoredConversation extends ConversationOwner {
  readonly id: string;
  readonly title: string | null;
  readonly contextJson: string;
  readonly messageCount: number;
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
}

/**
 * The assistant's statuses: ANSWERED, CLARIFICATION_NEEDED, UNSUPPORTED, REFERENCE_NOT_FOUND, ACCESS_DENIED, INVALID_REQUEST, AI_UNAVAILABLE, AI_TIMEOUT, AI_BUSY, AI_INVALID_OUTPUT.
 * Stored per message (owner decision): the USER's question, and for the assistant only the tool and the arguments it executed (no result: it is recomputed with the
 * current permissions when the user opens it).
 */
export const ASSISTANT_STATUSES = ['ANSWERED', 'CLARIFICATION_NEEDED', 'UNSUPPORTED', 'REFERENCE_NOT_FOUND', 'ACCESS_DENIED', 'INVALID_REQUEST', 'AI_UNAVAILABLE', 'AI_TIMEOUT', 'AI_BUSY', 'AI_INVALID_OUTPUT'] as const;
export type AssistantStatus = (typeof ASSISTANT_STATUSES)[number];

export interface StoredMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly userId: string;
  readonly seq: number;
  readonly role: 'USER' | 'ASSISTANT';
  /** The user's question; null for the assistant. */
  readonly text: string | null;
  readonly language: 'ar' | 'en';
  readonly status: AssistantStatus | null;
  readonly toolName: AiToolName | null;
  readonly toolArgsJson: string | null;
  readonly errorCode: string | null;
  /** True when the model was actually called for this question (counted in the daily quota). */
  readonly aiInvoked: boolean;
  readonly durationMs: number | null;
  readonly createdAt: Date;
}

export interface ConversationRepository {
  create(conversation: StoredConversation, tx?: TransactionContext): Promise<void>;
  find(id: string, tx?: TransactionContext): Promise<StoredConversation | undefined>;
  list(owner: ConversationOwner, page: { page: number; pageSize: number }, tx?: TransactionContext): Promise<{ items: StoredConversation[]; total: number }>;
  /** Appends messages and saves the new context in one write. */
  append(conversationId: string, messages: readonly StoredMessage[], contextJson: string, title: string | null, at: Date, tx?: TransactionContext): Promise<void>;
  messages(conversationId: string, tx?: TransactionContext): Promise<StoredMessage[]>;
  delete(conversationId: string, tx?: TransactionContext): Promise<void>;
  /** Deletes the conversations (and their messages) with no activity since `cutoff`; returns how many. */
  deleteInactiveSince(cutoff: Date, userId?: string, tx?: TransactionContext): Promise<number>;
  /** How many questions of the user called the model since `since` (the daily quota). */
  countAiQuestionsSince(userId: string, since: Date, tx?: TransactionContext): Promise<number>;
}
