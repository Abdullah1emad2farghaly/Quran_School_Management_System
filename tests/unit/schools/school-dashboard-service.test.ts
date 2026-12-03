import { describe, expect, it } from 'vitest';
import { AppError, FixedClock } from '../../../src/modules/00-shared-kernel/public';
import {
  SchoolDashboardService,
  dashboardPercentage,
  summarizeDashboardAttendance,
  type DashboardAttendanceRecord,
  type SchoolDashboardSources,
  type SchoolDashboardDto,
} from '../../../src/modules/16-schools/public';

/**
 * 0.76.0 School Manager dashboard (`SchoolDashboardService`), with a frozen clock over a small in-memory "school day". The session source applies exactly the rule of the real
 * repositories (this school, this business date, not CANCELLED, scheduled start <= now), so every case below goes through the service's own counting.
 * December 2026: Africa/Cairo is UTC+2 (no daylight saving), so 10:00 Cairo = 08:00Z.
 */

const SCHOOL = 'school-1';
const OTHER_SCHOOL = 'school-2';
const ORG = 'org-1';
const SM = { role: 'SCHOOL_MANAGER', activeEntityId: SCHOOL } as const;
const cairo = (date: string, hhmm: string) => {
  // Fixed UTC+2 for the dates used here (winter), so the test does not depend on the code under test for its own expectations.
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), h! - 2, m!));
};
const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

interface WorldSession {
  id: string;
  schoolId?: string;
  groupId: string;
  teacherId: string;
  date: string;
  start: Date;
  status?: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
}
interface World {
  sessions: WorldSession[];
  records: DashboardAttendanceRecord[];
  /** group -> periods of students. */
  assignments: Array<{ groupId: string; studentId: string; from: Date; to?: Date }>;
  /** Student id -> current status (missing = unknown). */
  studentStatus: Record<string, 'ACTIVE' | 'INACTIVE' | 'ARCHIVED'>;
  counts?: { students?: number; groups?: number; teachers?: number; openGroups?: number };
}

function fixture(world: World, now: Date, schoolOverrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const sources: SchoolDashboardSources = {
    countActiveStudents: async (org, school) => (calls.push(`students:${org}:${school}`), world.counts?.students ?? 0),
    countActiveGroups: async (org, school) => (calls.push(`groups:${org}:${school}`), world.counts?.groups ?? 0),
    countActiveTeachers: async (school) => (calls.push(`teachers:${school}`), world.counts?.teachers ?? 0),
    countGroupsWithSessionInProgress: async (school) => (calls.push(`open-groups:${school}`), world.counts?.openGroups ?? 0),
    listStartedSessions: async (schoolId, date, at) => {
      calls.push(`sessions:${schoolId}:${date}`);
      return world.sessions
        .filter((s) => (s.schoolId ?? SCHOOL) === schoolId && s.date === date && s.start.getTime() <= at.getTime())
        .map((s) => ({ id: s.id, groupId: s.groupId, teacherId: s.teacherId, scheduledStart: s.start, status: s.status ?? 'IN_PROGRESS' }));
    },
    listAttendanceRecords: async (ids) => (calls.push('records'), world.records.filter((r) => ids.includes(r.sessionId))),
    listStudentsInGroupsAt: async (points) => {
      calls.push('roster');
      const out: Array<{ groupId: string; at: Date; studentId: string }> = [];
      for (const p of points) {
        for (const a of world.assignments) {
          if (a.groupId === p.groupId && a.from.getTime() <= p.at.getTime() && (a.to === undefined || a.to.getTime() > p.at.getTime())) out.push({ groupId: p.groupId, at: p.at, studentId: a.studentId });
        }
      }
      return out;
    },
    listActiveStudentIds: async (_school, ids) => (calls.push('active'), ids.filter((id) => (world.studentStatus[id] ?? 'ACTIVE') === 'ACTIVE')),
  };
  const school = { id: SCHOOL, code: 'SC-000001', name: 'مدرسة النور', status: 'ACTIVE', organizationId: ORG, ...schoolOverrides };
  const service = new SchoolDashboardService({
    schools: { findById: async (id) => (calls.push(`school:${id}`), id === SCHOOL ? (school as never) : undefined) },
    sources,
    clock: new FixedClock(now),
  });
  return { service, calls, run: (actor: unknown = SM) => service.dashboardOf(SCHOOL, actor as never) };
}

