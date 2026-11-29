import { describe, expect, it } from 'vitest';
import { gps } from '../../helpers/schools-harness';
import { createGroupsHarness } from '../../helpers/groups-harness';
import { OrganizationPermissions } from '../../../src/modules/13-organization-core/public';
import { SCHOOL_TARGET_TYPE, SchoolPermissions } from '../../../src/modules/16-schools/public';
import { TEACHER_TARGET_TYPE, TeacherPermissions } from '../../../src/modules/18-teachers/public';
import { PARENT_TARGET_TYPE, ParentPermissions } from '../../../src/modules/17-parents/public';
import { STUDENT_TARGET_TYPE, StudentPermissions } from '../../../src/modules/19-students/public';
import { GROUP_TARGET_TYPE, GroupPermissions } from '../../../src/modules/20-groups/public';

/**
 * Permission AND Active Assignment AND Organization Scope AND Administrative Scope, for every resource a Region Manager may manage.
 * Hierarchy of the harness (country ZZ): RP1 > RD1 > RV1 (village, terminal) ; RP1 > RD2 ; RP2 > RD3. The manager is assigned RD1 of organization "Al-Noor".
 */
async function setup() {
  const t = await createGroupsHarness();
  const otherOrg = await t.organizations.createOrganization({ name: 'Other Org', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId });
  const otherAdmin = await t.newOrgAdmin(otherOrg.id);

  const newSchool = async (name: string, unit: string, organizationId = t.org.id, actorId = t.orgAdmin.id) => {
    const created = await t.service.createSchool({ organizationId, name, administrativeUnitId: t.unitIdOf(unit), gps, actorId });
    await t.service.approveSchool(created.id, actorId);
    return t.service.getById(created.id);
  };
  /** Everything a school can hold, registered by that school's own manager. */
  const populate = async (school: { id: string; name: string }) => {
    const manager = await t.newSchoolManager(school.id, (await t.service.getById(school.id)).organizationId);
    const teacher = await t.newTeacher(school.id, manager.id);
    const parent = await t.newParent(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const student = await t.registerStudent(school.id, parent.id, manager.id);
    return { school, manager, teacher, parent, group, student };
  };

  const inD1 = await populate(await newSchool('In D1', 'RD1'));
  const inVillage = await populate(await newSchool('In village V1 (descendant of D1)', 'RV1'));
  const inD2 = await populate(await newSchool('In D2 (sibling)', 'RD2'));
  const inD3 = await populate(await newSchool('In D3 (other branch)', 'RD3'));
  const inP1 = await populate(await newSchool('Directly in P1 (parent of D1)', 'RP1'));
  const otherOrgD1 = await populate(await newSchool('Other organization, same area', 'RD1', otherOrg.id, otherAdmin.id));

  const person = await t.h.createUser();
  const assignment = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('RD1'), actorId: t.orgAdmin.id });
  const allowed = async (permission: string, target: { type: string; id: string } | undefined, activeEntityId: string | null | undefined = assignment.id, userId = person.id) =>
    (await t.engine.authorize({ userId, permission, activeRole: 'REGION_MANAGER', ...(target ? { target } : {}), ...(activeEntityId !== undefined ? { activeEntityId } : {}) })).allowed;
  return { t, person, assignment, allowed, otherOrg, inD1, inVillage, inD2, inD3, inP1, otherOrgD1 };
}
type Ctx = Awaited<ReturnType<typeof setup>>;
type Populated = Ctx['inD1'];

