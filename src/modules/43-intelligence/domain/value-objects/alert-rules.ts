import { intelligenceError } from '../errors/intelligence-errors';

/**
 * The ALERT RULE catalog (owner decision of 2026-12-23: "configurable, evidence-based; do not hardcode thresholds"). The catalog defines WHAT each rule measures and the TYPE and
 * RANGE of its parameters; it holds NO threshold value. Every value comes from the Organization Manager (organization defaults) or, when allowed, the School Manager (overrides of
 * their school). A rule that is not configured never fires. Extensible: a new rule is one more entry here plus its evaluator.
 *
 *  - EVALUATION_DECLINE / EVALUATION_IMPROVEMENT: the average of a category fell / rose by at least `minChangePoints` between the comparison window and the period, with at least
 *    `minScoresEachPeriod` scores in EACH window, at each configured level (STUDENT, GROUP, SCHOOL). `category` ALL checks the four categories separately.
 *  - HIGH_ABSENCE_RATE: the students' absence rate (absent / recorded × 100) is at least `minAbsenceRatePercent` with at least `minRecords` attendance records, per level.
 *  - ABSENCES_IN_PERIOD: a student has at least `minAbsences` ABSENT records in the period (a count in the period, NOT consecutive absences: the order of sessions is not used).
 *  - ATTENDED_WITHOUT_EVALUATION: in the last `days` days (ending today) a student has at least one PRESENT record but no evaluation at all.
 */
export const ALERT_RULE_CODES = ['EVALUATION_DECLINE', 'EVALUATION_IMPROVEMENT', 'HIGH_ABSENCE_RATE', 'ABSENCES_IN_PERIOD', 'ATTENDED_WITHOUT_EVALUATION'] as const;
export type AlertRuleCode = (typeof ALERT_RULE_CODES)[number];
export const isAlertRuleCode = (v: unknown): v is AlertRuleCode => typeof v === 'string' && (ALERT_RULE_CODES as readonly string[]).includes(v);

export const ALERT_LEVELS = ['STUDENT', 'GROUP', 'SCHOOL'] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];
export const ALERT_CATEGORIES = ['ALL', 'MEMORIZATION', 'REVISION', 'PERFORMANCE', 'TAJWEED'] as const;
export type AlertCategory = (typeof ALERT_CATEGORIES)[number];

type ParamSpec =
  | { readonly type: 'number'; readonly min: number; readonly max: number; readonly decimals: number }
  | { readonly type: 'integer'; readonly min: number; readonly max: number }
  | { readonly type: 'enum'; readonly values: readonly string[] }
  | { readonly type: 'levels'; readonly values: readonly AlertLevel[] };

export interface AlertRuleDefinition {
  readonly code: AlertRuleCode;
  readonly params: Readonly<Record<string, ParamSpec>>;
}

const levels = (values: readonly AlertLevel[]): ParamSpec => ({ type: 'levels', values });

export const ALERT_RULE_DEFINITIONS: Readonly<Record<AlertRuleCode, AlertRuleDefinition>> = {
  EVALUATION_DECLINE: {
    code: 'EVALUATION_DECLINE',
    params: { category: { type: 'enum', values: ALERT_CATEGORIES }, minChangePoints: { type: 'number', min: 0.01, max: 10, decimals: 2 }, minScoresEachPeriod: { type: 'integer', min: 1, max: 10000 }, levels: levels(ALERT_LEVELS) },
  },
  EVALUATION_IMPROVEMENT: {
    code: 'EVALUATION_IMPROVEMENT',
    params: { category: { type: 'enum', values: ALERT_CATEGORIES }, minChangePoints: { type: 'number', min: 0.01, max: 10, decimals: 2 }, minScoresEachPeriod: { type: 'integer', min: 1, max: 10000 }, levels: levels(ALERT_LEVELS) },
  },
  HIGH_ABSENCE_RATE: {
    code: 'HIGH_ABSENCE_RATE',
    params: { minAbsenceRatePercent: { type: 'number', min: 0.01, max: 100, decimals: 2 }, minRecords: { type: 'integer', min: 1, max: 100000 }, levels: levels(ALERT_LEVELS) },
  },
  ABSENCES_IN_PERIOD: { code: 'ABSENCES_IN_PERIOD', params: { minAbsences: { type: 'integer', min: 1, max: 1000 } } },
  ATTENDED_WITHOUT_EVALUATION: { code: 'ATTENDED_WITHOUT_EVALUATION', params: { days: { type: 'integer', min: 1, max: 365 } } },
};

export type AlertRuleParams = Readonly<Record<string, number | string | readonly string[]>>;

export interface AlertRuleConfig {
  readonly code: AlertRuleCode;
  readonly enabled: boolean;
  readonly params: AlertRuleParams;
}

const invalid = (code: string, field: string) => intelligenceError('INTELLIGENCE_ALERT_RULE_INVALID', { code, field });

/** Validates and normalizes ONE rule as sent by a client: every parameter of the catalog is required, no other key is accepted. */
export function parseAlertRule(input: unknown): AlertRuleConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw invalid('', 'rule');
  const raw = input as Record<string, unknown>;
  if (!isAlertRuleCode(raw.code)) throw invalid(String(raw.code ?? ''), 'code');
  const code = raw.code;
  if (typeof raw.enabled !== 'boolean') throw invalid(code, 'enabled');
  const params = raw.params;
  if (typeof params !== 'object' || params === null || Array.isArray(params)) throw invalid(code, 'params');
  const given = params as Record<string, unknown>;
  const spec = ALERT_RULE_DEFINITIONS[code].params;
  for (const key of Object.keys(given)) if (!(key in spec)) throw invalid(code, `params.${key}`);
  const out: Record<string, number | string | readonly string[]> = {};
  for (const [key, s] of Object.entries(spec)) {
    const v = given[key];
    const field = `params.${key}`;
    if (s.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < s.min || v > s.max || Math.round(v * 10 ** s.decimals) !== v * 10 ** s.decimals) throw invalid(code, field);
      out[key] = v;
    } else if (s.type === 'integer') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < s.min || v > s.max) throw invalid(code, field);
      out[key] = v;
    } else if (s.type === 'enum') {
      if (typeof v !== 'string' || !s.values.includes(v)) throw invalid(code, field);
      out[key] = v;
    } else {
      if (!Array.isArray(v) || v.length === 0 || v.some((x) => typeof x !== 'string' || !(s.values as readonly string[]).includes(x)) || new Set(v).size !== v.length) throw invalid(code, field);
      out[key] = [...(v as string[])].sort((a, b) => s.values.indexOf(a as AlertLevel) - s.values.indexOf(b as AlertLevel));
    }
  }
  return { code, enabled: raw.enabled, params: out };
}

/** A full list of rules: each code at most once. */
export function parseAlertRules(input: unknown): AlertRuleConfig[] {
  if (!Array.isArray(input)) throw invalid('', 'rules');
  const rules = input.map(parseAlertRule);
  const seen = new Set<string>();
  for (const r of rules) {
    if (seen.has(r.code)) throw invalid(r.code, 'code');
    seen.add(r.code);
  }
  return rules;
}

/** The catalog as data for clients (the parameter types and ranges; never a value). */
export function alertRuleCatalog(): Array<{ code: AlertRuleCode; params: Record<string, ParamSpec> }> {
  return ALERT_RULE_CODES.map((code) => ({ code, params: { ...ALERT_RULE_DEFINITIONS[code].params } }));
}
