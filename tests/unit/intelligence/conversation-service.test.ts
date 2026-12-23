import { describe, expect, it } from 'vitest';
import { AiRuntimeError, LimitedAiRuntime, DisabledAiRuntime } from '../../../src/modules/43-intelligence/public';
import { baseWorld, buildConversations, codeOf, requester, ScriptedRuntime, type World } from '../../helpers/intelligence-fakes';

const OM = requester('OM', 'ORGANIZATION_MANAGER', 'O1');
const SM1 = requester('SM1', 'SCHOOL_MANAGER', 'S1');
const T1 = requester('T1', 'TEACHER', 'S1');
const tool = (name: string, args: Record<string, unknown> = {}) => ({ action: 'TOOL', tool: name, args });

/** December data in O1: MEMORIZATION A 9.5 (2), C 8 (1), E 7 (1), B 6 (1); November: A 8, C 9. F (O2) 10. */
function world(): World {
  const w = baseWorld();
  const ev = (date: string, studentId: string, groupId: string, MEMORIZATION: number) => w.evaluations.push({ date, studentId, groupId, scores: { MEMORIZATION } });
  ev('2026-12-02', 'A', 'G1', 10);
  ev('2026-12-09', 'A', 'G1', 9);
  ev('2026-12-03', 'C', 'G2', 8);
  ev('2026-12-04', 'E', 'G3', 7);
  ev('2026-12-05', 'B', 'G1', 6);
  ev('2026-11-05', 'A', 'G1', 8);
  ev('2026-11-06', 'C', 'G2', 9);
  ev('2026-12-05', 'F', 'G4', 10);
  w.attendance.push({ date: '2026-12-02', subjectType: 'STUDENT', subjectId: 'A', groupId: 'G1', status: 'PRESENT' });
  return w;
}

async function start(c: ReturnType<typeof buildConversations>, who = OM) {
  return (await c.conversations.create(who, {})).id;
}

