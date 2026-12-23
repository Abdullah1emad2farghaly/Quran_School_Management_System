import { SystemClock, type Clock } from '../../../00-shared-kernel/public';
import { reportError } from '../../../37-reports-core/public';
import { intelligenceError } from '../../domain/errors/intelligence-errors';
import type { Chart, EntityRef, IntelligenceResult, Kpi, Language, PeriodRef, TableBlock } from '../../domain/contracts/intelligence-result';
import { aggregateBy, attendanceRate, changeOf, competitionRanks, metricValue, scoreAverage, totalOf, type Aggregate, type Totals } from '../../domain/services/aggregation';
import { entityLabel, entityPlural, formatValue, label, limitation, method, metricLabel, categoryName, sentence } from '../../domain/services/intelligence-texts';
import { monthlyWindows } from '../../domain/services/period-windows';
import {
  CATEGORY_OF,
  ENTITIES_OF_ROLE,
  METRICS_OF_ENTITY,
  SCORE_MAX,
  SCORE_METRICS,
  UNIT_OF,
  isScoreMetric,
  type EntityType,
  type Metric,
} from '../../domain/value-objects/intelligence-metrics';
import type { IntelligenceDirectory, IntelligenceReports, IntelligenceRequester, IntelligenceScopes, ReportFilter } from '../ports/intelligence-sources';
import {
  assertEntity,
  assertMetric,
  assertSchoolInScope,
  comparisonFactsOf,
  contextOf,
  emptyResult,
  factsOf,
  filtersOf,
  periodQuery,
  suggestion,
  type Context,
  type Facts,
} from './intelligence-context';

export interface AnalyticsServiceDeps {
  readonly scopes: IntelligenceScopes;
  readonly reports: IntelligenceReports;
  readonly directory: IntelligenceDirectory;
  readonly clock?: Clock;
}

type Period = ReportFilter['period'];

export interface OverviewRequest {
  readonly period: Period;
  readonly schoolId?: string | undefined;
  readonly groupId?: string | undefined;
  readonly studentId?: string | undefined;
}

export interface RankingRequest {
  readonly period: Period;
  readonly entityType: EntityType;
  /** Absent: "best" without a criterion. No ranking is invented: the answer is CRITERION_REQUIRED with one suggestion per metric. */
  readonly metric?: Metric | undefined;
  readonly order: 'asc' | 'desc';
  /** Only entities with at least this many records are ranked (chosen by the caller; default 1, never a hidden threshold). */
  readonly minRecords: number;
  readonly schoolId?: string | undefined;
  readonly groupId?: string | undefined;
  readonly page: number;
  readonly pageSize: number;
}

export interface ComparisonRequest {
  readonly period: Period;
  readonly entityType: EntityType;
  readonly ids: readonly string[];
}

export interface TrendRequest {
  readonly metric: Metric;
  readonly months: number;
  readonly entityType?: EntityType | undefined;
  readonly entityId?: string | undefined;
}

const NEED_ALL = { evaluations: true, attendance: true } as const;
const needOf = (metric: Metric) => (isScoreMetric(metric) ? { evaluations: true, attendance: false } : { evaluations: false, attendance: true });
const scoreMethod = (m: Metric, lang: Language): string => (isScoreMetric(m) ? method('score', lang, { category: categoryName(CATEGORY_OF[m], lang) }) : method('attendance', lang));
const metricMethod = (m: Metric, entity: EntityType, lang: Language): string => (m === 'ATTENDANCE_RATE' && entity === 'TEACHER' ? method('teacherAttendance', lang) : scoreMethod(m, lang));

/**
 * QSMS Intelligence ANALYTICS ENGINE (Module 43, Phase 1): deterministic overview, rankings, comparisons and monthly trends over the facts of Module 38 (authorized by Module 37 on
 * every read). The engine never invents a number, a weight or a threshold; when the records cannot support an answer it says so (INSUFFICIENT_DATA) instead of guessing. It does not
 * depend on any AI model: Phase 2 will call these same operations as its only tools.
 */
export class AnalyticsService {
  private readonly clock: Clock;

  constructor(private readonly deps: AnalyticsServiceDeps) {
    this.clock = deps.clock ?? new SystemClock();
  }

