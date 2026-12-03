import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AUDIT_ENTITY_TYPE_NAMES, AuditQueryService, AuditRecorder, InMemoryAuditRepository, auditEntityTypeName } from '../../../src/modules/35-history-audit/public';
import { createAuditNameDirectory } from '../../../src/config/audit-names';

const SRC = path.resolve(__dirname, '../../../src/modules');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });

describe('0.74.0: entity-type labels in Arabic and English', () => {
  it('EVERY aggregate type declared in the modules has both labels (read from the sources, so a new type without labels fails here)', () => {
    const declared = new Set<string>();
    for (const file of walk(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/_AGGREGATE_TYPE\s*=\s*'([A-Za-z]+)'/g)) declared.add(m[1]!);
      for (const m of text.matchAll(/aggregateType:\s*'([A-Za-z]+)'/g)) declared.add(m[1]!);
    }
    expect(declared.size).toBeGreaterThan(20);
    const missing = [...declared].filter((type) => auditEntityTypeName(type) === null);
    expect(missing).toEqual([]);
    for (const [type, name] of Object.entries(AUDIT_ENTITY_TYPE_NAMES)) {
      expect(name.ar.trim(), type).not.toBe('');
      expect(name.en.trim(), type).not.toBe('');
      expect(/[؀-ۿ]/.test(name.ar), `${type} ar`).toBe(true);
    }
  });

  it('an unknown or future type has no label (null), and never throws', () => {
    expect(auditEntityTypeName('SomethingNew')).toBeNull();
    expect(auditEntityTypeName('Unknown')).toBeNull();
    expect(auditEntityTypeName('constructor')).toBeNull(); // not an inherited property
    expect(auditEntityTypeName('Subscription')).toEqual({ ar: 'اشتراك', en: 'Subscription' });
  });
});

describe('0.74.0: the name directory (composition root)', () => {
  const deps = () => {
    const calls: string[] = [];
    return {
      calls,
      deps: {
        organizations: { findById: async (id: string) => (calls.push(`org:${id}`), id === 'o1' ? { name: 'مؤسسة النور' } : undefined) },
        schools: { findById: async (id: string) => (calls.push(`school:${id}`), id === 's1' ? { name: 'مدرسة النور' } : undefined) },
        students: { findById: async (id: string) => (calls.push(`student:${id}`), id === 'st1' ? { fullName: 'أحمد محمد علي' } : undefined) },
        parents: { findById: async (id: string) => { calls.push(`parent:${id}`); if (id === 'broken') throw new Error('gone'); return id === 'p1' ? { name: 'محمد علي حسن' } : undefined; } },
        teachers: { findById: async (id: string) => (calls.push(`teacher:${id}`), id === 't1' ? { name: 'محمود حسن علي' } : undefined) },
        groups: { listNamesByIds: async (ids: readonly string[]) => (calls.push(`groups:${ids.join(',')}`), new Map(ids.filter((i) => i === 'g1').map((i) => [i, 'حلقة الفجر']))) },
        identity: { findManyByIds: async (ids: readonly string[]) => (calls.push(`users:${ids.join(',')}`), ids.filter((i) => i === 'u1').map((id) => ({ id, fullName: 'سعيد خالد علي' }))) },
      },
    };
  };

  it('names every supported type, de-duplicates ids, batches users and groups, and leaves deleted / failing / nameless entities out (never an id)', async () => {
    const { deps: d, calls } = deps();
    const names = await createAuditNameDirectory(d).namesOf({
      organizationIds: ['o1', 'o1'],
      schoolIds: ['s1'],
      entities: [
        { type: 'Organization', id: 'o1' },
        { type: 'School', id: 's1' },
        { type: 'Student', id: 'st1' },
        { type: 'Student', id: 'st-deleted' },
        { type: 'Parent', id: 'p1' },
        { type: 'Parent', id: 'broken' },
        { type: 'Teacher', id: 't1' },
        { type: 'Group', id: 'g1' },
        { type: 'Group', id: 'g1' },
        { type: 'User', id: 'u1' },
        { type: 'Subscription', id: 'sub1' },
      ],
    });
    expect(names.organizations.get('o1')).toBe('مؤسسة النور');
    expect(names.schools.get('s1')).toBe('مدرسة النور');
    expect(Object.fromEntries(names.entities)).toEqual({
      'Organization:o1': 'مؤسسة النور',
      'School:s1': 'مدرسة النور',
      'Student:st1': 'أحمد محمد علي',
      'Parent:p1': 'محمد علي حسن',
      'Teacher:t1': 'محمود حسن علي',
      'Group:g1': 'حلقة الفجر',
      'User:u1': 'سعيد خالد علي',
    });
    expect(calls.filter((c) => c === 'org:o1')).toHaveLength(1); // asked once even though it appears three times
    expect(calls.filter((c) => c.startsWith('groups:'))).toEqual(['groups:g1']);
    expect(calls.filter((c) => c.startsWith('users:'))).toEqual(['users:u1']);
    expect(calls.some((c) => c.includes('sub1'))).toBe(false); // a type without a name is never looked up
  });
});

