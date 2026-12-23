import { describe, expect, it } from 'vitest';
import { baseWorld, buildIntelligence, codeOf, requester, type World } from '../../helpers/intelligence-fakes';

const THIS_MONTH = { kind: 'THIS_MONTH' } as const;
const OM = requester('OM', 'ORGANIZATION_MANAGER', 'O1');
const SM1 = requester('SM1', 'SCHOOL_MANAGER', 'S1');
const T1 = requester('T1', 'TEACHER', 'S1');

/** December (THIS_MONTH, 1..23) data plus a November comparison, chosen so that an average of averages would give a different (wrong) answer. */
function world(): World {
  const w = baseWorld();
  w.evaluations.push(
    { date: '2026-12-02', studentId: 'A', groupId: 'G1', scores: { TAJWEED: 10, MEMORIZATION: 9 } },
    { date: '2026-12-09', studentId: 'A', groupId: 'G1', scores: { TAJWEED: 9 } },
    { date: '2026-12-03', studentId: 'B', groupId: 'G1', scores: { TAJWEED: 7 } },
    { date: '2026-12-04', studentId: 'C', groupId: 'G2', scores: { TAJWEED: 8 } },
    { date: '2026-12-05', studentId: 'C', groupId: 'G2', scores: { TAJWEED: 8 } },
    { date: '2026-12-06', studentId: 'C', groupId: 'G2', scores: { TAJWEED: 8 } },
    { date: '2026-12-07', studentId: 'D', groupId: 'G2', scores: { TAJWEED: 8 } },
    { date: '2026-12-08', studentId: 'E', groupId: 'G3', scores: { TAJWEED: 6 } },
    { date: '2026-12-08', studentId: 'F', groupId: 'G4', scores: { TAJWEED: 10 } }, // another organization: never visible to O1
    { date: '2026-11-05', studentId: 'A', groupId: 'G1', scores: { TAJWEED: 8 } }, // inside the comparison window (Nov 1..23)
    { date: '2026-11-27', studentId: 'A', groupId: 'G1', scores: { TAJWEED: 2 } }, // November, but OUTSIDE the comparison window
  );
  const att = (date: string, subjectType: 'STUDENT' | 'TEACHER', subjectId: string, groupId: string, status: 'PRESENT' | 'ABSENT') => w.attendance.push({ date, subjectType, subjectId, groupId, status });
  for (const d of ['2026-12-02', '2026-12-09', '2026-12-16']) att(d, 'STUDENT', 'A', 'G1', 'PRESENT');
  att('2026-12-20', 'STUDENT', 'A', 'G1', 'ABSENT');
  att('2026-12-02', 'STUDENT', 'B', 'G1', 'PRESENT');
  att('2026-12-09', 'STUDENT', 'B', 'G1', 'ABSENT');
  att('2026-12-04', 'STUDENT', 'C', 'G2', 'PRESENT');
  att('2026-12-05', 'STUDENT', 'C', 'G2', 'PRESENT');
  att('2026-12-02', 'TEACHER', 'TR1', 'G1', 'PRESENT');
  att('2026-12-09', 'TEACHER', 'TR1', 'G1', 'PRESENT');
  att('2026-12-08', 'TEACHER', 'TR2', 'G3', 'PRESENT');
  att('2026-12-15', 'TEACHER', 'TR2', 'G3', 'ABSENT');
  for (let i = 0; i < 5; i += 1) att(`2026-12-0${i + 1}`, 'STUDENT', 'F', 'G4', 'PRESENT');
  return w;
}

const kpi = (r: { kpis: readonly { key: string }[] }, key: string) => r.kpis.find((k) => k.key === key) as unknown as { value: number | null; comparisonValue: number | null; trend: string | null; records: number | null };

