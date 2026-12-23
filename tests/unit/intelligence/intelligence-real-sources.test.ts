import { describe, expect, it } from 'vitest';
import { createReportsApi } from '../../helpers/reports-api-harness';

/**
 * Module 43 over the REAL Module 38 ReportService and Module 37 scope resolver (in-memory stores, real Modules 16/18/19/20 services), through the production adapters, without HTTP:
 * the numbers match what the reports compute, and the scope is the reports' scope.
 */
describe('QSMS Intelligence over the real reports and scope', () => {
  it('computes from the same authorized facts as the EVALUATION report, scoped to the active entity', async () => {
    const { t, reports, intelligence, recordEvaluation, recordAttendance } = await createReportsApi();
    const schoolA = await t.newSchool('مدرسة النور');
    const schoolB = await t.newSchool('مدرسة الهدى');
    const managerA = await t.newSchoolManager(schoolA.id);
    const managerB = await t.newSchoolManager(schoolB.id);
    const group = await t.newGroup(schoolA.id, managerA.id, 'حلقة الفجر');
    const parent = await t.newParent(schoolA.id, managerA.id);
    const student = await t.registerStudent(schoolA.id, parent.id, managerA.id, { joinDate: '2026-09-01' });
    const late = await t.registerStudent(schoolA.id, parent.id, managerA.id, { joinDate: '2026-11-08' });
    await t.groups.assignStudent(group.id, student.id, managerA.id);
    await t.groups.assignStudent(group.id, late.id, managerA.id);
    const who = '00000000-0000-0000-0000-0000000000aa';
    recordEvaluation({ schoolId: schoolA.id, groupId: group.id, studentId: student.id, recordedBy: who, sessionStart: '2026-11-03T09:00:00Z', scores: { TAJWEED: 9.25, MEMORIZATION: 7 } });
    recordEvaluation({ schoolId: schoolA.id, groupId: group.id, studentId: student.id, recordedBy: who, sessionStart: '2026-11-05T09:00:00Z', scores: { TAJWEED: 8 } });
    recordEvaluation({ schoolId: schoolA.id, groupId: group.id, studentId: late.id, recordedBy: who, sessionStart: '2026-11-04T09:00:00Z', scores: { TAJWEED: 2 } }); // before the join date (§67): never counted
    recordEvaluation({ schoolId: schoolA.id, groupId: group.id, studentId: late.id, recordedBy: who, sessionStart: '2026-11-09T09:00:00Z', scores: { TAJWEED: 6 } });
    recordAttendance({ schoolId: schoolA.id, groupId: group.id, subjectType: 'STUDENT', subjectId: student.id, status: 'PRESENT', date: '2026-11-03' });
    t.setNow('2026-11-10T09:00:00Z');
    const orgId = (await t.service.findById(schoolA.id))!.organizationId;
    const a = { userId: managerA.id, activeRole: 'SCHOOL_MANAGER', activeEntityId: schoolA.id };
    const b = { userId: managerB.id, activeRole: 'SCHOOL_MANAGER', activeEntityId: schoolB.id };
    const om = { userId: t.orgAdmin.id, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: orgId };

    const report = await reports.evaluationReport(a, { period: { kind: 'THIS_MONTH' } });
    const overview = await intelligence.analytics.overview(a, { period: { kind: 'THIS_MONTH' } }, 'en');
    const tajweed = overview.kpis.find((k) => k.key === 'TAJWEED_SCORE')!;
    expect(tajweed.value).toBe(report.totals.scores.TAJWEED.average); // (9.25 + 8 + 6) / 3 = 7.75
    expect(tajweed.value).toBe(7.75);
    expect(tajweed.records).toBe(report.totals.scores.TAJWEED.count);
    expect(overview.kpis.find((k) => k.key === 'students')!.value).toBe(2);
    expect(overview.kpis.find((k) => k.key === 'groups')!.value).toBe(1);

    const ranking = await intelligence.analytics.ranking(om, { period: { kind: 'THIS_MONTH' }, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(ranking.tables[0]!.rows.map((r) => [r.id, r.cells.value])).toEqual([[student.id, 8.63], [late.id, 6]]); // 17.25 / 2 = 8.625 -> 8.63

    const nothing = await intelligence.analytics.overview(b, { period: { kind: 'THIS_MONTH' } }, 'en');
    expect(nothing.status).toBe('INSUFFICIENT_DATA');
    await expect(intelligence.analytics.overview(b, { period: { kind: 'THIS_MONTH' }, groupId: group.id }, 'en')).rejects.toMatchObject({ code: 'REPORT_SCOPE_FORBIDDEN' });
    await expect(intelligence.analytics.overview({ ...a, activeEntityId: schoolB.id }, { period: { kind: 'THIS_MONTH' } }, 'en')).rejects.toMatchObject({ code: 'REPORT_NOT_ALLOWED' });
  });
});