  // ---------------------------------------------------------------- overview
  async overview(requester: IntelligenceRequester, request: OverviewRequest, lang: Language): Promise<IntelligenceResult> {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    const filter: ReportFilter = { period: request.period, schoolId: request.schoolId, groupId: request.groupId, studentId: request.studentId };
    if (request.schoolId !== undefined) assertSchoolInScope(ctx.scope, request.schoolId, await this.deps.directory.organizationOfSchool(request.schoolId));
    const current = await factsOf(this.deps.reports, requester, filter, NEED_ALL);
    const previous = await comparisonFactsOf(this.deps.reports, requester, filter, current.period, NEED_ALL);
    const counts = await this.countsOf(ctx, request);

    const now = totalOf(current.evaluations, current.attendance);
    const before = previous ? totalOf(previous.evaluations, previous.attendance) : null;
    const kpis: Kpi[] = [];
    for (const c of counts) kpis.push({ key: c.key, label: label(c.key, lang), value: c.value, unit: 'COUNT', comparisonValue: null, change: null, changePercent: null, trend: null, records: null, explanation: method('counts', lang) });
    const withCompare = (key: string, title: string, unit: Kpi['unit'], value: number | null, comparisonValue: number | null, records: number | null, explanation: string): Kpi => ({
      key,
      label: title,
      value,
      unit,
      comparisonValue,
      ...changeOf(value, comparisonValue),
      records,
      explanation,
    });
    const studentRecords = now.students.present + now.students.absent;
    kpis.push(withCompare('evaluations', label('evaluations', lang), 'COUNT', now.students.evaluations, before ? before.students.evaluations : null, null, method('comparison', lang)));
    kpis.push(withCompare('attendanceRecords', label('attendanceRecords', lang), 'COUNT', studentRecords, before ? before.students.present + before.students.absent : null, null, method('comparison', lang)));
    kpis.push(
      withCompare(
        'ATTENDANCE_RATE',
        metricLabel('ATTENDANCE_RATE', lang),
        'PERCENT',
        attendanceRate(now.students.present, now.students.absent),
        before ? attendanceRate(before.students.present, before.students.absent) : null,
        studentRecords,
        method('attendance', lang),
      ),
    );
    if (ctx.role !== 'TEACHER' && request.groupId === undefined && request.studentId === undefined) {
      kpis.push(
        withCompare(
          'TEACHER_ATTENDANCE_RATE',
          metricLabel('ATTENDANCE_RATE', lang, 'TEACHER'),
          'PERCENT',
          attendanceRate(now.teacherPresent, now.teacherAbsent),
          before ? attendanceRate(before.teacherPresent, before.teacherAbsent) : null,
          now.teacherPresent + now.teacherAbsent,
          method('teacherAttendance', lang),
        ),
      );
    }
    for (const m of SCORE_METRICS) {
      const s = now.students.scores[CATEGORY_OF[m]];
      kpis.push(withCompare(m, metricLabel(m, lang), 'POINTS', scoreAverage(s), before ? scoreAverage(before.students.scores[CATEGORY_OF[m]]) : null, s.count, scoreMethod(m, lang)));
    }

    const charts: Chart[] = [
      {
        id: 'scores-by-category',
        type: 'BAR',
        title: label('scoresChart', lang),
        description: method('comparison', lang),
        xAxis: { key: 'metric', label: label('metric', lang), kind: 'CATEGORY' },
        yAxis: { label: label('value', lang), unit: 'POINTS', min: 0, max: SCORE_MAX },
        series: [
          { key: 'current', label: label('current', lang), unit: 'POINTS' },
          ...(before ? [{ key: 'comparison', label: label('previous', lang), unit: 'POINTS' as const }] : []),
        ],
        data: SCORE_METRICS.map((m) => ({
          metric: metricLabel(m, lang),
          current: scoreAverage(now.students.scores[CATEGORY_OF[m]]),
          ...(before ? { comparison: scoreAverage(before.students.scores[CATEGORY_OF[m]]) } : {}),
        })),
      },
      {
        id: 'student-attendance',
        type: 'DONUT',
        title: label('attendanceChart', lang),
        description: method('attendance', lang),
        xAxis: { key: 'status', label: label('attendanceChart', lang), kind: 'CATEGORY' },
        yAxis: { label: label('records', lang), unit: 'COUNT', min: 0, max: null },
        series: [{ key: 'records', label: label('records', lang), unit: 'COUNT' }],
        data: [
          { status: label('present', lang), records: now.students.present },
          { status: label('absent', lang), records: now.students.absent },
        ],
      },
    ];

    const breakdownEntity = this.breakdownEntityOf(ctx, request);
    const tables: TableBlock[] = breakdownEntity ? [this.breakdownTable(breakdownEntity, current, lang)] : [];
    const hasData = current.evaluations.length > 0 || current.attendance.length > 0;
    const base = emptyResult(ctx, 'OVERVIEW', hasData ? 'OK' : 'INSUFFICIENT_DATA', this.clock.now());
    const limitations = [limitation('groupOfRecord', lang), limitation('noOverall', lang)];
    if (!previous) limitations.push(limitation('noComparison', lang));
    if (!hasData) limitations.unshift(limitation('noData', lang));
    const rankable = ENTITIES_OF_ROLE[ctx.role].filter((e) => e !== 'TEACHER' || request.groupId === undefined);
    return {
      ...base,
      scope: { ...base.scope, filters: filtersOf({ schoolId: request.schoolId, groupId: request.groupId, studentId: request.studentId }) },
      summary: {
        source: 'TEMPLATE',
        text: hasData
          ? sentence('overview', lang, {
              evaluations: now.students.evaluations,
              attendance: studentRecords,
              rate: formatValue(attendanceRate(now.students.present, now.students.absent), 'PERCENT', lang),
            })
          : sentence('overviewNone', lang),
      },
      period: current.period,
      comparisonPeriod: previous?.period ?? null,
      methodology: { entityType: null, metric: null, calculation: [method('attendance', lang), method('score', lang, { category: '…' }), method('comparison', lang), method('counts', lang)] },
      coverage: {
        evaluations: now.students.evaluations,
        studentAttendanceRecords: studentRecords,
        teacherAttendanceRecords: now.teacherPresent + now.teacherAbsent,
        students: new Set([...current.evaluations.map((r) => r.studentId), ...current.attendance.filter((r) => r.subjectType === 'STUDENT').map((r) => r.subjectId)]).size,
        groups: new Set([...current.evaluations.map((r) => r.groupId), ...current.attendance.map((r) => r.groupId)]).size,
      },
      limitations,
      kpis,
      charts,
      tables,
      suggestions:
        request.studentId !== undefined
          ? []
          : rankable
              .filter((e) => e !== 'SCHOOL' || (request.schoolId === undefined && request.groupId === undefined))
              .filter((e) => e !== 'GROUP' || request.groupId === undefined)
              .map((e) =>
                suggestion(`${entityPlural(e, lang)} — ${metricLabel('ATTENDANCE_RATE', lang, e)}`, 'RANKING', '/intelligence/rankings', {
                  entityType: e,
                  metric: 'ATTENDANCE_RATE',
                  ...periodQuery(request.period),
                  schoolId: request.schoolId,
                  groupId: request.groupId,
                }),
              ),
    };
  }

