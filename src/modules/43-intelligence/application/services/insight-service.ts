import { SystemClock, type Clock } from '../../../00-shared-kernel/public';
import type { EntityRef, Insight, IntelligenceResult, Language, PeriodRef } from '../../domain/contracts/intelligence-result';
import { aggregateBy, changeOf, metricValue, type Aggregate } from '../../domain/services/aggregation';
import { formatValue, insightText, limitation, method, metricLabel, sentence } from '../../domain/services/intelligence-texts';
import { addDays } from '../../domain/services/period-windows';
import { ALERT_RULE_CODES, type AlertLevel, type AlertRuleCode } from '../../domain/value-objects/alert-rules';
import { CATEGORY_OF, METRIC_OF_CATEGORY, SCORE_METRICS, UNIT_OF, round2, type EntityType, type Metric, type ScoreMetric } from '../../domain/value-objects/intelligence-metrics';
import type { IntelligenceDirectory, IntelligenceReports, IntelligenceRequester, IntelligenceScopes, ReportFilter } from '../ports/intelligence-sources';
import { effectiveRulesOf, type AlertSettingsService, type EffectiveAlertRule } from './alert-settings-service';
import { comparisonFactsOf, contextOf, emptyResult, factsOf, suggestion, type Context, type Facts } from './intelligence-context';

export interface InsightServiceDeps {
  readonly scopes: IntelligenceScopes;
  readonly reports: IntelligenceReports;
  readonly directory: IntelligenceDirectory;
  readonly settings: Pick<AlertSettingsService, 'rulesOfOrganization'>;
  readonly clock?: Clock;
}

export interface InsightsRequest {
  readonly period: ReportFilter['period'];
  /** How many of the largest rises and of the largest falls are listed per level and unit (a display cap chosen by the caller, not a threshold). */
  readonly observationsPerDirection: number;
}

const NEED_ALL = { evaluations: true, attendance: true } as const;
/** The levels each role sees insights for (a Teacher: their groups and students only). */
const LEVELS_OF: Readonly<Record<string, readonly AlertLevel[]>> = {
  ORGANIZATION_MANAGER: ['SCHOOL', 'GROUP', 'STUDENT'],
  SCHOOL_MANAGER: ['GROUP', 'STUDENT'],
  TEACHER: ['GROUP', 'STUDENT'],
};
const ref = (type: EntityType, a: Aggregate): EntityRef => ({ type, id: a.id, name: a.name });
/** The school whose rules apply to an aggregate: itself for a school, otherwise the school of its records (the first one, in the reports' order). */
const schoolOfAggregate = (level: AlertLevel, a: Aggregate): string | undefined => (level === 'SCHOOL' ? a.id : [...a.schools.keys()][0]);

/**
 * PROACTIVE INSIGHTS of QSMS Intelligence (owner decision of 2026-12-23), computed on request from the same authorized facts as every analysis (no cache: no bottleneck has been
 * measured yet; no AI call is ever made here):
 *  - OBSERVATIONS: the largest actual changes between the comparison window and the period, per level, never classified as a problem and never filtered by an invented threshold;
 *  - ALERTS: only what matches an alert rule that the Organization Manager (or, when allowed, the School Manager) configured, with the rule, its source and the evidence.
 * No rule configured: no alert at all. Not enough data: nothing is concluded.
 */
export class InsightService {
  private readonly clock: Clock;

  constructor(private readonly deps: InsightServiceDeps) {
    this.clock = deps.clock ?? new SystemClock();
  }

  async insights(requester: IntelligenceRequester, request: InsightsRequest, lang: Language): Promise<IntelligenceResult> {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    const filter: ReportFilter = { period: request.period };
    const current = await factsOf(this.deps.reports, requester, filter, NEED_ALL);
    const previous = await comparisonFactsOf(this.deps.reports, requester, filter, current.period, NEED_ALL);
    const levels = LEVELS_OF[ctx.role]!;

    const observations = previous ? this.observations(levels, current, previous, request.observationsPerDirection, lang) : [];
    const { alerts, rulesEnabled } = await this.alerts(ctx, levels, current, previous, lang);

    const hasData = current.evaluations.length > 0 || current.attendance.length > 0;
    const base = emptyResult(ctx, 'INSIGHTS', hasData ? 'OK' : 'INSUFFICIENT_DATA', this.clock.now());
    const limitations = [limitation('observationsNotProblems', lang)];
    if (!rulesEnabled) limitations.push(limitation('noRules', lang));
    if (!previous) limitations.push(limitation('noComparison', lang));
    if (!hasData) limitations.unshift(limitation('noData', lang));
    return {
      ...base,
      summary: { source: 'TEMPLATE', text: sentence('insights', lang, { alerts: alerts.length, observations: observations.length }) },
      period: current.period,
      comparisonPeriod: previous?.period ?? null,
      methodology: { entityType: null, metric: null, calculation: [method('comparison', lang), method('attendance', lang)] },
      coverage: { alerts: alerts.length, observations: observations.length, evaluationRows: current.evaluations.length, attendanceRows: current.attendance.length },
      limitations,
      insights: [...alerts, ...observations],
    };
  }

