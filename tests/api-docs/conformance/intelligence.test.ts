import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { INTELLIGENCE, createReportsApi } from '../../helpers/reports-api-harness';
import { ApiConformance } from '../support/conformance';

/**
 * Module 43 (QSMS Intelligence, Phase 1) against its OpenAPI documentation: real sessions, real Module 37 scope, real Module 38 reports over the in-memory stores, the production
 * Module 43 adapters. Every documented operation answers its documented success, and the documented errors are exercised.
 */
describe('Module 43 endpoints conform to their OpenAPI documentation (real responses, real authorization and scope)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('analytics, insights and alert settings: success and error responses', async () => {
    const { app, t, login, recordEvaluation, recordAttendance, intelligenceOutbox, intelligenceAi } = await createReportsApi();
    const schoolA = await t.newSchool('مدرسة النور');
    const schoolB = await t.newSchool('مدرسة الهدى');
    const managerA = await t.newSchoolManager(schoolA.id);
    const managerB = await t.newSchoolManager(schoolB.id);
    const group = await t.newGroup(schoolA.id, managerA.id, 'حلقة الفجر');
    const group2 = await t.newGroup(schoolA.id, managerA.id, 'حلقة العصر');
    const parent = await t.newParent(schoolA.id, managerA.id);
    const student = await t.registerStudent(schoolA.id, parent.id, managerA.id, { joinDate: '2026-09-01' });
    const student2 = await t.registerStudent(schoolA.id, parent.id, managerA.id, { joinDate: '2026-09-01' });
    await t.groups.assignStudent(group.id, student.id, managerA.id);
    await t.groups.assignStudent(group2.id, student2.id, managerA.id);
    const who = '00000000-0000-0000-0000-0000000000aa';
    recordEvaluation({ schoolId: schoolA.id, groupId: group.id, studentId: student.id, recordedBy: who, sessionStart: '2026-10-05T09:00:00Z', scores: { TAJWEED: 9 } });
    recordEvaluation({ schoolId: schoolA.id, groupId: group.id, studentId: student.id, recordedBy: who, sessionStart: '2026-11-04T09:00:00Z', scores: { TAJWEED: 6 } });
    recordEvaluation({ schoolId: schoolA.id, groupId: group2.id, studentId: student2.id, recordedBy: who, sessionStart: '2026-11-05T09:00:00Z', scores: { TAJWEED: 8 } });
    recordAttendance({ schoolId: schoolA.id, groupId: group.id, subjectType: 'STUDENT', subjectId: student.id, status: 'PRESENT', date: '2026-11-04' });
    recordAttendance({ schoolId: schoolA.id, groupId: group2.id, subjectType: 'STUDENT', subjectId: student2.id, status: 'ABSENT', date: '2026-11-05' });
    t.setNow('2026-11-10T09:00:00Z');
    const authA = await login(managerA);
    const authB = await login(managerB);
    const authOrg = await login(t.orgAdmin);

    // ---- catalog and overview
    const catalog = api.conforms(await request(app).get(`${INTELLIGENCE}/catalog`).set(authA));
    expect(catalog.status).toBe(200);
    expect(catalog.body.data.entities.map((e: { type: string }) => e.type)).toEqual(['GROUP', 'STUDENT', 'TEACHER']);
    const overview = api.conforms(await request(app).get(`${INTELLIGENCE}/overview?period=THIS_MONTH`).set(authA));
    expect(overview.status).toBe(200);
    expect(overview.body.data.contractVersion).toBe('1.0');
    const tajweed = overview.body.data.kpis.find((k: { key: string }) => k.key === 'TAJWEED_SCORE');
    expect(tajweed).toMatchObject({ value: 7, records: 2, comparisonValue: 9 }); // (6 + 8) / 2 in Nov 1..10, against Oct 1..10
    const attendanceRate = overview.body.data.kpis.find((k: { key: string }) => k.key === 'ATTENDANCE_RATE');
    expect(attendanceRate).toMatchObject({ value: 50, records: 2 });
    const org = api.conforms(await request(app).get(`${INTELLIGENCE}/overview?period=THIS_MONTH&schoolId=${schoolA.id}`).set(authOrg));
    expect(org.status).toBe(200);
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/overview?period=THIS_MONTH&schoolId=${schoolA.id}`).set(authB)).status).toBe(403);
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/overview?period=NEXT_YEAR`).set(authA)).body.error.code).toBe('INVALID_REPORT_PERIOD');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/overview?period=THIS_MONTH&groupId=nope`).set(authA)).body.error.code).toBe('VALIDATION_FAILED');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/overview?period=THIS_MONTH`)).status).toBe(401);

    // ---- rankings
    const ranking = api.conforms(await request(app).get(`${INTELLIGENCE}/rankings?period=THIS_MONTH&entityType=STUDENT&metric=TAJWEED_SCORE`).set(authA));
    expect(ranking.status).toBe(200);
    expect(ranking.body.data.tables[0].rows.map((r: { id: string; rank: number }) => [r.id, r.rank])).toEqual([[student2.id, 1], [student.id, 2]]);
    const criterion = api.conforms(await request(app).get(`${INTELLIGENCE}/rankings?period=THIS_MONTH&entityType=GROUP`).set(authA));
    expect(criterion.body.data.status).toBe('CRITERION_REQUIRED');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/rankings?period=THIS_MONTH&entityType=TEACHER&metric=TAJWEED_SCORE`).set(authA)).body.error.code).toBe('INTELLIGENCE_METRIC_NOT_APPLICABLE');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/rankings?period=THIS_MONTH&entityType=SCHOOL&metric=TAJWEED_SCORE`).set(authA)).body.error.code).toBe('INTELLIGENCE_ENTITY_NOT_ALLOWED');

    // ---- comparisons and trends
    const comparison = api.conforms(await request(app).get(`${INTELLIGENCE}/comparisons?period=THIS_MONTH&entityType=GROUP&ids=${group.id},${group2.id}`).set(authA));
    expect(comparison.status).toBe(200);
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/comparisons?period=THIS_MONTH&entityType=GROUP&ids=${group.id}`).set(authA)).body.error.code).toBe('INTELLIGENCE_COMPARISON_IDS_INVALID');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/comparisons?period=THIS_MONTH&entityType=GROUP&ids=${group.id},${group2.id}`).set(authB)).body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
    const trend = api.conforms(await request(app).get(`${INTELLIGENCE}/trends?metric=TAJWEED_SCORE&months=2&entityType=STUDENT&entityId=${student.id}`).set(authA));
    expect(trend.status).toBe(200);
    expect(trend.body.data.charts[0].data.map((d: { value: number | null }) => d.value)).toEqual([9, 6]);
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/trends?metric=TAJWEED_SCORE&entityType=STUDENT`).set(authA)).body.error.code).toBe('INTELLIGENCE_TREND_SUBJECT_INVALID');

    // ---- alert settings and insights
    const settings = api.conforms(await request(app).get(`${INTELLIGENCE}/alert-settings`).set(authOrg));
    expect(settings.status).toBe(200);
    const rule = { code: 'EVALUATION_DECLINE', enabled: true, params: { category: 'TAJWEED', minChangePoints: 2, minScoresEachPeriod: 1, levels: ['STUDENT'] } };
    const setOrg = api.conforms(await request(app).put(`${INTELLIGENCE}/alert-settings/organization`).set(authOrg).send({ allowSchoolOverride: false, rules: [rule] }));
    expect(setOrg.status).toBe(200);
    expect(setOrg.body.data.organizationRules.map((r: { code: string }) => r.code)).toEqual(['EVALUATION_DECLINE']);
    expect(api.conforms(await request(app).put(`${INTELLIGENCE}/alert-settings/organization`).set(authOrg).send({ allowSchoolOverride: false, rules: [{ ...rule, params: {} }] })).body.error.code).toBe('INTELLIGENCE_ALERT_RULE_INVALID');
    expect(api.conforms(await request(app).put(`${INTELLIGENCE}/alert-settings/organization`).set(authA).send({ allowSchoolOverride: false, rules: [] })).body.error.code).toBe('INTELLIGENCE_SETTINGS_NOT_ALLOWED');
    expect(api.conforms(await request(app).put(`${INTELLIGENCE}/alert-settings/schools/${schoolA.id}`).set(authA).send({ rules: [] })).body.error.code).toBe('INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED');
    const setSchool = api.conforms(await request(app).put(`${INTELLIGENCE}/alert-settings/schools/${schoolA.id}`).set(authOrg).send({ rules: [{ ...rule, params: { ...rule.params, minChangePoints: 1 } }] }));
    expect(setSchool.status).toBe(200);
    expect(api.conforms(await request(app).put(`${INTELLIGENCE}/alert-settings/schools/${schoolA.id}`).set(authB).send({ rules: [] })).body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(intelligenceOutbox.messages.map((m) => m.eventType)).toEqual(['IntelligenceAlertPolicyChanged', 'IntelligenceAlertRulesChanged', 'IntelligenceAlertRulesChanged']);

    const insights = api.conforms(await request(app).get(`${INTELLIGENCE}/insights`).set(authA));
    expect(insights.status).toBe(200);
    const alerts = insights.body.data.insights.filter((i: { kind: string }) => i.kind === 'ALERT');
    expect(alerts.map((a: { entities: Array<{ id: string }> }) => a.entities[0]!.id)).toEqual([student.id]); // 9 -> 6 (Oct 1..10 vs Nov 1..10), threshold 2
    expect(alerts[0].evidence.rule).toMatchObject({ code: 'EVALUATION_DECLINE', source: 'ORGANIZATION' });

    // ---- Phase 2 (0.97.0): AI conversations (scripted model; the analytics are real)
    const status = api.conforms(await request(app).get(`${INTELLIGENCE}/ai/status`).set(authA));
    expect(status.body.data.analytics.available).toBe(true);
    const created = api.conforms(await request(app).post(`${INTELLIGENCE}/conversations`).set(authA).send({ title: 'أداء الطلاب' }));
    expect(created.status).toBe(201);
    const cid = created.body.data.id as string;
    intelligenceAi.reply({ action: 'TOOL', tool: 'rankings', args: { entityType: 'STUDENT', metric: 'TAJWEED_SCORE', period: 'THIS_MONTH' } }, { text: 'ST1 الأول بمتوسط 8.' });
    const turn = api.conforms(await request(app).post(`${INTELLIGENCE}/conversations/${cid}/messages`).set(authA).send({ text: 'مين أفضل طالب في التجويد؟' }));
    expect(turn.status).toBe(200);
    expect(turn.body.data.assistantMessage.status).toBe('ANSWERED');
    expect(turn.body.data.assistantMessage.result.tables[0].rows[0].id).toBe(student2.id);
    expect(turn.body.data.assistantMessage.text).toContain('8');
    intelligenceAi.reply({ action: 'TOOL', tool: 'rankings', args: { entityType: 'STUDENT', metric: 'TAJWEED_SCORE' } }); // no phrasing reply: the template is used
    const down = api.conforms(await request(app).post(`${INTELLIGENCE}/conversations/${cid}/messages`).set(authA).send({ text: 'تاني' }));
    expect(down.body.data.assistantMessage.textSource).toBe('TEMPLATE');
    const unavailable = api.conforms(await request(app).post(`${INTELLIGENCE}/conversations/${cid}/messages`).set(authA).send({ text: 'وتالت' })); // no scripted reply = AI unavailable
    expect(unavailable.body.data.assistantMessage).toMatchObject({ status: 'AI_UNAVAILABLE', result: null });
    expect(api.conforms(await request(app).post(`${INTELLIGENCE}/conversations/${cid}/messages`).set(authA).send({ text: '' })).body.error.code).toBe('VALIDATION_FAILED');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/conversations`).set(authA)).body.data).toHaveLength(1);
    const detail = api.conforms(await request(app).get(`${INTELLIGENCE}/conversations/${cid}`).set(authA));
    expect(detail.body.data.messages).toHaveLength(6);
    const recomputed = api.conforms(await request(app).get(`${INTELLIGENCE}/conversations/${cid}/messages/${turn.body.data.assistantMessage.id}/result`).set(authA));
    expect(recomputed.body.data.result.tables[0].rows[0].id).toBe(student2.id);
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/conversations/${cid}/messages/${detail.body.data.messages[0].id}/result`).set(authA)).body.error.code).toBe('INTELLIGENCE_MESSAGE_NOT_FOUND');
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/conversations/${cid}`).set(authB)).body.error.code).toBe('INTELLIGENCE_CONVERSATION_NOT_FOUND');
    expect(api.conforms(await request(app).delete(`${INTELLIGENCE}/conversations/${cid}`).set(authA)).status).toBe(204);
    expect(api.conforms(await request(app).get(`${INTELLIGENCE}/conversations/${cid}`).set(authA)).status).toBe(404);
  });

  it('exercised every documented operation of Module 43', () => {
    expect(api.operationCount('43')).toBe(16); // 0.97.0: + 7 conversation operations
    api.assertAllExercised('43');
  });
});