  // ---------------------------------------------------------------- rankings
  async ranking(requester: IntelligenceRequester, request: RankingRequest, lang: Language): Promise<IntelligenceResult> {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    assertEntity(ctx, request.entityType);
    const entity = request.entityType;
    if (request.schoolId !== undefined) assertSchoolInScope(ctx.scope, request.schoolId, await this.deps.directory.organizationOfSchool(request.schoolId));
    if (request.metric === undefined) return this.criterionRequired(ctx, request, lang);
    const metric = request.metric;
    assertMetric(entity, metric);

    const filter: ReportFilter = { period: request.period, schoolId: request.schoolId, groupId: request.groupId };
    const facts = await factsOf(this.deps.reports, requester, filter, needOf(metric));
    const all = [...aggregateBy(entity, facts.evaluations, facts.attendance).values()].map((a) => ({ a, ...metricValue(a.totals, metric) }));
    const withData = all.filter((x) => x.value !== null && x.records > 0);
    const eligible = withData.filter((x) => x.records >= request.minRecords);
    const dir = request.order === 'asc' ? 1 : -1;
    eligible.sort((x, y) => (x.value! - y.value!) * dir || (x.a.name ?? '').localeCompare(y.a.name ?? '') || x.a.id.localeCompare(y.a.id));
    const ranks = competitionRanks(eligible.map((x) => x.value!));
    const total = eligible.length;
    const start = (request.page - 1) * request.pageSize;
    const pageRows = eligible.slice(start, start + request.pageSize).map((x, i) => ({ ...x, rank: ranks[start + i]! }));
    const unit = UNIT_OF(metric);
    const mLabel = metricLabel(metric, lang, entity);

    const table: TableBlock = {
      id: 'ranking',
      title: `${label('rankingTable', lang)} — ${mLabel}`,
      columns: [
        { key: 'rank', label: label('rank', lang), kind: 'RANK', sortable: false },
        { key: 'name', label: label('name', lang), kind: 'ENTITY', sortable: false },
        ...this.contextColumns(entity, lang),
        { key: 'value', label: mLabel, kind: unit === 'PERCENT' ? 'PERCENT' : 'POINTS', sortable: false },
        { key: 'records', label: label('records', lang), kind: 'COUNT', sortable: false },
      ],
      rows: pageRows.map((x) => ({ id: x.a.id, rank: x.rank, entity: this.refOf(entity, x.a), cells: { rank: x.rank, name: x.a.name, ...this.contextCells(entity, x.a), value: x.value, records: x.records } })),
      sort: { key: 'value', direction: request.order },
      pagination: { page: request.page, pageSize: request.pageSize, total, totalPages: Math.ceil(total / request.pageSize) },
    };
    const chart: Chart = {
      id: 'ranking-chart',
      type: 'HORIZONTAL_BAR',
      title: mLabel,
      description: metricMethod(metric, entity, lang),
      xAxis: { key: 'name', label: entityLabel(entity, lang), kind: 'CATEGORY' },
      yAxis: { label: mLabel, unit, min: 0, max: unit === 'PERCENT' ? 100 : SCORE_MAX },
      series: [{ key: 'value', label: mLabel, unit }],
      data: pageRows.map((x) => ({ name: x.a.name ?? x.a.id, value: x.value })),
    };
    const top = eligible[0];
    const base = emptyResult(ctx, 'RANKING', total > 0 ? 'OK' : 'INSUFFICIENT_DATA', this.clock.now());
    const limitations: string[] = [];
    if (total === 0) limitations.push(limitation('noData', lang));
    if (isScoreMetric(metric)) limitations.push(limitation('noOverall', lang));
    if (entity === 'STUDENT') limitations.push(limitation('multiGroup', lang));
    if (entity === 'TEACHER') limitations.push(limitation('teacherNotQuality', lang));
    limitations.push(limitation('groupOfRecord', lang));
    return {
      ...base,
      scope: { ...base.scope, filters: filtersOf({ schoolId: request.schoolId, groupId: request.groupId }) },
      summary: {
        source: 'TEMPLATE',
        text: top
          ? sentence(request.order === 'desc' ? 'rankingTop' : 'rankingBottom', lang, { metric: mLabel, name: top.a.name ?? top.a.id, value: formatValue(top.value, unit, lang), records: top.records })
          : sentence('rankingNone', lang, { entities: entityPlural(entity, lang), metric: mLabel }),
      },
      period: facts.period,
      comparisonPeriod: null,
      methodology: {
        entityType: entity,
        metric,
        calculation: [
          metricMethod(metric, entity, lang),
          method('ranking', lang, { entities: entityPlural(entity, lang), metric: mLabel, direction: sentence(request.order, lang), minRecords: request.minRecords }),
        ],
      },
      coverage: { entitiesWithData: withData.length, ranked: total, belowMinRecords: withData.length - total, records: withData.reduce((n, x) => n + x.records, 0) },
      limitations,
      tables: [table],
      charts: total > 0 ? [chart] : [],
      suggestions: pageRows.slice(0, 3).flatMap((x) =>
        entity === 'TEACHER'
          ? []
          : [suggestion(`${x.a.name ?? x.a.id} — ${label('trendChart', lang)}`, 'TREND', '/intelligence/trends', { metric, months: '6', entityType: entity, entityId: x.a.id })],
      ),
    };
  }