const teacherRecord = (sessionId: string, teacherId: string, status: 'PRESENT' | 'ABSENT'): DashboardAttendanceRecord => ({ sessionId, subjectType: 'TEACHER', subjectId: teacherId, status });
const studentRecord = (sessionId: string, studentId: string, status: 'PRESENT' | 'ABSENT'): DashboardAttendanceRecord => ({ sessionId, subjectType: 'STUDENT', subjectId: studentId, status });
const empty = { present: 0, absent: 0, pending: 0, total: 0, presentPercentage: 0, absentPercentage: 0 };
const DAY = '2026-12-01';
const EARLY = cairo(DAY, '06:00'); // every assignment below starts before the day's sessions

/** `n` students `${prefix}1..n` assigned to `groupId` from EARLY. */
const students = (groupId: string, prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ groupId, studentId: `${prefix}${i + 1}`, from: EARLY }));

describe('teacher attendance: one occurrence per eligible teacher-session', () => {
  const base = (records: DashboardAttendanceRecord[], extra: WorldSession[] = []): World => ({
    sessions: [{ id: 'a', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') }, ...extra],
    records,
    assignments: [],
    studentStatus: {},
  });

  it('A1/A2/A3: PRESENT record -> present, ABSENT record -> absent, started without a record -> pending', async () => {
    const now = cairo(DAY, '10:00');
    expect((await fixture(base([teacherRecord('a', 't1', 'PRESENT')]), now).run()).teacherAttendance).toEqual({ present: 1, absent: 0, pending: 0, total: 1, presentPercentage: 100, absentPercentage: 0 });
    expect((await fixture(base([teacherRecord('a', 't1', 'ABSENT')]), now).run()).teacherAttendance).toEqual({ present: 0, absent: 1, pending: 0, total: 1, presentPercentage: 0, absentPercentage: 100 });
    expect((await fixture(base([]), now).run()).teacherAttendance).toEqual({ present: 0, absent: 0, pending: 1, total: 1, presentPercentage: 0, absentPercentage: 0 });
  });

  it('A4: a future session is excluded completely (neither absent nor pending nor in the total)', async () => {
    const world = base([teacherRecord('a', 't1', 'PRESENT')], [{ id: 'b', groupId: 'gB', teacherId: 't2', date: DAY, start: cairo(DAY, '11:00') }]);
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toEqual({ present: 1, absent: 0, pending: 0, total: 1, presentPercentage: 100, absentPercentage: 0 });
  });

  it('A5: a Teacher with three sessions today counts three times', async () => {
    const world: World = {
      sessions: [
        { id: 's1', groupId: 'g1', teacherId: 't1', date: DAY, start: cairo(DAY, '08:00') },
        { id: 's2', groupId: 'g2', teacherId: 't1', date: DAY, start: cairo(DAY, '10:00') },
        { id: 's3', groupId: 'g3', teacherId: 't1', date: DAY, start: cairo(DAY, '12:00') },
      ],
      records: [teacherRecord('s1', 't1', 'PRESENT'), teacherRecord('s2', 't1', 'ABSENT')],
      assignments: [],
      studentStatus: {},
    };
    const out = await fixture(world, cairo(DAY, '13:00')).run();
    expect(out.teacherAttendance).toEqual({ present: 1, absent: 1, pending: 1, total: 3, presentPercentage: 33.33, absentPercentage: 33.33 });
  });

  it('A7: a session of another date is excluded', async () => {
    const world = base([], [{ id: 'y', groupId: 'gY', teacherId: 't4', date: '2026-11-30', start: cairo('2026-11-30', '09:00'), status: 'COMPLETED' }]);
    world.records.push(teacherRecord('y', 't4', 'ABSENT'));
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toEqual({ present: 0, absent: 0, pending: 1, total: 1, presentPercentage: 0, absentPercentage: 0 });
  });

  it('A6a (0.77.2): a CANCELLED session WITH a persisted Teacher ABSENT counts as an absence', async () => {
    const world = base([teacherRecord('a', 't1', 'PRESENT')], [{ id: 'c', groupId: 'gC', teacherId: 't3', date: DAY, start: cairo(DAY, '08:00'), status: 'CANCELLED' }]);
    world.records.push(teacherRecord('c', 't3', 'ABSENT')); // what the cancellation workflow records when the Teacher cancels
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toEqual({ present: 1, absent: 1, pending: 0, total: 2, presentPercentage: 50, absentPercentage: 50 });
  });

  it('A6b (0.77.2): a CANCELLED session WITHOUT a persisted Teacher ABSENT is left out (no absence invented, not pending)', async () => {
    const world = base([], [{ id: 'c', groupId: 'gC', teacherId: 't3', date: DAY, start: cairo(DAY, '08:00'), status: 'CANCELLED' }]);
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toEqual({ present: 0, absent: 0, pending: 1, total: 1, presentPercentage: 0, absentPercentage: 0 });
    // only an ABSENT of THAT session's Teacher counts (another subject's record is not the Teacher's)
    world.records.push(teacherRecord('c', 'someone-else', 'ABSENT'), studentRecord('c', 't3', 'ABSENT'));
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toMatchObject({ absent: 0, total: 1 });
  });

  it('A6c (0.77.2): a CANCELLED session whose scheduled start has not arrived is left out even with a persisted ABSENT (future sessions never count)', async () => {
    const world = base([], [{ id: 'c', groupId: 'gC', teacherId: 't3', date: DAY, start: cairo(DAY, '11:00'), status: 'CANCELLED' }]);
    world.records.push(teacherRecord('c', 't3', 'ABSENT')); // the Teacher cancelled before the start
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toMatchObject({ absent: 0, pending: 1, total: 1 });
    expect((await fixture(world, cairo(DAY, '11:00')).run()).teacherAttendance).toMatchObject({ absent: 1, pending: 1, total: 2 }); // once the start arrives
  });

  it('A8/A9: the automatic ABSENT counts once persisted; a session that has ended but whose absence is not persisted yet stays pending', async () => {
    const ended = { id: 'e', groupId: 'gE', teacherId: 't5', date: DAY, start: cairo(DAY, '08:00'), status: 'COMPLETED' as const };
    const persisted = await fixture({ sessions: [ended], records: [teacherRecord('e', 't5', 'ABSENT')], assignments: [], studentStatus: {} }, cairo(DAY, '10:00')).run();
    expect(persisted.teacherAttendance).toMatchObject({ absent: 1, pending: 0, total: 1 });
    const notYet = await fixture({ sessions: [ended], records: [], assignments: [], studentStatus: {} }, cairo(DAY, '10:00')).run();
    expect(notYet.teacherAttendance).toMatchObject({ absent: 0, pending: 1, total: 1 });
  });

  it('only the session Teacher\'s record counts for that session (a record of a student or of another subject is not the Teacher\'s)', async () => {
    const world = base([studentRecord('a', 't1', 'PRESENT'), teacherRecord('a', 'someone-else', 'PRESENT')]);
    expect((await fixture(world, cairo(DAY, '10:00')).run()).teacherAttendance).toMatchObject({ present: 0, pending: 1, total: 1 });
  });

  it('A10/A12: no eligible session -> all zeros, percentages 0 (no division by zero)', async () => {
    const out = await fixture({ sessions: [], records: [], assignments: [], studentStatus: {} }, cairo(DAY, '10:00')).run();
    expect(out.teacherAttendance).toEqual(empty);
    expect(out.studentAttendance).toEqual(empty);
  });

  it('A11: percentages of the total, rounded half-up to 2 decimals (8 / 2 / 1 of 11)', async () => {
    const sessions: WorldSession[] = Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, groupId: `g${i}`, teacherId: `t${i}`, date: DAY, start: cairo(DAY, '08:00') }));
    const records = [...sessions.slice(0, 8).map((s) => teacherRecord(s.id, s.teacherId, 'PRESENT')), ...sessions.slice(8, 10).map((s) => teacherRecord(s.id, s.teacherId, 'ABSENT'))];
    const out = await fixture({ sessions, records, assignments: [], studentStatus: {} }, cairo(DAY, '10:00')).run();
    expect(out.teacherAttendance).toEqual({ present: 8, absent: 2, pending: 1, total: 11, presentPercentage: 72.73, absentPercentage: 18.18 });
  });
});

