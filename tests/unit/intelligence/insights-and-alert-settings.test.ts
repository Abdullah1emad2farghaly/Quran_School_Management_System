import { describe, expect, it } from 'vitest';
import { AUDITED_EVENTS } from '../../../src/modules/35-history-audit/public';
import { baseWorld, buildIntelligence, codeOf, requester, type World } from '../../helpers/intelligence-fakes';

const THIS_MONTH = { kind: 'THIS_MONTH' } as const;
const OM = requester('OM', 'ORGANIZATION_MANAGER', 'O1');
const SM1 = requester('SM1', 'SCHOOL_MANAGER', 'S1');
const SM2 = requester('SM2', 'SCHOOL_MANAGER', 'S2');
const T1 = requester('T1', 'TEACHER', 'S1');

/** A (G1) falls from 9 to 6 in TAJWEED; C (G2) rises from 5 to 8; B is often absent; D attended this week and was never evaluated. */
function world(): World {
  const w = baseWorld();
  const ev = (date: string, studentId: string, groupId: string, TAJWEED: number) => w.evaluations.push({ date, studentId, groupId, scores: { TAJWEED } });
  ev('2026-11-03', 'A', 'G1', 9);
  ev('2026-11-10', 'A', 'G1', 9);
  ev('2026-12-03', 'A', 'G1', 6);
  ev('2026-12-10', 'A', 'G1', 6);
  ev('2026-11-04', 'C', 'G2', 5);
  ev('2026-11-11', 'C', 'G2', 5);
  ev('2026-12-04', 'C', 'G2', 8);
  ev('2026-12-11', 'C', 'G2', 8);
  ev('2026-12-12', 'B', 'G1', 7);
  const att = (date: string, subjectId: string, groupId: string, status: 'PRESENT' | 'ABSENT') => w.attendance.push({ date, subjectType: 'STUDENT', subjectId, groupId, status });
  for (const d of ['2026-12-02', '2026-12-09', '2026-12-16']) att(d, 'B', 'G1', 'ABSENT');
  att('2026-12-12', 'B', 'G1', 'PRESENT');
  att('2026-12-21', 'D', 'G2', 'PRESENT');
  att('2026-12-03', 'A', 'G1', 'PRESENT');
  return w;
}

const decline = (minChangePoints: number, minScoresEachPeriod = 2, levels = ['STUDENT', 'GROUP', 'SCHOOL']) => ({
  code: 'EVALUATION_DECLINE',
  enabled: true,
  params: { category: 'ALL', minChangePoints, minScoresEachPeriod, levels },
});