  private criterionRequired(ctx: Context, request: RankingRequest, lang: Language): IntelligenceResult {
    const entity = request.entityType;
    const metrics = METRICS_OF_ENTITY[entity];
    const base = emptyResult(ctx, 'RANKING', 'CRITERION_REQUIRED', this.clock.now());
    return {
      ...base,
      scope: { ...base.scope, filters: filtersOf({ schoolId: request.schoolId, groupId: request.groupId }) },
      summary: { source: 'TEMPLATE', text: sentence('criterion', lang, { entities: entityPlural(entity, lang), metrics: metrics.map((m) => metricLabel(m, lang, entity)).join(lang === 'ar' ? '، ' : ', ') }) },
      period: { kind: request.period.kind, startDate: request.period.startDate ?? null, endDate: request.period.endDate ?? null },
      comparisonPeriod: null,
      methodology: { entityType: entity, metric: null, calculation: metrics.map((m) => metricMethod(m, entity, lang)) },
      limitations: [limitation('noOverall', lang)],
      suggestions: metrics.map((m) =>
        suggestion(metricLabel(m, lang, entity), 'RANKING', '/intelligence/rankings', {
          entityType: entity,
          metric: m,
          ...periodQuery(request.period),
          schoolId: request.schoolId,
          groupId: request.groupId,
          order: request.order,
        }),
      ),
    };
  }

