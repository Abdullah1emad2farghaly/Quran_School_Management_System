import type { EntityType, Metric, MetricUnit } from '../value-objects/intelligence-metrics';

/**
 * The VERSIONED, visualization-ready answer of QSMS Intelligence (contract 1.0). The client picks a component from `analysisType` and from each block's `type`; it never has to read
 * free text to know what to draw. Every number comes from the analytics engine (stored QSMS records). `summary.source` says who phrased the sentence: TEMPLATE (fixed, bilingual,
 * Phase 1) or, in Phase 2, AI (a self-hosted model that may only phrase the facts it is given; the numbers in the blocks stay the engine's).
 */
export const INTELLIGENCE_CONTRACT_VERSION = '1.0';

export type AnalysisType = 'OVERVIEW' | 'RANKING' | 'COMPARISON' | 'TREND' | 'INSIGHTS';
/**
 * OK: the analysis is complete. INSUFFICIENT_DATA: no (or not enough) records to answer reliably; blocks are empty or partial and `limitations` says why.
 * CRITERION_REQUIRED: "best" was asked without a criterion; no ranking is invented, `suggestions` lists one request per available criterion.
 */
export type ResultStatus = 'OK' | 'INSUFFICIENT_DATA' | 'CRITERION_REQUIRED';
export type Language = 'ar' | 'en';
export type ScopeLevel = 'ORGANIZATION' | 'SCHOOL' | 'GROUPS';

export interface EntityRef {
  readonly type: EntityType;
  readonly id: string;
  readonly name: string | null;
}

export interface PeriodRef {
  readonly kind: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
}

export interface Kpi {
  readonly key: string;
  readonly label: string;
  readonly value: number | null;
  readonly unit: MetricUnit;
  /** The same figure for `comparisonPeriod`; null when there is no comparison or no data there (never estimated). */
  readonly comparisonValue: number | null;
  /** value − comparisonValue (points or percentage points); null when either side is null. */
  readonly change: number | null;
  /** change / comparisonValue × 100; null when either side is null or comparisonValue is 0. */
  readonly changePercent: number | null;
  readonly trend: 'UP' | 'DOWN' | 'FLAT' | null;
  /** How many records the value is computed from. */
  readonly records: number | null;
  readonly explanation: string;
}

export type ChartType = 'BAR' | 'HORIZONTAL_BAR' | 'LINE' | 'AREA' | 'PIE' | 'DONUT';

export interface Chart {
  readonly id: string;
  readonly type: ChartType;
  readonly title: string;
  readonly description: string;
  readonly xAxis: { readonly key: string; readonly label: string; readonly kind: 'CATEGORY' | 'TIME' };
  readonly yAxis: { readonly label: string; readonly unit: MetricUnit; readonly min: number | null; readonly max: number | null };
  readonly series: ReadonlyArray<{ readonly key: string; readonly label: string; readonly unit: MetricUnit }>;
  /** One object per x value: `{ [xAxis.key]: label, [series.key]: number | null, ... }`. */
  readonly data: ReadonlyArray<Readonly<Record<string, string | number | null>>>;
}

export type ColumnKind = 'RANK' | 'ENTITY' | 'TEXT' | 'NUMBER' | 'PERCENT' | 'POINTS' | 'COUNT';

export interface TableBlock {
  readonly id: string;
  readonly title: string;
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string; readonly kind: ColumnKind; readonly sortable: boolean }>;
  readonly rows: ReadonlyArray<{
    /** Stable record id (the entity id). */
    readonly id: string;
    readonly rank: number | null;
    readonly entity: EntityRef | null;
    readonly cells: Readonly<Record<string, string | number | null>>;
  }>;
  readonly sort: { readonly key: string; readonly direction: 'asc' | 'desc' } | null;
  readonly pagination: { readonly page: number; readonly pageSize: number; readonly total: number; readonly totalPages: number } | null;
}

export type InsightKind = 'OBSERVATION' | 'ALERT';

export interface Insight {
  readonly id: string;
  /** OBSERVATION: a factual change, never classified as a problem. ALERT: matched an alert rule configured by the organization or school (`evidence.rule`). */
  readonly kind: InsightKind;
  readonly category: string;
  /** No severity rule was approved: always null in contract 1.0. */
  readonly severity: null;
  readonly title: string;
  readonly explanation: string;
  readonly metrics: ReadonlyArray<{ readonly key: string; readonly label: string; readonly value: number | null; readonly unit: MetricUnit }>;
  readonly period: PeriodRef;
  readonly comparisonPeriod: PeriodRef | null;
  readonly entities: readonly EntityRef[];
  readonly evidence: {
    readonly metric: Metric | null;
    readonly records: { readonly current: number | null; readonly comparison: number | null };
    readonly rule: { readonly code: string; readonly source: 'ORGANIZATION' | 'SCHOOL'; readonly params: Readonly<Record<string, unknown>> } | null;
  };
  readonly followUp: Suggestion | null;
}

/** A follow-up the client can run as is: the endpoint and its query, always inside the caller's scope (the server checks it again). */
export interface Suggestion {
  readonly label: string;
  readonly request: { readonly analysisType: AnalysisType; readonly path: string; readonly query: Readonly<Record<string, string>> };
}

export interface IntelligenceResult {
  readonly contractVersion: typeof INTELLIGENCE_CONTRACT_VERSION;
  readonly analysisType: AnalysisType;
  readonly status: ResultStatus;
  readonly generatedAt: string;
  readonly language: Language;
  readonly summary: { readonly text: string; readonly source: 'TEMPLATE' };
  readonly scope: {
    readonly role: string;
    readonly level: ScopeLevel;
    readonly filters: Readonly<Record<string, string>>;
  };
  readonly period: PeriodRef | null;
  readonly comparisonPeriod: PeriodRef | null;
  readonly methodology: {
    readonly entityType: EntityType | null;
    readonly metric: Metric | null;
    readonly calculation: readonly string[];
  };
  readonly coverage: Readonly<Record<string, number>>;
  readonly limitations: readonly string[];
  readonly kpis: readonly Kpi[];
  readonly charts: readonly Chart[];
  readonly tables: readonly TableBlock[];
  readonly insights: readonly Insight[];
  readonly suggestions: readonly Suggestion[];
}