describe('QSMS Intelligence: proactive insights', () => {
  it('with no rule configured there are only observations (actual changes), never an alert', async () => {
    const { insights } = buildIntelligence(world());
    const r = await insights.insights(OM, { period: THIS_MONTH, observationsPerDirection: 3 }, 'en');
    expect(r.insights.filter((i) => i.kind === 'ALERT')).toEqual([]);
    const students = r.insights.filter((i) => i.kind === 'OBSERVATION' && i.entities[0]!.type === 'STUDENT');
    expect(students.map((i) => [i.entities[0]!.id, i.category, i.metrics.find((m) => m.key === 'change')!.value])).toEqual([
      ['A', 'DECREASE', -3],
      ['C', 'INCREASE', 3],
    ]);
    expect(students.every((i) => i.severity === null && i.evidence.rule === null)).toBe(true);
    expect(r.limitations.join(' ')).toContain('No alert rule is enabled');
    expect(r.comparisonPeriod).toEqual({ kind: 'CUSTOM', startDate: '2026-11-01', endDate: '2026-11-23' });
  });

  it('a configured decline rule fires only when every condition holds, with its evidence and source', async () => {
    const { insights, settings } = buildIntelligence(world());
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules: [decline(3)] });
    const r = await insights.insights(OM, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en');
    const alerts = r.insights.filter((i) => i.kind === 'ALERT');
    expect(alerts.map((a) => [a.category, a.entities[0]!.type, a.entities[0]!.id])).toEqual([
      ['EVALUATION_DECLINE', 'STUDENT', 'A'],
    ]);
    expect(alerts[0]!.evidence).toMatchObject({ metric: 'TAJWEED_SCORE', records: { current: 2, comparison: 2 }, rule: { code: 'EVALUATION_DECLINE', source: 'ORGANIZATION', params: { minChangePoints: 3 } } });
    // G1 as a group: (6+6+7)/3 = 6.33 vs 9 = -2.67, below the 3-point threshold; S1 is mixed: no alert for them.
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules: [decline(3.01)] });
    expect((await insights.insights(OM, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en')).insights.filter((i) => i.kind === 'ALERT')).toEqual([]);
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules: [decline(1, 3)] }); // 3 scores in each period: A has only 2
    expect((await insights.insights(OM, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en')).insights.filter((i) => i.kind === 'ALERT' && i.entities[0]!.id === 'A')).toEqual([]);
  });

  it('a disabled rule never fires', async () => {
    const { insights, settings } = buildIntelligence(world());
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules: [{ ...decline(1), enabled: false }] });
    expect((await insights.insights(OM, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en')).insights.filter((i) => i.kind === 'ALERT')).toEqual([]);
  });

  it('attendance rules: absence rate, absences in the period (a count, not consecutive) and attended without evaluation', async () => {
    const { insights, settings } = buildIntelligence(world());
    await settings.setOrganizationSettings(OM, {
      allowSchoolOverride: false,
      rules: [
        { code: 'HIGH_ABSENCE_RATE', enabled: true, params: { minAbsenceRatePercent: 50, minRecords: 4, levels: ['STUDENT'] } },
        { code: 'ABSENCES_IN_PERIOD', enabled: true, params: { minAbsences: 3 } },
        { code: 'ATTENDED_WITHOUT_EVALUATION', enabled: true, params: { days: 7 } },
      ],
    });
    const alerts = (await insights.insights(OM, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en')).insights.filter((i) => i.kind === 'ALERT');
    expect(alerts.map((a) => [a.category, a.entities[0]!.id])).toEqual([
      ['HIGH_ABSENCE_RATE', 'B'], // 3 of 4 = 75%
      ['ABSENCES_IN_PERIOD', 'B'],
      ['ATTENDED_WITHOUT_EVALUATION', 'D'], // present on Dec 21, no evaluation Dec 17..23
    ]);
    expect(alerts[2]!.period).toEqual({ kind: 'CUSTOM', startDate: '2026-12-17', endDate: '2026-12-23' });
  });

  it('a school override applies only while the organization allows it, and only in that school', async () => {
    const { insights, settings } = buildIntelligence(world());
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: true, rules: [decline(5)] }); // no alert: A fell by 3
    expect(await codeOf(settings.setSchoolSettings(SM1, 'S1', { rules: [decline(2)] }))).toBe('NO_ERROR');
    const withOverride = (await insights.insights(SM1, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en')).insights.filter((i) => i.kind === 'ALERT');
    expect(withOverride.map((a) => [a.entities[0]!.id, a.evidence.rule!.source])).toEqual([['A', 'SCHOOL'], ['G1', 'SCHOOL']]);
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules: [decline(5)] });
    expect((await insights.insights(SM1, { period: THIS_MONTH, observationsPerDirection: 1 }, 'en')).insights.filter((i) => i.kind === 'ALERT')).toEqual([]);
    expect(await codeOf(settings.setSchoolSettings(SM1, 'S1', { rules: [decline(1)] }))).toBe('INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED');
    // The Organization Manager can still set any school's overrides of the organization (kept, applied again once allowed).
    expect(await codeOf(settings.setSchoolSettings(OM, 'S2', { rules: [decline(1)] }))).toBe('NO_ERROR');
  });

  it('a Teacher sees insights about their own groups and students only', async () => {
    const { insights, settings } = buildIntelligence(world());
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules: [decline(1, 2, ['STUDENT', 'GROUP', 'SCHOOL']), { code: 'EVALUATION_IMPROVEMENT', enabled: true, params: { category: 'TAJWEED', minChangePoints: 1, minScoresEachPeriod: 2, levels: ['STUDENT'] } }] });
    const r = await insights.insights(T1, { period: THIS_MONTH, observationsPerDirection: 3 }, 'en');
    const ids = new Set(r.insights.flatMap((i) => i.entities.map((e) => e.id)));
    expect([...ids].sort()).toEqual(['A', 'G1']);
    expect(r.insights.some((i) => i.entities.some((e) => e.type === 'SCHOOL'))).toBe(false);
  });
});

