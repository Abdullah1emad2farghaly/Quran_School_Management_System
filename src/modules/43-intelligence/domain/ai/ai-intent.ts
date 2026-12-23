import { ENTITY_TYPES, METRICS, type EntityType, type Metric } from '../value-objects/intelligence-metrics';

/**
 * The ONLY things the model may ask for (Phase 2, allowlist). The model never sees ids, tables or SQL: it names a tool and its arguments; an entity is referred to by an
 * ALIAS the backend gave it earlier in the conversation (S1, G2, ST3, T1) or by the name the user typed. Everything is validated here, then resolved and authorized by the backend.
 */
export const AI_TOOLS = ['catalog', 'overview', 'rankings', 'comparisons', 'trends', 'insights'] as const;
export type AiToolName = (typeof AI_TOOLS)[number];
export const PERIOD_KINDS = ['THIS_MONTH', 'LAST_MONTH', 'ACROSS_TIME', 'CUSTOM'] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export interface AiPeriod {
  readonly kind: PeriodKind;
  readonly startDate?: string;
  readonly endDate?: string;
}

export type AiToolCall =
  | { readonly tool: 'catalog' }
  | { readonly tool: 'overview'; readonly period: AiPeriod; readonly school?: string; readonly group?: string; readonly student?: string }
  | {
      readonly tool: 'rankings';
      readonly period: AiPeriod;
      readonly entityType: EntityType;
      readonly metric?: Metric;
      readonly order: 'asc' | 'desc';
      readonly limit: number;
      readonly minRecords: number;
      readonly school?: string;
      readonly group?: string;
    }
  | { readonly tool: 'comparisons'; readonly period: AiPeriod; readonly entityType: EntityType; readonly entities: readonly string[] }
  | { readonly tool: 'trends'; readonly metric: Metric; readonly months: number; readonly entityType?: EntityType; readonly entity?: string }
  | { readonly tool: 'insights'; readonly period: AiPeriod };

export type AiIntent =
  | { readonly action: 'TOOL'; readonly call: AiToolCall }
  | { readonly action: 'CLARIFY'; readonly question: string }
  | { readonly action: 'UNSUPPORTED' };

