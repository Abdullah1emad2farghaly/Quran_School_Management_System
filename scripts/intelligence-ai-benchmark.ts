/**
 * QSMS Intelligence Phase 2 — MODEL BENCHMARK on the real self-hosted Ollama server (run it ON or AGAINST the AI server, never in CI).
 *
 *   QSMS_AI_BASE_URL=https://ai.example.org QSMS_AI_TOKEN=... QSMS_AI_MODEL=qwen3:4b npm run ai:benchmark -- [--repeat 2] [--json out.json]
 *
 * For each representative question (tests/fixtures/intelligence-ai-cases.ts) it sends EXACTLY what the backend sends (the same system prompt, the same history format and the
 * same JSON output schema) and scores the answer:
 *  - validJson: the output parses and passes the backend's strict parser;
 *  - correct: same action and tool, and every expected argument has the expected value;
 *  - latency (ms) and tokens per question.
 * Nothing is written to any database; no QSMS data is sent (only the fixed questions).
 */
import { writeFileSync } from 'node:fs';
import { AI_INTENT_JSON_SCHEMA } from '../src/modules/43-intelligence/domain/ai/ai-intent';
import { emptyContext, rememberEntities, type ConversationContext } from '../src/modules/43-intelligence/domain/ai/conversation-context';
import { interpreterSystemPrompt } from '../src/modules/43-intelligence/domain/ai/prompts';
import { ENTITIES_OF_ROLE, OllamaRuntime, parseAiIntent, type AiChatMessage } from '../src/modules/43-intelligence/public';
import { AI_CASES, type AiCase } from '../tests/fixtures/intelligence-ai-cases';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const baseUrl = process.env.QSMS_AI_BASE_URL ?? 'http://127.0.0.1:11434';
const model = process.env.QSMS_AI_MODEL;
if (!model) {
  console.error('Set QSMS_AI_MODEL (and QSMS_AI_BASE_URL / QSMS_AI_TOKEN when going through the proxy).');
  process.exit(2);
}
const runtime = new OllamaRuntime({ baseUrl, token: process.env.QSMS_AI_TOKEN ?? '', model, timeoutMs: Number(process.env.QSMS_AI_TIMEOUT_MS ?? 300_000) });
const repeat = Number(arg('repeat') ?? 1);

function contextOf(c: AiCase): ConversationContext {
  let ctx = emptyContext();
  for (const h of c.history ?? []) ctx = rememberEntities(ctx, (h.shown ?? []).map((s, i) => ({ type: s.type as never, id: `${s.alias}-id-${i}`, name: null })), { tool: h.request.tool as never, args: (h.request.args ?? {}) as Record<string, unknown> });
  return ctx;
}

const matches = (expected: Record<string, unknown> | undefined, actual: Record<string, unknown>): boolean =>
  Object.entries(expected ?? {}).every(([k, v]) => JSON.stringify(actual[k]) === JSON.stringify(v) || (k === 'school' && typeof actual[k] === 'string' && String(actual[k]).includes(String(v).replace('مدرسة ', ''))));

(async () => {
  const health = await runtime.health();
  if (!health.available) {
    console.error(`AI runtime not reachable at ${baseUrl}: ${health.reason}`);
    process.exit(1);
  }
  const rows: Array<{ id: string; language: string; validJson: boolean; correct: boolean; ms: number; promptTokens: number | null; outputTokens: number | null; output: string; error?: string }> = [];
  for (let r = 0; r < repeat; r += 1) {
    for (const c of AI_CASES) {
      const ctx = contextOf(c);
      const messages: AiChatMessage[] = [{ role: 'system', content: interpreterSystemPrompt({ allowedEntities: ENTITIES_OF_ROLE[c.role], context: ctx, today: new Date().toISOString().slice(0, 10) }) }];
      for (const h of c.history ?? []) {
        messages.push({ role: 'user', content: h.question });
        messages.push({ role: 'assistant', content: JSON.stringify(h.request) });
      }
      messages.push({ role: 'user', content: c.question });
      const started = Date.now();
      try {
        const out = await runtime.chat({ messages, format: AI_INTENT_JSON_SCHEMA, maxTokens: 300, temperature: 0 });
        let valid = false;
        let correct = false;
        try {
          const raw = JSON.parse(out.content) as Record<string, unknown>;
          parseAiIntent(raw);
          valid = true;
          correct = raw.action === c.expect.action && (c.expect.tool === undefined || raw.tool === c.expect.tool) && matches(c.expect.args, (raw.args ?? {}) as Record<string, unknown>);
        } catch {
          valid = false;
        }
        rows.push({ id: c.id, language: c.language, validJson: valid, correct, ms: Date.now() - started, promptTokens: out.promptTokens, outputTokens: out.outputTokens, output: out.content.slice(0, 300) });
      } catch (e) {
        rows.push({ id: c.id, language: c.language, validJson: false, correct: false, ms: Date.now() - started, promptTokens: null, outputTokens: null, output: '', error: (e as Error).message });
      }
      const last = rows[rows.length - 1]!;
      console.log(`${last.correct ? 'OK  ' : last.validJson ? 'MISS' : 'BAD '} ${c.id.padEnd(6)} ${String(last.ms).padStart(7)} ms  ${c.question}  ->  ${last.error ?? last.output}`);
    }
  }
  const ms = rows.map((x) => x.ms).sort((a, b) => a - b);
  const pct = (p: number) => ms[Math.min(ms.length - 1, Math.floor((p / 100) * ms.length))];
  const by = (lang: string) => rows.filter((x) => x.language === lang);
  const rate = (xs: typeof rows, k: 'validJson' | 'correct') => (xs.length ? `${Math.round((100 * xs.filter((x) => x[k]).length) / xs.length)}%` : 'n/a');
  const summary = {
    model, baseUrl, questions: rows.length, validJson: rate(rows, 'validJson'), correct: rate(rows, 'correct'),
    correctByLanguage: { ar: rate(by('ar'), 'correct'), 'ar-eg': rate(by('ar-eg'), 'correct'), en: rate(by('en'), 'correct'), mixed: rate(by('mixed'), 'correct') },
    latencyMs: { p50: pct(50), p95: pct(95), max: ms[ms.length - 1] },
  };
  console.log('\nSUMMARY', JSON.stringify(summary, null, 2));
  const out = arg('json');
  if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 2));
})();
