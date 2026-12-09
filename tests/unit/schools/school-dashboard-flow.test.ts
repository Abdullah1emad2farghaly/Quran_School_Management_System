import { describe, expect, it } from 'vitest';
import { SchoolDashboardService } from '../../../src/modules/16-schools/public';
import { createMarkTeacherAbsentOnSessionEndHandler } from '../../../src/modules/26-attendance/public';
import { createAttendanceHarness } from '../../helpers/attendance-harness';

/**
 * 0.76.0 School Manager dashboard over the REAL Modules 16-26: schedule slots (Module 23) generate the class sessions (Module 24, real job, its own clock), attendance is
 * recorded through the real Module 26 service, the automatic Teacher absence is delivered through the real Module 26 event handler, and the dashboard is wired EXACTLY like
 * `src/config/school-dashboard.ts` (public service methods only). Monday 2 November 2026; Africa/Cairo is UTC+2 then, so 09:00 Cairo = 07:00Z.
 */
const utc = (hhmm: string) => new Date(`2026-11-02T${hhmm}:00Z`);

async function setup() {
  const t = await createAttendanceHarness();
  const school = await t.newSchool('مدرسة لوحة المدير');
  const manager = await t.newSchoolManager(school.id);
  const t1 = await t.newTeacher(school.id, manager.id);
  const t2 = await t.newTeacher(school.id, manager.id, 'عمر خالد حسن');
  const gA = await t.newGroup(school.id, manager.id, { teacherId: t1.id });
  const gB = await t.newGroup(school.id, manager.id, { teacherId: t2.id });
  const gC = await t.newGroup(school.id, manager.id, { teacherId: t1.id });
  await t.schedules.addSlot(gA.id, { dayOfWeek: 'MONDAY', startTime: '09:00', endTime: '10:00' }, manager.id);
  await t.schedules.addSlot(gB.id, { dayOfWeek: 'MONDAY', startTime: '11:00', endTime: '12:00' }, manager.id);
  await t.schedules.addSlot(gC.id, { dayOfWeek: 'MONDAY', startTime: '13:00', endTime: '14:00' }, manager.id);
  const parent = await t.newParent(school.id, manager.id);
  const st = async (groupId: string) => {
    const s = await t.registerStudent(school.id, parent.id, manager.id);
    await t.groups.assignStudent(groupId, s.id, manager.id);
    return s;
  };
  const [a1, a2, a3] = [await st(gA.id), await st(gA.id), await st(gA.id)];
  const [b1, b2] = [await st(gB.id), await st(gB.id)];
  const c1 = await st(gC.id);

  // Wired like src/config/school-dashboard.ts; the dashboard reads the session clock (the same "now" as Modules 24-26).
  const dashboard = new SchoolDashboardService({
    schools: t.service,
    clock: t.sessionClock,
    sources: {
      countActiveStudents: (organizationId, schoolId) => t.students.countActiveStudentsOfSchools(organizationId, [schoolId]),
      countActiveGroups: (organizationId, schoolId) => t.groups.countActiveGroupsOfSchools(organizationId, [schoolId]),
      countActiveTeachers: (schoolId) => t.teachers.countTeachersOfSchool(schoolId),
      countGroupsWithSessionInProgress: (schoolId) => t.classSessions.countGroupsWithSessionInProgressOfSchool(schoolId),
      listStartedSessions: (schoolId, date, now) => t.classSessions.listStartedSessionsOfSchoolOnDate(schoolId, date, now),
      listAttendanceRecords: (sessionIds) => t.attendance.listStatusesOfSessions(sessionIds),
      listStudentsInGroupsAt: (points) => t.groups.listStudentsAssignedAt(points),
      listActiveStudentIds: (schoolId, ids) => t.students.listActiveStudentIdsInSchool(schoolId, ids),
    },
  });
  const actor = { role: 'SCHOOL_MANAGER' as const, activeEntityId: school.id };
  const view = () => dashboard.dashboardOf(school.id, actor);
  /** Runs the Module 24 job at `hhmm` UTC (generation + lifecycle). */
  const at = async (hhmm: string) => {
    t.sessionClock.set(utc(hhmm));
    await t.classSessions.runCycle();
  };
  const sessionOf = (groupId: string) => [...t.sessionRepo.rows.values()].find((s) => s.groupId === groupId)!;
  /** Delivers the Module 24 events the way the outbox processor does, to the real Module 26 handler (the Teacher cancellation), then runs the delayed scan the 0.79.0 job runs (a Teacher with no record 30 minutes after a COMPLETED session ended). */
  const handler = createMarkTeacherAbsentOnSessionEndHandler(() => t.attendance);
  const deliverSessionEvents = async () => {
    for (const m of t.h.store.messages.filter((x) => x.eventType === 'ClassSessionCancelled')) await handler.handle({ eventType: m.eventType, payload: JSON.parse(m.payload) } as never);
    await t.attendance.markTeacherAbsentForSessionsPastWindow({ scheduledEnd: new Date(0), id: '' }, 500);
  };
  return { t, school, manager, t1, t2, gA, gB, gC, a1, a2, a3, b1, b2, c1, view, at, sessionOf, deliverSessionEvents };
}