describe('student attendance: each eligible student once per day', () => {
  it('B5 (the time-aware example): at 10:00 only Group A counts; 15 PRESENT, 3 ABSENT, 2 without a record of 20; B and C are left out', async () => {
    const world: World = {
      sessions: [
        { id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') },
        { id: 'B', groupId: 'gB', teacherId: 't2', date: DAY, start: cairo(DAY, '11:00') },
        { id: 'C', groupId: 'gC', teacherId: 't3', date: DAY, start: cairo(DAY, '13:00') },
      ],
      records: [
        ...Array.from({ length: 15 }, (_, i) => studentRecord('A', `a${i + 1}`, 'PRESENT')),
        ...Array.from({ length: 3 }, (_, i) => studentRecord('A', `a${i + 16}`, 'ABSENT')),
      ],
      assignments: [...students('gA', 'a', 20), ...students('gB', 'b', 15), ...students('gC', 'c', 10)],
      studentStatus: {},
    };
    const out = await fixture(world, cairo(DAY, '10:00')).run();
    expect(out.studentAttendance).toEqual({ present: 15, absent: 3, pending: 2, total: 20, presentPercentage: 75, absentPercentage: 15 });
    expect(out.teacherAttendance).toEqual({ present: 0, absent: 0, pending: 1, total: 1, presentPercentage: 0, absentPercentage: 0 });
  });

  it('B1/B2/B3: PRESENT, ABSENT and no record (pending) for students of a started session; ending the session never turns pending into absent', async () => {
    const world: World = {
      sessions: [{ id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '08:00'), status: 'COMPLETED' }],
      records: [studentRecord('A', 'a1', 'PRESENT'), studentRecord('A', 'a2', 'ABSENT')],
      assignments: students('gA', 'a', 3),
      studentStatus: {},
    };
    expect((await fixture(world, cairo(DAY, '12:00')).run()).studentAttendance).toEqual({ present: 1, absent: 1, pending: 1, total: 3, presentPercentage: 33.33, absentPercentage: 33.33 });
  });

  it('B4/B7/B10: students of a future group, of a cancelled session and of another date are not counted at all', async () => {
    const world: World = {
      sessions: [
        { id: 'F', groupId: 'gF', teacherId: 't1', date: DAY, start: cairo(DAY, '11:00') },
        { id: 'X', groupId: 'gX', teacherId: 't2', date: DAY, start: cairo(DAY, '08:00'), status: 'CANCELLED' },
        { id: 'Y', groupId: 'gY', teacherId: 't3', date: '2026-11-30', start: cairo('2026-11-30', '08:00'), status: 'COMPLETED' },
      ],
      records: [studentRecord('Y', 'y1', 'ABSENT'), studentRecord('X', 'x1', 'PRESENT'), studentRecord('X', 'x2', 'ABSENT')], // records taken before X was cancelled
      assignments: [...students('gF', 'f', 5), ...students('gX', 'x', 5), ...students('gY', 'y', 5)],
      studentStatus: {},
    };
    const out = await fixture(world, cairo(DAY, '10:00')).run();
    expect(out.studentAttendance).toEqual(empty); // the cancelled session's students are left out, records included
    expect(out.teacherAttendance).toEqual(empty); // X has no Teacher ABSENT: left out
  });

  it('B6a (0.77.2): moved from A to B BEFORE A\'s start -> counted in B\'s session only, never in A\'s; a record in A does not put the student back in A', async () => {
    const world: World = {
      sessions: [
        { id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') },
        { id: 'B', groupId: 'gB', teacherId: 't2', date: DAY, start: cairo(DAY, '09:30') },
      ],
      records: [studentRecord('A', 's1', 'PRESENT')], // a record in the OLD group's session (not a member at its start): ignored
      assignments: [
        { groupId: 'gA', studentId: 's1', from: EARLY, to: cairo(DAY, '08:30') },
        { groupId: 'gB', studentId: 's1', from: cairo(DAY, '08:30') },
      ],
      studentStatus: {},
    };
    // 09:15: A started, B not yet. s1 left A at 08:30: not in A's session -> not counted at all
    expect((await fixture(world, cairo(DAY, '09:15')).run()).studentAttendance).toEqual(empty);
    // 10:00: B started: s1 is B's member -> pending in B (A's record is ignored)
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toMatchObject({ present: 0, pending: 1, total: 1 });
    world.records.push(studentRecord('B', 's1', 'ABSENT'));
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toMatchObject({ present: 0, absent: 1, pending: 0, total: 1 });
  });

  it('B6b (0.77.2): moved from A to B AFTER A\'s start -> counted in A\'s session; not in B before the move was made', async () => {
    const world: World = {
      sessions: [
        { id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') },
        { id: 'B', groupId: 'gB', teacherId: 't2', date: DAY, start: cairo(DAY, '08:00') }, // B's session started BEFORE the move
      ],
      records: [studentRecord('A', 's1', 'PRESENT'), studentRecord('B', 's1', 'ABSENT')], // a B record although s1 joined B after B's start: ignored
      assignments: [
        { groupId: 'gA', studentId: 's1', from: EARLY, to: cairo(DAY, '09:30') },
        { groupId: 'gB', studentId: 's1', from: cairo(DAY, '09:30') },
      ],
      studentStatus: {},
    };
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toEqual({ present: 1, absent: 0, pending: 0, total: 1, presentPercentage: 100, absentPercentage: 0 });
  });

  it('B10 (0.77.2): a record without a covering membership period is not counted; nothing is inferred from records or from the latest record', async () => {
    const world: World = {
      sessions: [{ id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') }],
      records: [studentRecord('A', 'ghost', 'PRESENT'), studentRecord('A', 'member', 'ABSENT')],
      assignments: [{ groupId: 'gA', studentId: 'member', from: EARLY }], // 'ghost' has no period in gA at all
      studentStatus: {},
    };
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toEqual({ present: 0, absent: 1, pending: 0, total: 1, presentPercentage: 0, absentPercentage: 100 });
  });

  it('B6c/B8-9: a student who was a member of two of today\'s sessions (moved between their starts) is counted ONCE, never in both: latest recorded status, pending when none', async () => {
    const moved = (recordsFor: DashboardAttendanceRecord[]): World => ({
      sessions: [
        { id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '08:00') },
        { id: 'B', groupId: 'gB', teacherId: 't2', date: DAY, start: cairo(DAY, '11:00') },
      ],
      records: recordsFor,
      // s1 was in A from early, moved to B at 10:00 (so expected in A at 08:00 and in B at 11:00)
      assignments: [
        { groupId: 'gA', studentId: 's1', from: EARLY, to: cairo(DAY, '10:00') },
        { groupId: 'gB', studentId: 's1', from: cairo(DAY, '10:00') },
      ],
      studentStatus: {},
    });
    const at = cairo(DAY, '12:00');
    expect((await fixture(moved([studentRecord('A', 's1', 'PRESENT')]), at).run()).studentAttendance).toMatchObject({ present: 1, absent: 0, pending: 0, total: 1 });
    expect((await fixture(moved([studentRecord('A', 's1', 'PRESENT'), studentRecord('B', 's1', 'ABSENT')]), at).run()).studentAttendance).toMatchObject({ present: 0, absent: 1, pending: 0, total: 1 });
    expect((await fixture(moved([studentRecord('A', 's1', 'ABSENT'), studentRecord('B', 's1', 'PRESENT')]), at).run()).studentAttendance).toMatchObject({ present: 1, absent: 0, total: 1 });
    expect((await fixture(moved([]), at).run()).studentAttendance).toMatchObject({ pending: 1, total: 1 });
    // before B starts, s1 is only expected in A
    expect((await fixture(moved([]), cairo(DAY, '10:30')).run()).studentAttendance).toMatchObject({ pending: 1, total: 1 });
  });

  it('B-status: a member that is INACTIVE or ARCHIVED now and has no record is not expected; a member WITH a record is counted', async () => {
    const world: World = {
      sessions: [{ id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '08:00') }],
      records: [studentRecord('A', 'inactive-recorded', 'PRESENT')],
      assignments: [
        { groupId: 'gA', studentId: 'active', from: EARLY },
        { groupId: 'gA', studentId: 'inactive', from: EARLY },
        { groupId: 'gA', studentId: 'archived', from: EARLY, to: cairo(DAY, '09:00') }, // archived after the start: its period ended then
        { groupId: 'gA', studentId: 'inactive-recorded', from: EARLY },
      ],
      studentStatus: { inactive: 'INACTIVE', archived: 'ARCHIVED', 'inactive-recorded': 'INACTIVE' },
    };
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toEqual({ present: 1, absent: 0, pending: 1, total: 2, presentPercentage: 50, absentPercentage: 0 });
  });

  it('B9: assignment history decides who a session expects: removed before the start -> not expected; removed after the start -> still expected; assigned after the start -> not expected', async () => {
    const world: World = {
      sessions: [{ id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') }],
      records: [],
      assignments: [
        { groupId: 'gA', studentId: 'removed-before', from: EARLY, to: cairo(DAY, '08:59') },
        { groupId: 'gA', studentId: 'removed-after', from: EARLY, to: cairo(DAY, '09:30') },
        { groupId: 'gA', studentId: 'assigned-at-start', from: cairo(DAY, '09:00') },
        { groupId: 'gA', studentId: 'assigned-after', from: cairo(DAY, '09:01') },
      ],
      studentStatus: {},
    };
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toMatchObject({ pending: 2, total: 2 });
  });

  it('B11/B13: no eligible student session -> all zeros', async () => {
    const out = await fixture({ sessions: [{ id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '08:00') }], records: [], assignments: [], studentStatus: {} }, cairo(DAY, '10:00')).run();
    expect(out.studentAttendance).toEqual(empty);
    expect(out.teacherAttendance.total).toBe(1);
  });

  it('B12: percentages (170 / 20 / 10 of 200 -> 85 / 10)', async () => {
    const world: World = {
      sessions: [{ id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '08:00') }],
      records: [
        ...Array.from({ length: 170 }, (_, i) => studentRecord('A', `a${i + 1}`, 'PRESENT')),
        ...Array.from({ length: 20 }, (_, i) => studentRecord('A', `a${i + 171}`, 'ABSENT')),
      ],
      assignments: students('gA', 'a', 200),
      studentStatus: {},
    };
    expect((await fixture(world, cairo(DAY, '10:00')).run()).studentAttendance).toEqual({ present: 170, absent: 20, pending: 10, total: 200, presentPercentage: 85, absentPercentage: 10 });
  });
});

describe('time-aware calculation (frozen clock)', () => {
  const day = (): World => ({
    sessions: [
      { id: 'A', groupId: 'gA', teacherId: 't1', date: DAY, start: cairo(DAY, '09:00') },
      { id: 'B', groupId: 'gB', teacherId: 't2', date: DAY, start: cairo(DAY, '13:00') },
    ],
    records: [teacherRecord('A', 't1', 'PRESENT'), studentRecord('A', 'a1', 'PRESENT')],
    assignments: [...students('gA', 'a', 2), ...students('gB', 'b', 3)],
    studentStatus: {},
  });
  const at = async (hhmm: string) => {
    const out = await fixture(day(), cairo(DAY, hhmm)).run();
    return { t: out.teacherAttendance.total, s: out.studentAttendance.total, sp: out.studentAttendance.pending };
  };

  it('before the first session, exactly at its start, during, after, between two sessions, at the second start', async () => {
    expect(await at('08:59')).toEqual({ t: 0, s: 0, sp: 0 });
    expect(await at('09:00')).toEqual({ t: 1, s: 2, sp: 1 }); // start inclusive
    expect(await at('09:30')).toEqual({ t: 1, s: 2, sp: 1 });
    expect(await at('11:00')).toEqual({ t: 1, s: 2, sp: 1 }); // after A, before B
    expect(await at('12:59')).toEqual({ t: 1, s: 2, sp: 1 });
    expect(await at('13:00')).toEqual({ t: 2, s: 5, sp: 4 }); // B joins: its 3 students pending, never absent
    expect(await at('23:59')).toEqual({ t: 2, s: 5, sp: 4 });
  });

  it('the business date is the Cairo date of now, not the UTC date (around local midnight)', async () => {
    const world: World = {
      sessions: [
        { id: 'late', groupId: 'g1', teacherId: 't1', date: '2026-12-01', start: cairo('2026-12-01', '23:30') },
        { id: 'early', groupId: 'g2', teacherId: 't2', date: '2026-12-02', start: cairo('2026-12-02', '00:15') },
      ],
      records: [],
      assignments: [],
      studentStatus: {},
    };
    // 23:45 Cairo on Dec 1 = 21:45Z: Dec 1 in both zones
    const lateEvening = await fixture(world, cairo('2026-12-01', '23:45')).run();
    expect([lateEvening.date, lateEvening.teacherAttendance.total]).toEqual(['2026-12-01', 1]);
    // 00:30 Cairo on Dec 2 = 22:30Z on Dec 1: the UTC date is still Dec 1, the business date is Dec 2, and yesterday's late session is no longer "today"
    const afterMidnight = await fixture(world, cairo('2026-12-02', '00:30')).run();
    expect(afterMidnight.generatedAt.toISOString()).toBe('2026-12-01T22:30:00.000Z');
    expect([afterMidnight.date, afterMidnight.teacherAttendance.total]).toEqual(['2026-12-02', 1]);
    // 00:10 Cairo on Dec 2: a new day with nothing started yet
    expect((await fixture(world, cairo('2026-12-02', '00:10')).run()).teacherAttendance).toEqual(empty);
  });

  it('uses the server clock and the system timezone (Africa/Cairo); the response says which date and timezone were used', async () => {
    const { service, calls } = fixture(day(), cairo(DAY, '10:00'));
    const out = await service.dashboardOf(SCHOOL, SM);
    expect([out.date, out.timeZone, out.generatedAt.toISOString()]).toEqual([DAY, 'Africa/Cairo', '2026-12-01T08:00:00.000Z']);
    expect(calls).toContain(`sessions:${SCHOOL}:${DAY}`);
  });
});

describe('general statistics and the response shape', () => {
  it('returns the school, the four counts of THIS school and organization, and both attendance blocks', async () => {
    const { service, calls } = fixture({ sessions: [], records: [], assignments: [], studentStatus: {}, counts: { students: 120, groups: 7, teachers: 5, openGroups: 2 } }, cairo(DAY, '10:00'));
    const out: SchoolDashboardDto = await service.dashboardOf(SCHOOL, SM);
    expect(out).toEqual({
      schoolId: SCHOOL,
      school: { id: SCHOOL, code: 'SC-000001', name: 'مدرسة النور', status: 'ACTIVE' },
      date: DAY,
      timeZone: 'Africa/Cairo',
      generatedAt: cairo(DAY, '10:00'),
      statistics: { activeStudents: 120, activeTeachers: 5, activeGroups: 7, groupsWithOpenSession: 2 },
      teacherAttendance: empty,
      studentAttendance: empty,
    });
    expect(calls).toEqual(expect.arrayContaining([`students:${ORG}:${SCHOOL}`, `groups:${ORG}:${SCHOOL}`, `teachers:${SCHOOL}`, `open-groups:${SCHOOL}`]));
    // with no eligible session, no attendance read is made at all
    expect(calls.filter((c) => c === 'records' || c === 'roster' || c === 'active')).toEqual([]);
  });

  it('makes a fixed number of reads whatever the number of sessions (no N+1)', async () => {
    const sessions: WorldSession[] = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, groupId: `g${i}`, teacherId: `t${i}`, date: DAY, start: cairo(DAY, '08:00') }));
    const { service, calls } = fixture({ sessions, records: [], assignments: sessions.flatMap((s) => students(s.groupId, `${s.id}-`, 10)), studentStatus: {} }, cairo(DAY, '10:00'));
    const out = await service.dashboardOf(SCHOOL, SM);
    expect(out.studentAttendance.total).toBe(300);
    expect(calls.filter((c) => ['records', 'roster', 'active'].includes(c))).toEqual(expect.arrayContaining(['records', 'roster', 'active']));
    expect(calls).toHaveLength(9); // school + 4 counts + sessions + records + roster + active
  });
});

