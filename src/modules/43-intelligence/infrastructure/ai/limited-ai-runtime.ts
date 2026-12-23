import { AiRuntimeError, type AiChatRequest, type AiChatResponse, type AiHealth, type AiRuntime } from '../../application/ports/ai-runtime';

/**
 * At most `maxConcurrency` model calls at once in this process and at most `maxQueue` waiting (first come, first served); beyond that the call fails at once with BUSY
 * instead of piling up on a CPU-only server. Per process: several backend instances each have their own limit (documented).
 */
export class LimitedAiRuntime implements AiRuntime {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly inner: AiRuntime, private readonly maxConcurrency: number, private readonly maxQueue: number) {}

  get model(): string | null {
    return this.inner.model;
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    if (this.running >= this.maxConcurrency) {
      if (this.waiting.length >= this.maxQueue) throw new AiRuntimeError('BUSY');
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running += 1;
    }
    try {
      return await this.inner.chat(request);
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }

  health(): Promise<AiHealth> {
    return this.inner.health();
  }
}

/** The runtime when the AI is turned off (QSMS_AI_ENABLED=false): every call is DISABLED; analytics are unaffected. */
export class DisabledAiRuntime implements AiRuntime {
  readonly model = null;
  async chat(): Promise<AiChatResponse> {
    throw new AiRuntimeError('DISABLED');
  }
  async health(): Promise<AiHealth> {
    return { available: false, reason: 'DISABLED' };
  }
}