  // ---------------------------------------------------------------- comparisons
  async comparison(requester: IntelligenceRequester, request: ComparisonRequest, lang: Language): Promise<IntelligenceResult> {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    assertEntity(ctx, request.entityType);
    const entity = request.entityType;
    const ids = [...request.ids];
    if (ids.length < 2 || ids.length > 10 || new Set(ids).size !== ids.length) throw intelligenceError('INTELLIGENCE_COMPARISON_IDS_INVALID');
    const metrics = METRICS_OF_ENTITY[entity];

    const results = new Map<string, Aggregate | undefined>();
    let period: PeriodRef | undefined;
    if (entity === 'TEACHER') {
      await this.assertTeachersInScope(ctx, ids);
      const facts = await factsOf(this.deps.reports, requester, { period: request.period }, { evaluations: false, attendance: true });
      period = facts.period;
      const byTeacher = aggregateBy('TEACHER', [], facts.attendance);
      for (const id of ids) results.set(id, byTeacher.get(id));
    } else {
      for (const id of ids) {
        if (entity === 'SCHOOL') assertSchoolInScope(ctx.scope, id, await this.deps.directory.organizationOfSchool(id));
        const filter: ReportFilter = { period: request.period, ...(entity === 'SCHOOL' ? { schoolId: id } : entity === 'GROUP' ? { groupId: id } : { studentId: id }) };
        const facts = await factsOf(this.deps.reports, requester, filter, NEED_ALL); // Module 38 refuses an id outside the scope (403 REPORT_SCOPE_FORBIDDEN)
        period ??= facts.period;
        results.set(id, aggregateBy(entity, facts.evaluations, facts.attendance).get(id));
      }
    }
    const rows = ids.map((id) => ({ id, a: results.get(id), values: Object.fromEntries(metrics.map((m) => [m, results.get(id) ? metricValue(results.get(id)!.totals, m) : { value: null, records: 0 }])) }));
    const hasData = rows.some((r) => metrics.some((m) => r.values[m]!.value !== null));
    const table: TableBlock = {
      id: 'comparison',
      title: label('comparisonTable', lang),
      columns: [
        { key: 'name', label: label('name', lang), kind: 'ENTITY', sortable: false },
        ...metrics.flatMap((m) => [
          { key: m, label: metricLabel(m, lang, entity), kind: (UNIT_OF(m) === 'PERCENT' ? 'PERCENT' : 'POINTS') as 'PERCENT' | 'POINTS', sortable: false },
          { key: `${m}_records`, label: `${label('records', lang)} — ${metricLabel(m, lang, entity)}`, kind: 'COUNT' as const, sortable: false },
        ]),
      ],
      rows: rows.map((r) => ({
        id: r.id,
        rank: null,
        entity: { type: entity, id: r.id, name: r.a?.name ?? null },
        cells: { name: r.a?.name ?? null, ...Object.fromEntries(metrics.flatMap((m) => [[m, r.values[m]!.value], [`${m}_records`, r.values[m]!.records]])) },
      })),
      sort: null,
      pagination: null,
    };
    const charts: Chart[] = (['POINTS', 'PERCENT'] as const)
      .map((unit) => ({ unit, ms: metrics.filter((m) => UNIT_OF(m) === unit) }))
      .filter((g) => g.ms.length > 0)
      .map(({ unit, ms }) => ({
        id: `comparison-${unit.toLowerCase()}`,
        type: 'BAR' as const,
        title: label('comparisonTable', lang),
        description: ms.map((m) => metricMethod(m, entity, lang)).join(' '),
        xAxis: { key: 'metric', label: label('metric', lang), kind: 'CATEGORY' as const },
        yAxis: { label: label('value', lang), unit, min: 0, max: unit === 'PERCENT' ? 100 : SCORE_MAX },
        series: rows.map((r) => ({ key: r.id, label: r.a?.name ?? r.id, unit })),
        data: ms.map((m) => ({ metric: metricLabel(m, lang, entity), ...Object.fromEntries(rows.map((r) => [r.id, r.values[m]!.value])) })),
      }));
    const base = emptyResult(ctx, 'COMPARISON', hasData ? 'OK' : 'INSUFFICIENT_DATA', this.clock.now());
    const limitations = [limitation('groupOfRecord', lang)];
    if (entity !== 'TEACHER') limitations.push(limitation('noOverall', lang));
    else limitations.push(limitation('teacherNotQuality', lang));
    if (!hasData) limitations.unshift(limitation('noData', lang));
    return {
      ...base,
      summary: { source: 'TEMPLATE', text: sentence('comparison', lang, { count: ids.length, entities: entityPlural(entity, lang) }) },
      period: period ?? null,
      comparisonPeriod: null,
      methodology: { entityType: entity, metric: null, calculation: metrics.map((m) => metricMethod(m, entity, lang)) },
      coverage: { entities: ids.length, entitiesWithData: rows.filter((r) => r.a !== undefined).length },
      limitations,
      tables: [table],
      charts: hasData ? charts : [],
    };
  }

