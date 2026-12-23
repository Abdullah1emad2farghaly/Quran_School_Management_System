import { ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type OperationDoc, type SchemaObject } from '../../../04-validation-api/public';
import { ALERT_RULE_CODES } from '../../domain/value-objects/alert-rules';
import { ASSISTANT_STATUSES } from '../../application/ports/conversation-repository';
import { AI_TOOLS } from '../../domain/ai/ai-intent';
import { ENTITY_TYPES, METRICS } from '../../domain/value-objects/intelligence-metrics';
import { INTELLIGENCE_EXAMPLES as X, EXAMPLE_IDS as ID } from './intelligence-openapi-examples';

const REFERENCE = 'docs/INTELLIGENCE.md; docs/MASTER-SPECIFICATION.md (approved amendment 0.96.0, QSMS Intelligence Phase 1); docs/REPORTS-CORE.md; docs/AUTHORIZATION-MATRIX.md (Module 43)';
const ANALYTICS_ENFORCEMENT =
  'Enforced on every request from the verified session (user, ACTIVE role and ACTIVE ENTITY), never from parameters: the active role must be ORGANIZATION_MANAGER, SCHOOL_MANAGER or TEACHER (otherwise 403 INTELLIGENCE_NOT_ALLOWED); the scope is Module 37\'s reporting scope of that role and entity (none: 403 REPORT_NOT_ALLOWED). Every fact is read through Module 38, which checks each requested school, group and student against the scope (outside: 403 REPORT_SCOPE_FORBIDDEN, the same answer for an unknown id). The entity types a role may analyse are fixed (a Teacher: their groups and students only; never schools or other teachers: 403 INTELLIGENCE_ENTITY_NOT_ALLOWED). Not a Module 12 permission (reporting scope).';

const analyticsAuthorization = (scope: string): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'],
  scope,
  enforcement: ANALYTICS_ENFORCEMENT,
  permissionId: null,
  decision: 'APPROVED',
  reference: REFERENCE,
});

const settingsAuthorization = (roles: readonly string[], scope: string, enforcement: string): AuthorizationDoc => ({
  authentication: 'required',
  roles,
  scope,
  enforcement,
  permissionId: null,
  decision: 'APPROVED',
  reference: REFERENCE,
});