describe('0.74.0: AuditQueryService enrichment never reaches outside the caller\'s scope', () => {
  const ORG1 = randomUUID();
  const ORG2 = randomUUID();
  const S1 = randomUUID();
  const S2 = randomUUID();
  async function seeded() {
    const repository = new InMemoryAuditRepository();
    const recorder = new AuditRecorder({ repository, scopes: { organizationOfSchool: async (s: string) => (s === S1 ? ORG1 : ORG2) }, clock: { now: () => new Date('2026-11-16T10:00:00Z') } } as never);
    let n = 0;
    const event = (eventType: string, aggregateType: string, aggregateId: string, payload: Record<string, unknown>) =>
      recorder.record({ eventId: randomUUID(), eventType, occurredAt: new Date(`2026-11-16T09:0${n++}:00Z`), aggregateType, aggregateId, payload, metadata: { requestId: 'r', actorUserId: null, ipAddress: null, userAgent: null } } as never);
    await event('SchoolApproved', 'School', S1, { schoolId: S1 });
    await event('SchoolApproved', 'School', S2, { schoolId: S2 });
    await event('SubscriptionPaid', 'Subscription', randomUUID(), { schoolId: S1 });
    await event('SchoolGpsCorrected', 'FutureThing', randomUUID(), { schoolId: S1 }); // an audited event whose aggregate type this version does not label
    const asked: Array<{ organizationIds: readonly string[]; schoolIds: readonly string[]; entities: ReadonlyArray<{ type: string; id: string }> }> = [];
    const names = {
      namesOf: async (request: (typeof asked)[number]) => {
        asked.push(request);
        const all = new Map<string, string>([[ORG1, 'مؤسسة أ'], [ORG2, 'مؤسسة ب'], [S1, 'مدرسة أ'], [S2, 'مدرسة ب']]);
        const pick = (ids: readonly string[]) => new Map(ids.filter((id) => all.has(id)).map((id) => [id, all.get(id)!]));
        return { organizations: pick(request.organizationIds), schools: pick(request.schoolIds), entities: new Map(request.entities.filter((e) => e.type === 'School' && all.has(e.id)).map((e) => [`School:${e.id}`, all.get(e.id)!])) };
      },
    };
    const query = new AuditQueryService({ repository, scopes: { organizationIdsOf: async () => [ORG1, ORG2], schoolIdsOf: async () => [] }, names });
    return { query, asked };
  }
  const listQuery = { page: { page: 1, pageSize: 50 }, sort: [], filters: {} } as never;

  it('fills entityName, organizationName, schoolName and the bilingual entity type; a type without a name keeps entityName null', async () => {
    const { query } = await seeded();
    const items = (await query.list({ userId: 'm', activeRole: 'ORGANIZATION_MANAGER', activeEntityId: ORG1 }, listQuery, {})).items;
    const school = items.find((r) => r.entityType === 'School')!;
    expect(school).toMatchObject({ entityName: 'مدرسة أ', organizationName: 'مؤسسة أ', schoolName: 'مدرسة أ', entityTypeName: { ar: 'مدرسة', en: 'School' } });
    const subscription = items.find((r) => r.entityType === 'Subscription')!;
    expect(subscription).toMatchObject({ entityName: null, schoolName: 'مدرسة أ', entityTypeName: { ar: 'اشتراك', en: 'Subscription' } });
    const future = items.find((r) => r.entityType === 'FutureThing')!;
    expect(future).toMatchObject({ entityTypeName: null, entityName: null, schoolName: 'مدرسة أ' }); // returned safely
  });

  it('only the ids of records the caller may see are asked (organization A active: nothing of B is ever looked up)', async () => {
    const { query, asked } = await seeded();
    await query.list({ userId: 'm', activeRole: 'ORGANIZATION_MANAGER', activeEntityId: ORG1 }, listQuery, {});
    const everything = JSON.stringify(asked);
    expect(everything).not.toContain(ORG2);
    expect(everything).not.toContain(S2);
    expect(asked).toHaveLength(1); // one lookup per page
  });
});
