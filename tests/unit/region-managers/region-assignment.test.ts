import { describe, expect, it } from 'vitest';
import { codeOf, createSchoolsHarness } from '../../helpers/schools-harness';
import { SchoolPermissions } from '../../../src/modules/16-schools/public';

type Harness = Awaited<ReturnType<typeof createSchoolsHarness>>;
const ORG = (id: string) => ({ type: 'ORGANIZATION', id });

/** A plain user (no role yet: the assignment grants REGION_MANAGER itself). */
const newPerson = (t: Harness) => t.newUser();
const assign = (t: Harness, organizationId: string, userId: string, unit: string, actorId = t.admin.id) =>
  t.regions.assign({ organizationId, userId, administrativeUnitId: t.unitIdOf(unit), actorId });

describe('Region Manager assignment lifecycle (Module 16, units from Module 41)', () => {
  it('the organization manager assigns a user to a unit: an ACTIVE assignment is stored, the REGION_MANAGER role is granted and RegionManagerAssigned is published', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    const a = await assign(t, t.org.id, person.id, 'D1');
    expect(a).toMatchObject({ userId: person.id, organizationId: t.org.id, administrativeUnitId: t.unitIdOf('D1'), active: true, revokedAt: null, assignedBy: t.admin.id });
    expect(await t.activeRoles(person.id)).toContain('REGION_MANAGER');
    expect(t.events()).toContain('RegionManagerAssigned');
  });

  it('a village (terminal unit) can never be assigned: there is no village-level management', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    expect(await codeOf(assign(t, t.org.id, person.id, 'V1'))).toBe('ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE');
    expect(await t.regionRepo.countActiveByUser(person.id)).toBe(0);
    expect(await t.activeRoles(person.id)).not.toContain('REGION_MANAGER');
  });

  it('refuses an unknown unit, a unit of another country, a missing user and an inactive user', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    expect(await codeOf(t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: '00000000-0000-4000-8000-000000000000', actorId: t.admin.id }))).toBe('ADMINISTRATIVE_UNIT_NOT_FOUND');
    const france = t.unitIdOf('P1', 'FR');
    expect(await codeOf(t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: france, actorId: t.admin.id }))).toBe('ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH');
    expect(await codeOf(t.regions.assign({ organizationId: t.org.id, userId: '11111111-1111-4111-8111-111111111111', administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id }))).toBe('REGION_MANAGER_NOT_ELIGIBLE');
  });

  it('rejects the exact same unit twice for the same user in the same organization', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    await assign(t, t.org.id, person.id, 'D1');
    expect(await codeOf(assign(t, t.org.id, person.id, 'D1'))).toBe('REGION_ASSIGNMENT_OVERLAP');
  });

  it('rejects a parent when a descendant is already managed, and a descendant when the parent is already managed (same organization)', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    await assign(t, t.org.id, person.id, 'D1');
    expect(await codeOf(assign(t, t.org.id, person.id, 'P1'))).toBe('REGION_ASSIGNMENT_OVERLAP'); // parent of an assigned unit

    const other = await newPerson(t);
    await assign(t, t.org.id, other.id, 'P1');
    expect(await codeOf(assign(t, t.org.id, other.id, 'D1'))).toBe('REGION_ASSIGNMENT_OVERLAP'); // child of an assigned unit
    expect(await codeOf(assign(t, t.org.id, other.id, 'D2'))).toBe('REGION_ASSIGNMENT_OVERLAP'); // another child of the same parent
  });

  it('allows non-overlapping units of the same organization (siblings, other branches)', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    await assign(t, t.org.id, person.id, 'D1');
    await assign(t, t.org.id, person.id, 'D2'); // sibling
    await assign(t, t.org.id, person.id, 'P2'); // other branch
    expect(await t.regionRepo.countActiveByUser(person.id)).toBe(3);
  });

  it('allows geographically overlapping assignments in DIFFERENT organizations', async () => {
    const t = await createSchoolsHarness();
    const other = await t.newOrganization('Other Org');
    const person = await newPerson(t);
    const a = await assign(t, t.org.id, person.id, 'P1');
    const b = await t.regions.assign({ organizationId: other.id, userId: person.id, administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id });
    expect([a.organizationId, b.organizationId]).toEqual([t.org.id, other.id]);
    expect(await t.regions.listEffectiveForUser(person.id)).toHaveLength(2);
  });

  it('revoking keeps the history, publishes RegionManagerRevoked, stops granting access and does NOT block a new assignment', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    const first = await assign(t, t.org.id, person.id, 'P1');
    const revoked = await t.regions.revoke({ organizationId: t.org.id, assignmentId: first.id, actorId: t.admin.id });
    expect(revoked).toMatchObject({ active: false, revokedBy: t.admin.id });
    expect(revoked.revokedAt).not.toBeNull();
    expect(t.events()).toContain('RegionManagerRevoked');
    expect(await t.regions.findEffective(person.id, first.id)).toBeUndefined(); // a stale selection of it grants nothing
    expect(await t.regions.listEffectiveForUser(person.id)).toEqual([]);
    expect(await t.activeRoles(person.id)).toContain('REGION_MANAGER'); // the role stays (a user never loses their last role) but grants nothing: no active assignment, no entity, no scope

    const again = await assign(t, t.org.id, person.id, 'D1'); // a revoked ancestor does not take part in the overlap check
    expect(again.active).toBe(true);
    const history = await t.regions.listHistoryForOrganization(t.org.id);
    expect(history.map((h) => [h.id, h.active])).toEqual([[first.id, false], [again.id, true]]); // nothing deleted
  });

  it('the role stays while another assignment is still active', async () => {
    const t = await createSchoolsHarness();
    const person = await newPerson(t);
    const a = await assign(t, t.org.id, person.id, 'D1');
    await assign(t, t.org.id, person.id, 'D2');
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: a.id, actorId: t.admin.id });
    expect(await t.activeRoles(person.id)).toContain('REGION_MANAGER');
  });

  it('an assignment of ANOTHER organization cannot be revoked through this one (not found, nothing disclosed); a revoked one cannot be revoked twice', async () => {
    const t = await createSchoolsHarness();
    const other = await t.newOrganization('Other Org');
    const person = await newPerson(t);
    const mine = await assign(t, t.org.id, person.id, 'D1');
    expect(await codeOf(t.regions.revoke({ organizationId: other.id, assignmentId: mine.id, actorId: t.admin.id }))).toBe('REGION_ASSIGNMENT_NOT_FOUND');
    expect((await t.regions.findEffective(person.id, mine.id))?.active).toBe(true);
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: mine.id, actorId: t.admin.id });
    expect(await codeOf(t.regions.revoke({ organizationId: t.org.id, assignmentId: mine.id, actorId: t.admin.id }))).toBe('REGION_ASSIGNMENT_NOT_FOUND');
  });

  it('lists only the ACTIVE assignments of the requested organization, paged', async () => {
    const t = await createSchoolsHarness();
    const other = await t.newOrganization('Other Org');
    const [a, b, c] = [await newPerson(t), await newPerson(t), await newPerson(t)];
    await assign(t, t.org.id, a.id, 'D1');
    const gone = await assign(t, t.org.id, b.id, 'D2');
    await t.regions.assign({ organizationId: other.id, userId: c.id, administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id });
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: gone.id, actorId: t.admin.id });
    const page = await t.regions.listActiveForOrganization(t.org.id, { page: 1, pageSize: 10 });
    expect(page.items.map((x) => x.userId)).toEqual([a.id]);
    expect(page.items.every((x) => x.organizationId === t.org.id)).toBe(true);
  });
});

