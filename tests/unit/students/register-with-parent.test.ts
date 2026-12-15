import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import { NATIONAL_ID, createStudentsHarness } from '../../helpers/students-harness';

/**
 * 0.88.0 (owner decision of 2026-12-14): `POST /students` registers the Student with a FOUR-part name and the Parent's PHONE.
 * The Parent's three-part name is parts 2-4; the Parent is found by the phone (same name required), linked to the school, or created.
 */
const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));
const PHONE = '01009998877';
const STUDENT = 'عمر أحمد محمد علي';

async function setup() {
  const t = await createStudentsHarness();
  const school = await t.newSchool();
  const manager = await t.newSchoolManager(school.id);
  const register = (over: Record<string, unknown> = {}, schoolId = school.id, managerId = manager.id) =>
    t.students.registerStudentWithParent({ schoolId, fullName: STUDENT, nationalId: t.nextNationalId(), gender: 'MALE', parentPhone: PHONE, ...over } as never, managerId);
  return { t, school, manager, register };
}

describe('registering a Student with the Parent\'s phone', () => {
  it('a new phone: creates the Parent\'s account (initial password, first-login change, PARENT role), the Parent with the village and the school link, then the Student', async () => {
    const { t, school, register } = await setup();
    const result = await register({ villageName: 'برمشا', nationalId: NATIONAL_ID });
    expect(result).toMatchObject({ parentAccountCreated: true, parentLinkedToSchool: true });
    expect(result.student).toMatchObject({ fullName: STUDENT, nationalId: NATIONAL_ID, schoolId: school.id, parentId: result.parentId, status: 'ACTIVE' });
    const user = (await t.h.identity.findByPhone(PHONE))!;
    expect(user.fullName).toBe('أحمد محمد علي');
    expect(user.mustChangePassword).toBe(true);
    expect(await t.h.roles.listActiveRoles(user.id)).toContain('PARENT');
    const parent = (await t.parents.findById(result.parentId))!;
    expect(parent.schoolIds).toEqual([school.id]);
    expect(parent.address).toMatchObject({ villageName: 'برمشا' });
    expect(result.student.address).toMatchObject({ villageName: 'برمشا' });
  });

  it('an existing Parent of the school with the same name: reused (no new account, no new link, the village never changes)', async () => {
    const { t, register } = await setup();
    const first = await register({ villageName: 'برمشا' });
    const users = t.h.users.rows.size;
    const second = await register({ fullName: 'خالد أحمد محمد علي', villageName: 'مطاي' });
    expect(second).toMatchObject({ parentId: first.parentId, parentAccountCreated: false, parentLinkedToSchool: false });
    expect(t.h.users.rows.size).toBe(users);
    expect((await t.parents.findById(first.parentId))!.address).toMatchObject({ villageName: 'برمشا' });
  });

  it('an existing Parent of the organization in another school: linked to this school automatically', async () => {
    const { t, register } = await setup();
    const first = await register();
    const school2 = await t.newSchool('مدرسة الهدى');
    const manager2 = await t.newSchoolManager(school2.id);
    const second = await register({ fullName: 'خالد أحمد محمد علي' }, school2.id, manager2.id);
    expect(second).toMatchObject({ parentId: first.parentId, parentAccountCreated: false, parentLinkedToSchool: true });
    expect([...(await t.parents.findById(first.parentId))!.schoolIds].sort()).toEqual([first.student.schoolId, school2.id].sort());
  });

  it('the phone belongs to an account with another three-part name: PARENT_IDENTITY_CONFLICT and nothing is written', async () => {
    const { t, register } = await setup();
    await register();
    const students = t.studentRepo.rows.size;
    expect(await codeOf(register({ fullName: 'خالد محمود سعيد حسن' }))).toBe('PARENT_IDENTITY_CONFLICT');
    expect(t.studentRepo.rows.size).toBe(students);
  });

  it('another organization, a deactivated account: the usual Parent rules apply', async () => {
    const { t, register } = await setup();
    await register();
    const org2 = await t.otherOrg();
    const school2 = await t.newSchool('مدرسة المؤسسة الثانية', org2.id);
    const manager2 = await t.newSchoolManager(school2.id, org2.id);
    expect(await codeOf(register({ fullName: 'خالد أحمد محمد علي' }, school2.id, manager2.id))).toBe('PARENT_ORGANIZATION_CONFLICT');
    await t.h.identity.deactivateUser((await t.h.identity.findByPhone(PHONE))!.id);
    expect(await codeOf(register({ fullName: 'خالد أحمد محمد علي' }))).toBe('PARENT_ACCOUNT_INACTIVE');
  });

  it('the Parent already has a child with the same first name (any status): STUDENT_DUPLICATE_CHILD_NAME, and nothing is written', async () => {
    const { t, manager, register } = await setup();
    const first = await register();
    expect(await codeOf(register())).toBe('STUDENT_DUPLICATE_CHILD_NAME');
    await t.students.archiveStudent(first.student.id, undefined, manager.id);
    const students = t.studentRepo.rows.size;
    expect(await codeOf(register({ fullName: 'عمر  أحمد محمد علي' }))).toBe('STUDENT_DUPLICATE_CHILD_NAME');
    expect(t.studentRepo.rows.size).toBe(students);
    expect((await register({ fullName: 'علي أحمد محمد علي' })).parentAccountCreated).toBe(false); // another name is fine
  });

  it('a new Parent: a failure later in the request (National ID taken) creates no account (all or nothing)', async () => {
    const { t, register } = await setup();
    await register({ nationalId: NATIONAL_ID, parentPhone: '01001112223', fullName: 'سعيد خالد محمود حسن' });
    const users = t.h.users.rows.size;
    expect(await codeOf(register({ nationalId: NATIONAL_ID }))).toBe('STUDENT_NATIONAL_ID_CONFLICT');
    expect(t.h.users.rows.size).toBe(users);
    expect(await t.h.identity.findByPhone(PHONE)).toBeUndefined();
  });

  it('the name must be EXACTLY four parts; a compound name counts as one part', async () => {
    const { t, register } = await setup();
    expect(await codeOf(register({ fullName: 'عمر أحمد محمد' }))).toBe('STUDENT_NAME_NOT_FOUR_PARTS');
    expect(await codeOf(register({ fullName: 'عمر أحمد محمد علي حسن' }))).toBe('STUDENT_NAME_NOT_FOUR_PARTS');
    expect(await codeOf(register({ fullName: '' }))).toBe('INVALID_STUDENT_NAME');
    const compound = await register({ fullName: 'عبد الله صلاح الدين محمد علي' });
    expect(compound.student.fullName).toBe('عبد الله صلاح الدين محمد علي');
    expect((await t.h.identity.findByPhone(PHONE))!.fullName).toBe('صلاح الدين محمد علي');
  });

  it('a malformed phone is refused before anything is written', async () => {
    const { t, register } = await setup();
    const users = t.h.users.rows.size;
    expect(await codeOf(register({ parentPhone: '12' }))).toBe('INVALID_PHONE_NUMBER');
    expect(t.h.users.rows.size).toBe(users);
  });
});