  // ---------------------------------------------------------------- trends
  async trend(requester: IntelligenceRequester, request: TrendRequest, lang: Language): Promise<IntelligenceResult> {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    const { metric } = request;
    if ((request.entityType === undefined) !== (request.entityId === undefined)) throw intelligenceError('INTELLIGENCE_TREND_SUBJECT_INVALID');
    const entity = request.entityType;
    if (entity !== undefined) {
      assertEntity(ctx, entity);
      assertMetric(entity, metric);
    } else if (!isScoreMetric(metric) && metric !== 'ATTENDANCE_RATE') {
      throw intelligenceError('INTELLIGENCE_METRIC_NOT_APPLICABLE', { metric });
    }
    const id = request.entityId;
    const subjectFilter: Omit<ReportFilter, 'period'> =
      entity === 'SCHOOL' ? { schoolId: id } : entity === 'GROUP' ? { groupId: id } : entity === 'STUDENT' ? { studentId: id } : {};
    if (entity === 'SCHOOL') assertSchoolInScope(ctx.scope, id!, await this.deps.directory.organizationOfSchool(id!));
    if (entity === 'TEACHER') await this.assertTeachersInScope(ctx, [id!]);
    const need = needOf(metric);

    // Today's business date comes from Module 37 (the THIS_MONTH period it resolves); this read also authorizes the subject before any month is read.
    const probe = await factsOf(this.deps.reports, requester, { period: { kind: 'THIS_MONTH' }, ...subjectFilter }, need);
    const today = probe.period.endDate!;
    const windows = monthlyWindows(today, request.months);
    const points: Array<{ month: string; partial: boolean; value: number | null; records: number }> = [];
    for (const w of windows) {
      const facts = w.partial || w.endDate === today ? probe : await factsOf(this.deps.reports, requester, { period: { kind: 'CUSTOM', startDate: w.startDate, endDate: w.endDate }, ...subjectFilter }, need);
      const value = this.valueOf(facts, metric, entity, id);
      points.push({ month: w.month, partial: w.partial, ...value });
    }
    const known = points.filter((p) => p.value !== null);
    const mLabel = metricLabel(metric, lang, entity);
    const unit = UNIT_OF(metric);
    const chart: Chart = {
      id: 'trend',
      type: 'LINE',
      title: `${label('trendChart', lang)} — ${mLabel}`,
      description: `${metricMethod(metric, entity ?? 'GROUP', lang)} ${method('trend', lang)}`,
      xAxis: { key: 'month', label: label('month', lang), kind: 'TIME' },
      yAxis: { label: mLabel, unit, min: 0, max: unit === 'PERCENT' ? 100 : SCORE_MAX },
      series: [
        { key: 'value', label: mLabel, unit },
        { key: 'records', label: label('records', lang), unit: 'COUNT' },
      ],
      data: points.map((p) => ({ month: p.month, value: p.value, records: p.records, partial: p.partial ? 1 : 0 })),
    };
    const first = known[0];
    const last = known[known.length - 1];
    const kpis: Kpi[] =
      first && last && first !== last
        ? [{ key: metric, label: mLabel, value: last.value, unit, comparisonValue: first.value, ...changeOf(last.value, first.value), records: last.records, explanation: method('trend', lang) }]
        : [];
    const base = emptyResult(ctx, 'TREND', known.length > 0 ? 'OK' : 'INSUFFICIENT_DATA', this.clock.now());
    const limitations: string[] = [];
    if (known.length === 0) limitations.push(limitation('noData', lang));
    if (points.some((p) => p.partial)) limitations.push(limitation('partialMonth', lang));
    if (entity === 'TEACHER') limitations.push(limitation('teacherNotQuality', lang));
    limitations.push(limitation('groupOfRecord', lang));
    return {
      ...base,
      scope: { ...base.scope, filters: entity && id ? { entityType: entity, entityId: id } : {} },
      summary: {
        source: 'TEMPLATE',
        text:
          first && last
            ? sentence('trend', lang, { metric: mLabel, months: request.months, first: `${first.month}: ${formatValue(first.value, unit, lang)}`, last: `${last.month}: ${formatValue(last.value, unit, lang)}` })
            : sentence('trendNone', lang, { metric: mLabel }),
      },
      period: { kind: 'CUSTOM', startDate: windows[0]!.startDate, endDate: today },
      comparisonPeriod: null,
      methodology: { entityType: entity ?? null, metric, calculation: [metricMethod(metric, entity ?? 'GROUP', lang), method('trend', lang)] },
      coverage: { months: points.length, monthsWithData: known.length, records: points.reduce((n, p) => n + p.records, 0) },
      limitations,
      kpis,
      charts: known.length > 0 ? [chart] : [],
      tables: [
        {
          id: 'trend-table',
          title: label('trendChart', lang),
          columns: [
            { key: 'month', label: label('month', lang), kind: 'TEXT', sortable: false },
            { key: 'value', label: mLabel, kind: unit === 'PERCENT' ? 'PERCENT' : 'POINTS', sortable: false },
            { key: 'records', label: label('records', lang), kind: 'COUNT', sortable: false },
          ],
          rows: points.map((p) => ({ id: p.month, rank: null, entity: null, cells: { month: p.month, value: p.value, records: p.records } })),
          sort: { key: 'month', direction: 'asc' },
          pagination: null,
        },
      ],
    };
  }

