import { describe, expect, it } from 'vitest';
import { parseAiIntent } from '../../../src/modules/43-intelligence/public';
import { AI_CASES } from '../../fixtures/intelligence-ai-cases';
import { baseWorld, buildConversations, requester, ScriptedRuntime, type World } from '../../helpers/intelligence-fakes';

const WHO = { ORGANIZATION_MANAGER: requester('OM', 'ORGANIZATION_MANAGER', 'O1'), SCHOOL_MANAGER: requester('SM1', 'SCHOOL_MANAGER', 'S1'), TEACHER: requester('T1', 'TEACHER', 'S1') } as const;

function world(): World {
  const w = baseWorld();
  let day = 1;
  for (const [student, group] of [['A', 'G1'], ['B', 'G1'], ['C', 'G2'], ['D', 'G2'], ['E', 'G3']] as const) {
    for (const month of ['2026-11', '2026-12']) {
      const date = `${month}-${String(day++ % 20 + 1).padStart(2, '0')}`;
      w.evaluations.push({ date, studentId: student, groupId: group, scores: { MEMORIZATION: 5 + (day % 5), REVISION: 6, PERFORMANCE: 7, TAJWEED: 4 + (day % 6) } });
      w.attendance.push({ date, subjectType: 'STUDENT', subjectId: student, groupId: group, status: day % 3 === 0 ? 'ABSENT' : 'PRESENT' });
    }
  }
  for (const [teacher, group] of [['TR1', 'G1'], ['TR2', 'G2'], ['TR2', 'G3']] as const) w.attendance.push({ date: '2026-12-10', subjectType: 'TEACHER', subjectId: teacher, groupId: group, status: 'PRESENT' });
  return w;
}

/**
 * The BACKEND side of every representative question: when the model produces the expected request, it is valid, its references resolve, and the analytics answer for that role.
 * This does not measure a model (see scripts/intelligence-ai-benchmark.ts for that, on the real server).
 */
describe('representative Arabic, Egyptian and English questions: the expected requests are valid and executable', () => {
  it('every expected request parses', () => {
    for (const c of AI_CASES) expect(() => parseAiIntent({ ...c.expect }), c.id).not.toThrow();
    expect(new Set(AI_CASES.map((c) => c.id)).size).toBe(AI_CASES.length);
    expect(AI_CASES.filter((c) => c.language !== 'en').length).toBeGreaterThan(20);
  });

  for (const c of AI_CASES) {
    it(`${c.id} (${c.role}, ${c.language}): ${c.question}`, async () => {
      const rt = new ScriptedRuntime();
      const conv = buildConversations(world(), rt, { phrasing: false });
      const who = WHO[c.role];
      const id = (await conv.conversations.create(who, {})).id;
      for (const h of c.history ?? []) {
        rt.reply(h.request);
        expect((await conv.conversations.send(who, id, { text: h.question })).assistantMessage.status).toBe('ANSWERED');
      }
      rt.reply(c.expect);
      const answer = (await conv.conversations.send(who, id, { text: c.question })).assistantMessage;
      if (c.expect.action === 'TOOL') {
        expect(answer.status, JSON.stringify(answer)).toBe('ANSWERED');
        expect(answer.tool!.name).toBe(c.expect.tool);
        if (c.expect.tool !== 'catalog') expect(answer.result).not.toBeNull();
      } else {
        expect(answer.status).toBe(c.expect.action === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'CLARIFICATION_NEEDED');
        expect(answer.result).toBeNull();
      }
    });
  }
});
