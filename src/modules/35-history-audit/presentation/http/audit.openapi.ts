import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type SchemaObject } from '../../../04-validation-api/public';
import { AuditPermissions } from '../../application/services/audit-authorization';
import { AUDIT_ACTIONS } from '../../domain/value-objects/audit-action';
import { AUDIT_LIST_SPEC } from './audit-routes';

const AUDIT_ID = '4e8a2c71-5b36-4d90-8f17-3a9c6d0e2b58';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const ORG_ID = '7c1d5e93-2b8a-4f60-a1d4-9e3b6c0f8a21';
const SUBSCRIPTION_ID = '5d1c8e07-3a92-4b64-9f10-7e2a6c4b8d13';
const STUDENT_ID = '2b7e4f19-6c03-4a85-9d21-8f4a0c6e1b37';

const authorization = (permissionId: string): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['MAIN_ADMIN', 'ORGANIZATION_MANAGER', 'SCHOOL_MANAGER'],
  scope: 'The Main Admin sees every record; an Organization Manager the records of the organizations they administer; a School Manager the records of the schools they manage (by the session\'s active role).',
  enforcement:
    'Enforced by the Authorization Engine (deny by default) for the role, and by the audit query itself for the scope: every read is restricted server-side to the records the caller may see, from the caller\'s own organization/school links. A record without an organization or school (identity, roles) is visible to the Main Admin only. TEACHER, STUDENT, PARENT, SUBSCRIPTION_COLLECTOR and the geographic managers have no audit permission.',
  permissionId,
  decision: 'APPROVED',
  reference: 'Master Specification §64; docs/AUDIT.md',
});

const NOT_ALLOWED: ErrorDoc = { status: 403, codes: ['ACCESS_DENIED', 'PASSWORD_CHANGE_REQUIRED'], description: 'The caller\'s active role has no audit permission (no reason is given), or the account must still change its initial password.' };

const free = (description: string): SchemaObject => ({ type: 'object', nullable: true, additionalProperties: true, description });

/** 0.84.0: one readable key of `before` / `after`. */
const fieldDetailSchema = s.object(
  {
    field: s.string({ description: 'The stable key, exactly as in `before` / `after`.', example: 'studentId' }),
    label: s.string({ description: 'The key\'s label in the response language (the key itself for a key this version does not know).', example: 'الطالب' }),
    value: {
      description: 'The recorded value, unchanged (any JSON value: text, number, yes/no, list or object; null when nothing was recorded).',
      anyOf: [{ type: 'string', nullable: true }, { type: 'number' }, { type: 'boolean' }, { type: 'array', items: {} }, { type: 'object', additionalProperties: true }],
    } as SchemaObject,
    displayValue: s.string({
      nullable: true,
      description: 'The value to show, in the response language. For an id: the CURRENT name of the student, parent, teacher, group, school, organization, user account or country it points to (the id itself when the name can no longer be read). For a fixed value (status, role, day, changed field, reason code, yes/no): its label. A list is joined. null only when the value is null.',
      example: 'أحمد محمد علي',
    }),
  },
  ['field', 'label', 'value', 'displayValue'],
);
const details = (which: string): SchemaObject => ({ ...s.array(fieldDetailSchema, { description: `0.84.0: every key of \`${which}\`, readable (same order); null when \`${which}\` is null.` }), nullable: true });

