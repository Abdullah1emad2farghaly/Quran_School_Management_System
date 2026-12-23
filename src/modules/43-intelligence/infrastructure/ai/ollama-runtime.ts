import { AiRuntimeError, type AiChatRequest, type AiChatResponse, type AiHealth, type AiRuntime } from '../../application/ports/ai-runtime';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface OllamaRuntimeOptions {
  /** The Ollama URL behind the authenticating proxy (never shown to a browser). */
  readonly baseUrl: string;
  /** The proxy's bearer token (a secret; sent only in the Authorization header). */
  readonly token: string;
  readonly model: string;
  readonly timeoutMs: number;
  /** For tests; defaults to Node's built-in fetch (no package). */
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
}

/**
 * Ollama adapter (`POST /api/chat`, non-streaming, structured output with `format`; health with `GET /api/version`). Errors are mapped to AiRuntimeError reasons; the
 * response body of a failure is never returned to anyone (it could echo the request).
 */
export class OllamaRuntime implements AiRuntime {
  readonly model: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(private readonly options: OllamaRuntimeOptions) {
    this.model = options.model;
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.now = options.now ?? Date.now;
  }

  private headers(): Record<string, string> {
    return { 'Content-Type': 'application/json', ...(this.options.token ? { Authorization: `Bearer ${this.options.token}` } : {}) };
  }

  private async call(path: string, init: { method: string; body?: string }, timeoutMs: number): Promise<{ status: number; ok: boolean; body: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.options.baseUrl}${path}`, { ...init, headers: this.headers(), signal: controller.signal });
      return { status: res.status, ok: res.ok, body: await res.text() };
    } catch (error) {
      if (controller.signal.aborted) throw new AiRuntimeError('TIMEOUT');
      throw new AiRuntimeError('UNAVAILABLE', (error as Error)?.name ?? 'fetch failed');
    } finally {
      clearTimeout(timer);
    }
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    const started = this.now();
    const res = await this.call(
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({
          model: this.model,
          messages: request.messages,
          stream: false,
          ...(request.format ? { format: request.format } : {}),
          options: { temperature: request.temperature, num_predict: request.maxTokens },
        }),
      },
      this.options.timeoutMs,
    );
    if (res.status === 404 && /model/i.test(res.body)) throw new AiRuntimeError('MODEL_NOT_FOUND');
    if (res.status === 429 || res.status === 503) throw new AiRuntimeError('BUSY');
    if (res.status === 401 || res.status === 403) throw new AiRuntimeError('UNAVAILABLE', 'proxy refused the token');
    if (!res.ok) throw new AiRuntimeError('UNAVAILABLE', `status ${res.status}`);
    let parsed: { message?: { content?: unknown }; prompt_eval_count?: unknown; eval_count?: unknown };
    try {
      parsed = JSON.parse(res.body) as typeof parsed;
    } catch {
      throw new AiRuntimeError('INVALID_RESPONSE');
    }
    const content = parsed.message?.content;
    if (typeof content !== 'string') throw new AiRuntimeError('INVALID_RESPONSE');
    return {
      content,
      promptTokens: typeof parsed.prompt_eval_count === 'number' ? parsed.prompt_eval_count : null,
      outputTokens: typeof parsed.eval_count === 'number' ? parsed.eval_count : null,
      durationMs: this.now() - started,
    };
  }

  async health(): Promise<AiHealth> {
    try {
      const res = await this.call('/api/version', { method: 'GET' }, Math.min(this.options.timeoutMs, 5000));
      return res.ok ? { available: true, reason: null } : { available: false, reason: 'UNAVAILABLE' };
    } catch (error) {
      return { available: false, reason: error instanceof AiRuntimeError ? error.reason : 'UNAVAILABLE' };
    }
  }
}