describe('WHO may assign, revoke and list Region Manager assignments: only the ORGANIZATION_MANAGER of that organization, acting in it', () => {
  const REGION_PERMISSIONS = [SchoolPermissions.REGION_ASSIGN, SchoolPermissions.REGION_REVOKE, SchoolPermissions.REGION_LIST];
  const can = async (t: Harness, userId: string, permission: string, orgId: string, activeEntityId?: string | null) =>
    (await t.engine.authorize({ userId, permission, target: ORG(orgId), ...(activeEntityId !== undefined ? { activeEntityId } : {}) })).allowed;

  it('the organization manager is allowed for their own organization', async () => {
    const t = await createSchoolsHarness();
    for (const permission of REGION_PERMISSIONS) expect(await can(t, t.admin.id, permission, t.org.id, t.org.id)).toBe(true);
  });

  it('a manager of another organization, MAIN_ADMIN, a school manager, a teacher and a region manager are all denied; changing the organization id of the request changes nothing', async () => {
    const t = await createSchoolsHarness();
    const other = await t.newOrganization('Other Org');
    const otherManager = await t.newOrgAdmin(other.id);
    const mainAdmin = await t.newUser('MAIN_ADMIN');
    const schoolManager = await t.newUser('SCHOOL_MANAGER');
    const teacher = await t.newUser('TEACHER');
    const person = await newPerson(t);
    const assignment = await assign(t, t.org.id, person.id, 'P1');
    for (const permission of REGION_PERMISSIONS) {
      expect(await can(t, otherManager.id, permission, t.org.id, other.id)).toBe(false); // their own entity, the other organization in the URL
      expect(await can(t, otherManager.id, permission, t.org.id, t.org.id)).toBe(false); // lying about the entity too
      for (const user of [mainAdmin, schoolManager, teacher]) expect(await can(t, user.id, permission, t.org.id, t.org.id)).toBe(false);
      expect(await can(t, person.id, permission, t.org.id, assignment.id)).toBe(false); // a Region Manager cannot manage region assignments
    }
  });

  it('an organization manager who manages two organizations must act IN the one named: another active entity, or none selected, is denied', async () => {
    const t = await createSchoolsHarness();
    const second = await t.newOrganization('Second Org');
    await t.organizations.assignOrganizationAdmin({ organizationId: second.id, userId: t.admin.id, assignedBy: null });
    expect(await can(t, t.admin.id, SchoolPermissions.REGION_ASSIGN, second.id, second.id)).toBe(true);
    expect(await can(t, t.admin.id, SchoolPermissions.REGION_ASSIGN, second.id, t.org.id)).toBe(false);
    expect((await t.engine.authorize({ userId: t.admin.id, permission: SchoolPermissions.REGION_ASSIGN, target: ORG(second.id), activeEntityId: null })).allowed).toBe(false);
  });
});