describe('authorization inside the service (defense in depth; the route guard runs first)', () => {
  const world: World = { sessions: [], records: [], assignments: [], studentStatus: {} };

  it('the School Manager of THIS school and the Organization Manager of its organization are served', async () => {
    for (const actor of [SM, { role: 'ORGANIZATION_MANAGER', activeEntityId: ORG }]) {
      expect(await codeOf(fixture(world, cairo(DAY, '10:00')).run(actor)), JSON.stringify(actor)).toBe('NO_ERROR');
    }
  });

  it('refuses with 403 ACCESS_DENIED, before reading anything: another school, no entity, no session context, REGION_MANAGER, MAIN_ADMIN, TEACHER, PARENT, SUBSCRIPTION_COLLECTOR', async () => {
    const refused = [
      { role: 'SCHOOL_MANAGER', activeEntityId: OTHER_SCHOOL },
      { role: 'SCHOOL_MANAGER', activeEntityId: null },
      { role: 'ORGANIZATION_MANAGER', activeEntityId: null },
      { role: 'REGION_MANAGER', activeEntityId: null },
      { role: 'REGION_MANAGER', activeEntityId: 'assignment-1' }, // 0.77.2: the Region Manager is not served, even with an active area
      { role: null, activeEntityId: null },
      { role: 'MAIN_ADMIN', activeEntityId: null },
      { role: 'MAIN_ADMIN', activeEntityId: SCHOOL },
      { role: 'TEACHER', activeEntityId: SCHOOL },
      { role: 'PARENT', activeEntityId: SCHOOL },
      { role: 'SUBSCRIPTION_COLLECTOR', activeEntityId: SCHOOL },
      undefined,
    ];
    for (const actor of refused) {
      const { service, calls } = fixture(world, cairo(DAY, '10:00'));
      expect(await codeOf(service.dashboardOf(SCHOOL, actor as never)), JSON.stringify(actor)).toBe('ACCESS_DENIED');
      expect(calls, JSON.stringify(actor)).toEqual([]);
    }
  });

  it('an Organization Manager acting in ANOTHER organization is refused after the school is loaded, before any statistic is read', async () => {
    const { service, calls } = fixture(world, cairo(DAY, '10:00'));
    expect(await codeOf(service.dashboardOf(SCHOOL, { role: 'ORGANIZATION_MANAGER', activeEntityId: 'org-2' }))).toBe('ACCESS_DENIED');
    expect(calls).toEqual([`school:${SCHOOL}`]);
  });

  it('an unknown school is SCHOOL_NOT_FOUND (the route guard answers 403 before this is reached)', async () => {
    const { service } = fixture(world, cairo(DAY, '10:00'));
    expect(await codeOf(service.dashboardOf('missing', { role: 'ORGANIZATION_MANAGER', activeEntityId: ORG }))).toBe('SCHOOL_NOT_FOUND');
  });
});

describe('summarize / percentage', () => {
  it('total = present + absent + pending; percentages of total rounded half-up to 2 decimals; 0 for an empty total', () => {
    expect(summarizeDashboardAttendance(8, 2, 1)).toEqual({ present: 8, absent: 2, pending: 1, total: 11, presentPercentage: 72.73, absentPercentage: 18.18 });
    expect(summarizeDashboardAttendance(0, 0, 0)).toEqual(empty);
    expect(summarizeDashboardAttendance(0, 0, 5)).toEqual({ present: 0, absent: 0, pending: 5, total: 5, presentPercentage: 0, absentPercentage: 0 });
    expect(dashboardPercentage(1, 8)).toBe(12.5);
    expect(dashboardPercentage(1, 3)).toBe(33.33);
    expect(dashboardPercentage(2, 3)).toBe(66.67);
    expect(dashboardPercentage(1, 200)).toBe(0.5);
    expect(dashboardPercentage(1, 0)).toBe(0);
  });
});