const onSchool = (r: Populated) => ({ type: SCHOOL_TARGET_TYPE, id: r.school.id });
/** [permission, target of a resource of the school] for every permission a Region Manager holds on school-scoped resources. */
const manageable: ReadonlyArray<readonly [string, (r: Populated) => { type: string; id: string }]> = [
  [SchoolPermissions.READ, onSchool],
  [SchoolPermissions.APPROVE, onSchool],
  [SchoolPermissions.REJECT, onSchool],
  [SchoolPermissions.DEACTIVATE, onSchool],
  [SchoolPermissions.REACTIVATE, onSchool],
  [SchoolPermissions.CORRECT_GPS, onSchool],
  [SchoolPermissions.SET_ADMINISTRATIVE_UNIT, onSchool],
  [SchoolPermissions.ASSIGN_MANAGER, onSchool],
  [SchoolPermissions.REVOKE_MANAGER, onSchool],
  [TeacherPermissions.CREATE, onSchool],
  [TeacherPermissions.LIST, onSchool],
  [TeacherPermissions.REMOVE_SCHOOL_LINK, onSchool],
  [TeacherPermissions.READ, (r) => ({ type: TEACHER_TARGET_TYPE, id: r.teacher.id })],
  [ParentPermissions.CREATE, onSchool],
  [ParentPermissions.LIST, onSchool],
  [ParentPermissions.REMOVE_SCHOOL_LINK, onSchool],
  [ParentPermissions.READ, (r) => ({ type: PARENT_TARGET_TYPE, id: r.parent.id })],
  [ParentPermissions.UPDATE, (r) => ({ type: PARENT_TARGET_TYPE, id: r.parent.id })],
  [StudentPermissions.CREATE, onSchool],
  [StudentPermissions.LIST, onSchool],
  [StudentPermissions.LIST_BY_PARENT, (r) => ({ type: PARENT_TARGET_TYPE, id: r.parent.id })],
  ...[StudentPermissions.READ, StudentPermissions.UPDATE, StudentPermissions.DEACTIVATE, StudentPermissions.REACTIVATE, StudentPermissions.ARCHIVE, StudentPermissions.READ_HISTORY].map(
    (p) => [p, (r: Populated) => ({ type: STUDENT_TARGET_TYPE, id: r.student.id })] as const,
  ),
  [GroupPermissions.CREATE, onSchool],
  [GroupPermissions.LIST, onSchool],
  ...[
    GroupPermissions.READ, GroupPermissions.UPDATE, GroupPermissions.ARCHIVE, GroupPermissions.ASSIGN_TEACHER, GroupPermissions.READ_HISTORY,
    GroupPermissions.LIST_STUDENTS, GroupPermissions.ASSIGN_STUDENT, GroupPermissions.UNASSIGN_STUDENT, GroupPermissions.MOVE_STUDENT,
  ].map((p) => [p, (r: Populated) => ({ type: GROUP_TARGET_TYPE, id: r.group.id })] as const),
  [GroupPermissions.READ_STUDENT_ASSIGNMENTS, (r) => ({ type: STUDENT_TARGET_TYPE, id: r.student.id })],
];