export class AiIntentError extends Error {
  constructor(readonly field: string) {
    super(`invalid model output: ${field}`);
    this.name = 'AiIntentError';
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (field: string): never => {
  throw new AiIntentError(field);
};
/** A reference: an alias or a typed name; short, printable, no control characters. */
const ref = (v: unknown, field: string): string => {
  if (typeof v !== 'string') return bad(field);
  const t = v.trim();
  if (t.length < 1 || t.length > 80 || /[\u0000-\u001f]/.test(t)) return bad(field);
  return t;
};
const optRef = (v: unknown, field: string): string | undefined => (v === undefined || v === null || v === '' ? undefined : ref(v, field));
const int = (v: unknown, field: string, min: number, max: number, fallback: number): number => {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return bad(field);
  return v;
};
const oneOf = <T extends string>(v: unknown, values: readonly T[], field: string): T => (typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : bad(field));

function period(args: Record<string, unknown>): AiPeriod {
  const kind = args.period === undefined || args.period === null ? 'THIS_MONTH' : oneOf(args.period, PERIOD_KINDS, 'period');
  if (kind !== 'CUSTOM') {
    if (args.startDate !== undefined && args.startDate !== null) bad('startDate');
    if (args.endDate !== undefined && args.endDate !== null) bad('endDate');
    return { kind };
  }
  const startDate = typeof args.startDate === 'string' && ISO_DATE.test(args.startDate) ? args.startDate : bad('startDate');
  const endDate = typeof args.endDate === 'string' && ISO_DATE.test(args.endDate) ? args.endDate : bad('endDate');
  return { kind, startDate, endDate };
}

const ALLOWED_KEYS: Readonly<Record<AiToolName, readonly string[]>> = {
  catalog: [],
  overview: ['period', 'startDate', 'endDate', 'school', 'group', 'student'],
  rankings: ['period', 'startDate', 'endDate', 'entityType', 'metric', 'order', 'limit', 'minRecords', 'school', 'group'],
  comparisons: ['period', 'startDate', 'endDate', 'entityType', 'entities'],
  trends: ['metric', 'months', 'entityType', 'entity'],
  insights: ['period', 'startDate', 'endDate'],
};

/** Strict parsing of the model's JSON (already parsed). Any unknown key, type or value is refused: the backend never "guesses" what the model meant. */
export function parseAiIntent(raw: unknown): AiIntent {
  if (!isObj(raw)) return bad('root');
  const action = oneOf(raw.action, ['TOOL', 'CLARIFY', 'UNSUPPORTED'] as const, 'action');
  if (action === 'UNSUPPORTED') return { action };
  if (action === 'CLARIFY') {
    const q = typeof raw.question === 'string' ? raw.question.trim() : '';
    if (q.length < 1 || q.length > 300) bad('question');
    return { action, question: q };
  }
  const tool = oneOf(raw.tool, AI_TOOLS, 'tool');
  const args = raw.args === undefined || raw.args === null ? {} : isObj(raw.args) ? raw.args : bad('args');
  for (const k of Object.keys(args)) if (!ALLOWED_KEYS[tool].includes(k) && args[k] !== null && args[k] !== undefined) bad(`args.${k}`);
  switch (tool) {
    case 'catalog':
      return { action, call: { tool } };
    case 'overview': {
      const school = optRef(args.school, 'school');
      const group = optRef(args.group, 'group');
      const student = optRef(args.student, 'student');
      return { action, call: { tool, period: period(args), ...(school ? { school } : {}), ...(group ? { group } : {}), ...(student ? { student } : {}) } };
    }
    case 'rankings': {
      const metric = args.metric === undefined || args.metric === null ? undefined : oneOf(args.metric, METRICS, 'metric');
      const school = optRef(args.school, 'school');
      const group = optRef(args.group, 'group');
      return {
        action,
        call: {
          tool,
          period: period(args),
          entityType: oneOf(args.entityType, ENTITY_TYPES, 'entityType'),
          ...(metric ? { metric } : {}),
          order: args.order === undefined || args.order === null ? 'desc' : oneOf(args.order, ['asc', 'desc'] as const, 'order'),
          limit: int(args.limit, 'limit', 1, 100, 10),
          minRecords: int(args.minRecords, 'minRecords', 1, 100000, 1),
          ...(school ? { school } : {}),
          ...(group ? { group } : {}),
        },
      };
    }
    case 'comparisons': {
      if (!Array.isArray(args.entities) || args.entities.length < 2 || args.entities.length > 10) bad('entities');
      const entities = (args.entities as unknown[]).map((e, i) => ref(e, `entities.${i}`));
      if (new Set(entities).size !== entities.length) bad('entities');
      return { action, call: { tool, period: period(args), entityType: oneOf(args.entityType, ENTITY_TYPES, 'entityType'), entities } };
    }
    case 'trends': {
      const entityType = args.entityType === undefined || args.entityType === null ? undefined : oneOf(args.entityType, ENTITY_TYPES, 'entityType');
      const entity = optRef(args.entity, 'entity');
      if ((entityType === undefined) !== (entity === undefined)) bad('entity');
      return { action, call: { tool, metric: oneOf(args.metric, METRICS, 'metric'), months: int(args.months, 'months', 1, 12, 6), ...(entityType ? { entityType } : {}), ...(entity ? { entity } : {}) } };
    }
    case 'insights':
      return { action, call: { tool, period: period(args) } };
  }
}

/** The JSON schema given to the runtime as the required output format (Ollama structured outputs). The backend still validates with `parseAiIntent`. */
export const AI_INTENT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['TOOL', 'CLARIFY', 'UNSUPPORTED'] },
    tool: { type: 'string', enum: [...AI_TOOLS] },
    args: { type: 'object' },
    question: { type: 'string' },
  },
  required: ['action'],
} as const;
