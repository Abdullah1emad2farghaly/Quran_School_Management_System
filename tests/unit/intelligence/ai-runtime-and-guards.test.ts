import { describe, expect, it } from 'vitest';
import { AiRuntimeError, OllamaRuntime, parseAiIntent } from '../../../src/modules/43-intelligence/public';
import { emptyContext, nameVariants, rememberEntities, resolveInContext } from '../../../src/modules/43-intelligence/domain/ai/conversation-context';
import { guardPhrasing, numbersIn } from '../../../src/modules/43-intelligence/domain/ai/phrasing-guard';

type Call = { url: string; init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal } };
const fakeFetch = (respond: (call: Call) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>) => {
  const calls: Call[] = [];
  return { calls, fetchImpl: async (url: string, init: Call['init']) => { calls.push({ url, init }); return respond({ url, init }); } };
};
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const request = { messages: [{ role: 'user' as const, content: 'q' }], format: { type: 'object' }, maxTokens: 50, temperature: 0 };

describe('Ollama adapter', () => {
  it('posts a non-streaming structured chat with the bearer token and reads the answer', async () => {
    const f = fakeFetch(async () => res(200, { message: { content: '{"action":"UNSUPPORTED"}' }, prompt_eval_count: 120, eval_count: 9 }));
    const rt = new OllamaRuntime({ baseUrl: 'https://ai.example.org', token: 'secret-token', model: 'qwen3:4b', timeoutMs: 1000, fetchImpl: f.fetchImpl });
    const out = await rt.chat(request);
    expect(out).toMatchObject({ content: '{"action":"UNSUPPORTED"}', promptTokens: 120, outputTokens: 9 });
    expect(f.calls[0]!.url).toBe('https://ai.example.org/api/chat');
    expect(f.calls[0]!.init.headers.Authorization).toBe('Bearer secret-token');
    expect(JSON.parse(f.calls[0]!.init.body!)).toEqual({ model: 'qwen3:4b', messages: request.messages, stream: false, format: { type: 'object' }, options: { temperature: 0, num_predict: 50 } });
  });

  it('maps failures to explicit reasons', async () => {
    const reasonOf = async (respond: Parameters<typeof fakeFetch>[0], timeoutMs = 1000) => {
      const rt = new OllamaRuntime({ baseUrl: 'http://x', token: '', model: 'm', timeoutMs, fetchImpl: fakeFetch(respond).fetchImpl });
      return rt.chat(request).then(() => 'OK', (e: AiRuntimeError) => e.reason);
    };
    expect(await reasonOf(async () => res(404, { error: 'model "m" not found' }))).toBe('MODEL_NOT_FOUND');
    expect(await reasonOf(async () => res(503, 'busy'))).toBe('BUSY');
    expect(await reasonOf(async () => res(401, 'no'))).toBe('UNAVAILABLE');
    expect(await reasonOf(async () => res(500, 'boom'))).toBe('UNAVAILABLE');
    expect(await reasonOf(async () => res(200, '<html>'))).toBe('INVALID_RESPONSE');
    expect(await reasonOf(async () => res(200, { message: {} }))).toBe('INVALID_RESPONSE');
    expect(await reasonOf(async () => { throw new TypeError('fetch failed'); })).toBe('UNAVAILABLE');
    expect(await reasonOf((call) => new Promise((_, reject) => call.init.signal.addEventListener('abort', () => reject(new Error('aborted')))), 20)).toBe('TIMEOUT');
  });

  it('health uses /api/version and never throws', async () => {
    const ok = new OllamaRuntime({ baseUrl: 'http://x', token: '', model: 'm', timeoutMs: 1000, fetchImpl: fakeFetch(async () => res(200, { version: '0.0.0' })).fetchImpl });
    expect(await ok.health()).toEqual({ available: true, reason: null });
    const down = new OllamaRuntime({ baseUrl: 'http://x', token: '', model: 'm', timeoutMs: 1000, fetchImpl: fakeFetch(async () => { throw new Error('x'); }).fetchImpl });
    expect(await down.health()).toEqual({ available: false, reason: 'UNAVAILABLE' });
  });
});

