import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import { IdentityEventTypes } from '../../../src/modules/08-identity-core/public';
import { createTeachersHarness } from '../../helpers/teachers-harness';

/**
 * 0.81.0 (owner decision of 2026-12-09): a School Manager corrects the name / phone of a Parent or Teacher and resets their password (a new temporary password shown once)
 * instead of seeing it. The shared login account is protected: never a privileged account; the name and phone only for an account of the manager's schools alone.
 */
const PARENT_NAME = 'أحمد محمد علي';
const TEACHER_NAME = 'خالد أحمد حسن';
const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

async function setup() {
  const t = await createTeachersHarness();
  const schoolA = await t.newSchool('مدرسة أ');
  const schoolB = await t.newSchool('مدرسة ب');
  const managerA = await t.newSchoolManager(schoolA.id);
  const managerB = await t.newSchoolManager(schoolB.id);
  const asA = { userId: managerA.id, role: 'SCHOOL_MANAGER', activeEntityId: schoolA.id };
  const asB = { userId: managerB.id, role: 'SCHOOL_MANAGER', activeEntityId: schoolB.id };
  const events = (type: string) => t.h.store.messages.filter((m) => m.eventType === type);
  return { t, schoolA, schoolB, managerA, managerB, asA, asB, events };
}

describe('Parent: name and phone corrections (0.81.0)', () => {
  it('the manager of the ONLY school of a Parent-only account corrects the name and the phone in one call; history and events', async () => {
    const { t, schoolA, managerA, asA, events } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567', villageName: 'برمشا' }, managerA.id);
    const updated = await t.parents.updateParent(parent.id, { name: 'أحمد محمود علي', phone: '01001239999', villageName: 'مطاي', requester: asA }, managerA.id);
    expect(updated).toMatchObject({ name: 'أحمد محمود علي', phone: '+201001239999', address: { villageName: 'مطاي' } });
    expect((await t.h.identity.findByPhone('01001239999'))?.id).toBe(parent.userId);
    expect(events(IdentityEventTypes.USER_FULL_NAME_CORRECTED)).toHaveLength(1);
    expect(events(IdentityEventTypes.USER_PHONE_CHANGED)).toHaveLength(1);
    // unchanged values change nothing and need no check
    const before = t.h.store.messages.length;
    await t.parents.updateParent(parent.id, { name: 'أحمد محمود علي', phone: '+201001239999' }, managerA.id);
    expect(t.h.store.messages.length).toBe(before);
  });

  it('a phone of another account is refused (never merged) and nothing changes', async () => {
    const { t, schoolA, managerA, asA } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    expect(await codeOf(t.parents.updateParent(parent.id, { name: 'أحمد محمود علي', phone: managerA.phone, requester: asA }, managerA.id))).toBe('USER_PHONE_ALREADY_EXISTS');
    expect((await t.parents.getParent(parent.id)).name).toBe(PARENT_NAME); // the whole update rolled back
    expect(await codeOf(t.parents.updateParent(parent.id, { phone: 'abc', requester: asA }, managerA.id))).toBe('INVALID_PHONE_NUMBER');
    expect(await codeOf(t.parents.updateParent(parent.id, { name: 'أحمد', requester: asA }, managerA.id))).toBe('INVALID_PARENT_NAME');
  });

  it('a Parent linked to another school too (as a Parent or as a Teacher) is SHARED for its name and phone, but the locality can still be corrected', async () => {
    const { t, schoolA, schoolB, managerA, managerB, asA, asB } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    await t.parents.registerParent({ schoolId: schoolB.id, name: PARENT_NAME, phone: '01001234567' }, managerB.id);
    expect(await codeOf(t.parents.updateParent(parent.id, { name: 'أحمد محمود علي', requester: asA }, managerA.id))).toBe('PARENT_ACCOUNT_SHARED');
    expect(await codeOf(t.parents.updateParent(parent.id, { phone: '01001239999', requester: asB }, managerB.id))).toBe('PARENT_ACCOUNT_SHARED');
    expect((await t.parents.updateParent(parent.id, { villageName: 'مطاي', requester: asA }, managerA.id)).address?.villageName).toBe('مطاي');

    // the same person as a TEACHER of school B only: still SHARED for manager A
    const other = await t.parents.registerParent({ schoolId: schoolA.id, name: 'محمود خالد سعيد', phone: '01005555555' }, managerA.id);
    await t.teachers.registerTeacher({ schoolId: schoolB.id, name: 'محمود خالد سعيد', phone: '01005555555' }, managerB.id);
    expect(await codeOf(t.parents.updateParent(other.parent.id, { name: 'محمود خالد سعد', requester: asA }, managerA.id))).toBe('PARENT_ACCOUNT_SHARED');
  });

  it('a manager acting in ANOTHER school (active entity) never qualifies, and an account with a manager role is PRIVILEGED', async () => {
    const { t, schoolA, managerA, asA } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    expect(await codeOf(t.parents.updateParent(parent.id, { name: 'أحمد محمود علي', requester: { ...asA, activeEntityId: null } }, managerA.id))).toBe('PARENT_ACCOUNT_SHARED');

    const boss = await t.newNamedUser('SCHOOL_MANAGER', 'سامي فؤاد منير');
    const { parent: bossParent } = await t.parents.registerParent({ schoolId: schoolA.id, name: 'سامي فؤاد منير', phone: boss.phone }, managerA.id);
    expect(await codeOf(t.parents.updateParent(bossParent.id, { name: 'سامي فؤاد منيب', requester: asA }, managerA.id))).toBe('PARENT_ACCOUNT_PRIVILEGED');
    expect(await codeOf(t.parents.resetParentPassword(bossParent.id, asA))).toBe('PARENT_ACCOUNT_PRIVILEGED');
    expect(await t.h.identity.verifyPassword(boss.id, boss.password)).toBe(true); // untouched
  });
});

