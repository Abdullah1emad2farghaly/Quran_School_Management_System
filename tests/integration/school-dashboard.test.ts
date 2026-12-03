import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ClassSessionSnapshot } from '../../src/modules/24-sessions/public';
import type { AttendanceRecordSnapshot } from '../../src/modules/26-attendance/public';
import { SCHOOLS, createReportSelectorsApi } from '../helpers/report-selectors-api-harness';

/**
 * 0.76.0 `GET /schools/{id}/dashboard` over real routers, real login and `POST /auth/switch-entity`, the entity-bound Authorization Engine and the real Modules 16, 18, 19 and
 * 20 of the harness. Class sessions (Module 24) and attendance (Module 26) are rows of their in-memory repositories. The dashboard clock is 2026-10-14T13:30Z (16:30 Cairo,
 * UTC+3 that day); every assignment of the harness happens on the morning of the same day, before the 12:00Z (15:00 Cairo) session.
 */
const DATE = '2026-10-14';
const START = new Date('2026-10-14T12:00:00Z');
const dash = (schoolId: string) => `${SCHOOLS}/${schoolId}/dashboard`;

async function setup() {
  const s = await createReportSelectorsApi();
  const { t } = s;
  let seq = 0;
  /** An ACTIVE school of `organizationId` with its manager, a Teacher, a group with `students` students and ONE started session today. */
  const schoolWithDay = async (name: string, organizationId: string, students: number) => {
    const school = await t.newSchool(name, organizationId);
    const manager = await t.newSchoolManager(school.id, organizationId);
    const teacher = await t.newTeacher(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const parent = await t.newParent(school.id, manager.id);
    const studentIds: string[] = [];
    for (let i = 0; i < students; i += 1) {
      const st = await t.registerStudent(school.id, parent.id, manager.id);
      await t.groups.assignStudent(group.id, st.id, manager.id);
      studentIds.push(st.id);
    }
    const sessionId = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
    const row: ClassSessionSnapshot = {
      id: sessionId, schoolId: school.id, groupId: group.id, teacherId: teacher.id, slotId: `slot-${seq}`, occurrenceDate: DATE, scheduledStart: START,
      scheduledEnd: new Date('2026-10-14T13:00:00Z'), status: 'COMPLETED', createdAt: new Date('2026-10-14T11:45:00Z'), startedAt: START, completedAt: new Date('2026-10-14T13:00:00Z'),
      cancelledAt: null, cancelledBy: null, cancelSource: null, cancelReason: null, slotRetireReason: null,
    };
    s.classSessionRepo.rows.set(sessionId, row);
    return { school, manager, teacher, group, studentIds, sessionId };
  };
  const record = (sessionId: string, schoolId: string, groupId: string, subjectType: 'STUDENT' | 'TEACHER', subjectId: string, status: 'PRESENT' | 'ABSENT') => {
    const id = `${sessionId}-${subjectId}`;
    const r: AttendanceRecordSnapshot = {
      id, sessionId, schoolId, groupId, subjectType, subjectId, status, occurrenceDate: DATE, scheduledStart: START,
      recordedBy: 'u', recordedByRole: 'SCHOOL_MANAGER', recordedAt: START, updatedBy: 'u', updatedByRole: 'SCHOOL_MANAGER', updatedAt: START,
    };
    s.attendanceRepo.rows.set(id, r);
  };
  return { ...s, schoolWithDay, record };
}

describe('GET /schools/{id}/dashboard (0.76.0)', () => {
  it('the School Manager gets their ACTIVE school: counts, today\'s Teacher and student progress; pending stays pending after the session ended', async () => {
    const s = await setup();
    const a = await s.schoolWithDay('مدرسة الأمل', s.t.org.id, 4);
    s.record(a.sessionId, a.school.id, a.group.id, 'TEACHER', a.teacher.id, 'PRESENT');
    s.record(a.sessionId, a.school.id, a.group.id, 'STUDENT', a.studentIds[0]!, 'PRESENT');
    s.record(a.sessionId, a.school.id, a.group.id, 'STUDENT', a.studentIds[1]!, 'PRESENT');
    s.record(a.sessionId, a.school.id, a.group.id, 'STUDENT', a.studentIds[2]!, 'ABSENT');

    const res = await request(s.app).get(dash(a.school.id)).set(await s.login(a.manager));
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({
      schoolId: a.school.id,
      school: { id: a.school.id, code: a.school.code, name: 'مدرسة الأمل', status: 'ACTIVE' },
      date: DATE,
      timeZone: 'Africa/Cairo',
      generatedAt: '2026-10-14T13:30:00.000Z',
      statistics: { activeStudents: 4, activeTeachers: 1, activeGroups: 1, groupsWithOpenSession: 0 },
      teacherAttendance: { present: 1, absent: 0, pending: 0, total: 1, presentPercentage: 100, absentPercentage: 0 },
      studentAttendance: { present: 2, absent: 1, pending: 1, total: 4, presentPercentage: 50, absentPercentage: 25 },
    });
  });

  it('before the session starts the day is empty (future sessions completely excluded); a cancelled session counts only through a persisted Teacher ABSENT', async () => {
    const s = await setup();
    const a = await s.schoolWithDay('مدرسة الصباح', s.t.org.id, 2);
    const auth = await s.login(a.manager);
    s.dashboardClock.set(new Date('2026-10-14T11:59:59Z'));
    const before = await request(s.app).get(dash(a.school.id)).set(auth);
    expect([before.body.data.teacherAttendance.total, before.body.data.studentAttendance.total]).toEqual([0, 0]);
    expect(before.body.data.teacherAttendance.presentPercentage).toBe(0);
    s.dashboardClock.set(new Date('2026-10-14T12:00:00Z'));
    const atStart = await request(s.app).get(dash(a.school.id)).set(auth);
    expect([atStart.body.data.teacherAttendance.pending, atStart.body.data.studentAttendance.pending]).toEqual([1, 2]);
    const row = s.classSessionRepo.rows.get(a.sessionId)!;
    s.classSessionRepo.rows.set(a.sessionId, { ...row, status: 'CANCELLED', cancelledAt: START, cancelledBy: 'u', cancelSource: 'TEACHER', cancelReason: 'x' });
    const cancelled = await request(s.app).get(dash(a.school.id)).set(auth);
    expect([cancelled.body.data.teacherAttendance.total, cancelled.body.data.studentAttendance.total]).toEqual([0, 0]); // no Teacher ABSENT persisted: nothing invented
    // 0.77.2: once the cancellation workflow's Teacher ABSENT is persisted, it counts for the Teachers; the students stay out
    s.record(a.sessionId, a.school.id, a.group.id, 'TEACHER', a.teacher.id, 'ABSENT');
    const withAbsence = await request(s.app).get(dash(a.school.id)).set(auth);
    expect(withAbsence.body.data.teacherAttendance).toEqual({ present: 0, absent: 1, pending: 0, total: 1, presentPercentage: 0, absentPercentage: 100 });
    expect(withAbsence.body.data.studentAttendance.total).toBe(0);
  });

  it('a School Manager cannot read another school by changing the id (403, nothing of it returned); other roles and MAIN_ADMIN are refused', async () => {
    const s = await setup();
    const a = await s.schoolWithDay('مدرسة أ', s.t.org.id, 1);
    const b = await s.schoolWithDay('مدرسة ب', s.t.org.id, 1);
    const asA = await s.login(a.manager);
    const refused = await request(s.app).get(dash(b.school.id)).set(asA);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('ACCESS_DENIED');
    expect(JSON.stringify(refused.body)).not.toContain('مدرسة ب');
    for (const role of ['MAIN_ADMIN', 'TEACHER', 'PARENT', 'SUBSCRIPTION_COLLECTOR'] as const) {
      const auth = await s.login(await s.t.h.createUser({ role }));
      expect((await request(s.app).get(dash(a.school.id)).set(auth)).status, role).toBe(403);
    }
  });

  it('the Organization Manager: only schools of the ACTIVE organization; switching the organization switches what is readable; data never mixes', async () => {
    const s = await setup();
    const { t } = s;
    const other = await t.otherOrg('مؤسسة الفرقان');
    const a = await s.schoolWithDay('مدرسة المؤسسة أ', t.org.id, 3);
    const b = await s.schoolWithDay('مدرسة المؤسسة ب', other.id, 5);
    s.record(b.sessionId, b.school.id, b.group.id, 'STUDENT', b.studentIds[0]!, 'ABSENT');
    const om = await s.multiOrganizationManager([t.org.id, other.id]);
    const auth = await s.login(om);

    expect((await request(s.app).get(dash(a.school.id)).set(auth)).status).toBe(403); // no organization selected yet
    await s.switchEntity(auth, t.org.id);
    const inA = await request(s.app).get(dash(a.school.id)).set(auth);
    expect(inA.status).toBe(200);
    expect(inA.body.data.studentAttendance).toEqual({ present: 0, absent: 0, pending: 3, total: 3, presentPercentage: 0, absentPercentage: 0 });
    expect((await request(s.app).get(dash(b.school.id)).set(auth)).status).toBe(403);

    await s.switchEntity(auth, other.id);
    const inB = await request(s.app).get(dash(b.school.id)).set(auth);
    expect(inB.status).toBe(200);
    expect(inB.body.data.studentAttendance).toMatchObject({ absent: 1, pending: 4, total: 5 });
    expect(inB.body.data.statistics.activeStudents).toBe(5);
    expect((await request(s.app).get(dash(a.school.id)).set(auth)).status).toBe(403);
  });

  it('the Region Manager is NOT served by the dashboard (0.77.2), even for a school inside the active area; GET /schools/{id} is unchanged for them', async () => {
    const s = await setup();
    const { t } = s;
    const a = await s.schoolWithDay('مدرسة الإقليم', t.org.id, 1); // harness default unit V1, inside province P1 (and outside RP2)
    const person = await t.h.createUser({ role: 'REGION_MANAGER' });
    const p1 = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('P1'), actorId: t.orgAdmin.id });
    const p2 = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('RP2'), actorId: t.orgAdmin.id });
    const auth = await s.login(person);
    expect((await request(s.app).get(dash(a.school.id)).set(auth)).status).toBe(403); // two assignments, none selected
    await s.switchEntity(auth, p1.id);
    const refused = await request(s.app).get(dash(a.school.id)).set(auth);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('ACCESS_DENIED');
    expect((await request(s.app).get(`${SCHOOLS}/${a.school.id}`).set(auth)).status).toBe(200); // the other endpoint keeps its rule
    await s.switchEntity(auth, p2.id);
    expect((await request(s.app).get(dash(a.school.id)).set(auth)).status).toBe(403);
    expect((await request(s.app).get(`${SCHOOLS}/${a.school.id}`).set(auth)).status).toBe(403);
  });

  it('400 for a malformed id, 401 without a token, 403 for an unknown school (existence is not revealed)', async () => {
    const s = await setup();
    const a = await s.schoolWithDay('مدرسة الأخطاء', s.t.org.id, 1);
    const auth = await s.login(a.manager);
    expect((await request(s.app).get(dash('not-a-uuid')).set(auth)).status).toBe(400);
    expect((await request(s.app).get(dash(a.school.id))).status).toBe(401);
    expect((await request(s.app).get(dash('00000000-0000-4000-8000-000000000999')).set(auth)).status).toBe(403);
  });
});