const auditRecordSchema = s.object(
  {
    id: s.uuid(),
    eventType: s.string({ nullable: true, description: '0.84.0: the audited event (a stable machine value, for example `StudentStatusChanged`); null for a record written before 0.84.0.' }),
    actorUserId: s.uuid({ nullable: true, description: 'The authenticated caller who caused the action; null for a system-originated event.' }),
    actorName: s.string({ nullable: true, description: 'The actor\'s CURRENT name (0.72.0); null for a system event, an account without a name, or an account that no longer exists. Never invented.' }),
    action: s.string({ enum: AUDIT_ACTIONS, description: 'The kind of change.' }),
    module: s.string({ description: 'The area of the system, for example `subscriptions`, `schools`, `students`.' }),
    entityType: s.string({ description: 'The kind of record that changed (the event\'s aggregate), a STABLE machine value (never translated), for example `Subscription`. Labels: `entityTypeName`.' }),
    entityTypeName: {
      ...s.object({ ar: s.string({ description: 'Arabic label.', example: 'اشتراك' }), en: s.string({ description: 'English label.', example: 'Subscription' }) }, ['ar', 'en'], {
        description: '0.74.0: Arabic and English labels of `entityType` (every entity type of the system has both); null only for a type this version does not know. Both languages are always returned (not chosen by `Accept-Language`), so the client picks without hard-coded translations.',
      }),
      nullable: true,
    },
    entityId: s.string({ description: 'The id of the record that changed.' }),
    entityName: s.string({
      nullable: true,
      description: '0.74.0: the CURRENT name of the record that changed, for the types that have one: Organization, School, Student, Parent, Teacher, Group, User (account). null for the other types (assignments, links, records, sessions, payments...) and for an entity that no longer exists or cannot be read. Never the id. Only records the caller may already see are named, so no name outside the caller\'s scope appears.',
    }),
    before: free('What the event carried about the PREVIOUS state (for example `status` of a correction), or null. Only what the event carries: no other module was changed to supply more.'),
    after: free('What the event carried about the new state (identifiers, statuses, reasons), or null. Secrets and contact data are never copied.'),
    ipAddress: s.string({ nullable: true, description: 'Client address of the request, as seen by the server (trusted-proxy aware); null for a system-originated event.' }),
    userAgent: s.string({ nullable: true, description: 'The request\'s User-Agent (sanitized, at most 255 characters); null for a system-originated event.' }),
    organizationId: s.uuid({ nullable: true }),
    organizationName: s.string({ nullable: true, description: '0.74.0: the current name of `organizationId`; null when there is none or it cannot be read.' }),
    schoolId: s.uuid({ nullable: true }),
    schoolName: s.string({ nullable: true, description: '0.74.0: the current name of `schoolId`; null when there is none or it cannot be read.' }),
    timestamp: s.dateTime({ description: 'When the audited action happened.' }),
    language: s.string({ enum: ['ar', 'en'], description: '0.84.0: the language of the readable fields below, chosen by the request\'s `Accept-Language` (Arabic by default).' }),
    actionLabel: s.string({ description: '0.84.0: `action` in the response language.', example: 'تغيير حالة' }),
    moduleLabel: s.string({ description: '0.84.0: `module` in the response language.', example: 'الطلاب' }),
    entityTypeLabel: s.string({ nullable: true, description: '0.84.0: `entityType` in the response language; null only for a type this version does not know.' }),
    description: s.string({ description: '0.84.0: one readable sentence in the response language: who did what to whom, with names instead of ids (a name that can no longer be read shows as "(unknown)"). A record written before 0.84.0 gets a generic sentence (actor, action, entity).' }),
    beforeDetails: details('before'),
    afterDetails: details('after'),
  },
  [
    'id', 'eventType', 'actorUserId', 'actorName', 'action', 'module', 'entityType', 'entityTypeName', 'entityId', 'entityName', 'before', 'after', 'ipAddress', 'userAgent', 'organizationId',
    'organizationName', 'schoolId', 'schoolName', 'timestamp', 'language', 'actionLabel', 'moduleLabel', 'entityTypeLabel', 'description', 'beforeDetails', 'afterDetails',
  ],
);

