import { describe, expect, it } from 'vitest';
import { createAttendanceHarness } from '../../helpers/attendance-harness';
import { gps } from '../../helpers/schools-harness';
import { AttendancePermissions } from '../../../src/modules/26-attendance/public';
import { STUDENT_TARGET_TYPE } from '../../../src/modules/19-students/public';
import { GROUP_TARGET_TYPE } from '../../../src/modules/20-groups/public';

const THRESHOLD = new Date('2026-11-02T15:45:00Z'); // Monday; the 18:00 Cairo slot runs 16:00Z-17:00Z

/** Two schools of one organization: one in RD1 (the Region Manager's area), one in RD3 (another branch), each with a manager, teacher, group, student and a generated session. */
async function setup() {
  const t = await createAttendanceHarness();
  const mk = async (name: string, unit: string) => {
    const created = await t.service.createSchool({ organizationId: t.org.id, name, administrativeUnitId: t.unitIdOf(unit), gps, actorId: t.orgAdmin.id });
    await t.service.approveSchool(created.id, t.orgAdmin.id);
    const school = await t.service.getById(created.id);
    const manager = await t.newSchoolManager(school.id);
    const teacher = await t.newTeacher(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const parent = await t.newParent(school.id, manager.id);
    const student = await t.registerStudent(school.id, parent.id, manager.id);
    await t.groups.assignStudent(group.id, student.id, manager.id);
    await t.schedules.addSlot(group.id, { dayOfWeek: 'MONDAY', startTime: '18:00', endTime: '19:00' }, manager.id);
    return { school, manager, teacher, group, student, sessionId: '' };
  };
  const inArea = await mk('Attendance In RD1', 'RD1');
  const outside = await mk('Attendance In RD3', 'RD3');
  t.sessionClock.set(THRESHOLD);
  await t.classSessions.generateDueSessions();
  for (const entry of [...t.sessionRepo.rows.entries()]) {
    const groupId = (entry[1] as unknown as { groupId: string }).groupId;
    if (groupId === inArea.group.id) inArea.sessionId = entry[0];
    if (groupId === outside.group.id) outside.sessionId = entry[0];
  }
  const person = await t.h.createUser();
  const a = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('RD1'), actorId: t.orgAdmin.id });
  const actor = { role: 'REGION_MANAGER' as const, activeEntityId: a.id };
  const can = async (permission: string, target: { type: string; id: string }, activeEntityId: string | null = a.id) =>
    (await t.engine.authorize({ userId: person.id, permission, activeRole: 'REGION_MANAGER', target, activeEntityId })).allowed;
  return { t, inArea, outside, person, a, actor, can };
}

describe('Attendance management for a REGION_MANAGER', () => {
  it('reads and corrects attendance only for groups/students of the assigned area (route-level authorization)', async () => {
    const { inArea, outside, can } = await setup();
    for (const permission of [AttendancePermissions.READ_SESSION, AttendancePermissions.CORRECT]) {
      expect(await can(permission, { type: GROUP_TARGET_TYPE, id: inArea.group.id }), `${permission} in area`).toBe(true);
      expect(await can(permission, { type: GROUP_TARGET_TYPE, id: outside.group.id }), `${permission} outside`).toBe(false);
    }
    expect(await can(AttendancePermissions.READ_STUDENT, { type: STUDENT_TARGET_TYPE, id: inArea.student.id })).toBe(true);
    expect(await can(AttendancePermissions.READ_STUDENT, { type: STUDENT_TARGET_TYPE, id: outside.student.id })).toBe(false);
    for (const permission of [AttendancePermissions.READ_SESSION, AttendancePermissions.CORRECT]) {
      expect(await can(permission, { type: GROUP_TARGET_TYPE, id: inArea.group.id }, null), `${permission} without entity`).toBe(false);
    }
  });

  it('a Region Manager can NOT record attendance like a teacher or check a teacher in', async () => {
    const { inArea, can } = await setup();
    expect(await can(AttendancePermissions.RECORD_STUDENTS, { type: GROUP_TARGET_TYPE, id: inArea.group.id })).toBe(false);
    expect(await can(AttendancePermissions.CHECK_IN_TEACHER, { type: GROUP_TARGET_TYPE, id: inArea.group.id })).toBe(false);
  });

  it('the service-level read check agrees: in-area session yes; other area, no entity, a foreign assignment or a revoked one: ATTENDANCE_READ_NOT_ALLOWED', async () => {
    const { t, inArea, outside, person, a, actor } = await setup();
    expect((await t.attendance.getSessionAttendance(inArea.sessionId, person.id, undefined, actor)).sessionId).toBe(inArea.sessionId);
    const refused = (sessionId: string, who: string, as: { role: 'REGION_MANAGER'; activeEntityId: string | null }) => expect(t.attendance.getSessionAttendance(sessionId, who, undefined, as)).rejects.toMatchObject({ code: 'ATTENDANCE_READ_NOT_ALLOWED' });
    await refused(outside.sessionId, person.id, actor);
    await refused(inArea.sessionId, person.id, { role: 'REGION_MANAGER', activeEntityId: null });
    await refused(inArea.sessionId, person.id, { role: 'REGION_MANAGER', activeEntityId: '00000000-0000-4000-8000-000000000000' });
    await refused(inArea.sessionId, outside.manager.id, actor); // another user presenting this assignment id (not their own, not a manager of this school)
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: a.id, actorId: t.orgAdmin.id });
    await refused(inArea.sessionId, person.id, actor);
  });

  it('without a region actor the original rules are unchanged: the school manager reads their school, not another one', async () => {
    const { t, inArea, outside } = await setup();
    expect((await t.attendance.getSessionAttendance(inArea.sessionId, inArea.manager.id)).sessionId).toBe(inArea.sessionId);
    await expect(t.attendance.getSessionAttendance(outside.sessionId, inArea.manager.id)).rejects.toMatchObject({ code: 'ATTENDANCE_READ_NOT_ALLOWED' });
  });
});

describe('a Teacher acts only in the SELECTED school', () => {
  it('a teacher teaching in two schools records attendance only for the school they act in', async () => {
    const { t, inArea, outside } = await setup();
    const identity = (await t.h.identity.findById(inArea.teacher.userId))!;
    await t.teachers.registerTeacher({ schoolId: outside.school.id, name: identity.fullName as string, phone: identity.phone }, outside.manager.id); // the SAME teacher gets a second school link
    const secondGroup = await t.newGroup(outside.school.id, outside.manager.id, { teacherId: inArea.teacher.id });
    const asTeacher = async (groupId: string, activeEntityId: string | null) =>
      (await t.engine.authorize({ userId: inArea.teacher.userId, permission: AttendancePermissions.RECORD_STUDENTS, activeRole: 'TEACHER', target: { type: GROUP_TARGET_TYPE, id: groupId }, activeEntityId })).allowed;
    expect(await asTeacher(inArea.group.id, inArea.school.id)).toBe(true);
    expect(await asTeacher(secondGroup.id, inArea.school.id)).toBe(false); // linked and teaching there, but acting in the first school
    expect(await asTeacher(secondGroup.id, outside.school.id)).toBe(true);
    expect(await asTeacher(inArea.group.id, outside.school.id)).toBe(false);
    expect(await asTeacher(inArea.group.id, null)).toBe(false);
  });
});
