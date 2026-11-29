import { describe, expect, it } from 'vitest';
import { codeOf, createSchoolsHarness, gps } from '../../helpers/schools-harness';
import { SchoolPermissions } from '../../../src/modules/16-schools/public';

type Harness = Awaited<ReturnType<typeof createSchoolsHarness>>;
/** Units of the harness (country ZZ): P1 > D1 > V1 (village) ; P1 > D2 ; P2 > D3. */

async function setup() {
  const t = await createSchoolsHarness();
  const other = await t.newOrganization('Other Org');
  const otherAdmin = await t.newOrgAdmin(other.id);
  const school = async (name: string, unit: string, organizationId = t.org.id, actorId = t.admin.id) => {
    const created = await t.service.createSchool({ organizationId, name, administrativeUnitId: t.unitIdOf(unit), gps, actorId });
    await t.service.approveSchool(created.id, actorId);
    return t.service.getById(created.id);
  };
  const sD1 = await school('S-D1', 'D1');
  const sV1 = await school('S-V1', 'V1');
  const sD2 = await school('S-D2', 'D2');
  const sD3 = await school('S-D3', 'D3');
  const sOther = await school('S-Other', 'D1', other.id, otherAdmin.id);
  const person = await t.newUser();
  const a = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id });
  return { t, other, otherAdmin, person, a, sD1, sV1, sD2, sD3, sOther, school };
}
const names = (page: { items: readonly { name: string }[] }) => page.items.map((s) => s.name).sort();
const list = (t: Harness, actorId: string, actor?: { role: 'ORGANIZATION_MANAGER' | 'SCHOOL_MANAGER' | 'REGION_MANAGER' | null; activeEntityId: string | null }) =>
  t.service.listSchools({ actorId, ...(actor ? { actor } : {}), page: { page: 1, pageSize: 50 } });

describe('school list follows the ROLE and the ENTITY of the session', () => {
  it('a Region Manager lists ONLY the schools of the active assignment: the unit and its descendants, of its organization', async () => {
    const { t, person, a } = await setup();
    expect(names(await list(t, person.id, { role: 'REGION_MANAGER', activeEntityId: a.id }))).toEqual(['S-D1', 'S-V1']);
  });

  it('no entity, a foreign or revoked assignment, or a role that cannot list: nothing', async () => {
    const { t, person, a, otherAdmin } = await setup();
    expect((await list(t, person.id, { role: 'REGION_MANAGER', activeEntityId: null })).items).toEqual([]);
    expect((await list(t, otherAdmin.id, { role: 'REGION_MANAGER', activeEntityId: a.id })).items).toEqual([]); // someone else's assignment id
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: a.id, actorId: t.admin.id });
    expect((await list(t, person.id, { role: 'REGION_MANAGER', activeEntityId: a.id })).items).toEqual([]);
    expect((await list(t, person.id, { role: 'TEACHER' as never, activeEntityId: a.id })).items).toEqual([]);
  });

  it('an Organization Manager of two organizations sees only the SELECTED one; with no selection, nothing', async () => {
    const { t, other } = await setup();
    await t.organizations.assignOrganizationAdmin({ organizationId: other.id, userId: t.admin.id, assignedBy: null });
    expect(names(await list(t, t.admin.id, { role: 'ORGANIZATION_MANAGER', activeEntityId: t.org.id }))).toEqual(['S-D1', 'S-D2', 'S-D3', 'S-V1']);
    expect(names(await list(t, t.admin.id, { role: 'ORGANIZATION_MANAGER', activeEntityId: other.id }))).toEqual(['S-Other']);
    expect((await list(t, t.admin.id, { role: 'ORGANIZATION_MANAGER', activeEntityId: null })).items).toEqual([]);
    expect((await list(t, t.admin.id, { role: 'ORGANIZATION_MANAGER', activeEntityId: '00000000-0000-4000-8000-000000000000' })).items).toEqual([]); // not an organization they manage
  });

  it('a School Manager of two schools sees only the SELECTED school', async () => {
    const { t, sD1, sD2 } = await setup();
    const manager = await t.newUser('SCHOOL_MANAGER');
    await t.service.assignSchoolManager({ schoolId: sD1.id, userId: manager.id, actorId: t.admin.id });
    await t.service.assignSchoolManager({ schoolId: sD2.id, userId: manager.id, actorId: t.admin.id });
    expect(names(await list(t, manager.id, { role: 'SCHOOL_MANAGER', activeEntityId: sD2.id }))).toEqual(['S-D2']);
    expect((await list(t, manager.id, { role: 'SCHOOL_MANAGER', activeEntityId: null })).items).toEqual([]);
    const sD3 = (await t.service.listSchools({ actorId: t.admin.id, page: { page: 1, pageSize: 50 } })).items.find((s) => s.name === 'S-D3')!;
    expect((await list(t, manager.id, { role: 'SCHOOL_MANAGER', activeEntityId: sD3.id })).items).toEqual([]); // a school they do not manage
  });
});

