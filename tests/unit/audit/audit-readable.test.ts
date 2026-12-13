import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTIONS, AUDIT_ACTION_LABELS, AUDIT_EVENT_DESCRIPTIONS, AUDIT_FIELD_LABELS, AUDIT_MODULE_LABELS, AUDITED_EVENTS, AuditQueryService, AuditRecorder, InMemoryAuditRepository,
  auditValueLabel, buildAuditRecord,
} from '../../../src/modules/35-history-audit/public';
import { createAuditNameDirectory } from '../../../src/config/audit-names';

/** 0.84.0 (owner decision of 2026-12-13): names next to ids in before / after, and everything readable in Arabic or English (the request's language). */
const SRC = path.resolve(__dirname, '../../../src/modules');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
const arabic = /[؀-ۿ]/;

describe('0.84.0: bilingual catalogs are complete', () => {
  it('every action, every catalog module and every audited event has an Arabic and an English text', () => {
    for (const action of AUDIT_ACTIONS) expect(arabic.test(AUDIT_ACTION_LABELS[action]!.ar), action).toBe(true);
    for (const [eventType, entry] of Object.entries(AUDITED_EVENTS)) {
      expect(AUDIT_MODULE_LABELS[entry.module], entry.module).toBeDefined();
      const sentence = AUDIT_EVENT_DESCRIPTIONS[eventType];
      expect(sentence, eventType).toBeDefined();
      expect(arabic.test(sentence!.ar), eventType).toBe(true);
      expect(arabic.test(sentence!.en), eventType).toBe(false);
    }
  });

  it('EVERY key of every domain-event payload type has both labels (read from the sources, so a new key without labels fails here)', () => {
    const keys = new Set<string>();
    for (const file of walk(SRC).filter((f) => f.includes(`${path.sep}domain${path.sep}events${path.sep}`))) {
      const text = readFileSync(file, 'utf8');
      for (const block of text.matchAll(/interface (\w*Payload\w*)[^{]*\{([\s\S]*?)\n\}/g)) {
        for (const k of block[2]!.matchAll(/^\s*(?:readonly\s+)?(\w+)\??:/gm)) keys.add(k[1]!.replace(/^previous([A-Z])/, (_, c: string) => c.toLowerCase()));
      }
    }
    for (const column of ['actorId', 'actorUserId']) keys.delete(column); // own column, never in before / after
    expect(keys.size).toBeGreaterThan(40);
    expect([...keys].filter((k) => !AUDIT_FIELD_LABELS[k])).toEqual([]);
    for (const [k, label] of Object.entries(AUDIT_FIELD_LABELS)) expect(arabic.test(label.ar), k).toBe(true);
  });

  it('translates fixed values per field only; free text and unknown codes stay as recorded', () => {
    expect(auditValueLabel('status', 'ACTIVE', 'ar')).toBe('نشط');
    expect(auditValueLabel('status', 'ABSENT', 'en')).toBe('Absent');
    expect(auditValueLabel('roleCode', 'SCHOOL_MANAGER', 'ar')).toBe('مدير مدرسة');
    expect(auditValueLabel('changedFields', 'NATIONAL_ID', 'en')).toBe('National ID');
    expect(auditValueLabel('reason', 'MOVED', 'ar')).toBe('نقل إلى حلقة أخرى');
    expect(auditValueLabel('reason', 'جاء متأخرًا', 'ar')).toBeNull();
    expect(auditValueLabel('month', 'ACTIVE', 'ar')).toBeNull(); // a code only means something in its own field
    expect(auditValueLabel('wholeSchool', true, 'ar')).toBe('نعم');
  });

  it('the recorder keeps the event type (for the sentence)', () => {
    const record = buildAuditRecord({ eventId: 'e', eventType: 'StudentStatusChanged', occurredAt: new Date(), aggregateType: 'Student', aggregateId: 's', payload: { status: 'ACTIVE' }, metadata: {} } as never, new Date());
    expect(record?.eventType).toBe('StudentStatusChanged');
  });
});

describe('0.84.0: AuditQueryService: names next to ids, labels and a sentence, in the request language', () => {
  const ORG = randomUUID();
  const SCHOOL = randomUUID();
  const STUDENT = randomUUID();
  const FROM = randomUUID();
  const TO = randomUUID();
  const MANAGER = randomUUID();
  const GONE = randomUUID();

  async function seeded() {
    const repository = new InMemoryAuditRepository();
    const recorder = new AuditRecorder({ repository, scopes: { organizationOfSchool: async () => ORG }, clock: { now: () => new Date('2026-12-13T10:00:00Z') } } as never);
    let n = 0;
    const event = (eventType: string, aggregateType: string, aggregateId: string, payload: Record<string, unknown>, actorUserId: string | null = MANAGER) =>
      recorder.record({ eventId: randomUUID(), eventType, occurredAt: new Date(`2026-12-13T09:0${n++}:00Z`), aggregateType, aggregateId, payload, metadata: { requestId: 'r', actorUserId } } as never);
    await event('GroupStudentUnassigned', 'GroupAssignment', randomUUID(), { groupId: FROM, schoolId: SCHOOL, studentId: STUDENT, reason: 'MOVED', toGroupId: TO, moveReason: 'طلب ولي الأمر' });
    await event('StudentStatusChanged', 'Student', STUDENT, { studentId: STUDENT, schoolId: SCHOOL, status: 'INACTIVE', previousStatus: 'ACTIVE' });
    await event('ExamResultsApproved', 'Exam', randomUUID(), { schoolId: SCHOOL, approvedResults: [{ studentId: STUDENT, total: 27 }], absentStudentIds: [GONE], maxTotal: 30 });
    await event('SchoolGpsCorrected', 'School', SCHOOL, { schoolId: SCHOOL }, null);
    const directory = createAuditNameDirectory({
      organizations: { findById: async (id) => (id === ORG ? { name: 'مؤسسة النور' } : undefined) },
      schools: { findById: async (id) => (id === SCHOOL ? { name: 'مدرسة النور' } : undefined) },
      students: { findById: async (id) => (id === STUDENT ? { fullName: 'أحمد محمد علي' } : undefined) },
      parents: { findById: async () => undefined },
      teachers: { findById: async () => undefined },
      groups: { listNamesByIds: async (ids) => new Map<string, string>(ids.flatMap((id): Array<[string, string]> => (id === FROM ? [[id, 'حلقة الفجر']] : id === TO ? [[id, 'حلقة العصر']] : []))) },
      identity: { findManyByIds: async (ids) => ids.filter((id) => id === MANAGER).map((id) => ({ id, fullName: 'سعيد خالد حسن' })) },
    });
    const query = new AuditQueryService({ repository, scopes: { organizationIdsOf: async () => [ORG], schoolIdsOf: async () => [SCHOOL] }, names: directory, actors: { findManyByIds: async (ids) => ids.filter((id) => id === MANAGER).map((id) => ({ id, fullName: 'سعيد خالد حسن' })) } });
    return query;
  }
  const page = { page: { page: 1, pageSize: 50 }, sort: [], filters: {} } as never;
  const list = async (language?: 'ar' | 'en') => (await (await seeded()).list({ userId: 'u', activeRole: 'SCHOOL_MANAGER', activeEntityId: SCHOOL, ...(language ? { language } : {}) }, page, {})).items;

  it('Arabic (default): every id of before / after shows the CURRENT name, fixed values are translated, and one sentence names who did what to whom', async () => {
    const items = await list();
    const moved = items.find((r) => r.eventType === 'GroupStudentUnassigned')!;
    expect(moved).toMatchObject({ language: 'ar', actionLabel: 'تغيير ارتباط', moduleLabel: 'الحلقات', entityTypeLabel: 'تسكين طالب في حلقة' });
    expect(moved.description).toBe('أخرج سعيد خالد حسن الطالب أحمد محمد علي من الحلقة حلقة الفجر (نقل إلى حلقة أخرى)');
    const shown = Object.fromEntries(moved.afterDetails!.map((d) => [d.field, [d.label, d.displayValue]]));
    expect(shown).toMatchObject({
      studentId: ['الطالب', 'أحمد محمد علي'], groupId: ['الحلقة', 'حلقة الفجر'], toGroupId: ['إلى حلقة', 'حلقة العصر'], schoolId: ['المدرسة', 'مدرسة النور'],
      reason: ['السبب', 'نقل إلى حلقة أخرى'], moveReason: ['سبب النقل', 'طلب ولي الأمر'],
    });
    expect(moved.afterDetails!.find((d) => d.field === 'studentId')!.value).toBe(STUDENT); // the id stays
    expect(moved.after).toMatchObject({ studentId: STUDENT, reason: 'MOVED' }); // raw snapshot unchanged

    const status = items.find((r) => r.eventType === 'StudentStatusChanged')!;
    expect(status.description).toBe('غيّر سعيد خالد حسن حالة الطالب أحمد محمد علي من «نشط» إلى «غير نشط»');
    expect(status.beforeDetails).toEqual([{ field: 'status', label: 'الحالة', value: 'ACTIVE', displayValue: 'نشط' }]);

    const approved = items.find((r) => r.eventType === 'ExamResultsApproved')!;
    const details = Object.fromEntries(approved.afterDetails!.map((d) => [d.field, d.displayValue]));
    expect(details.approvedResults).toBe('أحمد محمد علي: 27');
    expect(details.absentStudentIds).toBe(GONE); // a name that can no longer be read keeps the id

    expect(items.find((r) => r.eventType === 'SchoolGpsCorrected')!.description).toBe('صحّح النظام موقع المدرسة مدرسة النور');
  });

  it('English: the same records, every label and sentence in English (names stay as written)', async () => {
    const items = await list('en');
    const moved = items.find((r) => r.eventType === 'GroupStudentUnassigned')!;
    expect(moved).toMatchObject({ language: 'en', actionLabel: 'Relationship change', moduleLabel: 'Groups', entityTypeLabel: 'Group assignment' });
    expect(moved.description).toBe('سعيد خالد حسن removed the student أحمد محمد علي from the group حلقة الفجر (Moved to another group)');
    expect(moved.afterDetails!.find((d) => d.field === 'toGroupId')).toMatchObject({ label: 'To group', displayValue: 'حلقة العصر' });
    const status = items.find((r) => r.eventType === 'StudentStatusChanged')!;
    expect(status.description).toBe('سعيد خالد حسن changed the status of the student أحمد محمد علي from "Active" to "Inactive"');
  });

  it('a record written before 0.84.0 (no event type) gets a generic sentence; nothing fails without a name directory', async () => {
    const repository = new InMemoryAuditRepository();
    await repository.insert({
      id: randomUUID(), eventId: randomUUID(), actorUserId: null, action: 'UPDATE', module: 'students', entityType: 'Student', entityId: STUDENT,
      before: null, after: { studentId: STUDENT, changedFields: ['FULL_NAME', 'GENDER'] }, ipAddress: null, userAgent: null, requestId: null, organizationId: ORG, schoolId: SCHOOL,
      occurredAt: new Date('2026-11-01T00:00:00Z'), recordedAt: new Date('2026-11-01T00:00:00Z'),
    });
    const query = new AuditQueryService({ repository, scopes: { organizationIdsOf: async () => [ORG], schoolIdsOf: async () => [SCHOOL] } });
    const [old] = (await query.list({ userId: 'u', activeRole: 'MAIN_ADMIN', language: 'ar' }, page, {})).items;
    expect(old).toMatchObject({ eventType: null, description: 'النظام: تعديل — طالب' });
    expect(old!.afterDetails!.find((d) => d.field === 'changedFields')!.displayValue).toBe('الاسم، النوع');
  });
});

describe('0.84.0: the name directory also names countries', () => {
  it('a countryId is named through Module 14 when wired, and is simply left out when not', async () => {
    const base = {
      organizations: { findById: async () => undefined }, schools: { findById: async () => undefined }, students: { findById: async () => undefined },
      parents: { findById: async () => undefined }, teachers: { findById: async () => undefined }, groups: { listNamesByIds: async () => new Map<string, string>() },
      identity: { findManyByIds: async () => [] },
    };
    const request = { organizationIds: [], schoolIds: [], entities: [{ type: 'Country', id: 'eg' }] };
    const named = await createAuditNameDirectory({ ...base, countries: { getCountry: async (id) => (id === 'eg' ? { name: 'مصر' } : undefined) } }).namesOf(request);
    expect(named.entities.get('Country:eg')).toBe('مصر');
    expect((await createAuditNameDirectory(base).namesOf(request)).entities.size).toBe(0);
  });
});
