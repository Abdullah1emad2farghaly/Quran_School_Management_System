import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AUDIT_LOGS, AUTH, createAuditApi } from '../helpers/audit-api-harness';

/**
 * 0.72.0: `GET /audit-logs` for an Organization Manager is limited to the session's ACTIVE organization (real sessions WITH entities, the entity-bound engine, the real
 * Audit router and query service; who administers what is declared in the harness's scope directory AND linked for real, so the entity can be selected).
 */
async function setup() {
  const api = await createAuditApi();
  const { t, recorder, organizations } = api;
  const b = await t.otherOrg('مؤسسة الفرقان');
  const manager = await t.newOrgAdmin(t.org.id);
  await t.organizations.assignOrganizationAdmin({ organizationId: b.id, userId: manager.id, assignedBy: null });
  organizations.set(manager.id, [t.org.id, b.id]);
  const actor = await t.h.createUser({ role: 'SCHOOL_MANAGER', fullName: 'أحمد محمد علي' } as never);
  let n = 0;
  const record = async (organizationId: string, minute: number) =>
    recorder.record({
      eventId: `5f1d8a40-0000-4000-8000-0000000000${String(++n).padStart(2, '0')}`,
      eventType: 'SubscriptionPaid',
      occurredAt: new Date(`2026-11-16T09:${String(minute).padStart(2, '0')}:00Z`),
      aggregateType: 'Subscription',
      aggregateId: `sub-${n}`,
      payload: { organizationId, status: 'PAID' },
      metadata: { requestId: `r-${n}`, actorUserId: actor.id, ipAddress: '203.0.113.7', userAgent: 'UA/1' },
    });
  for (const minute of [1, 2, 3]) await record(t.org.id, minute);
  for (const minute of [4, 5]) await record(b.id, minute);
  const auth = await api.login(manager);
  const switchEntity = async (entityId: string) => expect((await request(api.app).post(`${AUTH}/switch-entity`).set(auth).send({ entityId })).status).toBe(200);
  return { ...api, b, manager, actor, auth, switchEntity };
}
type Row = { organizationId: string; actorUserId: string | null; actorName: string | null; timestamp: string };
const rows = (res: request.Response) => res.body.data as Row[];