describe('QSMS Intelligence: alert settings', () => {
  it('validates every rule against the catalog: unknown code, missing, extra or out-of-range parameter, repeated code', async () => {
    const { settings } = buildIntelligence(world());
    const set = (rules: unknown) => codeOf(settings.setOrganizationSettings(OM, { allowSchoolOverride: false, rules }));
    expect(await set([{ code: 'MAGIC', enabled: true, params: {} }])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([{ code: 'ABSENCES_IN_PERIOD', enabled: true, params: {} }])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([{ code: 'ABSENCES_IN_PERIOD', enabled: true, params: { minAbsences: 0 } }])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([{ code: 'ABSENCES_IN_PERIOD', enabled: true, params: { minAbsences: 2, extra: 1 } }])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([{ code: 'ABSENCES_IN_PERIOD', enabled: 'yes', params: { minAbsences: 2 } }])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([decline(0.001)])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([decline(1, 2, ['STUDENT', 'STUDENT'])])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([decline(1), decline(2)])).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(await set([decline(1.5)])).toBe('NO_ERROR');
  });

  it('only managers manage settings, each inside the ACTIVE entity; changes are published and audited', async () => {
    const { settings, store } = buildIntelligence(world());
    expect(await codeOf(settings.getSettings(T1))).toBe('INTELLIGENCE_SETTINGS_NOT_ALLOWED');
    expect(await codeOf(settings.setOrganizationSettings(SM1, { allowSchoolOverride: true, rules: [] }))).toBe('INTELLIGENCE_SETTINGS_NOT_ALLOWED');
    expect(await codeOf(settings.setSchoolSettings(OM, 'S3', { rules: [] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    await settings.setOrganizationSettings(OM, { allowSchoolOverride: true, rules: [decline(2)] });
    expect(await codeOf(settings.setSchoolSettings(SM1, 'S2', { rules: [] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(store.messages.map((m) => m.eventType)).toEqual(['IntelligenceAlertPolicyChanged', 'IntelligenceAlertRulesChanged']);
    expect(JSON.parse(String(store.messages[1]!.payload))).toEqual({ organizationId: 'O1', schoolId: null, enabledRuleCodes: ['EVALUATION_DECLINE'], disabledRuleCodes: [], actorUserId: 'OM' });
    for (const m of store.messages) expect(AUDITED_EVENTS[m.eventType], m.eventType).toBeDefined();
    const view = await settings.getSettings(SM2);
    expect(view).toMatchObject({ schoolId: 'S2', allowSchoolOverride: true, canEditOrganizationRules: false, canEditSchoolRules: true });
    expect(view.schools[0]!.effectiveRules.map((r) => [r.code, r.source])).toEqual([['EVALUATION_DECLINE', 'ORGANIZATION']]);
  });

  it('the catalog holds parameter types and ranges, never a threshold value', async () => {
    const { settings } = buildIntelligence(world());
    const view = await settings.getSettings(OM);
    expect(view.catalog.map((c) => c.code)).toEqual(['EVALUATION_DECLINE', 'EVALUATION_IMPROVEMENT', 'HIGH_ABSENCE_RATE', 'ABSENCES_IN_PERIOD', 'ATTENDED_WITHOUT_EVALUATION']);
    expect(JSON.stringify(view.catalog)).not.toMatch(/"default"|"value"/);
    expect(view.organizationRules).toEqual([]);
  });
});