describe('Parent: password reset (0.81.0)', () => {
  it('issues a new 8-digit temporary password once, flags the account, publishes UserPasswordReset, and works for a Parent shared with another school', async () => {
    const { t, schoolA, schoolB, managerA, managerB, asB, events } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    await t.parents.registerParent({ schoolId: schoolB.id, name: PARENT_NAME, phone: '01001234567' }, managerB.id);
    await t.h.identity.changePassword(parent.userId, 'chosen-1'); // the Parent had chosen their own password
    const result = await t.parents.resetParentPassword(parent.id, asB);
    expect(result.temporaryPassword).toMatch(/^[0-9]{8}$/);
    expect(result.parent.id).toBe(parent.id);
    const account = await t.h.identity.getById(parent.userId);
    expect(account.mustChangePassword).toBe(true);
    expect(await t.h.identity.verifyPassword(parent.userId, result.temporaryPassword)).toBe(true);
    expect(await t.h.identity.verifyPassword(parent.userId, 'chosen-1')).toBe(false);
    expect(events(IdentityEventTypes.USER_PASSWORD_RESET)).toHaveLength(1);
    expect(t.h.store.messages.map((m) => m.payload).join('')).not.toContain(result.temporaryPassword);
    expect(JSON.stringify(result.parent)).not.toMatch(/password|hash/i);
  });

  it('fails closed without a verified requester and for an unknown Parent', async () => {
    const { t, schoolA, managerA, asA } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    expect(await codeOf(t.parents.resetParentPassword(parent.id, undefined))).toBe('PARENT_ACCOUNT_PRIVILEGED');
    expect(await codeOf(t.parents.resetParentPassword('00000000-0000-4000-8000-000000000000', asA))).toBe('PARENT_NOT_FOUND');
  });
});

describe('Teacher: name / phone corrections and password reset (0.81.0)', () => {
  it('corrects the name and phone of a Teacher of the manager\'s only school; empty and invalid input are refused', async () => {
    const { t, schoolA, managerA, asA, events } = await setup();
    const { teacher } = await t.teachers.registerTeacher({ schoolId: schoolA.id, name: TEACHER_NAME, phone: '01001234568' }, managerA.id);
    expect(await codeOf(t.teachers.updateTeacher(teacher.id, { requester: asA }))).toBe('TEACHER_UPDATE_EMPTY');
    expect(await codeOf(t.teachers.updateTeacher(teacher.id, { name: 'خالد', requester: asA }))).toBe('INVALID_TEACHER_NAME');
    const updated = await t.teachers.updateTeacher(teacher.id, { name: 'خالد أحمد حسين', phone: '01001238888', requester: asA });
    expect(updated).toMatchObject({ name: 'خالد أحمد حسين', phone: '+201001238888' });
    expect(events(IdentityEventTypes.USER_PHONE_CHANGED)).toHaveLength(1);
    expect(await codeOf(t.teachers.updateTeacher('00000000-0000-4000-8000-000000000000', { name: TEACHER_NAME, requester: asA }))).toBe('TEACHER_NOT_FOUND');
  });

  it('a Teacher linked to another school is SHARED for the name and phone but can be reset; a privileged account never', async () => {
    const { t, schoolA, schoolB, managerA, managerB, asA } = await setup();
    const { teacher } = await t.teachers.registerTeacher({ schoolId: schoolA.id, name: TEACHER_NAME, phone: '01001234568' }, managerA.id);
    await t.teachers.registerTeacher({ schoolId: schoolB.id, name: TEACHER_NAME, phone: '01001234568' }, managerB.id);
    expect(await codeOf(t.teachers.updateTeacher(teacher.id, { phone: '01001238888', requester: asA }))).toBe('TEACHER_ACCOUNT_SHARED');
    const reset = await t.teachers.resetTeacherPassword(teacher.id, asA);
    expect(reset.temporaryPassword).toMatch(/^[0-9]{8}$/);
    expect((await t.h.identity.getById(teacher.userId)).mustChangePassword).toBe(true);

    const boss = await t.newNamedUser('SCHOOL_MANAGER', 'سامي فؤاد منير');
    const { teacher: bossTeacher } = await t.teachers.registerTeacher({ schoolId: schoolA.id, name: 'سامي فؤاد منير', phone: boss.phone }, managerA.id);
    expect(await codeOf(t.teachers.resetTeacherPassword(bossTeacher.id, asA))).toBe('TEACHER_ACCOUNT_PRIVILEGED');
    expect(await codeOf(t.teachers.updateTeacher(bossTeacher.id, { name: 'سامي فؤاد منيب', requester: asA }))).toBe('TEACHER_ACCOUNT_PRIVILEGED');
  });

  it('a person who is a Parent AND a Teacher of the same single school can be corrected by that school\'s manager', async () => {
    const { t, schoolA, managerA, asA } = await setup();
    const { parent } = await t.parents.registerParent({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    const { teacher } = await t.teachers.registerTeacher({ schoolId: schoolA.id, name: PARENT_NAME, phone: '01001234567' }, managerA.id);
    expect(teacher.userId).toBe(parent.userId);
    expect((await t.teachers.updateTeacher(teacher.id, { name: 'أحمد محمود علي', requester: asA })).name).toBe('أحمد محمود علي');
    expect((await t.parents.getParent(parent.id)).name).toBe('أحمد محمود علي'); // one account, one name
  });
});