const example = {
  id: AUDIT_ID,
  eventType: 'SubscriptionPaid',
  actorUserId: USER_ID,
  actorName: 'محمد أحمد علي',
  action: 'PAYMENT',
  module: 'subscriptions',
  entityType: 'Subscription',
  entityTypeName: { ar: 'اشتراك', en: 'Subscription' },
  entityId: SUBSCRIPTION_ID,
  entityName: null,
  before: null,
  after: { subscriptionId: SUBSCRIPTION_ID, studentId: STUDENT_ID, schoolId: SCHOOL_ID, month: '2026-11', status: 'PAID' },
  ipAddress: '203.0.113.7',
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
  organizationId: ORG_ID,
  organizationName: 'مؤسسة النور',
  schoolId: SCHOOL_ID,
  schoolName: 'مدرسة النور',
  timestamp: '2026-11-16T09:30:00.000Z',
  language: 'ar',
  actionLabel: 'دفع',
  moduleLabel: 'الاشتراكات',
  entityTypeLabel: 'اشتراك',
  description: 'سُجّل اشتراك الطالب أحمد محمود حسن لشهر 2026-11 مدفوعًا',
  beforeDetails: null,
  afterDetails: [
    { field: 'subscriptionId', label: 'الاشتراك', value: SUBSCRIPTION_ID, displayValue: SUBSCRIPTION_ID },
    { field: 'studentId', label: 'الطالب', value: STUDENT_ID, displayValue: 'أحمد محمود حسن' },
    { field: 'schoolId', label: 'المدرسة', value: SCHOOL_ID, displayValue: 'مدرسة النور' },
    { field: 'month', label: 'الشهر', value: '2026-11', displayValue: '2026-11' },
    { field: 'status', label: 'الحالة', value: 'PAID', displayValue: 'مدفوع' },
  ],
};

export const auditApiDoc: ModuleApiDoc = {
  moduleId: '35',
  mountPath: '/audit-logs',
  tag: {
    name: 'History & Audit',
    description:
      'The immutable audit trail (Master Specification §64): who did what, to which record, when, from where. Records are written only by the system from the domain events (nothing writes, changes or deletes them over HTTP) and kept indefinitely. READ-ONLY, scoped to what the caller manages.',
  },
  operations: [
    {
      method: 'get',
      path: '/',
      operationId: 'listAuditLogs',
      summary: 'List audit records',
      description:
        'A paginated list, newest first by default (`sort=timestamp` or `-timestamp`). Filters only narrow what the caller may already see: `filter[module]`, `filter[action]=PAYMENT,WAIVER`, `filter[entityType]`, `filter[entityId]`, `filter[actorUserId]`, `filter[organizationId]`, `filter[schoolId]`, `filter[from]` / `filter[to]` (inclusive calendar days, UTC). **Scope (0.72.0):** an ORGANIZATION_MANAGER sees only the records of the session\'s ACTIVE organization and a SCHOOL_MANAGER only those of the ACTIVE school (re-checked against the server\'s links on every request); with no active entity, or a filter naming another organization or school, the page is empty. MAIN_ADMIN sees everything. Records that carry no organization or school (identity, roles...) are MAIN_ADMIN only. A caller with no visible records gets an empty page. **Names (0.74.0):** every record also carries `actorName`, `entityName`, `organizationName`, `schoolName` (current names, null when missing; never an id) and `entityTypeName` `{ ar, en }`, resolved once per page and only for records the caller may see. **Readable, Arabic / English (0.84.0):** `actionLabel`, `moduleLabel`, `entityTypeLabel`, `description` (one sentence with names), `beforeDetails` / `afterDetails` (each key with its label and readable value: names next to ids, translated fixed values) in the language of the request\'s `Accept-Language` (`ar` default, `en`); the stable machine values (`action`, `module`, `entityType`, `before`, `after`) are unchanged.',
      authorization: authorization(AuditPermissions.LIST),
      query: listQueryParameters(AUDIT_LIST_SPEC),
      success: { status: 200, description: 'A page of audit records.', paginated: true, data: ref('AuditRecord'), example },
      errors: [NOT_ALLOWED],
    },
    {
      method: 'get',
      path: '/:id',
      operationId: 'getAuditLog',
      summary: 'Read one audit record',
      description: 'A record that does not exist and a record outside the caller\'s scope answer the same `404 AUDIT_RECORD_NOT_FOUND`, so ids cannot be probed.',
      authorization: authorization(AuditPermissions.READ),
      pathParams: { id: { description: 'The audit record id.', example: AUDIT_ID } },
      success: { status: 200, description: 'The audit record.', data: ref('AuditRecord'), example },
      errors: [NOT_ALLOWED, { status: 404, codes: ['AUDIT_RECORD_NOT_FOUND'], description: 'The record does not exist or is not visible to the caller.' }],
    },
  ],
  schemas: { AuditRecord: auditRecordSchema },
};