describe('REGION_MANAGER: every operational permission works inside the assigned area of the assigned organization', () => {
  it('schools, teachers, parents, students and groups of schools in the assigned unit AND in its descendants are all allowed', async () => {
    const c = await setup();
    for (const [permission, targetOf] of manageable) {
      for (const inside of [c.inD1, c.inVillage]) expect(await c.allowed(permission, targetOf(inside)), `${permission} in ${inside.school.name}`).toBe(true);
    }
  });

  it('NOTHING is allowed outside the area: a sibling unit, another branch, the PARENT unit, or the same area of ANOTHER organization', async () => {
    const c = await setup();
    for (const [permission, targetOf] of manageable) {
      for (const outside of [c.inD2, c.inD3, c.inP1, c.otherOrgD1]) expect(await c.allowed(permission, targetOf(outside)), `${permission} on ${outside.school.name}`).toBe(false);
    }
  });

  it('direct resource ids outside the scope are refused even though the caller knows them (student, group, teacher, parent of another school or organization)', async () => {
    const c = await setup();
    const ids = [
      [StudentPermissions.READ, STUDENT_TARGET_TYPE, c.otherOrgD1.student.id], [GroupPermissions.UPDATE, GROUP_TARGET_TYPE, c.inD3.group.id],
      [TeacherPermissions.READ, TEACHER_TARGET_TYPE, c.inD2.teacher.id], [ParentPermissions.UPDATE, PARENT_TARGET_TYPE, c.otherOrgD1.parent.id],
    ] as const;
    for (const [permission, type, id] of ids) expect(await c.allowed(permission, { type, id })).toBe(false);
    expect(await c.allowed(StudentPermissions.READ, { type: STUDENT_TARGET_TYPE, id: '00000000-0000-4000-8000-000000000000' })).toBe(false); // unknown id
  });

  it('the active ENTITY is mandatory: none selected, someone else\'s assignment, a made-up id and a revoked assignment all deny everything', async () => {
    const c = await setup();
    const rival = await c.t.h.createUser();
    const rivalAssignment = await c.t.regions.assign({ organizationId: c.t.org.id, userId: rival.id, administrativeUnitId: c.t.unitIdOf('RD2'), actorId: c.t.orgAdmin.id });
    const revokedPerson = await c.t.h.createUser();
    const revoked = await c.t.regions.assign({ organizationId: c.t.org.id, userId: revokedPerson.id, administrativeUnitId: c.t.unitIdOf('RD1'), actorId: c.t.orgAdmin.id });
    await c.t.regions.revoke({ organizationId: c.t.org.id, assignmentId: revoked.id, actorId: c.t.orgAdmin.id });
    for (const [permission, targetOf] of manageable) {
      const target = targetOf(c.inD1);
      expect(await c.allowed(permission, target, null), `${permission}: no entity`).toBe(false);
      expect(await c.allowed(permission, target, rivalAssignment.id), `${permission}: another user's assignment`).toBe(false);
      expect(await c.allowed(permission, target, '00000000-0000-4000-8000-000000000000'), `${permission}: made-up entity`).toBe(false);
      expect(await c.allowed(permission, target, revoked.id, revokedPerson.id), `${permission}: revoked assignment`).toBe(false);
    }
  });

  it('assignments are never merged: with two assignments, only the ACTIVE one counts', async () => {
    const c = await setup();
    const second = await c.t.regions.assign({ organizationId: c.t.org.id, userId: c.person.id, administrativeUnitId: c.t.unitIdOf('RP2'), actorId: c.t.orgAdmin.id });
    expect(await c.allowed(StudentPermissions.READ, { type: STUDENT_TARGET_TYPE, id: c.inD1.student.id }, c.assignment.id)).toBe(true);
    expect(await c.allowed(StudentPermissions.READ, { type: STUDENT_TARGET_TYPE, id: c.inD1.student.id }, second.id)).toBe(false); // acting in P2: D1 is not part of it
    expect(await c.allowed(StudentPermissions.READ, { type: STUDENT_TARGET_TYPE, id: c.inD3.student.id }, second.id)).toBe(true);
    expect(await c.allowed(StudentPermissions.READ, { type: STUDENT_TARGET_TYPE, id: c.inD3.student.id }, c.assignment.id)).toBe(false);
  });

  it('revoking the assignment stops access at once for a session that still carries its id (stale selection)', async () => {
    const c = await setup();
    const target = { type: STUDENT_TARGET_TYPE, id: c.inD1.student.id };
    expect(await c.allowed(StudentPermissions.READ, target)).toBe(true);
    await c.t.regions.revoke({ organizationId: c.t.org.id, assignmentId: c.assignment.id, actorId: c.t.orgAdmin.id });
    expect(await c.allowed(StudentPermissions.READ, target)).toBe(false);
  });
});

describe('REGION_MANAGER must NOT inherit organization settings or general organization administration', () => {
  it('has no organization permission, cannot assign Region Managers, cannot create organization-level resources and holds no MAIN_ADMIN power', async () => {
    const c = await setup();
    const org = { type: 'ORGANIZATION', id: c.t.org.id };
    for (const permission of [SchoolPermissions.REGION_ASSIGN, SchoolPermissions.REGION_REVOKE, SchoolPermissions.REGION_LIST]) expect(await c.allowed(permission, org)).toBe(false);
    const organizationPermissions = Object.values(OrganizationPermissions);
    expect(organizationPermissions.length).toBeGreaterThan(0);
    for (const permission of organizationPermissions) expect(await c.allowed(permission, org), permission).toBe(false);
  });
});
