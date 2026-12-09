import { describe, expect, it } from 'vitest';
import { AttendancePermissions } from '../../../src/modules/26-attendance/public';
import { GROUP_TARGET_TYPE } from '../../../src/modules/20-groups/public';
import { SUBSTITUTE_WINDOW_AFTER_END_MINUTES } from '../../../src/modules/24-sessions/public';
import { POST_SESSION_WINDOW_MINUTES } from '../../../src/modules/25-smart-guard/public';
import { createAttendanceHarness } from '../../helpers/attendance-harness';

/**
 * 0.82.0 (owner decision of 2026-12-09): a School Manager assigns a substitute Teacher to ONE session (the group's Teacher is recorded ABSENT), may remove it again (the group's
 * Teacher arrived late: recorded PRESENT), and the substitute acts in that session only. Over the REAL Modules 20, 23, 24, 25 and 26.
 */
const THRESHOLD = new Date('2026-11-02T15:45:00Z'); // Monday; the 18:00 Cairo (UTC+2) slot runs 16:00Z-17:00Z
const DURING = new Date('2026-11-02T16:10:00Z');
const GPS = { latitude: 30.0444 + 0.0004, longitude: 31.2357, accuracyMeters: 10 };
const code = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: { code?: string }) => e.code ?? String(e));

async function setup() {
  const t = await createAttendanceHarness();
  const school = await t.newSchool('مدرسة أ');
  const manager = await t.newSchoolManager(school.id);
  const teacher = await t.newTeacher(school.id, manager.id);
  const substitute = await t.newTeacher(school.id, manager.id, 'سعيد محمود علي');
  const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
  const parent = await t.newParent(school.id, manager.id);
  const student = await t.registerStudent(school.id, parent.id, manager.id);
  await t.groups.assignStudent(group.id, student.id, manager.id);
  await t.schedules.addSlot(group.id, { dayOfWeek: 'MONDAY', startTime: '18:00', endTime: '19:00' }, manager.id);
  t.sessionClock.set(THRESHOLD);
  await t.classSessions.generateDueSessions();
  const sessionId = [...t.sessionRepo.rows.keys()][0]!;
  const teacherAttendance = (teacherId: string) => [...t.attendanceRepo.rows.values()].find((r) => r.subjectType === 'TEACHER' && r.subjectId === teacherId);
  const can = async (userId: string, permission: string) =>
    (await t.engine.authorize({ userId, permission, activeRole: 'TEACHER', target: { type: GROUP_TARGET_TYPE, id: group.id }, activeEntityId: school.id })).allowed;
  return { t, school, manager, teacher, substitute, group, student, sessionId, teacherAttendance, can };
}