describe('a Region Manager creates and moves schools only inside the ACTIVE assignment', () => {
  const actorOf = (a: { id: string }) => ({ role: 'REGION_MANAGER' as const, activeEntityId: a.id });

  it('creates a school in the assigned unit and in a descendant of it', async () => {
    const { t, person, a } = await setup();
    for (const unit of ['D1', 'V1']) {
      const created = await t.service.createSchool({ organizationId: t.org.id, name: `Created ${unit}`, administrativeUnitId: t.unitIdOf(unit), gps, actorId: person.id, actor: actorOf(a) });
      expect(created).toMatchObject({ status: 'PENDING', organizationId: t.org.id });
    }
  });

  it('refuses a unit outside the area (sibling, other branch, the parent), another organization, and a missing or foreign assignment', async () => {
    const { t, person, a, other } = await setup();
    const create = (over: Record<string, unknown>, actor: { role: 'REGION_MANAGER'; activeEntityId: string | null } = actorOf(a)) =>
      t.service.createSchool({ organizationId: t.org.id, name: 'X', administrativeUnitId: t.unitIdOf('D1'), gps, actorId: person.id, actor, ...over } as never);
    for (const unit of ['D2', 'D3', 'P1']) expect(await codeOf(create({ administrativeUnitId: t.unitIdOf(unit) })), unit).toBe('SCHOOL_OUTSIDE_REGION_SCOPE');
    expect(await codeOf(create({ organizationId: other.id }))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE'); // the assignment belongs to Al-Noor only
    expect(await codeOf(create({}, { role: 'REGION_MANAGER', activeEntityId: null }))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE');
    expect(await codeOf(create({}, { role: 'REGION_MANAGER', activeEntityId: '00000000-0000-4000-8000-000000000000' }))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE');
    expect(await codeOf(create({ administrativeUnitId: undefined }))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE'); // no unit: cannot be proven inside the area
  });

  it('moves a school only from inside the area to inside the area; moving OUT, moving in from outside and moving another organization\'s school are refused', async () => {
    const { t, person, a, sD1, sD2, sOther } = await setup();
    const move = (schoolId: string, unit: string) => t.service.setAdministrativeUnit({ schoolId, administrativeUnitId: t.unitIdOf(unit), actorId: person.id, actor: actorOf(a) });
    expect((await move(sD1.id, 'V1')).administrativeUnitId).toBe(t.unitIdOf('V1')); // inside -> inside
    expect(await codeOf(move(sD1.id, 'D2'))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE'); // inside -> outside
    expect(await codeOf(move(sD2.id, 'D1'))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE'); // outside -> inside
    expect(await codeOf(move(sOther.id, 'V1'))).toBe('SCHOOL_OUTSIDE_REGION_SCOPE'); // another organization's school
    expect((await t.service.getById(sD1.id)).administrativeUnitId).toBe(t.unitIdOf('V1')); // unchanged by the refused moves
  });

  it('through the Authorization Engine the move is only reachable for schools in scope, and the Organization Manager keeps their own path', async () => {
    const { t, person, a, sD1, sD2 } = await setup();
    const can = async (schoolId: string) => (await t.engine.authorize({ userId: person.id, permission: SchoolPermissions.SET_ADMINISTRATIVE_UNIT, activeRole: 'REGION_MANAGER', activeEntityId: a.id, target: { type: 'SCHOOL', id: schoolId } })).allowed;
    expect(await can(sD1.id)).toBe(true);
    expect(await can(sD2.id)).toBe(false);
    expect((await t.service.setAdministrativeUnit({ schoolId: sD2.id, administrativeUnitId: t.unitIdOf('D3'), actorId: t.admin.id })).administrativeUnitId).toBe(t.unitIdOf('D3'));
  });
});

describe('the Authorization Engine makes the active entity part of the decision', () => {
  const authorize = (t: Harness, userId: string, schoolId: string, activeEntityId: string | null | undefined, role: string, permission: string = SchoolPermissions.READ) =>
    t.engine.authorize({ userId, permission, activeRole: role as never, target: { type: 'SCHOOL', id: schoolId }, ...(activeEntityId !== undefined ? { activeEntityId } : {}) });

  it('an entity-bound role without a selected entity is denied with ENTITY_NOT_SELECTED; a caller without a session (undefined) is unaffected', async () => {
    const { t, sD1 } = await setup();
    expect(await authorize(t, t.admin.id, sD1.id, null, 'ORGANIZATION_MANAGER')).toMatchObject({ allowed: false, reason: 'ENTITY_NOT_SELECTED' });
    expect((await authorize(t, t.admin.id, sD1.id, undefined, 'ORGANIZATION_MANAGER')).allowed).toBe(true);
  });

  it('an Organization Manager acts only in the selected organization: its schools yes, the other organization they also manage no', async () => {
    const { t, other, sD1, sOther } = await setup();
    await t.organizations.assignOrganizationAdmin({ organizationId: other.id, userId: t.admin.id, assignedBy: null });
    expect((await authorize(t, t.admin.id, sD1.id, t.org.id, 'ORGANIZATION_MANAGER')).allowed).toBe(true);
    expect((await authorize(t, t.admin.id, sOther.id, t.org.id, 'ORGANIZATION_MANAGER')).allowed).toBe(false);
    expect((await authorize(t, t.admin.id, sOther.id, other.id, 'ORGANIZATION_MANAGER')).allowed).toBe(true);
    expect((await authorize(t, t.admin.id, sD1.id, other.id, 'ORGANIZATION_MANAGER')).allowed).toBe(false);
  });

  it('a School Manager of two schools acts only in the selected school', async () => {
    const { t, sD1, sD2 } = await setup();
    const manager = await t.newUser('SCHOOL_MANAGER');
    await t.service.assignSchoolManager({ schoolId: sD1.id, userId: manager.id, actorId: t.admin.id });
    await t.service.assignSchoolManager({ schoolId: sD2.id, userId: manager.id, actorId: t.admin.id });
    expect((await authorize(t, manager.id, sD1.id, sD1.id, 'SCHOOL_MANAGER')).allowed).toBe(true);
    expect((await authorize(t, manager.id, sD2.id, sD1.id, 'SCHOOL_MANAGER')).allowed).toBe(false);
    expect((await authorize(t, manager.id, sD2.id, null, 'SCHOOL_MANAGER')).allowed).toBe(false);
    await t.service.revokeSchoolManager({ schoolId: sD1.id, actorId: t.admin.id });
    expect((await authorize(t, manager.id, sD1.id, sD1.id, 'SCHOOL_MANAGER')).allowed).toBe(false); // a stale selection of a revoked school grants nothing
  });
});