describe('School Manager dashboard over the real sessions, assignments and attendance', () => {
  it('general statistics: ACTIVE students, Teachers with an ACTIVE link, ACTIVE groups of this school', async () => {
    const s = await setup();
    await s.at('05:00');
    expect((await s.view()).statistics).toEqual({ activeStudents: 6, activeTeachers: 2, activeGroups: 3, groupsWithOpenSession: 0 });
    await s.t.students.deactivateStudent(s.c1.id, 'سفر', s.manager.id);
    expect((await s.view()).statistics.activeStudents).toBe(5);
  });

  it('a whole day: before any session, during A, between A and B, after B with the automatic Teacher absence, C cancelled by its Teacher (its persisted ABSENT counts)', async () => {
    const s = await setup();
    const { t } = s;

    // 08:30 Cairo: before A's threshold (08:45 Cairo); nothing has started -> all zeros
    await s.at('06:30');
    let d = await s.view();
    expect([d.date, d.teacherAttendance.total, d.studentAttendance.total, d.statistics.groupsWithOpenSession]).toEqual(['2026-11-02', 0, 0, 0]);

    // 09:30 Cairo: A started. The manager records a1 PRESENT, a2 ABSENT and the Teacher PRESENT; a3 has no record (pending, NOT absent). B and C are in the future: left out.
    await s.at('07:30');
    const A = s.sessionOf(s.gA.id).id;
    await t.attendance.setStudentAttendanceByManager(A, s.a1.id, s.manager.id, { status: 'PRESENT' });
    await t.attendance.setStudentAttendanceByManager(A, s.a2.id, s.manager.id, { status: 'ABSENT' });
    await t.attendance.setTeacherAttendanceByManager(A, s.manager.id, { status: 'PRESENT' });
    d = await s.view();
    expect(d.statistics.groupsWithOpenSession).toBe(1); // A is IN_PROGRESS
    expect(d.teacherAttendance).toEqual({ present: 1, absent: 0, pending: 0, total: 1, presentPercentage: 100, absentPercentage: 0 });
    expect(d.studentAttendance).toEqual({ present: 1, absent: 1, pending: 1, total: 3, presentPercentage: 33.33, absentPercentage: 33.33 });

    // 10:30 Cairo: A completed, B not started yet: a3 stays pending after the end (no student absence is ever inferred)
    await s.at('08:30');
    await s.deliverSessionEvents();
    d = await s.view();
    expect(d.studentAttendance).toMatchObject({ present: 1, absent: 1, pending: 1, total: 3 });
    expect(d.teacherAttendance).toMatchObject({ present: 1, total: 1 }); // the Teacher checked in: the system never overrides that
    expect(d.statistics.groupsWithOpenSession).toBe(0); // A COMPLETED, B not created yet

    // 11:30 Cairo: B in progress, nobody recorded: B's Teacher and students are pending
    await s.at('09:30');
    d = await s.view();
    expect(d.statistics.groupsWithOpenSession).toBe(1); // B is IN_PROGRESS
    expect(d.teacherAttendance).toMatchObject({ present: 1, absent: 0, pending: 1, total: 2 });
    expect(d.studentAttendance).toMatchObject({ present: 1, absent: 1, pending: 3, total: 5 });

    // 12:20 Cairo: B (11:00-12:00) completed 20 minutes ago. The Teacher may still record attendance for 30 minutes (0.79.0), so the delayed scan leaves B's Teacher pending
    await s.at('10:20');
    d = await s.view();
    expect(d.teacherAttendance).toMatchObject({ absent: 0, pending: 1, total: 2 });
    await s.deliverSessionEvents();
    d = await s.view();
    expect(d.teacherAttendance).toMatchObject({ absent: 0, pending: 1, total: 2 }); // still inside the post-end window: nothing persisted

    // 12:50 Cairo: C's session exists (threshold 12:45) and its Teacher cancels it; the existing workflow persists the Teacher's ABSENT. At 13:30 Cairo, after C's start, that ABSENT
    // counts for the Teachers (0.77.2) while C's students stay out of the student figures.
    await s.at('10:50');
    expect((await s.view()).statistics.groupsWithOpenSession).toBe(0); // 0.77.2: C is only OPEN (15 minutes before its start): NOT counted
    await t.classSessions.cancelSession(s.sessionOf(s.gC.id).id, s.t1.userId, 'ظرف طارئ');
    await s.deliverSessionEvents();
    expect([...t.attendanceRepo.rows.values()].some((r) => r.sessionId === s.sessionOf(s.gC.id).id && r.subjectType === 'TEACHER' && r.status === 'ABSENT')).toBe(true);
    expect((await s.view()).teacherAttendance).toMatchObject({ present: 1, absent: 1, pending: 0, total: 2 }); // 12:50: B's window closed at 12:30, so the scan wrote B's Teacher ABSENT; C has not started yet -> its ABSENT is not counted yet
    // 13:00 Cairo: nothing more to write for B (idempotent)
    await s.at('11:00');
    await s.deliverSessionEvents();
    await s.at('11:30');
    d = await s.view();
    expect(d.teacherAttendance).toEqual({ present: 1, absent: 2, pending: 0, total: 3, presentPercentage: 33.33, absentPercentage: 66.67 });
    expect(d.studentAttendance).toMatchObject({ pending: 3, absent: 1, total: 5 }); // c1 (group C) is not counted: C is cancelled; B's students: still pending, never absent
    expect(d.statistics.groupsWithOpenSession).toBe(0); // C CANCELLED
  });

  it('assignment history and lifecycle (0.77.2): membership at the session start decides, never a record; an archived student without a record leaves the count', async () => {
    const s = await setup();
    const { t } = s;
    await s.at('07:30'); // A started
    const A = s.sessionOf(s.gA.id).id;
    await t.attendance.setStudentAttendanceByManager(A, s.a1.id, s.manager.id, { status: 'PRESENT' });
    // a1 then moves from A to B. The Groups clock records the move BEFORE today's sessions, so per the assignment history a1 was already in B at A's start: A's record of a1
    // is ignored (a record never decides membership) and a1 is counted once, in B, where nothing is recorded: pending.
    await t.groups.moveStudent(s.gA.id, s.a1.id, s.gB.id, s.manager.id, 'نقل إلى مجموعة أخرى');
    await s.at('09:30'); // B started
    let d = await s.view();
    const ids = new Set([s.a1.id, s.a2.id, s.a3.id, s.b1.id, s.b2.id]);
    expect(d.studentAttendance.total).toBe(ids.size);
    expect(d.studentAttendance).toMatchObject({ present: 0, absent: 0, pending: 5 });

    // a3 is archived (no record): no longer expected
    await t.students.archiveStudent(s.a3.id, 'انتقل', s.manager.id);
    d = await s.view();
    expect(d.studentAttendance).toMatchObject({ present: 0, pending: 4, total: 4 });
  });

  it('another school\'s sessions and attendance never appear', async () => {
    const s = await setup();
    const { t } = s;
    const other = await t.newSchool('مدرسة أخرى');
    const otherManager = await t.newSchoolManager(other.id);
    const otherTeacher = await t.newTeacher(other.id, otherManager.id, 'سامي علي محمود');
    const og = await t.newGroup(other.id, otherManager.id, { teacherId: otherTeacher.id });
    await t.schedules.addSlot(og.id, { dayOfWeek: 'MONDAY', startTime: '09:00', endTime: '10:00' }, otherManager.id);
    await s.at('07:30');
    const d = await s.view();
    expect(d.teacherAttendance.total).toBe(1); // only A of this school
    expect(d.statistics.activeGroups).toBe(3);
  });
});