const FORBIDDEN: ErrorDoc = {
  status: 403,
  codes: ['INTELLIGENCE_NOT_ALLOWED', 'INTELLIGENCE_ENTITY_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'REPORT_SCOPE_FORBIDDEN', 'PASSWORD_CHANGE_REQUIRED'],
  description:
    'INTELLIGENCE_NOT_ALLOWED: the active role has no QSMS Intelligence. INTELLIGENCE_ENTITY_NOT_ALLOWED: the role may not analyse this entity type. REPORT_NOT_ALLOWED: the session has no active entity the user still holds. REPORT_SCOPE_FORBIDDEN: a requested id is outside the scope (or unknown). PASSWORD_CHANGE_REQUIRED: the initial password must be changed first.',
};
const PERIOD_ERRORS: ErrorDoc = {
  status: 400,
  codes: ['INVALID_REPORT_PERIOD', 'REPORT_CUSTOM_DATES_REQUIRED', 'REPORT_PERIOD_DATES_NOT_ALLOWED', 'INVALID_REPORT_DATE', 'REPORT_PERIOD_START_AFTER_END'],
  description: 'The period is checked by Module 37, exactly as for the reports.',
};

const periodParams = (required: boolean) => [
  { name: 'period', in: 'query' as const, required, description: required ? 'THIS_MONTH, LAST_MONTH, ACROSS_TIME or CUSTOM (Master Specification §66).' : 'THIS_MONTH (default), LAST_MONTH, ACROSS_TIME or CUSTOM.', schema: { type: 'string' as const, enum: ['THIS_MONTH', 'LAST_MONTH', 'ACROSS_TIME', 'CUSTOM'] }, example: 'THIS_MONTH' },
  { name: 'startDate', in: 'query' as const, required: false, description: 'CUSTOM only: the first day, `YYYY-MM-DD`.', schema: { type: 'string' as const, pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, example: '2026-11-01' },
  { name: 'endDate', in: 'query' as const, required: false, description: 'CUSTOM only: the last day included, `YYYY-MM-DD`.', schema: { type: 'string' as const, pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, example: '2026-11-30' },
];
const uuidQuery = (name: string, description: string, example: string) => ({ name, in: 'query' as const, required: false, description, schema: { type: 'string' as const, format: 'uuid' }, example });
const entityTypeQuery = (required: boolean, description: string) => ({ name: 'entityType', in: 'query' as const, required, description, schema: { type: 'string' as const, enum: [...ENTITY_TYPES] }, example: 'STUDENT' });
const metricQuery = (required: boolean, description: string) => ({ name: 'metric', in: 'query' as const, required, description, schema: { type: 'string' as const, enum: [...METRICS] }, example: 'TAJWEED_SCORE' });

const freeRecord = (description: string): SchemaObject => ({ type: 'object', additionalProperties: true, description });
const unit = s.string({ enum: ['POINTS', 'PERCENT', 'COUNT'], description: 'POINTS: an average score out of 10. PERCENT: 0-100. COUNT: a number of records or entities.' });
const nullableNumber = (description: string) => s.number({ nullable: true, description });

const periodRef = s.object(
  { kind: s.string({ example: 'THIS_MONTH' }), startDate: s.string({ nullable: true, example: '2026-12-01' }), endDate: s.string({ nullable: true, example: '2026-12-23' }) },
  ['kind', 'startDate', 'endDate'],
  { description: 'A resolved period (dates null for ACROSS_TIME).' },
);
const entityRefProps = {
  type: s.string({ enum: [...ENTITY_TYPES] }),
  id: s.uuid(),
  name: s.string({ nullable: true, description: 'The name the caller is authorized to see (resolved by the backend, never by a model).' }),
};
const entityRef = s.object(entityRefProps, ['type', 'id', 'name'], { description: 'A reference to an authorized entity.' });
const suggestionSchema = s.object(
  {
    label: s.string(),
    request: s.object(
      { analysisType: s.string({ enum: ['OVERVIEW', 'RANKING', 'COMPARISON', 'TREND', 'INSIGHTS'] }), path: s.string({ example: '/intelligence/rankings' }), query: freeRecord('The query to send as is (strings).') },
      ['analysisType', 'path', 'query'],
    ),
  },
  ['label', 'request'],
  { description: 'A follow-up the client can run as is; the server checks the scope again when it is run.' },
);
const kpiSchema = s.object(
  {
    key: s.string({ example: 'TAJWEED_SCORE' }),
    label: s.string(),
    value: nullableNumber('The computed value; null when there is no record.'),
    unit,
    comparisonValue: nullableNumber('The same figure in `comparisonPeriod`; null when none (never estimated).'),
    change: nullableNumber('value − comparisonValue.'),
    changePercent: nullableNumber('change / comparisonValue × 100.'),
    trend: s.string({ nullable: true, enum: ['UP', 'DOWN', 'FLAT', null as unknown as string] }),
    records: s.integer({ nullable: true, minimum: 0 }),
    explanation: s.string(),
  },
  ['key', 'label', 'value', 'unit', 'comparisonValue', 'change', 'changePercent', 'trend', 'records', 'explanation'],
);
const chartSchema = s.object(
  {
    id: s.string(),
    type: s.string({ enum: ['BAR', 'HORIZONTAL_BAR', 'LINE', 'AREA', 'PIE', 'DONUT'] }),
    title: s.string(),
    description: s.string(),
    xAxis: s.object({ key: s.string(), label: s.string(), kind: s.string({ enum: ['CATEGORY', 'TIME'] }) }, ['key', 'label', 'kind']),
    yAxis: s.object({ label: s.string(), unit, min: nullableNumber('Lower bound.'), max: nullableNumber('Upper bound.') }, ['label', 'unit', 'min', 'max']),
    series: s.array(s.object({ key: s.string(), label: s.string(), unit }, ['key', 'label', 'unit'])),
    data: s.array(freeRecord('One x value: `{ [xAxis.key]: label, [series.key]: number | null }`.')),
  },
  ['id', 'type', 'title', 'description', 'xAxis', 'yAxis', 'series', 'data'],
  { description: 'Visualization-ready data, independent of any chart library.' },
);
const tableSchema = s.object(
  {
    id: s.string(),
    title: s.string(),
    columns: s.array(s.object({ key: s.string(), label: s.string(), kind: s.string({ enum: ['RANK', 'ENTITY', 'TEXT', 'NUMBER', 'PERCENT', 'POINTS', 'COUNT'] }), sortable: s.boolean() }, ['key', 'label', 'kind', 'sortable'])),
    rows: s.array(
      s.object(
        { id: s.string({ description: 'Stable record id (the entity id).' }), rank: s.integer({ nullable: true, minimum: 1 }), entity: { ...entityRef, nullable: true }, cells: freeRecord('Cell values by column key.') },
        ['id', 'rank', 'entity', 'cells'],
      ),
    ),
    sort: { ...s.object({ key: s.string(), direction: s.string({ enum: ['asc', 'desc'] }) }, ['key', 'direction']), nullable: true },
    pagination: { ...s.object({ page: s.integer({ minimum: 1 }), pageSize: s.integer({ minimum: 1 }), total: s.integer({ minimum: 0 }), totalPages: s.integer({ minimum: 0 }) }, ['page', 'pageSize', 'total', 'totalPages']), nullable: true },
  },
  ['id', 'title', 'columns', 'rows', 'sort', 'pagination'],
);
const insightSchema = s.object(
  {
    id: s.string(),
    kind: s.string({ enum: ['OBSERVATION', 'ALERT'], description: 'OBSERVATION: a factual change, never a problem. ALERT: matched a configured alert rule (`evidence.rule`).' }),
    category: s.string({ description: 'INCREASE / DECREASE for observations; the rule code for alerts.' }),
    severity: s.string({ nullable: true, enum: [null as unknown as string], description: 'Always null in contract 1.0: no severity rule was approved.' }),
    title: s.string(),
    explanation: s.string(),
    metrics: s.array(s.object({ key: s.string(), label: s.string(), value: nullableNumber('A computed value.'), unit }, ['key', 'label', 'value', 'unit'])),
    period: periodRef,
    comparisonPeriod: { ...periodRef, nullable: true },
    entities: s.array(entityRef),
    evidence: s.object(
      {
        metric: s.string({ nullable: true, enum: [...METRICS, null as unknown as string] }),
        records: s.object({ current: s.integer({ nullable: true }), comparison: s.integer({ nullable: true }) }, ['current', 'comparison']),
        rule: { ...s.object({ code: s.string({ enum: [...ALERT_RULE_CODES] }), source: s.string({ enum: ['ORGANIZATION', 'SCHOOL'] }), params: freeRecord('The configured parameter values.') }, ['code', 'source', 'params']), nullable: true },
      },
      ['metric', 'records', 'rule'],
    ),
    followUp: { ...suggestionSchema, nullable: true },
  },
  ['id', 'kind', 'category', 'severity', 'title', 'explanation', 'metrics', 'period', 'comparisonPeriod', 'entities', 'evidence', 'followUp'],
);
const resultSchema = s.object(
  {
    contractVersion: s.string({ enum: ['1.0'] }),
    analysisType: s.string({ enum: ['OVERVIEW', 'RANKING', 'COMPARISON', 'TREND', 'INSIGHTS'] }),
    status: s.string({ enum: ['OK', 'INSUFFICIENT_DATA', 'CRITERION_REQUIRED'], description: 'INSUFFICIENT_DATA: not enough records to answer reliably. CRITERION_REQUIRED: "best" without a metric; see `suggestions`.' }),
    generatedAt: s.dateTime(),
    language: s.string({ enum: ['ar', 'en'] }),
    summary: s.object({ text: s.string(), source: s.string({ enum: ['TEMPLATE'], description: 'Phase 1: a fixed bilingual template filled with the computed values.' }) }, ['text', 'source']),
    scope: s.object({ role: s.string({ enum: ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'] }), level: s.string({ enum: ['ORGANIZATION', 'SCHOOL', 'GROUPS'] }), filters: freeRecord('The drill-down filters applied.') }, ['role', 'level', 'filters']),
    period: { ...periodRef, nullable: true },
    comparisonPeriod: { ...periodRef, nullable: true },
    methodology: s.object(
      { entityType: s.string({ nullable: true, enum: [...ENTITY_TYPES, null as unknown as string] }), metric: s.string({ nullable: true, enum: [...METRICS, null as unknown as string] }), calculation: s.array(s.string()) },
      ['entityType', 'metric', 'calculation'],
    ),
    coverage: freeRecord('Counts of the records and entities the answer is computed from.'),
    limitations: s.array(s.string()),
    kpis: s.array(ref('IntelligenceKpi')),
    charts: s.array(ref('IntelligenceChart')),
    tables: s.array(ref('IntelligenceTable')),
    insights: s.array(ref('IntelligenceInsight')),
    suggestions: s.array(ref('IntelligenceSuggestion')),
  },
  ['contractVersion', 'analysisType', 'status', 'generatedAt', 'language', 'summary', 'scope', 'period', 'comparisonPeriod', 'methodology', 'coverage', 'limitations', 'kpis', 'charts', 'tables', 'insights', 'suggestions'],
  { description: 'The versioned analytical answer (contract 1.0). Every number comes from stored QSMS records; the client picks components from the block types.' },
);
const catalogSchema = s.object(
  {
    contractVersion: s.string({ enum: ['1.0'] }),
    role: s.string({ enum: ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'] }),
    level: s.string({ enum: ['ORGANIZATION', 'SCHOOL', 'GROUPS'] }),
    summary: s.string(),
    periods: s.array(s.string()),
    entities: s.array(
      s.object(
        { type: s.string({ enum: [...ENTITY_TYPES] }), label: s.string(), metrics: s.array(s.object({ code: s.string({ enum: [...METRICS] }), label: s.string(), unit, calculation: s.string() }, ['code', 'label', 'unit', 'calculation'])) },
        ['type', 'label', 'metrics'],
      ),
    ),
  },
  ['contractVersion', 'role', 'level', 'summary', 'periods', 'entities'],
);
const ruleInput = s.object(
  { code: s.string({ enum: [...ALERT_RULE_CODES] }), enabled: s.boolean(), params: freeRecord('EVERY parameter of the rule in the catalog (`catalog[].params`), and no other.') },
  ['code', 'enabled', 'params'],
);
const storedRule = s.object(
  { code: s.string({ enum: [...ALERT_RULE_CODES] }), enabled: s.boolean(), params: freeRecord('The configured values.'), updatedBy: s.uuid(), updatedAt: s.dateTime() },
  ['code', 'enabled', 'params', 'updatedBy', 'updatedAt'],
);
const effectiveRule = s.object(
  { code: s.string({ enum: [...ALERT_RULE_CODES] }), enabled: s.boolean(), params: freeRecord('The values that apply.'), source: s.string({ enum: ['ORGANIZATION', 'SCHOOL'] }) },
  ['code', 'enabled', 'params', 'source'],
);
const settingsSchema = s.object(
  {
    organizationId: s.uuid(),
    schoolId: s.uuid({ nullable: true, description: 'The School Manager\'s school; null for the Organization Manager.' }),
    allowSchoolOverride: s.boolean(),
    canEditOrganizationRules: s.boolean(),
    canEditSchoolRules: s.boolean(),
    catalog: s.array(s.object({ code: s.string({ enum: [...ALERT_RULE_CODES] }), params: freeRecord('Each parameter: its type and range (never a value).') }, ['code', 'params'])),
    organizationRules: s.array(storedRule),
    schools: s.array(
      s.object({ schoolId: s.uuid(), schoolName: s.string({ nullable: true }), overrides: s.array(storedRule), effectiveRules: s.array(effectiveRule) }, ['schoolId', 'schoolName', 'overrides', 'effectiveRules']),
    ),
  },
  ['organizationId', 'schoolId', 'allowSchoolOverride', 'canEditOrganizationRules', 'canEditSchoolRules', 'catalog', 'organizationRules', 'schools'],
);

// ---------------------------------------------------------------- Phase 2 (0.97.0): AI conversations
const conversationSchema = s.object(
  { id: s.uuid(), title: s.string({ nullable: true, description: 'Given at creation, otherwise the first question (truncated).' }), messageCount: s.integer({ minimum: 0 }), createdAt: s.dateTime(), lastMessageAt: s.dateTime() },
  ['id', 'title', 'messageCount', 'createdAt', 'lastMessageAt'],
  { description: 'A conversation of the caller in the ACTIVE role and entity. Deleted after the retention period without activity (default 90 days).' },
);
const toolSchema = { ...s.object({ name: s.string({ enum: [...AI_TOOLS] }), arguments: freeRecord('The arguments the BACKEND executed (ids it resolved and authorized), never chosen freely by the model.') }, ['name', 'arguments']), nullable: true };
const assistantSchema = s.object(
  {
    id: s.uuid(),
    status: s.string({ enum: [...ASSISTANT_STATUSES], description: 'ANSWERED (see `result`), CLARIFICATION_NEEDED, UNSUPPORTED, REFERENCE_NOT_FOUND, ACCESS_DENIED, INVALID_REQUEST, or an AI condition: AI_UNAVAILABLE, AI_TIMEOUT, AI_BUSY, AI_INVALID_OUTPUT (never an invented answer).' }),
    language: s.string({ enum: ['ar', 'en'], description: 'The language of the question.' }),
    text: s.string({ description: 'The explanation. Never the source of a figure: figures, tables and charts are only in `result`.' }),
    textSource: s.string({ enum: ['AI', 'TEMPLATE'], description: 'AI: phrased by the self-hosted model and checked (every number and name is in the result); TEMPLATE: a fixed sentence.' }),
    tool: toolSchema,
    result: s.nullableRef('IntelligenceResult'),
    errorCode: s.string({ nullable: true, description: 'The analytics error (for ACCESS_DENIED / INVALID_REQUEST) or the AI failure reason.' }),
    createdAt: s.dateTime(),
  },
  ['id', 'status', 'language', 'text', 'textSource', 'tool', 'result', 'errorCode', 'createdAt'],
);
const quotaSchema = s.object({ limit: s.integer({ minimum: 1 }), used: s.integer({ minimum: 0 }), remaining: s.integer({ minimum: 0 }) }, ['limit', 'used', 'remaining'], { description: 'Questions that called the model in the last 24 hours.' });
const turnSchema = s.object(
  {
    conversationId: s.uuid(),
    userMessage: s.object({ id: s.uuid(), text: s.string(), language: s.string({ enum: ['ar', 'en'] }), createdAt: s.dateTime() }, ['id', 'text', 'language', 'createdAt']),
    assistantMessage: ref('IntelligenceAssistantAnswer'),
    ai: s.object({ available: s.boolean(), model: s.string({ nullable: true }) }, ['available', 'model']),
    quota: quotaSchema,
  },
  ['conversationId', 'userMessage', 'assistantMessage', 'ai', 'quota'],
);
const messageSchema = s.object(
  {
    id: s.uuid(),
    role: s.string({ enum: ['USER', 'ASSISTANT'] }),
    text: s.string({ nullable: true, description: 'The question (USER); null for the assistant (only the executed request is stored).' }),
    language: s.string({ enum: ['ar', 'en'] }),
    status: s.string({ nullable: true, enum: [...ASSISTANT_STATUSES, null as unknown as string] }),
    tool: toolSchema,
    errorCode: s.string({ nullable: true }),
    resultAvailable: s.boolean({ description: 'The answer can be recomputed with `GET .../messages/{messageId}/result`.' }),
    createdAt: s.dateTime(),
  },
  ['id', 'role', 'text', 'language', 'status', 'tool', 'errorCode', 'resultAvailable', 'createdAt'],
);
const conversationDetailSchema = { ...s.object({ ...(conversationSchema.properties as Record<string, SchemaObject>), messages: s.array(messageSchema) }, ['id', 'title', 'messageCount', 'createdAt', 'lastMessageAt', 'messages']) };
const aiStatusSchema = s.object(
  {
    ai: s.object({ available: s.boolean(), reason: s.string({ nullable: true, enum: ['DISABLED', 'UNAVAILABLE', 'TIMEOUT', 'BUSY', 'MODEL_NOT_FOUND', 'INVALID_RESPONSE', null as unknown as string] }), model: s.string({ nullable: true }), phrasing: s.boolean() }, ['available', 'reason', 'model', 'phrasing']),
    analytics: s.object({ available: s.boolean({ description: 'The analytics endpoints never depend on the AI.' }) }, ['available']),
    quota: s.object({ limit: s.integer(), used: s.integer(), remaining: s.integer(), windowHours: s.integer() }, ['limit', 'used', 'remaining', 'windowHours']),
    retentionDays: s.integer({ minimum: 1 }),
  },
  ['ai', 'analytics', 'quota', 'retentionDays'],
);
const recomputedSchema = s.object({ messageId: s.uuid(), text: s.string(), textSource: s.string({ enum: ['TEMPLATE'] }), result: ref('IntelligenceResult') }, ['messageId', 'text', 'textSource', 'result']);
const CONVERSATION_FORBIDDEN: ErrorDoc = { status: 403, codes: ['INTELLIGENCE_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'PASSWORD_CHANGE_REQUIRED'], description: 'No Intelligence for the role, or no active entity the user still holds.' };
const CONVERSATION_NOT_FOUND: ErrorDoc = { status: 404, codes: ['INTELLIGENCE_CONVERSATION_NOT_FOUND'], description: 'Not a conversation of this user in this role and active entity (also after the retention period).' };
const conversationParam = { conversationId: { description: 'The conversation.', example: ID.conversation, schema: s.uuid() } };
const conversationAuthorization = analyticsAuthorization('The caller\'s own conversations in the ACTIVE role and entity; every analytics request inside them is authorized again with the current session.');

const op = (o: OperationDoc): OperationDoc => o;
const result = (description: string, example: unknown) => ({ status: 200 as const, description, data: ref('IntelligenceResult'), example });

/** OpenAPI contract of `/intelligence` (Module 43, QSMS Intelligence Phase 1). */
export const intelligenceApiDoc: ModuleApiDoc = {
  moduleId: '43',
  mountPath: '/intelligence',
  tag: {
    name: 'QSMS Intelligence',
    description:
      'Deterministic analytics of the caller\'s authorized data (Phase 1: no AI model). Every answer is the versioned contract 1.0: KPIs, charts, tables, insights and suggestions computed from stored records, with the methodology, coverage and limitations. No combined score, weight or threshold is ever invented: "best" needs a metric, alerts need rules configured by the organization.',
  },
  operations: [
    op({
      method: 'get', path: '/catalog', operationId: 'getIntelligenceCatalog', summary: 'What the active role can analyse',
      description: 'The entity types and the metrics of each (with how each is computed) for the session\'s ACTIVE role.',
      authorization: analyticsAuthorization('The session\'s active role and entity.'),
      success: { status: 200, description: 'The catalog.', data: ref('IntelligenceCatalog'), example: X.catalog },
      errors: [{ status: 403, codes: ['INTELLIGENCE_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'PASSWORD_CHANGE_REQUIRED'], description: 'No Intelligence for the role, or no active entity.' }],
    }),
    op({
      method: 'get', path: '/overview', operationId: 'getIntelligenceOverview', summary: 'Overview of the scope (KPIs, charts, breakdown)',
      description:
        'Current counts (active schools, groups, students, teachers), the students\' and teachers\' attendance rates, the number of evaluations and the average of each evaluation category, each compared with the derived comparison window (the same days of the previous month for monthly periods). Drill down with `schoolId` (Organization Manager), `groupId` or `studentId`. The breakdown table is per school (organization), per group (school or teacher) or per student (group).',
      authorization: analyticsAuthorization('The Module 37 reporting scope of the active role and entity; drill-down ids must be inside it.'),
      query: [
        ...periodParams(true),
        uuidQuery('schoolId', 'Drill down to one school of the active organization.', ID.school),
        uuidQuery('groupId', 'Drill down to one group of the scope.', ID.group),
        uuidQuery('studentId', 'Drill down to one student of the scope.', ID.student),
      ],
      success: result('The overview.', X.overview),
      errors: [PERIOD_ERRORS, FORBIDDEN],
    }),
    op({
      method: 'get', path: '/rankings', operationId: 'getIntelligenceRanking', summary: 'Ranking of one entity type by one metric',
      description:
        'Ranks schools, groups, students or teachers by ONE metric (`metric`). Without `metric` the answer is `CRITERION_REQUIRED` with one suggestion per available metric (no "best" is invented). Equal values share a rank; only entities with at least `minRecords` records are ranked (default 1). Teachers are ranked only by their own attendance. Standard pagination (`page`, `pageSize`: default 20, maximum 100).',
      authorization: analyticsAuthorization('The Module 37 reporting scope; the entity type must be one the role may analyse.'),
      query: [
        ...periodParams(true),
        entityTypeQuery(true, 'SCHOOL (Organization Manager), GROUP, STUDENT, or TEACHER (managers).'),
        metricQuery(false, 'The ranking criterion. Absent: CRITERION_REQUIRED.'),
        { name: 'order', in: 'query', required: false, description: 'desc (default, highest first) or asc (lowest first).', schema: { type: 'string', enum: ['asc', 'desc'] }, example: 'desc' },
        { name: 'minRecords', in: 'query', required: false, description: 'Only entities with at least this many records (default 1).', schema: { type: 'integer', minimum: 1, maximum: 100000 }, example: 1 },
        uuidQuery('schoolId', 'Narrow to one school of the scope.', ID.school),
        uuidQuery('groupId', 'Narrow to one group of the scope.', ID.group),
        { name: 'page', in: 'query', required: false, description: 'Page number (default 1).', schema: { type: 'integer', minimum: 1 }, example: 1 },
        { name: 'pageSize', in: 'query', required: false, description: 'Page size (default 20, maximum 100).', schema: { type: 'integer', minimum: 1 }, example: 10 },
      ],
      success: result('The ranking (or CRITERION_REQUIRED).', X.ranking),
      errors: [PERIOD_ERRORS, { status: 400, codes: ['INTELLIGENCE_METRIC_NOT_APPLICABLE'], description: 'The metric does not exist for the entity type (a teacher has only ATTENDANCE_RATE).' }, FORBIDDEN],
    }),
    op({
      method: 'get', path: '/comparisons', operationId: 'getIntelligenceComparison', summary: 'Compare 2-10 entities on every metric',
      description: 'Side by side values of every metric of the entity type for each id (each id is checked against the scope).',
      authorization: analyticsAuthorization('The Module 37 reporting scope; every id must be inside it.'),
      query: [
        ...periodParams(true),
        entityTypeQuery(true, 'The type of every id.'),
        { name: 'ids', in: 'query', required: true, description: '2 to 10 different ids, comma-separated.', schema: { type: 'string' }, example: `${ID.group},${ID.group2}` },
      ],
      success: result('The comparison.', X.comparison),
      errors: [PERIOD_ERRORS, { status: 400, codes: ['INTELLIGENCE_COMPARISON_IDS_INVALID'], description: 'Fewer than 2, more than 10, or repeated ids.' }, FORBIDDEN],
    }),
    op({
      method: 'get', path: '/trends', operationId: 'getIntelligenceTrend', summary: 'Monthly trend of one metric',
      description: 'One value per calendar month (oldest first; the current month is partial) for the whole scope, or for one entity (`entityType` + `entityId`).',
      authorization: analyticsAuthorization('The Module 37 reporting scope; the entity must be inside it.'),
      query: [
        metricQuery(true, 'The metric.'),
        { name: 'months', in: 'query', required: false, description: 'How many calendar months (1-12, default 6).', schema: { type: 'integer', minimum: 1, maximum: 12 }, example: 6 },
        entityTypeQuery(false, 'With `entityId`: the trend of one entity.'),
        uuidQuery('entityId', 'With `entityType`.', ID.student),
      ],
      success: result('The trend.', X.trend),
      errors: [
        { status: 400, codes: ['INTELLIGENCE_METRIC_NOT_APPLICABLE', 'INTELLIGENCE_TREND_SUBJECT_INVALID'], description: 'The metric does not exist for the entity type, or only one of `entityType` / `entityId` was sent.' },
        FORBIDDEN,
      ],
    }),
    op({
      method: 'get', path: '/insights', operationId: 'getIntelligenceInsights', summary: 'Proactive insights (observations and configured alerts)',
      description:
        'OBSERVATIONS: the largest actual changes between the comparison window and the period, per level (school, group, student; a Teacher: group and student), never classified as problems. ALERTS: only what matches an enabled alert rule configured by the organization (or the school when allowed), with its evidence. No rule: no alert. Computed on request (no cache, no AI).',
      authorization: analyticsAuthorization('The Module 37 reporting scope of the active role and entity.'),
      query: [...periodParams(false), { name: 'observationsPerDirection', in: 'query', required: false, description: 'How many of the largest rises and falls per level and unit (1-10, default 3): a display cap, not a threshold.', schema: { type: 'integer', minimum: 1, maximum: 10 }, example: 3 }],
      success: result('The insights.', X.insights),
      errors: [PERIOD_ERRORS, { status: 403, codes: ['INTELLIGENCE_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'PASSWORD_CHANGE_REQUIRED'], description: 'No Intelligence for the role, or no active entity.' }],
    }),
    op({
      method: 'get', path: '/alert-settings', operationId: 'getIntelligenceAlertSettings', summary: 'Alert rule catalog and settings',
      description: 'The rule catalog (parameter types and ranges, no values), the organization defaults, whether schools may customise, and the school overrides with the rules in effect (an Organization Manager: every school with overrides; a School Manager: their school).',
      authorization: settingsAuthorization(['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER'], 'The ACTIVE organization (Organization Manager) or school (School Manager).', 'The active role must be ORGANIZATION_MANAGER or SCHOOL_MANAGER with an active entity the user still holds (Module 37 scope); otherwise 403 INTELLIGENCE_SETTINGS_NOT_ALLOWED / REPORT_NOT_ALLOWED.'),
      success: { status: 200, description: 'The settings.', data: ref('IntelligenceAlertSettings'), example: X.settings },
      errors: [{ status: 403, codes: ['INTELLIGENCE_SETTINGS_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'PASSWORD_CHANGE_REQUIRED'], description: 'Not a manager, or no active entity.' }],
    }),
    op({
      method: 'put', path: '/alert-settings/organization', operationId: 'setIntelligenceOrganizationAlertSettings', summary: 'Set the organization alert defaults',
      description: 'Organization Manager only: whether School Managers may customise, and the organization DEFAULT rules (the list replaces the previous defaults; an empty list removes them). Audited.',
      authorization: settingsAuthorization(['ORGANIZATION_MANAGER'], 'The ACTIVE organization.', 'The active role must be ORGANIZATION_MANAGER with an active organization the user still administers; otherwise 403.'),
      request: {
        description: 'The policy and the full list of default rules.',
        schema: s.object({ allowSchoolOverride: s.boolean(), rules: s.array(ruleInput) }, ['allowSchoolOverride', 'rules']),
        examples: { rules: { summary: 'A decline rule for every level', value: X.organizationRequest } },
      },
      success: { status: 200, description: 'The settings after the change.', data: ref('IntelligenceAlertSettings'), example: X.settings },
      errors: [
        { status: 400, codes: ['INTELLIGENCE_ALERT_RULE_INVALID'], description: 'Unknown or repeated rule, or a missing, extra or out-of-range parameter (`details.code`, `details.field`).' },
        { status: 403, codes: ['INTELLIGENCE_SETTINGS_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'PASSWORD_CHANGE_REQUIRED'], description: 'Not the Organization Manager, or no active organization.' },
      ],
    }),
    op({
      method: 'put', path: '/alert-settings/schools/:schoolId', operationId: 'setIntelligenceSchoolAlertSettings', summary: 'Set the alert overrides of one school',
      description: 'The overrides of one school (the list replaces the previous overrides; an empty list = inherit every organization default). The Organization Manager may set any school of the organization; the School Manager only their school, and only while the organization allows it. Audited.',
      authorization: settingsAuthorization(['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER'], 'A school of the ACTIVE organization (Organization Manager) or the ACTIVE school (School Manager).', 'Checked from the verified session: the school must belong to the active organization, or be the active school; a School Manager also needs the organization\'s permission (422 INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED).'),
      pathParams: { schoolId: { description: 'The school.', example: ID.school, schema: s.uuid() } },
      request: {
        description: 'The full list of overrides of the school.',
        schema: s.object({ rules: s.array(ruleInput) }, ['rules']),
        examples: { override: { summary: 'A stricter decline rule for this school', value: X.schoolRequest } },
      },
      success: { status: 200, description: 'The settings after the change.', data: ref('IntelligenceAlertSettings'), example: X.settings },
      errors: [
        { status: 400, codes: ['INTELLIGENCE_ALERT_RULE_INVALID'], description: 'Unknown or repeated rule, or a missing, extra or out-of-range parameter.' },
        { status: 403, codes: ['INTELLIGENCE_SETTINGS_NOT_ALLOWED', 'REPORT_NOT_ALLOWED', 'REPORT_SCOPE_FORBIDDEN', 'PASSWORD_CHANGE_REQUIRED'], description: 'Not a manager, no active entity, or the school is outside it.' },
        { status: 422, codes: ['INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED'], description: 'The organization does not allow School Managers to customise.' },
      ],
    }),
    op({
      method: 'get', path: '/ai/status', operationId: 'getIntelligenceAiStatus', summary: 'AI assistant availability and quota',
      description: 'Whether the self-hosted AI answers (checked at most every 30 seconds), the model name, the caller\'s questions left in the last 24 hours, and the retention. The analytics never depend on it.',
      authorization: conversationAuthorization,
      success: { status: 200, description: 'The status.', data: ref('IntelligenceAiStatus'), example: X.aiStatus },
      errors: [CONVERSATION_FORBIDDEN],
    }),
    op({
      method: 'post', path: '/conversations', operationId: 'createIntelligenceConversation', summary: 'Start a conversation',
      description: 'A new conversation of the caller in the ACTIVE role and entity (another role or entity of the same user never sees it).',
      authorization: conversationAuthorization,
      request: { description: 'An optional title.', schema: s.object({ title: s.string({ maxLength: 120, nullable: true }) }, []), examples: { titled: { summary: 'With a title', value: { title: 'أداء الحلقات' } } } },
      success: { status: 201, description: 'The conversation.', data: ref('IntelligenceConversation'), example: X.conversation },
      errors: [CONVERSATION_FORBIDDEN],
    }),
    op({
      method: 'get', path: '/conversations', operationId: 'listIntelligenceConversations', summary: 'My conversations',
      description: 'The caller\'s conversations in the ACTIVE role and entity, newest activity first (standard pagination).',
      authorization: conversationAuthorization,
      query: [
        { name: 'page', in: 'query', required: false, description: 'Page number (default 1).', schema: { type: 'integer', minimum: 1 }, example: 1 },
        { name: 'pageSize', in: 'query', required: false, description: 'Page size (default 20, maximum 100).', schema: { type: 'integer', minimum: 1 }, example: 20 },
      ],
      success: { status: 200, description: 'A page of conversations.', paginated: true, data: ref('IntelligenceConversation'), example: X.conversation },
      errors: [CONVERSATION_FORBIDDEN],
    }),
    op({
      method: 'get', path: '/conversations/:conversationId', operationId: 'getIntelligenceConversation', summary: 'A conversation and its messages',
      description: 'The questions and, for each answer, its status and the request the backend executed (results are not stored; recompute one with `.../result`).',
      authorization: conversationAuthorization,
      pathParams: conversationParam,
      success: { status: 200, description: 'The conversation.', data: ref('IntelligenceConversationDetail'), example: X.conversationDetail },
      errors: [CONVERSATION_FORBIDDEN, CONVERSATION_NOT_FOUND],
    }),
    op({
      method: 'delete', path: '/conversations/:conversationId', operationId: 'deleteIntelligenceConversation', summary: 'Delete a conversation',
      description: 'Deletes the conversation and its messages.',
      authorization: conversationAuthorization,
      pathParams: conversationParam,
      success: { status: 204, description: 'Deleted.' },
      errors: [CONVERSATION_FORBIDDEN, CONVERSATION_NOT_FOUND],
    }),
    op({
      method: 'post', path: '/conversations/:conversationId/messages', operationId: 'askIntelligenceAssistant', summary: 'Ask the AI assistant',
      description:
        'The self-hosted model interprets the question (Arabic, Egyptian Arabic or English) into ONE allowlisted analytics request; the backend resolves its references among the conversation\'s entities and the caller\'s own schools, runs it through the analytics services with the CURRENT session (authorized again), and returns the engine\'s result. The explanation is the model\'s checked phrasing (`textSource` AI) or a fixed template. AI failures answer 200 with an explicit status and no invented content.',
      authorization: conversationAuthorization,
      pathParams: conversationParam,
      request: { description: 'The question (1-1000 characters).', schema: s.object({ text: s.string({ minLength: 1, maxLength: 1000 }) }, ['text']), examples: { arabic: { summary: 'Egyptian Arabic ranking question', value: { text: 'مين أفضل 10 طلاب في الحفظ؟' } } } },
      success: { status: 200, description: 'The question and the answer.', data: ref('IntelligenceConversationTurn'), example: X.turn },
      errors: [
        { status: 400, codes: ['INTELLIGENCE_MESSAGE_INVALID'], description: 'Empty or longer than 1000 characters.' },
        CONVERSATION_FORBIDDEN,
        CONVERSATION_NOT_FOUND,
        { status: 409, codes: ['INTELLIGENCE_AI_REQUEST_IN_PROGRESS'], description: 'The previous question of this user is still being answered.' },
        { status: 429, codes: ['INTELLIGENCE_AI_QUOTA_EXCEEDED'], description: 'The daily number of questions is reached (`details.limit`, Retry-After).' },
      ],
    }),
    op({
      method: 'get', path: '/conversations/:conversationId/messages/:messageId/result', operationId: 'getIntelligenceAnswerResult', summary: 'Recompute a stored answer',
      description: 'Runs the stored request of one ANSWERED message again with the CURRENT permissions and data (no AI call). A request no longer allowed is refused.',
      authorization: conversationAuthorization,
      pathParams: { ...conversationParam, messageId: { description: 'The assistant message.', example: ID.message, schema: s.uuid() } },
      success: { status: 200, description: 'The recomputed answer.', data: ref('IntelligenceRecomputedAnswer'), example: X.recomputed },
      errors: [PERIOD_ERRORS, FORBIDDEN, CONVERSATION_NOT_FOUND, { status: 404, codes: ['INTELLIGENCE_MESSAGE_NOT_FOUND'], description: 'No such answer, or nothing to recompute.' }],
    }),
  ],
  schemas: {
    IntelligenceResult: resultSchema,
    IntelligenceKpi: kpiSchema,
    IntelligenceChart: chartSchema,
    IntelligenceTable: tableSchema,
    IntelligenceInsight: insightSchema,
    IntelligenceSuggestion: suggestionSchema,
    IntelligenceCatalog: catalogSchema,
    IntelligenceAlertSettings: settingsSchema,
    IntelligenceAiStatus: aiStatusSchema,
    IntelligenceConversation: conversationSchema,
    IntelligenceConversationDetail: conversationDetailSchema,
    IntelligenceConversationTurn: turnSchema,
    IntelligenceAssistantAnswer: assistantSchema,
    IntelligenceRecomputedAnswer: recomputedSchema,
  },
};
