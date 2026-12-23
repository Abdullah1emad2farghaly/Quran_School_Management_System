/**
 * The AI RUNTIME abstraction (Phase 2). Only self-hosted runtimes are allowed (owner decision of 2026-12-23): Ollama today; another compatible self-hosted runtime later
 * without touching the conversation service. The runtime only turns text into text: it never reaches the database, the analytics or any credential of the user.
 */
export interface AiChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface AiChatRequest {
  readonly messages: readonly AiChatMessage[];
  /** A JSON schema the output must follow (structured output). */
  readonly format?: object;
  readonly maxTokens: number;
  readonly temperature: number;
}

export interface AiChatResponse {
  readonly content: string;
  readonly promptTokens: number | null;
  readonly outputTokens: number | null;
  readonly durationMs: number;
}

/** Why a model call failed; the conversation answers with the matching status and never with an invented answer. */
export type AiFailureReason = 'DISABLED' | 'UNAVAILABLE' | 'TIMEOUT' | 'BUSY' | 'MODEL_NOT_FOUND' | 'INVALID_RESPONSE';

export class AiRuntimeError extends Error {
  constructor(readonly reason: AiFailureReason, message?: string) {
    super(message ?? reason);
    this.name = 'AiRuntimeError';
  }
}

export interface AiHealth {
  readonly available: boolean;
  readonly reason: AiFailureReason | null;
}

export interface AiRuntime {
  readonly model: string | null;
  chat(request: AiChatRequest): Promise<AiChatResponse>;
  health(): Promise<AiHealth>;
}