describe('QSMS Intelligence: role gate and scope', () => {
  it('refuses roles without Intelligence (Parent, Region Manager, Main Admin) and sessions without an active entity', async () => {
    const { analytics } = buildIntelligence(world());
    for (const role of ['PARENT', 'REGION_MANAGER', 'MAIN_ADMIN', 'STUDENT', 'SUBSCRIPTION_COLLECTOR', '']) {
      expect(await codeOf(analytics.overview(requester('OM', role, 'O1'), { period: THIS_MONTH }, 'ar')), role).toBe('INTELLIGENCE_NOT_ALLOWED');
    }
    expect(await codeOf(analytics.overview(requester('OM', 'ORGANIZATION_MANAGER', null), { period: THIS_MONTH }, 'ar'))).toBe('REPORT_NOT_ALLOWED');
    expect(await codeOf(analytics.overview(requester('OM', 'ORGANIZATION_MANAGER', 'O2'), { period: THIS_MONTH }, 'ar'))).toBe('REPORT_NOT_ALLOWED'); // not their organization
  });

  it('an Organization Manager drills down only inside the ACTIVE organization', async () => {
    const { analytics } = buildIntelligence(world());
    expect((await analytics.overview(OM, { period: THIS_MONTH, schoolId: 'S1' }, 'ar')).status).toBe('OK');
    expect(await codeOf(analytics.overview(OM, { period: THIS_MONTH, schoolId: 'S3' }, 'ar'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOf(analytics.overview(OM, { period: THIS_MONTH, groupId: 'G4' }, 'ar'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOf(analytics.overview(OM, { period: THIS_MONTH, studentId: 'F' }, 'ar'))).toBe('REPORT_SCOPE_FORBIDDEN');
  });

  it('switching the active organization switches the data: the same user sees only the entity the session acts in', async () => {
    const { analytics } = buildIntelligence(world());
    const inO1 = await analytics.ranking(requester('OMBOTH', 'ORGANIZATION_MANAGER', 'O1'), { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    const inO2 = await analytics.ranking(requester('OMBOTH', 'ORGANIZATION_MANAGER', 'O2'), { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(inO1.tables[0]!.rows.map((r) => r.id)).not.toContain('F');
    expect(inO2.tables[0]!.rows.map((r) => r.id)).toEqual(['F']);
  });

  it('a School Manager is limited to the ACTIVE school', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.ranking(SM1, { period: THIS_MONTH, entityType: 'GROUP', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(r.tables[0]!.rows.map((x) => x.id).sort()).toEqual(['G1', 'G2']);
    expect(await codeOf(analytics.overview(SM1, { period: THIS_MONTH, schoolId: 'S2' }, 'ar'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOf(analytics.ranking(SM1, { period: THIS_MONTH, entityType: 'SCHOOL', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'ar'))).toBe('INTELLIGENCE_ENTITY_NOT_ALLOWED');
  });

  it('a Teacher sees only their groups and students, never schools or other teachers', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.ranking(T1, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'ATTENDANCE_RATE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'ar');
    expect(r.tables[0]!.rows.map((x) => x.id).sort()).toEqual(['A', 'B']);
    expect(await codeOf(analytics.ranking(T1, { period: THIS_MONTH, entityType: 'TEACHER', metric: 'ATTENDANCE_RATE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'ar'))).toBe('INTELLIGENCE_ENTITY_NOT_ALLOWED');
    expect(await codeOf(analytics.ranking(T1, { period: THIS_MONTH, entityType: 'SCHOOL', metric: 'ATTENDANCE_RATE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'ar'))).toBe('INTELLIGENCE_ENTITY_NOT_ALLOWED');
    expect(await codeOf(analytics.overview(T1, { period: THIS_MONTH, groupId: 'G2' }, 'ar'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOf(analytics.comparison(T1, { period: THIS_MONTH, entityType: 'STUDENT', ids: ['A', 'C'] }, 'ar'))).toBe('REPORT_SCOPE_FORBIDDEN');
    const overview = await analytics.overview(T1, { period: THIS_MONTH }, 'ar');
    expect(overview.kpis.map((k) => k.key)).not.toContain('TEACHER_ATTENDANCE_RATE');
  });
});

describe('QSMS Intelligence: analytical accuracy', () => {
  it('overview: current counts, exact rates and averages (never an average of averages), compared with the same days of last month', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.overview(OM, { period: THIS_MONTH }, 'en');
    expect(r.status).toBe('OK');
    expect(r.contractVersion).toBe('1.0');
    expect(r.period).toEqual({ kind: 'THIS_MONTH', startDate: '2026-12-01', endDate: '2026-12-23' });
    expect(r.comparisonPeriod).toEqual({ kind: 'CUSTOM', startDate: '2026-11-01', endDate: '2026-11-23' });
    expect(kpi(r, 'schools').value).toBe(2);
    expect(kpi(r, 'groups').value).toBe(3);
    expect(kpi(r, 'students').value).toBe(5);
    expect(kpi(r, 'teachers').value).toBe(2);
    expect(kpi(r, 'ATTENDANCE_RATE')).toMatchObject({ value: 75, records: 8, comparisonValue: null });
    expect(kpi(r, 'TEACHER_ATTENDANCE_RATE')).toMatchObject({ value: 75, records: 4 });
    expect(kpi(r, 'TAJWEED_SCORE')).toMatchObject({ value: 8, records: 8, comparisonValue: 8, trend: 'FLAT' }); // 64 / 8; Nov 27 excluded from the comparison
    expect(kpi(r, 'MEMORIZATION_SCORE')).toMatchObject({ value: 9, records: 1, comparisonValue: null, trend: null });
    expect(kpi(r, 'REVISION_SCORE')).toMatchObject({ value: null, records: 0 });
    const breakdown = r.tables.find((t) => t.id === 'breakdown')!;
    expect(breakdown.rows.map((x) => x.id).sort()).toEqual(['S1', 'S2']);
    expect(breakdown.rows.find((x) => x.id === 'S1')!.cells.TAJWEED_SCORE).toBe(8.29); // (10+9+7+8+8+8+8)/7 = 58/7
    expect(JSON.stringify(r)).not.toContain('فهد'); // the other organization's student
  });

  it('a group average is computed from all its scores: G1 = (10 + 9 + 7) / 3 = 8.67, not (9.5 + 7) / 2', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'GROUP', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(r.tables[0]!.rows.map((x) => [x.id, x.cells.value, x.cells.records, x.rank])).toEqual([
      ['G1', 8.67, 3, 1],
      ['G2', 8, 4, 2],
      ['G3', 6, 1, 3],
    ]);
  });

  it('rankings: equal values share a rank, minRecords is the caller\'s choice, pagination covers every ranked row', async () => {
    const { analytics } = buildIntelligence(world());
    const all = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(all.tables[0]!.rows.map((x) => [x.id, x.rank])).toEqual([['A', 1], ['C', 2], ['D', 2], ['B', 4], ['E', 5]]);
    expect(all.methodology.metric).toBe('TAJWEED_SCORE');
    expect(all.coverage).toMatchObject({ entitiesWithData: 5, ranked: 5, belowMinRecords: 0 });
    const strict = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 2, page: 1, pageSize: 20 }, 'en');
    expect(strict.tables[0]!.rows.map((x) => x.id)).toEqual(['A', 'C']);
    expect(strict.coverage).toMatchObject({ ranked: 2, belowMinRecords: 3 });
    const page2 = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 2, pageSize: 2 }, 'en');
    expect(page2.tables[0]!.rows.map((x) => [x.id, x.rank])).toEqual([['D', 2], ['B', 4]]);
    expect(page2.tables[0]!.pagination).toEqual({ page: 2, pageSize: 2, total: 5, totalPages: 3 });
    const lowest = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'asc', minRecords: 1, page: 1, pageSize: 1 }, 'en');
    expect(lowest.tables[0]!.rows[0]!.id).toBe('E');
  });

  it('"best" without a criterion is never invented: CRITERION_REQUIRED with one suggestion per metric', async () => {
    const { analytics, reports } = buildIntelligence(world());
    const before = reports.calls;
    const r = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', order: 'desc', minRecords: 1, page: 1, pageSize: 10 }, 'ar');
    expect(r.status).toBe('CRITERION_REQUIRED');
    expect(r.tables).toEqual([]);
    expect(r.suggestions.map((s) => s.request.query.metric)).toEqual(['MEMORIZATION_SCORE', 'REVISION_SCORE', 'PERFORMANCE_SCORE', 'TAJWEED_SCORE', 'ATTENDANCE_RATE']);
    expect(reports.calls).toBe(before); // nothing was computed
    const teachers = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'TEACHER', order: 'desc', minRecords: 1, page: 1, pageSize: 10 }, 'ar');
    expect(teachers.suggestions.map((s) => s.request.query.metric)).toEqual(['ATTENDANCE_RATE']);
  });

  it('teachers are ranked by their OWN attendance only; a score metric for a teacher is refused', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'TEACHER', metric: 'ATTENDANCE_RATE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(r.tables[0]!.rows.map((x) => [x.id, x.cells.value])).toEqual([['TR1', 100], ['TR2', 50]]);
    expect(r.limitations.join(' ')).toContain('own attendance');
    expect(await codeOf(analytics.ranking(OM, { period: THIS_MONTH, entityType: 'TEACHER', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en'))).toBe('INTELLIGENCE_METRIC_NOT_APPLICABLE');
  });

  it('insufficient data is reported, never filled in', async () => {
    const w = baseWorld();
    const { analytics } = buildIntelligence(w);
    const r = await analytics.overview(OM, { period: THIS_MONTH }, 'en');
    expect(r.status).toBe('INSUFFICIENT_DATA');
    expect(kpi(r, 'ATTENDANCE_RATE').value).toBeNull();
    expect(kpi(r, 'TAJWEED_SCORE').value).toBeNull();
    const rank = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'GROUP', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 20 }, 'en');
    expect(rank.status).toBe('INSUFFICIENT_DATA');
    expect(rank.charts).toEqual([]);
    const across = await analytics.overview(OM, { period: { kind: 'ACROSS_TIME' } }, 'en');
    expect(across.comparisonPeriod).toBeNull();
  });

  it('comparisons: 2-10 different ids, each checked against the scope, every metric side by side', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.comparison(OM, { period: THIS_MONTH, entityType: 'GROUP', ids: ['G1', 'G2'] }, 'en');
    const rows = r.tables[0]!.rows;
    expect(rows.map((x) => [x.id, x.cells.TAJWEED_SCORE, x.cells.ATTENDANCE_RATE])).toEqual([
      ['G1', 8.67, 66.67],
      ['G2', 8, 100],
    ]);
    expect(await codeOf(analytics.comparison(OM, { period: THIS_MONTH, entityType: 'GROUP', ids: ['G1'] }, 'en'))).toBe('INTELLIGENCE_COMPARISON_IDS_INVALID');
    expect(await codeOf(analytics.comparison(OM, { period: THIS_MONTH, entityType: 'GROUP', ids: ['G1', 'G1'] }, 'en'))).toBe('INTELLIGENCE_COMPARISON_IDS_INVALID');
    expect(await codeOf(analytics.comparison(OM, { period: THIS_MONTH, entityType: 'GROUP', ids: ['G1', 'G4'] }, 'en'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOf(analytics.comparison(OM, { period: THIS_MONTH, entityType: 'SCHOOL', ids: ['S1', 'S3'] }, 'en'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOf(analytics.comparison(SM1, { period: THIS_MONTH, entityType: 'TEACHER', ids: ['TR1', 'TR3'] }, 'en'))).toBe('REPORT_SCOPE_FORBIDDEN');
    const teachers = await analytics.comparison(SM1, { period: THIS_MONTH, entityType: 'TEACHER', ids: ['TR1', 'TR2'] }, 'en');
    expect(teachers.tables[0]!.rows.map((x) => [x.id, x.cells.ATTENDANCE_RATE])).toEqual([['TR1', 100], ['TR2', null]]); // TR2's records are in S2, outside S1
  });

  it('trends: one value per calendar month, missing months stay null, the current month is marked partial', async () => {
    const { analytics } = buildIntelligence(world());
    const r = await analytics.trend(OM, { metric: 'TAJWEED_SCORE', months: 3 }, 'en');
    expect(r.charts[0]!.data).toEqual([
      { month: '2026-10', value: null, records: 0, partial: 0 },
      { month: '2026-11', value: 5, records: 2, partial: 0 },
      { month: '2026-12', value: 8, records: 8, partial: 1 },
    ]);
    expect(r.kpis[0]).toMatchObject({ value: 8, comparisonValue: 5, change: 3, trend: 'UP' });
    const one = await analytics.trend(OM, { metric: 'TAJWEED_SCORE', months: 2, entityType: 'STUDENT', entityId: 'A' }, 'en');
    expect(one.charts[0]!.data.map((d) => d.value)).toEqual([5, 9.5]);
    expect(await codeOf(analytics.trend(OM, { metric: 'TAJWEED_SCORE', months: 2, entityType: 'STUDENT' }, 'en'))).toBe('INTELLIGENCE_TREND_SUBJECT_INVALID');
    expect(await codeOf(analytics.trend(OM, { metric: 'TAJWEED_SCORE', months: 2, entityType: 'STUDENT', entityId: 'F' }, 'en'))).toBe('REPORT_SCOPE_FORBIDDEN');
  });

  it('answers in the caller\'s language with template sentences built from the computed values', async () => {
    const { analytics } = buildIntelligence(world());
    const ar = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 5 }, 'ar');
    expect(ar.summary).toEqual({ source: 'TEMPLATE', text: 'الأعلى في متوسط درجة التجويد هو أحمد بقيمة 9.5 من 10 من 2 سجل.' });
    const en = await analytics.ranking(OM, { period: THIS_MONTH, entityType: 'STUDENT', metric: 'TAJWEED_SCORE', order: 'desc', minRecords: 1, page: 1, pageSize: 5 }, 'en');
    expect(en.summary.text).toBe('The highest Tajweed score average is أحمد with 9.5/10 from 2 record(s).');
  });

  it('catalog lists what the active role can analyse', async () => {
    const { analytics } = buildIntelligence(world());
    expect((await analytics.catalog(OM, 'en')).entities.map((e) => e.type)).toEqual(['SCHOOL', 'GROUP', 'STUDENT', 'TEACHER']);
    expect((await analytics.catalog(SM1, 'en')).entities.map((e) => e.type)).toEqual(['GROUP', 'STUDENT', 'TEACHER']);
    expect((await analytics.catalog(T1, 'en')).entities.map((e) => e.type)).toEqual(['GROUP', 'STUDENT']);
  });
});