describe('0.82.0 substitute Teacher of one session', () => {
  it('assigning records the group\'s Teacher ABSENT, stores the substitute with history, publishes the event, and the substitute becomes the acting Teacher', async () => {
    const { t, manager, teacher, substitute, sessionId, teacherAttendance, student } = await setup();
    t.sessionClock.set(DURING);
    const result = await t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: substitute.id, reason: 'المعلم لم يحضر' });
    expect(result).toMatchObject({ sessionId, groupTeacherId: teacher.id, substituteTeacherId: substitute.id, groupTeacherAttendance: { subjectId: teacher.id, status: 'ABSENT', recordedByRole: 'SCHOOL_MANAGER' } });
    expect((await t.classSessions.getSession(sessionId)).substituteTeacherId).toBe(substitute.id);
    expect(teacherAttendance(teacher.id)?.status).toBe('ABSENT');
    expect((await t.classSessions.listSubstitutions(sessionId)).map((e) => [e.action, e.substituteTeacherId, e.reason])).toEqual([['ASSIGNED', substitute.id, 'المعلم لم يحضر']]);
    expect(t.h.store.messages.some((m) => m.eventType === 'ClassSessionSubstituteAssigned')).toBe(true);

    // the substitute acts (Smart Guard); the group's Teacher does not; the substitute does not check in
    await t.attendance.recordStudentAttendance(sessionId, substitute.userId, { gps: GPS, records: [{ studentId: student.id, status: 'PRESENT' }] });
    expect(await code(t.attendance.recordStudentAttendance(sessionId, teacher.userId, { gps: GPS, records: [{ studentId: student.id, status: 'PRESENT' }] }))).toBe('SMART_GUARD_NOT_SESSION_TEACHER');
    expect(await code(t.attendance.checkInTeacher(sessionId, substitute.userId, { gps: GPS }))).toBe('ATTENDANCE_SUBSTITUTE_CHECK_IN_NOT_NEEDED');
    expect(await code(t.attendance.checkInTeacher(sessionId, teacher.userId, { gps: GPS }))).toBe('SMART_GUARD_NOT_SESSION_TEACHER');
    // while a substitute covers the session: no direct PRESENT for the group's Teacher, no cancellation by them
    expect(await code(t.attendance.setTeacherAttendanceByManager(sessionId, manager.id, { status: 'PRESENT', reason: 'x' }))).toBe('ATTENDANCE_SUBSTITUTE_ACTIVE');
    expect(await code(t.classSessions.cancelSession(sessionId, teacher.userId, 'سبب'))).toBe('CLASS_SESSION_SUBSTITUTE_ACTIVE');
    // both read the session's attendance; it shows the substitute
    expect((await t.attendance.getSessionAttendance(sessionId, substitute.userId)).substituteTeacherId).toBe(substitute.id);
    expect((await t.attendance.getSessionAttendance(sessionId, teacher.userId)).teacher?.status).toBe('ABSENT');
    // the substitute lists the session among their own
    expect((await t.classSessions.listOwnSessions(substitute.userId, { page: { page: 1, pageSize: 20 } })).items.map((s) => s.id)).toEqual([sessionId]);
  });

  it('the group resolver lets the substitute act as the group\'s Teacher only while the session window is open', async () => {
    const { t, manager, substitute, sessionId, can } = await setup();
    t.sessionClock.set(DURING);
    expect(await can(substitute.userId, AttendancePermissions.RECORD_STUDENTS)).toBe(false);
    await t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: substitute.id });
    expect(await can(substitute.userId, AttendancePermissions.RECORD_STUDENTS)).toBe(true);
    t.sessionClock.set(new Date('2026-11-02T17:31:00Z')); // 31 minutes after the scheduled end
    await t.classSessions.advanceDueSessions();
    expect(await can(substitute.userId, AttendancePermissions.RECORD_STUDENTS)).toBe(false);
  });

  it('removing records the group\'s Teacher PRESENT (a correction), the group\'s Teacher acts again, and the removed substitute is not counted', async () => {
    const { t, school, manager, teacher, substitute, sessionId, teacherAttendance, student } = await setup();
    t.sessionClock.set(DURING);
    await t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: substitute.id });
    const counted = () => t.classSessions.countSubstituteSessionsForReport({ teacherId: substitute.id, schoolIds: [school.id] });
    expect((await counted()).map((r) => r.sessions)).toEqual([1]);
    const removed = await t.attendance.removeSubstitute(sessionId, manager.id, { reason: 'حضر متأخرًا' });
    expect(removed).toMatchObject({ substituteTeacherId: null, groupTeacherAttendance: { subjectId: teacher.id, status: 'PRESENT' } });
    expect(teacherAttendance(teacher.id)?.status).toBe('PRESENT');
    expect(await t.attendance.listCorrectionsOfSession(sessionId)).toHaveLength(1); // ABSENT -> PRESENT, with its reason
    expect((await t.classSessions.getSession(sessionId)).substituteTeacherId).toBeNull();
    expect((await t.classSessions.listSubstitutions(sessionId)).map((e) => e.action)).toEqual(['ASSIGNED', 'REMOVED']);
    expect(await counted()).toEqual([]);
    await t.attendance.recordStudentAttendance(sessionId, teacher.userId, { gps: GPS, records: [{ studentId: student.id, status: 'PRESENT' }] });
    expect(await code(t.attendance.recordStudentAttendance(sessionId, substitute.userId, { gps: GPS, records: [{ studentId: student.id, status: 'ABSENT', reason: 'x' }] }))).toBe('SMART_GUARD_NOT_SESSION_TEACHER');
    expect(await code(t.attendance.removeSubstitute(sessionId, manager.id))).toBe('CLASS_SESSION_NO_SUBSTITUTE');
  });

  it('refuses: a second substitute, the group\'s own Teacher, a Teacher of another school, a busy Teacher; nothing is written', async () => {
    const { t, manager, teacher, substitute, sessionId, school } = await setup();
    t.sessionClock.set(DURING);
    expect(await code(t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: teacher.id }))).toBe('CLASS_SESSION_SUBSTITUTE_NOT_ELIGIBLE');
    const otherSchool = await t.newSchool('مدرسة ب');
    const otherManager = await t.newSchoolManager(otherSchool.id);
    const stranger = await t.newTeacher(otherSchool.id, otherManager.id, 'منير سامي فؤاد');
    expect(await code(t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: stranger.id }))).toBe('CLASS_SESSION_SUBSTITUTE_NOT_ELIGIBLE');
    // a Teacher with their own group slot at the same time is busy
    const busy = await t.newTeacher(school.id, manager.id, 'وليد ياسر كمال');
    const busyGroup = await t.newGroup(school.id, manager.id, { teacherId: busy.id });
    await t.schedules.addSlot(busyGroup.id, { dayOfWeek: 'MONDAY', startTime: '18:30', endTime: '19:30' }, manager.id);
    expect(await code(t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: busy.id }))).toBe('CLASS_SESSION_SUBSTITUTE_BUSY');
    expect(await code(t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: '' }))).toBe('ATTENDANCE_INVALID_RECORD');
    expect([...t.attendanceRepo.rows.values()]).toHaveLength(0);
    expect(await t.classSessions.listSubstitutions(sessionId)).toEqual([]);
    await t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: substitute.id });
    expect(await code(t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: busy.id }))).toBe('CLASS_SESSION_SUBSTITUTE_ALREADY_ASSIGNED');
  });

  it('the window: from the session opening until 30 minutes after its end; never for a cancelled session', async () => {
    const { t, manager, teacher, substitute, sessionId } = await setup();
    t.sessionClock.set(new Date('2026-11-02T17:30:00Z')); // exactly 30 minutes after the end
    await t.classSessions.advanceDueSessions();
    expect((await t.attendance.assignSubstitute(sessionId, manager.id, { teacherId: substitute.id })).substituteTeacherId).toBe(substitute.id);
    t.sessionClock.set(new Date('2026-11-02T17:30:01Z'));
    expect(await code(t.attendance.removeSubstitute(sessionId, manager.id))).toBe('CLASS_SESSION_SUBSTITUTE_WINDOW_CLOSED');

    const next = await setup();
    next.t.sessionClock.set(DURING);
    await next.t.classSessions.cancelSession(next.sessionId, next.teacher.userId, 'ظرف طارئ');
    expect(await code(next.t.attendance.assignSubstitute(next.sessionId, next.manager.id, { teacherId: next.substitute.id }))).toBe('CLASS_SESSION_SUBSTITUTE_WINDOW_CLOSED');
    expect(teacher.id).not.toBe(substitute.id);
  });

  it('the substitute window equals Smart Guard\'s post-session window', () => {
    expect(SUBSTITUTE_WINDOW_AFTER_END_MINUTES).toBe(POST_SESSION_WINDOW_MINUTES);
  });
});
