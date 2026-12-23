import { reportError } from '../../../37-reports-core/public';
import { intelligenceError } from '../../domain/errors/intelligence-errors';
import {
  INTELLIGENCE_CONTRACT_VERSION,
  type AnalysisType,
  type IntelligenceResult,
  type Language,
  type PeriodRef,
  type ResultStatus,
  type Suggestion,
} from '../../domain/contracts/intelligence-result';
import type { AttendanceInput, EvaluationFactInput } from '../../domain/services/aggregation';
import { comparisonWindowOf } from '../../domain/services/period-windows';
import { ENTITIES_OF_ROLE, isIntelligenceRole, isMetricOf, type EntityType, type IntelligenceRole, type Metric } from '../../domain/value-objects/intelligence-metrics';
import type { IntelligenceReports, IntelligenceRequester, IntelligenceScope, IntelligenceScopes, ReportFilter } from '../ports/intelligence-sources';

export interface Context {
  readonly requester: IntelligenceRequester;
  readonly role: IntelligenceRole;
  readonly scope: IntelligenceScope;
  readonly lang: Language;
}

export interface Facts {
  readonly period: PeriodRef;
  readonly evaluations: readonly EvaluationFactInput[];
  readonly attendance: readonly AttendanceInput[];
}

/** The role gate of QSMS Intelligence, then Module 37's verified scope (no or foreign active entity: 403). Every analysis starts here, on every request. */
export async function contextOf(scopes: IntelligenceScopes, requester: IntelligenceRequester, lang: Language): Promise<Context> {
  if (!isIntelligenceRole(requester.activeRole)) throw intelligenceError('INTELLIGENCE_NOT_ALLOWED');
  const scope = await scopes.scopeOf(requester);
  return { requester, role: requester.activeRole, scope, lang };
}

export function assertEntity(ctx: Context, entity: EntityType): void {
  if (!ENTITIES_OF_ROLE[ctx.role].includes(entity)) throw intelligenceError('INTELLIGENCE_ENTITY_NOT_ALLOWED', { entityType: entity });
}

export function assertMetric(entity: EntityType, metric: Metric): void {
  if (!isMetricOf(entity, metric)) throw intelligenceError('INTELLIGENCE_METRIC_NOT_APPLICABLE', { entityType: entity, metric });
}

/** A requested school must be inside the caller's scope (checked before any count is read; the reports check every id again). */
export function assertSchoolInScope(scope: IntelligenceScope, schoolId: string, organizationOfSchool: string | undefined): void {
  const ok = scope.level === 'ORGANIZATION' ? organizationOfSchool === scope.organizationId : scope.level === 'SCHOOL' ? schoolId === scope.schoolId : scope.schoolId === schoolId;
  if (!ok) throw reportError('REPORT_SCOPE_FORBIDDEN');
}

/** Reads what the analysis needs, through Module 38 (authorized there on every call). */
export async function factsOf(reports: IntelligenceReports, requester: IntelligenceRequester, filter: ReportFilter, need: { evaluations: boolean; attendance: boolean }): Promise<Facts> {
  const [ev, at] = await Promise.all([
    need.evaluations ? reports.evaluationFacts(requester, filter) : Promise.resolve(undefined),
    need.attendance ? reports.attendance(requester, filter) : Promise.resolve(undefined),
  ]);
  const period = ev?.period ?? at?.period;
  if (!period) throw new Error('INTELLIGENCE_NOTHING_REQUESTED');
  return { period, evaluations: ev?.rows ?? [], attendance: at?.rows ?? [] };
}

/** The facts of the comparison window of `period` (null for ACROSS_TIME). */
export async function comparisonFactsOf(
  reports: IntelligenceReports,
  requester: IntelligenceRequester,
  filter: ReportFilter,
  period: PeriodRef,
  need: { evaluations: boolean; attendance: boolean },
): Promise<Facts | null> {
  const window = comparisonWindowOf(period);
  if (!window) return null;
  return factsOf(reports, requester, { ...filter, period: { kind: 'CUSTOM', startDate: window.startDate, endDate: window.endDate } }, need);
}

export const filtersOf = (filter: Omit<ReportFilter, 'period'>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(filter)) if (typeof v === 'string' && v !== '') out[k] = v;
  return out;
};

export function suggestion(label: string, analysisType: AnalysisType, path: string, query: Record<string, string | undefined>): Suggestion {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (v !== undefined) q[k] = v;
  return { label, request: { analysisType, path, query: q } };
}

/** The query of a period, for suggestions. */
export const periodQuery = (p: ReportFilter['period']): Record<string, string | undefined> => ({ period: p.kind, startDate: p.startDate, endDate: p.endDate });

export function emptyResult(ctx: Context, analysisType: AnalysisType, status: ResultStatus, now: Date): Omit<IntelligenceResult, 'summary' | 'period' | 'comparisonPeriod' | 'methodology'> {
  return {
    contractVersion: INTELLIGENCE_CONTRACT_VERSION,
    analysisType,
    status,
    generatedAt: now.toISOString(),
    language: ctx.lang,
    scope: { role: ctx.role, level: ctx.scope.level, filters: {} },
    coverage: {},
    limitations: [],
    kpis: [],
    charts: [],
    tables: [],
    insights: [],
    suggestions: [],
  };
}