describe('GET /audit-logs: the active organization only (0.72.0)', () => {
  it('no entity is refused; A shows only A; a filter naming B is empty; switching to B shows only B', async () => {
    const s = await setup();
    // two organizations, none selected: the entity-bound engine refuses before anything is read
    expect((await request(s.app).get(AUDIT_LOGS).set(s.auth)).status).toBe(403);

    await s.switchEntity(s.t.org.id);
    const a = await request(s.app).get(AUDIT_LOGS).set(s.auth);
    expect(a.status).toBe(200);
    expect(rows(a).map((r) => r.organizationId)).toEqual([s.t.org.id, s.t.org.id, s.t.org.id]);
    expect(a.body.meta.total).toBe(3);
    // omitting the filter never widens it; naming B (even though the account administers B) gives nothing
    expect(rows(await request(s.app).get(`${AUDIT_LOGS}?filter[organizationId]=${s.b.id}`).set(s.auth))).toEqual([]);
    expect(rows(await request(s.app).get(`${AUDIT_LOGS}?filter[organizationId]=${s.t.org.id}`).set(s.auth))).toHaveLength(3);

    await s.switchEntity(s.b.id);
    const b = await request(s.app).get(AUDIT_LOGS).set(s.auth);
    expect(rows(b).map((r) => r.organizationId)).toEqual([s.b.id, s.b.id]);
    expect(rows(await request(s.app).get(`${AUDIT_LOGS}?filter[organizationId]=${s.t.org.id}`).set(s.auth))).toEqual([]);
    // a record of A cannot be read by id while B is active (same 404 as an unknown id)
    const aId = (a.body.data as Array<{ id: string }>)[0]!.id;
    expect((await request(s.app).get(`${AUDIT_LOGS}/${aId}`).set(s.auth)).status).toBe(404);
  });

  it('pagination with a filter, both sort directions, and the actor\'s current name', async () => {
    const s = await setup();
    await s.switchEntity(s.t.org.id);
    const page1 = await request(s.app).get(`${AUDIT_LOGS}?filter[action]=PAYMENT&page=1&pageSize=2`).set(s.auth);
    const page2 = await request(s.app).get(`${AUDIT_LOGS}?filter[action]=PAYMENT&page=2&pageSize=2`).set(s.auth);
    expect([page1.body.meta.total, page2.body.meta.total]).toEqual([3, 3]);
    expect([rows(page1).length, rows(page2).length]).toEqual([2, 1]);
    const newest = rows(await request(s.app).get(`${AUDIT_LOGS}?sort=-timestamp`).set(s.auth)).map((r) => r.timestamp);
    const oldest = rows(await request(s.app).get(`${AUDIT_LOGS}?sort=timestamp`).set(s.auth)).map((r) => r.timestamp);
    expect(newest).toEqual([...oldest].reverse());
    expect(newest[0]! > newest[2]!).toBe(true);
    expect(rows(page1).every((r) => r.actorUserId === s.actor.id && r.actorName === 'أحمد محمد علي')).toBe(true);
  });

  it('0.74.0: human-readable names (actor, entity, organization, school) and bilingual entity type, only from the active organization; a deleted entity keeps its record', async () => {
    const api = await createAuditApi();
    const { t, recorder, organizations } = api;
    const b = await t.otherOrg('مؤسسة الفرقان');
    const schoolA = await t.newSchool('مدرسة النور');
    const schoolB = await t.newSchool('مدرسة الهدى', b.id);
    const manager = await t.newOrgAdmin(t.org.id);
    await t.organizations.assignOrganizationAdmin({ organizationId: b.id, userId: manager.id, assignedBy: null });
    organizations.set(manager.id, [t.org.id, b.id]);
    const actor = await t.h.createUser({ role: 'SCHOOL_MANAGER', fullName: 'أحمد محمد علي' } as never);
    let n = 0;
    const record = (aggregateType: string, aggregateId: string, schoolId: string) =>
      recorder.record({
        eventId: `6f1d8a40-0000-4000-8000-0000000000${String(++n).padStart(2, '0')}`,
        eventType: 'SchoolApproved',
        occurredAt: new Date(`2026-11-16T09:${String(n).padStart(2, '0')}:00Z`),
        aggregateType,
        aggregateId,
        payload: { schoolId },
        metadata: { requestId: `r-${n}`, actorUserId: actor.id, ipAddress: '203.0.113.7', userAgent: 'UA/1' },
      });
    await record('School', schoolA.id, schoolA.id);
    await record('School', schoolB.id, schoolB.id);
    await record('Student', '00000000-0000-4000-8000-00000000dead', schoolA.id); // a student that does not exist (deleted / never there)
    const auth = await api.login(manager);
    expect((await request(api.app).post(`${AUTH}/switch-entity`).set(auth).send({ entityId: t.org.id })).status).toBe(200);
    const res = await request(api.app).get(AUDIT_LOGS).set(auth);
    expect(res.status).toBe(200);
    const rows = res.body.data as Array<Record<string, unknown>>;
    const school = rows.find((r) => r.entityType === 'School')!;
    expect(school).toMatchObject({
      actorUserId: actor.id,
      actorName: 'أحمد محمد علي',
      entityId: schoolA.id,
      entityName: 'مدرسة النور',
      entityTypeName: { ar: 'مدرسة', en: 'School' },
      organizationId: t.org.id,
      organizationName: (await t.organizations.findById(t.org.id))!.name,
      schoolId: schoolA.id,
      schoolName: 'مدرسة النور',
    });
    const ghost = rows.find((r) => r.entityType === 'Student')!;
    expect(ghost).toMatchObject({ entityName: null, entityTypeName: { ar: 'طالب', en: 'Student' }, schoolName: 'مدرسة النور' });
    expect(JSON.stringify(res.body)).not.toContain('مدرسة الهدى'); // nothing of organization B, not even a name
    expect(JSON.stringify(res.body)).not.toContain('مؤسسة الفرقان');
    const one = await request(api.app).get(`${AUDIT_LOGS}/${school.id as string}`).set(auth);
    expect(one.body.data).toMatchObject({ entityName: 'مدرسة النور', schoolName: 'مدرسة النور', entityTypeName: { ar: 'مدرسة', en: 'School' } });
  });
});