describe('QSMS Intelligence conversations: interpretation through allowlisted tools', () => {
  it('an Arabic ranking question runs the rankings service; the figures come from the engine and the checked phrasing gets the real names', async () => {
    const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE', period: 'THIS_MONTH', limit: 10 }), { text: 'ST1 في المركز الأول بمتوسط 9.5 من 2 سجل.' });
    const c = buildConversations(world(), rt);
    const id = await start(c);
    const r = await c.conversations.send(OM, id, { text: 'مين أفضل 10 طلاب في الحفظ؟' });
    const a = r.assistantMessage;
    expect(a.status).toBe('ANSWERED');
    expect(a.language).toBe('ar');
    expect(a.tool).toEqual({ name: 'rankings', arguments: { period: 'THIS_MONTH', entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE', order: 'desc', limit: 10, minRecords: 1 } });
    expect(a.result!.tables[0]!.rows.map((x) => [x.id, x.cells.value])).toEqual([['A', 9.5], ['C', 8], ['E', 7], ['B', 6]]);
    expect(a.result!.tables[0]!.rows.map((x) => x.id)).not.toContain('F'); // another organization
    expect(a).toMatchObject({ textSource: 'AI', text: 'أحمد في المركز الأول بمتوسط 9.5 من 2 سجل.' });
    // the model never received a name or an id: only the question, aliases and numbers
    const sent = JSON.stringify(rt.requests.map((x) => x.messages));
    for (const name of ['أحمد', 'خالد', 'عمر', 'بلال', 'فهد', 'حلقة الفجر', 'حلقة العصر']) expect(sent).not.toContain(name);
    expect(sent).toContain('ST1');
  });

  it('a phrased sentence with a number or an alias that is not in the facts is NEVER shown: the template is used', async () => {
    for (const bad of [{ text: 'ST1 حصل على 9.9 من 10.' }, { text: 'ST9 هو الأول.' }, { text: 'visit https://x.example' }, 'not json']) {
      const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE' }), bad);
      const c = buildConversations(world(), rt);
      const r = await c.conversations.send(OM, await start(c), { text: 'مين أفضل طالب في الحفظ؟' });
      expect(r.assistantMessage.textSource, JSON.stringify(bad)).toBe('TEMPLATE');
      expect(r.assistantMessage.text).toBe(r.assistantMessage.result!.summary.text);
    }
  });

  it('English questions get English answers; phrasing can be turned off', async () => {
    const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'GROUP', metric: 'ATTENDANCE_RATE', limit: 1 }));
    const c = buildConversations(world(), rt, { phrasing: false });
    const r = await c.conversations.send(SM1, await start(c, SM1), { text: 'Which group has the highest attendance rate?' });
    expect(r.assistantMessage).toMatchObject({ status: 'ANSWERED', language: 'en', textSource: 'TEMPLATE' });
    expect(r.assistantMessage.result!.tables[0]!.rows.map((x) => x.id)).toEqual(['G1']);
    expect(rt.requests).toHaveLength(1); // no phrasing call
  });

  it('"best" without a criterion keeps CRITERION_REQUIRED and lists the criteria (never an invented metric)', async () => {
    const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'STUDENT', limit: 10 }));
    const c = buildConversations(world(), rt);
    const r = await c.conversations.send(OM, await start(c), { text: 'عايز أفضل عشر طلاب' });
    expect(r.assistantMessage.result!.status).toBe('CRITERION_REQUIRED');
    expect(r.assistantMessage.result!.suggestions.map((s) => s.request.query.metric)).toEqual(['MEMORIZATION_SCORE', 'REVISION_SCORE', 'PERFORMANCE_SCORE', 'TAJWEED_SCORE', 'ATTENDANCE_RATE']);
    expect(r.assistantMessage.textSource).toBe('TEMPLATE');
  });

  it('follow-ups: "only the top five" and "compare them with last month" use the remembered entities, resolved by the backend', async () => {
    const rt = new ScriptedRuntime().reply(
      tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE', limit: 10 }),
      { text: 'ST1 الأول.' },
      tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE', limit: 2 }),
      { text: 'ST1 ثم ST2.' },
      tool('comparisons', { entityType: 'STUDENT', entities: ['ST1', 'ST2'], period: 'LAST_MONTH' }),
      { text: 'ST2 أعلى من ST1 في الشهر الماضي.' },
    );
    const c = buildConversations(world(), rt);
    const id = await start(c);
    await c.conversations.send(OM, id, { text: 'مين أفضل الطلاب في الحفظ؟' });
    const top = await c.conversations.send(OM, id, { text: 'ورّيني أول اتنين بس' });
    expect(top.assistantMessage.result!.tables[0]!.rows.map((x) => x.id)).toEqual(['A', 'C']);
    // the second interpretation saw the previous request (aliases, no ids) and the positions
    const system = rt.requests[2]!.messages[0]!.content;
    expect(system).toContain('ST1 (STUDENT, position 1)');
    expect(system).toContain('"metric":"MEMORIZATION_SCORE"');
    const cmp = await c.conversations.send(OM, id, { text: 'قارنهم بالشهر اللي فات' });
    expect(cmp.assistantMessage.tool).toEqual({ name: 'comparisons', arguments: { period: 'LAST_MONTH', entityType: 'STUDENT', ids: ['A', 'C'] } });
    expect(cmp.assistantMessage.result!.tables[0]!.rows.map((x) => [x.id, x.cells.MEMORIZATION_SCORE])).toEqual([['A', 8], ['C', 9]]);
    expect(cmp.assistantMessage.text).toBe('خالد أعلى من أحمد في الشهر الماضي.');
  });

  it('the trends, overview, insights and catalog tools run their services', async () => {
    const rt = new ScriptedRuntime().reply(
      tool('trends', { metric: 'MEMORIZATION_SCORE', months: 2 }), 'x',
      tool('overview', { period: 'THIS_MONTH', school: 'مدرسة الهدى' }), 'x',
      tool('insights', {}), 'x',
      tool('catalog'),
    );
    const c = buildConversations(world(), rt);
    const id = await start(c);
    const trend = await c.conversations.send(OM, id, { text: 'اتجاه الحفظ آخر شهرين' });
    expect(trend.assistantMessage.result!.charts[0]!.data.map((d) => d.value)).toEqual([8.5, 8]);
    const overview = await c.conversations.send(OM, id, { text: 'ورّيني أداء مدرسة الهدى' });
    expect(overview.assistantMessage.tool!.arguments).toEqual({ period: 'THIS_MONTH', schoolId: 'S2' }); // the typed name, matched among the caller's OWN schools
    const insights = await c.conversations.send(OM, id, { text: 'مين اتحسن أكتر؟' });
    expect(insights.assistantMessage.result!.analysisType).toBe('INSIGHTS');
    const catalog = await c.conversations.send(OM, id, { text: 'تقدر تعمل إيه؟' });
    expect(catalog.assistantMessage).toMatchObject({ status: 'ANSWERED', result: null, tool: { name: 'catalog', arguments: {} } });
    expect(catalog.assistantMessage.text).toContain('المدارس');
  });
});