  // ---------------------------------------------------------------- catalog
  /** What the caller's ACTIVE role can analyse (entities and their metrics). */
  async catalog(requester: IntelligenceRequester, lang: Language) {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    return {
      contractVersion: '1.0' as const,
      role: ctx.role,
      level: ctx.scope.level,
      summary: sentence('catalog', lang),
      periods: ['THIS_MONTH', 'LAST_MONTH', 'ACROSS_TIME', 'CUSTOM'],
      entities: ENTITIES_OF_ROLE[ctx.role].map((type) => ({
        type,
        label: entityLabel(type, lang),
        metrics: METRICS_OF_ENTITY[type].map((m) => ({ code: m, label: metricLabel(m, lang, type), unit: UNIT_OF(m), calculation: metricMethod(m, type, lang) })),
      })),
    };
  }

  // ---------------------------------------------------------------- helpers
  private valueOf(facts: Facts, metric: Metric, entity: EntityType | undefined, id: string | undefined): { value: number | null; records: number } {
    if (entity === undefined) {
      const t = totalOf(facts.evaluations, facts.attendance);
      return metricValue(t.students, metric);
    }
    const a = aggregateBy(entity, facts.evaluations, facts.attendance).get(id!);
    return a ? metricValue(a.totals, metric) : { value: null, records: 0 };
  }

  /** A Teacher id must have an ACTIVE link to a school of the caller's scope (only managers analyse teachers). */
  private async assertTeachersInScope(ctx: Context, teacherIds: readonly string[]): Promise<void> {
    const scopeSchools = ctx.scope.level === 'ORGANIZATION' ? new Set(await this.deps.directory.activeSchoolIdsOfOrganization(ctx.scope.organizationId)) : ctx.scope.level === 'SCHOOL' ? new Set([ctx.scope.schoolId]) : new Set<string>();
    for (const id of teacherIds) {
      const schools = await this.deps.directory.activeSchoolIdsOfTeacher(id);
      if (!schools.some((s) => scopeSchools.has(s))) throw reportError('REPORT_SCOPE_FORBIDDEN');
    }
  }