describe('strict parsing of the model output', () => {
  it('accepts only allowlisted tools, keys and values, with safe defaults', () => {
    expect(parseAiIntent({ action: 'TOOL', tool: 'rankings', args: { entityType: 'STUDENT' } })).toEqual({ action: 'TOOL', call: { tool: 'rankings', period: { kind: 'THIS_MONTH' }, entityType: 'STUDENT', order: 'desc', limit: 10, minRecords: 1 } });
    expect(parseAiIntent({ action: 'TOOL', tool: 'trends', args: { metric: 'ATTENDANCE_RATE', months: 12 } })).toEqual({ action: 'TOOL', call: { tool: 'trends', metric: 'ATTENDANCE_RATE', months: 12 } });
    expect(parseAiIntent({ action: 'TOOL', tool: 'overview', args: { period: 'CUSTOM', startDate: '2026-11-01', endDate: '2026-11-30' } })).toMatchObject({ call: { period: { kind: 'CUSTOM', startDate: '2026-11-01', endDate: '2026-11-30' } } });
    const bad = [
      { action: 'SQL' },
      { action: 'TOOL', tool: 'alert-settings' },
      { action: 'TOOL', tool: 'rankings', args: { entityType: 'PARENT' } },
      { action: 'TOOL', tool: 'rankings', args: { entityType: 'STUDENT', limit: 1000 } },
      { action: 'TOOL', tool: 'rankings', args: { entityType: 'STUDENT', schoolId: 'x' } },
      { action: 'TOOL', tool: 'comparisons', args: { entityType: 'GROUP', entities: ['G1'] } },
      { action: 'TOOL', tool: 'comparisons', args: { entityType: 'GROUP', entities: ['G1', 'G1'] } },
      { action: 'TOOL', tool: 'trends', args: { metric: 'TAJWEED_SCORE', entityType: 'STUDENT' } },
      { action: 'TOOL', tool: 'overview', args: { period: 'CUSTOM', startDate: 'yesterday', endDate: '2026-11-30' } },
      { action: 'TOOL', tool: 'overview', args: { period: 'THIS_MONTH', startDate: '2026-11-01' } },
      { action: 'CLARIFY', question: '' },
      [],
    ];
    for (const b of bad) expect(() => parseAiIntent(b), JSON.stringify(b)).toThrow();
  });
});

describe('phrasing guard and references', () => {
  it('reads Arabic-Indic digits and refuses any number or alias outside the facts', () => {
    expect(numbersIn('المتوسط ٩٫٥ من ١٠ و 12 طالب و ST3')).toEqual([9.5, 10, 12]);
    const facts = { rows: [{ alias: 'ST1', value: 9.5, records: 2 }], period: { startDate: '2026-12-01' } };
    const aliases = new Set(['ST1']);
    expect(guardPhrasing('ST1 الأول بمتوسط ٩٫٥ من 2 سجل منذ 2026-12-01', facts, aliases)).toMatchObject({ ok: true });
    expect(guardPhrasing('ST1 الأول بمتوسط 9.6', facts, aliases)).toMatchObject({ ok: false });
    expect(guardPhrasing('ST2 الأول', facts, aliases)).toMatchObject({ ok: false });
    expect(guardPhrasing('<b>ST1</b>', facts, aliases)).toMatchObject({ ok: false });
  });

  it('resolves aliases and typed names among the conversation entities only, without storing names', () => {
    const ctx = rememberEntities(emptyContext(), [{ type: 'GROUP', id: 'g-1', name: 'حلقة الفجر' }, { type: 'GROUP', id: 'g-2', name: 'حلقة العصر' }, { type: 'STUDENT', id: 's-1', name: 'أحمد' }], null);
    expect(ctx.entities.map((e) => [e.alias, e.position])).toEqual([['G1', 1], ['G2', 2], ['ST1', 3]]);
    expect(JSON.stringify(ctx)).not.toContain('الفجر');
    expect(resolveInContext(ctx, 'g2', 'GROUP')).toMatchObject({ kind: 'FOUND', entity: { id: 'g-2' } });
    expect(resolveInContext(ctx, 'الفجر', 'GROUP')).toMatchObject({ kind: 'FOUND', entity: { id: 'g-1' } });
    expect(resolveInContext(ctx, 'حلقه الفَجر', 'GROUP')).toMatchObject({ kind: 'FOUND', entity: { id: 'g-1' } });
    expect(resolveInContext(ctx, 'G1', 'STUDENT')).toEqual({ kind: 'NOT_FOUND' });
    expect(resolveInContext(ctx, 'g-1', 'GROUP')).toEqual({ kind: 'NOT_FOUND' }); // a raw id is never a reference
    const again = rememberEntities(ctx, [{ type: 'STUDENT', id: 's-1', name: 'أحمد' }], null);
    expect(again.entities.find((e) => e.id === 's-1')).toMatchObject({ alias: 'ST1', position: 1 });
    expect(again.entities.find((e) => e.id === 'g-1')!.position).toBeNull();
    expect(nameVariants('مدرسة النور')).toContain('نور');
  });
});