describe('QSMS Intelligence conversations: the model never chooses or widens the scope', () => {
  it('an id, an unknown alias or a school of another organization from the model is never used', async () => {
    const cases = [
      tool('overview', { student: 'F' }), // a real id of another organization's student
      tool('overview', { student: 'ST7' }), // an alias the backend never gave
      tool('overview', { school: 'مدرسة أخرى' }), // a school name of ANOTHER organization
      tool('comparisons', { entityType: 'GROUP', entities: ['G1', 'G4'] }), // raw ids
    ];
    for (const call of cases) {
      const rt = new ScriptedRuntime().reply(call);
      const c = buildConversations(world(), rt);
      const r = await c.conversations.send(OM, await start(c), { text: 'ورّيني' });
      expect(r.assistantMessage, JSON.stringify(call)).toMatchObject({ status: 'REFERENCE_NOT_FOUND', result: null, tool: null });
    }
  });

  it('a Teacher stays inside their groups even if the model asks for schools or teachers', async () => {
    const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'SCHOOL', metric: 'ATTENDANCE_RATE' }), tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE' }), 'x');
    const c = buildConversations(world(), rt);
    const id = await start(c, T1);
    const denied = await c.conversations.send(T1, id, { text: 'رتّب المدارس' });
    expect(denied.assistantMessage).toMatchObject({ status: 'ACCESS_DENIED', errorCode: 'INTELLIGENCE_ENTITY_NOT_ALLOWED', result: null });
    const own = await c.conversations.send(T1, id, { text: 'رتّب طلابي في الحفظ' });
    expect(own.assistantMessage.result!.tables[0]!.rows.map((x) => x.id).sort()).toEqual(['A', 'B']);
  });

  it('a School Manager cannot reach another school, by name or by a remembered alias', async () => {
    const rt = new ScriptedRuntime().reply(tool('overview', { school: 'مدرسة الهدى' }));
    const c = buildConversations(world(), rt);
    const r = await c.conversations.send(SM1, await start(c, SM1), { text: 'ورّيني مدرسة الهدى' });
    expect(r.assistantMessage.status).toBe('REFERENCE_NOT_FOUND');
  });

  it('a conversation belongs to one user, role and active entity; access is checked again on every call', async () => {
    const w = world();
    const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE' }), 'x');
    const c = buildConversations(w, rt);
    const id = await start(c, SM1);
    const first = await c.conversations.send(SM1, id, { text: 'رتّب الطلاب في الحفظ' });
    expect(await codeOf(c.conversations.get(requester('SM2', 'SCHOOL_MANAGER', 'S2'), id))).toBe('INTELLIGENCE_CONVERSATION_NOT_FOUND');
    w.users.SM1!.managerOf = ['S1', 'S2'];
    expect(await codeOf(c.conversations.get(requester('SM1', 'SCHOOL_MANAGER', 'S2'), id))).toBe('INTELLIGENCE_CONVERSATION_NOT_FOUND'); // same user, other entity
    expect(await codeOf(c.conversations.send(requester('SM1', 'PARENT', 'S1'), id, { text: 'x' }))).toBe('INTELLIGENCE_NOT_ALLOWED');
    expect(await codeOf(c.conversations.send(requester('SM1', 'TEACHER', 'S1'), id, { text: 'x' }))).toBe('REPORT_NOT_ALLOWED'); // no teaching scope
    // the stored answer is recomputed with the CURRENT permissions: once SM1 no longer manages S1 there is nothing to see
    expect((await c.conversations.result(SM1, id, first.assistantMessage.id, 'ar')).result.status).toBe('OK');
    w.users.SM1!.managerOf = ['S2'];
    expect(await codeOf(c.conversations.result(SM1, id, first.assistantMessage.id, 'ar'))).toBe('REPORT_NOT_ALLOWED');
    expect(await codeOf(c.conversations.send(SM1, id, { text: 'تاني' }))).toBe('REPORT_NOT_ALLOWED');
  });
});