  private async countsOf(ctx: Context, request: OverviewRequest): Promise<Array<{ key: 'schools' | 'groups' | 'students' | 'teachers'; value: number }>> {
    const d = this.deps.directory;
    if (request.studentId !== undefined) return [];
    if (request.groupId !== undefined) return [{ key: 'students', value: (await d.currentStudentIdsOfGroup(request.groupId)).length }];
    const s = ctx.scope;
    if (s.level === 'GROUPS') {
      const students = new Set<string>();
      for (const g of s.groupIds) for (const id of await d.currentStudentIdsOfGroup(g)) students.add(id);
      return [
        { key: 'groups', value: s.groupIds.length },
        { key: 'students', value: students.size },
      ];
    }
    const schoolId = request.schoolId ?? (s.level === 'SCHOOL' ? s.schoolId : undefined);
    if (schoolId !== undefined) {
      const [groups, students, teachers] = await Promise.all([d.countActiveGroups(s.organizationId, [schoolId]), d.countActiveStudents(s.organizationId, [schoolId]), d.countTeachersOfSchool(schoolId)]);
      return [
        { key: 'groups', value: groups },
        { key: 'students', value: students },
        { key: 'teachers', value: teachers },
      ];
    }
    const schools = await d.activeSchoolIdsOfOrganization(s.organizationId);
    const [groups, students, teachers] = await Promise.all([
      d.countActiveGroups(s.organizationId, schools),
      d.countActiveStudents(s.organizationId, schools),
      d.countTeachersOfOrganization(s.organizationId, ctx.requester),
    ]);
    return [
      { key: 'schools', value: schools.length },
      { key: 'groups', value: groups },
      { key: 'students', value: students },
      { key: 'teachers', value: teachers },
    ];
  }

  private breakdownEntityOf(ctx: Context, request: OverviewRequest): EntityType | null {
    if (request.studentId !== undefined) return null;
    if (request.groupId !== undefined) return 'STUDENT';
    if (request.schoolId !== undefined || ctx.scope.level !== 'ORGANIZATION') return 'GROUP';
    return 'SCHOOL';
  }

  private breakdownTable(entity: EntityType, facts: Facts, lang: Language): TableBlock {
    const groups = [...aggregateBy(entity, facts.evaluations, facts.attendance).values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id));
    const metrics = METRICS_OF_ENTITY[entity];
    return {
      id: 'breakdown',
      title: `${label('breakdown', lang)} — ${entityPlural(entity, lang)}`,
      columns: [
        { key: 'name', label: entityLabel(entity, lang), kind: 'ENTITY', sortable: true },
        ...this.contextColumns(entity, lang),
        ...metrics.map((m) => ({ key: m, label: metricLabel(m, lang, entity), kind: (UNIT_OF(m) === 'PERCENT' ? 'PERCENT' : 'POINTS') as 'PERCENT' | 'POINTS', sortable: true })),
        { key: 'evaluations', label: label('evaluations', lang), kind: 'COUNT', sortable: true },
        { key: 'attendanceRecords', label: label('attendanceRecords', lang), kind: 'COUNT', sortable: true },
      ],
      rows: groups.map((a) => ({
        id: a.id,
        rank: null,
        entity: this.refOf(entity, a),
        cells: {
          name: a.name,
          ...this.contextCells(entity, a),
          ...Object.fromEntries(metrics.map((m) => [m, metricValue(a.totals, m).value])),
          evaluations: a.totals.evaluations,
          attendanceRecords: a.totals.present + a.totals.absent,
        },
      })),
      sort: { key: 'name', direction: 'asc' },
      pagination: null,
    };
  }

  private refOf(entity: EntityType, a: Aggregate): EntityRef {
    return { type: entity, id: a.id, name: a.name };
  }

  private contextColumns(entity: EntityType, lang: Language): TableBlock['columns'] {
    if (entity === 'STUDENT') return [{ key: 'school', label: label('school', lang), kind: 'TEXT', sortable: false }, { key: 'group', label: label('group', lang), kind: 'TEXT', sortable: false }];
    if (entity === 'GROUP' || entity === 'TEACHER') return [{ key: 'school', label: label('school', lang), kind: 'TEXT', sortable: false }];
    return [];
  }

  private contextCells(entity: EntityType, a: Aggregate): Record<string, string | null> {
    const join = (m: Map<string, string | null>): string | null => {
      const names = [...m.values()].filter((n): n is string => n !== null);
      return names.length > 0 ? names.join(' / ') : null;
    };
    if (entity === 'STUDENT') return { school: join(a.schools), group: join(a.groups) };
    if (entity === 'GROUP' || entity === 'TEACHER') return { school: join(a.schools) };
    return {};
  }
}

export type { Totals };