  // ------------------------------------------------------------ observations
  private observations(levels: readonly AlertLevel[], current: Facts, previous: Facts, perDirection: number, lang: Language): Insight[] {
    const out: Insight[] = [];
    for (const level of levels) {
      const now = aggregateBy(level, current.evaluations, current.attendance);
      const before = aggregateBy(level, previous.evaluations, previous.attendance);
      for (const unitMetrics of [SCORE_METRICS as readonly Metric[], ['ATTENDANCE_RATE'] as readonly Metric[]]) {
        const changes: Array<{ a: Aggregate; metric: Metric; after: number; before: number; change: number; recordsAfter: number; recordsBefore: number }> = [];
        for (const [id, a] of now) {
          const b = before.get(id);
          if (!b) continue;
          for (const metric of unitMetrics) {
            const x = metricValue(a.totals, metric);
            const y = metricValue(b.totals, metric);
            if (x.value === null || y.value === null) continue;
            const change = round2(x.value - y.value);
            if (change === 0) continue;
            changes.push({ a, metric, after: x.value, before: y.value, change, recordsAfter: x.records, recordsBefore: y.records });
          }
        }
        const rises = changes.filter((c) => c.change > 0).sort((p, q) => q.change - p.change || p.a.id.localeCompare(q.a.id)).slice(0, perDirection);
        const falls = changes.filter((c) => c.change < 0).sort((p, q) => p.change - q.change || p.a.id.localeCompare(q.a.id)).slice(0, perDirection);
        for (const c of [...falls, ...rises]) {
          const unit = UNIT_OF(c.metric);
          const mLabel = metricLabel(c.metric, lang);
          const name = c.a.name ?? c.a.id;
          out.push({
            id: `OBS:${level}:${c.a.id}:${c.metric}`,
            kind: 'OBSERVATION',
            category: c.change > 0 ? 'INCREASE' : 'DECREASE',
            severity: null,
            title: insightText(c.change > 0 ? 'observationUp' : 'observationDown', lang, { metric: mLabel, name }),
            explanation: insightText('observationText', lang, {
              metric: mLabel,
              before: formatValue(c.before, unit, lang),
              after: formatValue(c.after, unit, lang),
              change: c.change > 0 ? `+${c.change}` : String(c.change),
              recordsBefore: c.recordsBefore,
              recordsAfter: c.recordsAfter,
            }),
            metrics: [
              { key: 'current', label: mLabel, value: c.after, unit },
              { key: 'comparison', label: mLabel, value: c.before, unit },
              { key: 'change', label: mLabel, value: c.change, unit },
            ],
            period: current.period,
            comparisonPeriod: previous.period,
            entities: [ref(level, c.a)],
            evidence: { metric: c.metric, records: { current: c.recordsAfter, comparison: c.recordsBefore }, rule: null },
            followUp: suggestion(`${name} — ${mLabel}`, 'TREND', '/intelligence/trends', { metric: c.metric, months: '6', entityType: level, entityId: c.a.id }),
          });
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------ alerts
  private async alerts(ctx: Context, levels: readonly AlertLevel[], current: Facts, previous: Facts | null, lang: Language): Promise<{ alerts: Insight[]; rulesEnabled: boolean }> {
    const organizationId = ctx.scope.organizationId;
    if (organizationId === null) return { alerts: [], rulesEnabled: false };
    const { policy, rules } = await this.deps.settings.rulesOfOrganization(organizationId);
    const cache = new Map<string, Map<AlertRuleCode, EffectiveAlertRule>>();
    const rulesOf = (schoolId: string | undefined): Map<AlertRuleCode, EffectiveAlertRule> => {
      if (schoolId === undefined) return new Map();
      let m = cache.get(schoolId);
      if (!m) {
        m = new Map(effectiveRulesOf(policy, rules, schoolId).filter((r) => r.enabled).map((r) => [r.code, r]));
        cache.set(schoolId, m);
      }
      return m;
    };
    const schoolsInData = new Set([...current.evaluations.map((r) => r.schoolId), ...current.attendance.map((r) => r.schoolId)]);
    const rulesEnabled = [...schoolsInData].some((s) => rulesOf(s).size > 0) || (schoolsInData.size === 0 && rules.some((r) => r.enabled));
    const out: Insight[] = [];
    const ruleRef = (r: EffectiveAlertRule) => ({ code: r.code, source: r.source, params: r.params });

    // EVALUATION_DECLINE / EVALUATION_IMPROVEMENT and HIGH_ABSENCE_RATE: per configured level.
    for (const level of levels) {
      const now = aggregateBy(level, current.evaluations, current.attendance);
      const before = previous ? aggregateBy(level, previous.evaluations, previous.attendance) : new Map<string, Aggregate>();
      for (const a of now.values()) {
        const effective = rulesOf(schoolOfAggregate(level, a));
        for (const code of ['EVALUATION_DECLINE', 'EVALUATION_IMPROVEMENT'] as const) {
          const rule = effective.get(code);
          const b = before.get(a.id);
          if (!rule || !b || !(rule.params.levels as readonly string[]).includes(level)) continue;
          const category = rule.params.category as string;
          const metrics: ScoreMetric[] = category === 'ALL' ? [...SCORE_METRICS] : [METRIC_OF_CATEGORY[category as keyof typeof METRIC_OF_CATEGORY]];
          for (const metric of metrics) {
            const slotNow = a.totals.scores[CATEGORY_OF[metric]];
            const slotBefore = b.totals.scores[CATEGORY_OF[metric]];
            const minScores = rule.params.minScoresEachPeriod as number;
            if (slotNow.count < minScores || slotBefore.count < minScores) continue;
            const x = metricValue(a.totals, metric).value!;
            const y = metricValue(b.totals, metric).value!;
            const { change } = changeOf(x, y);
            const threshold = rule.params.minChangePoints as number;
            const matches = code === 'EVALUATION_DECLINE' ? change! <= -threshold : change! >= threshold;
            if (!matches) continue;
            const mLabel = metricLabel(metric, lang);
            out.push({
              id: `ALERT:${code}:${level}:${a.id}:${metric}`,
              kind: 'ALERT',
              category: code,
              severity: null,
              title: insightText(code, lang, { metric: mLabel, name: a.name ?? a.id }),
              explanation: insightText('evaluationRuleText', lang, {
                metric: mLabel,
                before: formatValue(y, 'POINTS', lang),
                after: formatValue(x, 'POINTS', lang),
                change: change! > 0 ? `+${change}` : String(change),
                threshold,
                minScores,
              }),
              metrics: [
                { key: 'current', label: mLabel, value: x, unit: 'POINTS' },
                { key: 'comparison', label: mLabel, value: y, unit: 'POINTS' },
                { key: 'change', label: mLabel, value: change, unit: 'POINTS' },
              ],
              period: current.period,
              comparisonPeriod: previous?.period ?? null,
              entities: [ref(level, a)],
              evidence: { metric, records: { current: slotNow.count, comparison: slotBefore.count }, rule: ruleRef(rule) },
              followUp: suggestion(`${a.name ?? a.id} — ${mLabel}`, 'TREND', '/intelligence/trends', { metric, months: '6', entityType: level, entityId: a.id }),
            });
          }
        }
        const absence = effective.get('HIGH_ABSENCE_RATE');
        if (absence && (absence.params.levels as readonly string[]).includes(level)) {
          const records = a.totals.present + a.totals.absent;
          const minRecords = absence.params.minRecords as number;
          const threshold = absence.params.minAbsenceRatePercent as number;
          if (records >= minRecords) {
            const rate = round2((a.totals.absent * 100) / records);
            if (rate >= threshold) {
              out.push({
                id: `ALERT:HIGH_ABSENCE_RATE:${level}:${a.id}`,
                kind: 'ALERT',
                category: 'HIGH_ABSENCE_RATE',
                severity: null,
                title: insightText('HIGH_ABSENCE_RATE', lang, { name: a.name ?? a.id }),
                explanation: insightText('absenceRateText', lang, { rate: `${rate}%`, records, threshold: `${threshold}%`, minRecords }),
                metrics: [
                  { key: 'absenceRate', label: insightText('absenceRate', lang), value: rate, unit: 'PERCENT' },
                  { key: 'absences', label: insightText('absences', lang), value: a.totals.absent, unit: 'COUNT' },
                ],
                period: current.period,
                comparisonPeriod: null,
                entities: [ref(level, a)],
                evidence: { metric: 'ATTENDANCE_RATE', records: { current: records, comparison: null }, rule: ruleRef(absence) },
                followUp: suggestion(`${a.name ?? a.id} — ${metricLabel('ATTENDANCE_RATE', lang)}`, 'TREND', '/intelligence/trends', { metric: 'ATTENDANCE_RATE', months: '6', entityType: level, entityId: a.id }),
              });
            }
          }
        }
      }
    }

    // ABSENCES_IN_PERIOD: students only.
    const students = aggregateBy('STUDENT', current.evaluations, current.attendance);
    for (const a of students.values()) {
      const rule = rulesOf(schoolOfAggregate('STUDENT', a)).get('ABSENCES_IN_PERIOD');
      if (!rule) continue;
      const threshold = rule.params.minAbsences as number;
      if (a.totals.absent < threshold) continue;
      out.push({
        id: `ALERT:ABSENCES_IN_PERIOD:STUDENT:${a.id}`,
        kind: 'ALERT',
        category: 'ABSENCES_IN_PERIOD',
        severity: null,
        title: insightText('ABSENCES_IN_PERIOD', lang, { name: a.name ?? a.id }),
        explanation: insightText('absencesText', lang, { absences: a.totals.absent, threshold }),
        metrics: [{ key: 'absences', label: insightText('absences', lang), value: a.totals.absent, unit: 'COUNT' }],
        period: current.period,
        comparisonPeriod: null,
        entities: [ref('STUDENT', a)],
        evidence: { metric: 'ATTENDANCE_RATE', records: { current: a.totals.present + a.totals.absent, comparison: null }, rule: ruleRef(rule) },
        followUp: null,
      });
    }

    // ATTENDED_WITHOUT_EVALUATION: its own window (the last `days` days, ending today), one read per distinct `days` value.
    const byDays = new Map<number, Set<string>>();
    for (const s of schoolsInData) {
      const rule = rulesOf(s).get('ATTENDED_WITHOUT_EVALUATION');
      if (rule) {
        const days = rule.params.days as number;
        const set = byDays.get(days) ?? new Set<string>();
        set.add(s);
        byDays.set(days, set);
      }
    }
    if (byDays.size > 0) {
      const today = current.period.kind === 'THIS_MONTH' && current.period.endDate ? current.period.endDate : (await factsOf(this.deps.reports, ctx.requester, { period: { kind: 'THIS_MONTH' } }, { evaluations: false, attendance: true })).period.endDate!;
      for (const [days, schools] of byDays) {
        const window: PeriodRef = { kind: 'CUSTOM', startDate: addDays(today, -(days - 1)), endDate: today };
        const facts = await factsOf(this.deps.reports, ctx.requester, { period: { kind: 'CUSTOM', startDate: window.startDate!, endDate: window.endDate! } }, NEED_ALL);
        const evaluated = new Set(facts.evaluations.filter((r) => r.evaluations > 0).map((r) => r.studentId));
        for (const a of aggregateBy('STUDENT', [], facts.attendance).values()) {
          const school = schoolOfAggregate('STUDENT', a);
          if (school === undefined || !schools.has(school) || a.totals.present === 0 || evaluated.has(a.id)) continue;
          const rule = rulesOf(school).get('ATTENDED_WITHOUT_EVALUATION')!;
          out.push({
            id: `ALERT:ATTENDED_WITHOUT_EVALUATION:STUDENT:${a.id}`,
            kind: 'ALERT',
            category: 'ATTENDED_WITHOUT_EVALUATION',
            severity: null,
            title: insightText('ATTENDED_WITHOUT_EVALUATION', lang, { name: a.name ?? a.id }),
            explanation: insightText('attendedText', lang, { present: a.totals.present, days }),
            metrics: [{ key: 'present', label: insightText('presentCount', lang), value: a.totals.present, unit: 'COUNT' }],
            period: window,
            comparisonPeriod: null,
            entities: [ref('STUDENT', a)],
            evidence: { metric: null, records: { current: a.totals.present, comparison: null }, rule: ruleRef(rule) },
            followUp: null,
          });
        }
      }
    }

    // One alert per rule, entity and metric (ids are unique by construction); ordered by the rule catalog order, then by entity name.
    const order = new Map<string, number>(ALERT_RULE_CODES.map((c, i) => [c, i]));
    out.sort((p, q) => (order.get(p.category)! - order.get(q.category)!) || (p.entities[0]?.name ?? '').localeCompare(q.entities[0]?.name ?? ''));
    return { alerts: out, rulesEnabled };
  }
}