describe('QSMS Intelligence conversations: reliability and limits', () => {
  it('AI down, slow, busy or answering garbage: an explicit status, never an invented answer; analytics keep working', async () => {
    const statuses: Array<[unknown, string, string | null]> = [
      [new AiRuntimeError('UNAVAILABLE'), 'AI_UNAVAILABLE', 'UNAVAILABLE'],
      [new AiRuntimeError('MODEL_NOT_FOUND'), 'AI_UNAVAILABLE', 'MODEL_NOT_FOUND'],
      [new AiRuntimeError('TIMEOUT'), 'AI_TIMEOUT', 'TIMEOUT'],
      [new AiRuntimeError('BUSY'), 'AI_BUSY', 'BUSY'],
      ['{not json', 'AI_INVALID_OUTPUT', 'INVALID_JSON'],
      [{ action: 'TOOL', tool: 'drop_tables' }, 'AI_INVALID_OUTPUT', 'INVALID_tool'],
      [tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE', sql: 'SELECT 1' }), 'AI_INVALID_OUTPUT', 'INVALID_args.sql'],
      [tool('rankings', { entityType: 'STUDENT', metric: 'IQ' }), 'AI_INVALID_OUTPUT', 'INVALID_metric'],
    ];
    for (const [reply, status, code] of statuses) {
      const c = buildConversations(world(), new ScriptedRuntime().reply(reply));
      const r = await c.conversations.send(OM, await start(c), { text: 'مين الأفضل؟' });
      expect(r.assistantMessage, String(status)).toMatchObject({ status, errorCode: code, result: null, tool: null, textSource: 'TEMPLATE' });
      const overview = await c.analytics.overview(OM, { period: { kind: 'THIS_MONTH' } }, 'ar');
      expect(overview.status).toBe('OK');
    }
    const disabled = buildConversations(world(), new DisabledAiRuntime());
    const r = await disabled.conversations.send(OM, await start(disabled), { text: 'hello' });
    expect(r.assistantMessage.status).toBe('AI_UNAVAILABLE');
    expect(r.quota.used).toBe(0); // not counted
    expect((await disabled.conversations.status(OM)).ai).toMatchObject({ available: false, reason: 'DISABLED' });
  });

  it('a clarification or an unsupported question is answered without any figure', async () => {
    const rt = new ScriptedRuntime().reply({ action: 'CLARIFY', question: 'تقصد أنهي مؤشر؟' }, { action: 'CLARIFY', question: 'عندك 12 طالب؟' }, { action: 'UNSUPPORTED' });
    const c = buildConversations(world(), rt);
    const id = await start(c);
    expect((await c.conversations.send(OM, id, { text: 'الأفضل' })).assistantMessage).toMatchObject({ status: 'CLARIFICATION_NEEDED', text: 'تقصد أنهي مؤشر؟', textSource: 'AI' });
    expect((await c.conversations.send(OM, id, { text: 'الأفضل' })).assistantMessage).toMatchObject({ status: 'CLARIFICATION_NEEDED', textSource: 'TEMPLATE' });
    expect((await c.conversations.send(OM, id, { text: 'اكتبلي قصيدة' })).assistantMessage).toMatchObject({ status: 'UNSUPPORTED', result: null });
  });

  it('enforces the daily quota (questions that called the model in the last 24 hours) and one question at a time per user', async () => {
    const rt = new ScriptedRuntime().reply({ action: 'UNSUPPORTED' }, { action: 'UNSUPPORTED' });
    const c = buildConversations(world(), rt, { dailyMessagesPerUser: 2 });
    const id = await start(c);
    await c.conversations.send(OM, id, { text: 'a' });
    expect((await c.conversations.send(OM, id, { text: 'b' })).quota).toEqual({ limit: 2, used: 2, remaining: 0 });
    expect(await codeOf(c.conversations.send(OM, id, { text: 'c' }))).toBe('INTELLIGENCE_AI_QUOTA_EXCEEDED');
    c.clock.current = new Date('2026-12-24T10:00:01Z');
    rt.reply({ action: 'UNSUPPORTED' });
    expect((await c.conversations.send(OM, id, { text: 'd' })).assistantMessage.status).toBe('UNSUPPORTED');

    let release!: () => void;
    const slow = { model: 'm', health: async () => ({ available: true, reason: null }), chat: () => new Promise<never>((_, reject) => { release = () => reject(new AiRuntimeError('TIMEOUT')); }) };
    const s = buildConversations(world(), slow);
    const sid = await start(s);
    const pending = s.conversations.send(OM, sid, { text: 'a' });
    await new Promise((r) => setTimeout(r, 5));
    expect(await codeOf(s.conversations.send(OM, sid, { text: 'b' }))).toBe('INTELLIGENCE_AI_REQUEST_IN_PROGRESS');
    release();
    expect((await pending).assistantMessage.status).toBe('AI_TIMEOUT');
  });

  it('the process-wide limiter refuses calls beyond the concurrency and the queue (BUSY)', async () => {
    let release!: () => void;
    const inner = { model: 'm', health: async () => ({ available: true, reason: null }), chat: () => new Promise<{ content: string; promptTokens: null; outputTokens: null; durationMs: number }>((resolve) => { release = () => resolve({ content: '{}', promptTokens: null, outputTokens: null, durationMs: 1 }); }) };
    const limited = new LimitedAiRuntime(inner, 1, 0);
    const first = limited.chat({ messages: [], maxTokens: 1, temperature: 0 });
    const releaseFirst = release;
    const second = await limited.chat({ messages: [], maxTokens: 1, temperature: 0 }).then(() => 'OK', (e: AiRuntimeError) => e.reason);
    expect(second).toBe('BUSY');
    const queued = new LimitedAiRuntime(inner, 1, 1);
    const a = queued.chat({ messages: [], maxTokens: 1, temperature: 0 });
    const releaseA = release;
    const b = queued.chat({ messages: [], maxTokens: 1, temperature: 0 }); // waits in the queue
    expect(await queued.chat({ messages: [], maxTokens: 1, temperature: 0 }).then(() => 'OK', (e: AiRuntimeError) => e.reason)).toBe('BUSY');
    releaseA();
    await a;
    await new Promise((r) => setTimeout(r, 1));
    release();
    await b;
    releaseFirst();
    await first;
  });

  it('stores only the question and the executed request (no names, figures or model text) and deletes inactive conversations after the retention period', async () => {
    const rt = new ScriptedRuntime().reply(tool('rankings', { entityType: 'STUDENT', metric: 'MEMORIZATION_SCORE' }), { text: 'ST1 الأول.' });
    const c = buildConversations(world(), rt);
    const id = await start(c);
    await c.conversations.send(OM, id, { text: 'مين الأول في الحفظ؟' });
    const stored = JSON.stringify([...c.repository.conversations.values(), ...c.repository.stored]);
    for (const name of ['أحمد', 'خالد', 'عمر', 'بلال', '9.5']) expect(stored).not.toContain(name);
    const view = await c.conversations.get(OM, id);
    expect(view.messages.map((m) => [m.role, m.text, m.status, m.tool?.name ?? null, m.resultAvailable])).toEqual([
      ['USER', 'مين الأول في الحفظ؟', null, null, false],
      ['ASSISTANT', null, 'ANSWERED', 'rankings', true],
    ]);
    c.clock.current = new Date('2027-03-24T10:00:01Z'); // 91 days later
    expect(await codeOf(c.conversations.get(OM, id))).toBe('INTELLIGENCE_CONVERSATION_NOT_FOUND');
    await c.conversations.list(OM, { page: 1, pageSize: 20 });
    expect(c.repository.conversations.size).toBe(0);
    expect(c.repository.stored).toEqual([]);
  });

  it('validates the question and lets the owner delete a conversation', async () => {
    const c = buildConversations(world(), new ScriptedRuntime());
    const id = await start(c);
    expect(await codeOf(c.conversations.send(OM, id, { text: '   ' }))).toBe('INTELLIGENCE_MESSAGE_INVALID');
    expect(await codeOf(c.conversations.send(OM, id, { text: 'x'.repeat(1001) }))).toBe('INTELLIGENCE_MESSAGE_INVALID');
    expect(await codeOf(c.conversations.remove(SM1, id))).toBe('INTELLIGENCE_CONVERSATION_NOT_FOUND');
    await c.conversations.remove(OM, id);
    expect(await codeOf(c.conversations.get(OM, id))).toBe('INTELLIGENCE_CONVERSATION_NOT_FOUND');
  });
});
