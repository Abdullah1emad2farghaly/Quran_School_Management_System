import { describe, expect, it } from 'vitest';
import { ReportPeriodService, ReportScopeResolver, type ReportScopeSources } from '../../../src/modules/37-reports-core/public';
import { buildStudentSessionsReport, rangeText, studentSessionsReportTable, type ReportSessionFact, type StudentSessionsReportSources } from '../../../src/modules/38-report-modules/public';

/**
 * 0.91.0 (owner decisions of 2026-12-16): the per-session STUDENT report. One student; one row per session with memorization, revision, evaluation and attendance side by side;
 * authorized exactly like the STUDENT report; a session with nothing recorded is still listed; CANCELLED / not started sessions are not.
 */
const entityOf = (role: string): { activeEntityId?: string } => (role === 'ORGANIZATION_MANAGER' ? { activeEntityId: ORG } : role === 'SCHOOL_MANAGER' || role === 'TEACHER' ? { activeEntityId: S1 } : {});

const ORG = 'org-1';
const S1 = 'school-1';
const G_OLD = 'group-old'; // ST1 here 2026-09-15 .. 2026-10-10 (taught by another Teacher)
const G1 = 'group-1'; // ST1 here since 2026-10-10, taught by TEACHER_USER
const ST1 = 'student-1';
const ST_OTHER = 'student-other';
const TEACHER_USER = 'user-teacher';
const OTHER_TEACHER_USER = 'user-other-teacher';
const NOW = new Date('2026-11-18T10:00:00Z');
const clock = { now: () => NOW };

const session = (id: string, groupId: string, start: string, status = 'COMPLETED', teacherId = 'teacher-1'): ReportSessionFact => ({
  id, groupId, occurrenceDate: start.slice(0, 10), scheduledStart: new Date(start), scheduledEnd: new Date(new Date(start).getTime() + 3_600_000), status, teacherId,
});
const SESSIONS: ReportSessionFact[] = [
  session('s-old-1', G_OLD, '2026-09-20T16:00:00Z', 'COMPLETED', 'teacher-old'),
  session('s-old-2', G_OLD, '2026-10-12T16:00:00Z'), // G_OLD after the student left: not listed (no data of the student in it)
  session('s-1', G1, '2026-10-20T16:00:00Z'),
  session('s-2', G1, '2026-10-27T16:00:00Z'),
  session('s-cancelled', G1, '2026-11-03T16:00:00Z', 'CANCELLED'),
  session('s-3', G1, '2026-11-10T16:00:00Z', 'COMPLETED', 'teacher-sub'), // a substitute acted
  session('s-future', G1, '2026-11-24T16:00:00Z', 'SCHEDULED'),
];
const RANGE = (first: number, last: number) => ({ unit: 'AYAHS', first: { surah: 2, ayah: first }, last: { surah: 2, ayah: last }, segments: [{ surah: 2, firstAyah: first, lastAyah: last }], ayahCount: last - first + 1 });

function fixture(overrides: Partial<StudentSessionsReportSources> = {}) {
  const reads = { scheduledFor: [] as string[][], data: 0 };
  const sources: StudentSessionsReportSources = {
    schoolIdsOfOrganizations: async (ids) => (ids.includes(ORG) ? [S1] : []),
    schoolIdOfStudent: async (id) => (id === ST1 ? S1 : id === ST_OTHER ? 'school-elsewhere' : undefined),
    isStudentInGroupOfTeacherUser: async (studentId, userId) => studentId === ST1 && userId === TEACHER_USER,
    studentFacts: async (id) => (id === ST1 ? { fullName: 'أحمد محمد علي', joinDate: '2026-09-15' } : id === ST_OTHER ? { fullName: 'x', joinDate: '2026-01-01' } : undefined),
    assignmentHistoryOfStudent: async () =>
      [
        { id: 'a1', groupId: G_OLD, groupName: 'قديمة', assignedAt: new Date('2026-09-15T08:00:00Z'), assignedBy: 'u', unassignedAt: new Date('2026-10-10T08:00:00Z'), unassignedBy: 'u', endReason: 'MOVED' },
        { id: 'a2', groupId: G1, groupName: 'الفجر', assignedAt: new Date('2026-10-10T08:00:00Z'), assignedBy: 'u', unassignedAt: null, unassignedBy: null, endReason: null },
      ] as never,
    heldSessionsOfGroup: async (groupId, from, toExclusive) =>
      SESSIONS.filter((s) => s.groupId === groupId && (s.status === 'COMPLETED' || s.status === 'IN_PROGRESS') && s.scheduledStart >= from && (toExclusive === null || s.scheduledStart < toExclusive)),
    sessionsByIds: async (ids) => SESSIONS.filter((s) => ids.includes(s.id)),
    attendanceOfStudent: async () => {
      reads.data += 1;
      return new Map<string, 'PRESENT' | 'ABSENT'>([['s-old-1', 'PRESENT'], ['s-1', 'PRESENT'], ['s-2', 'ABSENT'], ['s-cancelled', 'ABSENT']]);
    },
    memorizationRecordsOfStudent: async () => [
      { recordId: 'm1', sessionId: 's-1', assignmentId: 'ma-1', range: RANGE(1, 5), matchesAssignment: true },
      { recordId: 'm2', sessionId: 's-3', assignmentId: 'ma-2', range: RANGE(6, 7), matchesAssignment: false },
      { recordId: 'm3', sessionId: 's-3', assignmentId: 'ma-2', range: RANGE(6, 10), matchesAssignment: true },
    ],
    revisionRecordsOfStudent: async () => [{ recordId: 'r1', sessionId: 's-1', assignmentId: null, range: RANGE(1, 3), matchesAssignment: null }],
    evaluationsOfStudent: async () => [
      { sessionId: 's-1', scores: [{ category: 'MEMORIZATION', score: 9 }, { category: 'PERFORMANCE', score: 8.5 }, { category: 'TAJWEED', score: 7 }], note: 'ممتاز', recordedBy: TEACHER_USER },
      { sessionId: 's-3', scores: [{ category: 'MEMORIZATION', score: 6 }], note: null, recordedBy: OTHER_TEACHER_USER },
    ],
    scheduledMemorization: async (_studentId, ids) => {
      reads.scheduledFor.push([...ids]);
      return new Map(ids.filter((id) => id === 's-1' || id === 's-3').map((id) => [id, [{ assignmentId: id === 's-1' ? 'ma-1' : 'ma-2', range: id === 's-1' ? RANGE(1, 5) : RANGE(6, 10) }]] as const));
    },
    scheduledRevision: async () => new Map(),
    teacherNames: async (ids) => new Map(ids.map((id) => [id, `name-${id}`] as const)),
    surahNames: async () => new Map([[2, 'البقرة']]),
    groupNames: async (ids) => new Map(ids.map((id) => [id, id === G1 ? 'حلقة الفجر' : 'حلقة قديمة'] as const)),
    schoolNames: async () => new Map([[S1, 'مدرسة النور']]),
    ...overrides,
  };
  const scopeSources: ReportScopeSources = {
    organizationIdsOfAdmin: async () => [ORG],
    schoolIdsOfManager: async () => [S1],
    schoolIdsOfCollector: async () => [S1],
    groupIdsOfTeacher: async () => [G1],
    studentIdsOfParent: async () => [ST1],
    groupIdsOfTeacherInSchool: async () => [G1],
    schoolIdsOfRegionAssignment: async () => [],
  };
  const deps = { scopes: new ReportScopeResolver(scopeSources), periods: new ReportPeriodService({ clock }), sources, clock };
  const run = (role: string, request: { period: { kind: string; startDate?: string; endDate?: string }; studentId: string }, page?: { page: number; pageSize: number }, userId?: string) =>
    buildStudentSessionsReport(deps, { userId: userId ?? (role === 'TEACHER' ? TEACHER_USER : 'user-1'), activeRole: role, ...entityOf(role) }, request, page);
  return { run, reads };
}
const ALL = { kind: 'ACROSS_TIME' };

describe('per-session STUDENT report (0.91.0)', () => {
  it('one row per held session of the groups the student belonged to, oldest first; CANCELLED and not-started sessions are left out', async () => {
    const { run } = fixture();
    const { report, meta } = await run('SCHOOL_MANAGER', { period: ALL, studentId: ST1 });
    expect(report.type).toBe('STUDENT_SESSIONS');
    expect(report.rows.map((r) => r.sessionId)).toEqual(['s-old-1', 's-1', 's-2', 's-3']);
    expect(meta).toEqual({ page: 1, pageSize: 4, total: 4, totalPages: 1 });
    expect(report.student).toEqual({ id: ST1, name: 'أحمد محمد علي', schoolId: S1, schoolName: 'مدرسة النور', joinDate: '2026-09-15' });
  });

  it('puts the memorization, revision, evaluation and attendance of each session side by side, as stored', async () => {
    const { run } = fixture();
    const { report } = await run('SCHOOL_MANAGER', { period: ALL, studentId: ST1 });
    const s1 = report.rows.find((r) => r.sessionId === 's-1')!;
    expect(s1).toMatchObject({
      date: '2026-10-20', groupId: G1, groupName: 'حلقة الفجر', teacherId: 'teacher-1', teacherName: 'name-teacher-1', attendance: 'PRESENT', sessionStatus: 'COMPLETED',
      memorization: { assigned: [{ assignmentId: 'ma-1', range: RANGE(1, 5) }], recited: [{ recordId: 'm1', matchesAssignment: true, range: RANGE(1, 5) }] },
      revision: { assigned: [], recited: [{ recordId: 'r1', assignmentId: null, matchesAssignment: null }] },
      evaluation: { scores: { MEMORIZATION: 9, REVISION: null, PERFORMANCE: 8.5, TAJWEED: 7 }, note: 'ممتاز' },
    });
    const s3 = report.rows.find((r) => r.sessionId === 's-3')!;
    expect(s3.memorization.recited.map((r) => [r.recordId, r.matchesAssignment])).toEqual([['m2', false], ['m3', true]]); // several records of one session
    expect(s3.teacherId).toBe('teacher-sub'); // the acting (substitute) Teacher
  });

  it('a session with NOTHING recorded is still listed (owner decision): empty recitations, null evaluation', async () => {
    const { run } = fixture({ attendanceOfStudent: async () => new Map() });
    const { report } = await run('SCHOOL_MANAGER', { period: ALL, studentId: ST1 });
    const s2 = report.rows.find((r) => r.sessionId === 's-2')!;
    expect(s2).toMatchObject({ attendance: null, memorization: { recited: [] }, revision: { recited: [] }, evaluation: null });
  });

  it('a session the student has data in, outside their recorded group periods, is listed too (data is never hidden)', async () => {
    const { run } = fixture({
      assignmentHistoryOfStudent: async () => [{ id: 'a2', groupId: G1, groupName: 'الفجر', assignedAt: new Date('2026-10-10T08:00:00Z'), assignedBy: 'u', unassignedAt: null, unassignedBy: null, endReason: null }] as never,
    });
    const { report } = await run('SCHOOL_MANAGER', { period: ALL, studentId: ST1 });
    expect(report.rows.map((r) => r.sessionId)).toEqual(['s-old-1', 's-1', 's-2', 's-3']); // s-old-1 comes from the attendance record
  });

  it('the period and the join date (§67) bound the sessions; a student who joined after the period has no rows', async () => {
    const { run } = fixture();
    const oct = await run('SCHOOL_MANAGER', { period: { kind: 'CUSTOM', startDate: '2026-10-15', endDate: '2026-10-31' }, studentId: ST1 });
    expect(oct.report.rows.map((r) => r.sessionId)).toEqual(['s-1', 's-2']);
    expect(oct.report.effectiveStartDate).toBe('2026-10-15');
    const before = await run('SCHOOL_MANAGER', { period: { kind: 'CUSTOM', startDate: '2026-08-01', endDate: '2026-08-31' }, studentId: ST1 });
    expect(before.report.rows).toEqual([]);
    expect(before.report.effectiveStartDate).toBeNull();
  });

  it('JSON pagination: only the page\'s sessions are returned and only they are asked for their scheduled assignments', async () => {
    const { run, reads } = fixture();
    const { report, meta } = await run('SCHOOL_MANAGER', { period: ALL, studentId: ST1 }, { page: 2, pageSize: 2 });
    expect(report.rows.map((r) => r.sessionId)).toEqual(['s-2', 's-3']);
    expect(meta).toEqual({ page: 2, pageSize: 2, total: 4, totalPages: 2 });
    expect(reads.scheduledFor).toEqual([['s-2', 's-3']]);
  });

  it('Teacher: only the groups they currently teach, and an evaluation only when they recorded it (Module 29 decision 2)', async () => {
    const { run } = fixture();
    const { report } = await run('TEACHER', { period: ALL, studentId: ST1 });
    expect(report.rows.map((r) => r.sessionId)).toEqual(['s-1', 's-2', 's-3']); // no G_OLD session
    expect(report.rows.find((r) => r.sessionId === 's-1')!.evaluation).not.toBeNull();
    expect(report.rows.find((r) => r.sessionId === 's-3')!.evaluation).toBeNull(); // recorded by another Teacher
  });

  it('scope: the same chain as the STUDENT report; nothing is read before it succeeds', async () => {
    const { run, reads } = fixture();
    await expect(run('SCHOOL_MANAGER', { period: ALL, studentId: ST_OTHER })).rejects.toMatchObject({ code: 'REPORT_SCOPE_FORBIDDEN' });
    await expect(run('SCHOOL_MANAGER', { period: ALL, studentId: 'missing' })).rejects.toMatchObject({ code: 'REPORT_SCOPE_FORBIDDEN' });
    await expect(run('TEACHER', { period: ALL, studentId: ST1 }, undefined, 'user-not-teaching')).rejects.toMatchObject({ code: 'REPORT_SCOPE_FORBIDDEN' });
    await expect(run('PARENT', { period: ALL, studentId: ST_OTHER })).rejects.toMatchObject({ code: 'REPORT_SCOPE_FORBIDDEN' });
    await expect(run('SUBSCRIPTION_COLLECTOR', { period: ALL, studentId: ST1 })).rejects.toMatchObject({ code: 'REPORT_NOT_ALLOWED' });
    await expect(run('SCHOOL_MANAGER', { period: { kind: 'FOREVER' }, studentId: ST1 })).rejects.toMatchObject({ code: 'INVALID_REPORT_PERIOD' });
    expect(reads.data).toBe(0);
    expect((await run('PARENT', { period: ALL, studentId: ST1 })).report.rows).toHaveLength(4);
    expect((await run('ORGANIZATION_MANAGER', { period: ALL, studentId: ST1 })).report.rows).toHaveLength(4);
  });

  it('files: one line per session; ranges written with the surah names; several records joined', async () => {
    const { run } = fixture();
    const { report } = await run('SCHOOL_MANAGER', { period: ALL, studentId: ST1 });
    const table = studentSessionsReportTable(report, 'ar', new Map([[2, 'البقرة']]));
    expect(table.rows).toHaveLength(4);
    expect(table.headers).toHaveLength(16);
    const s3 = table.rows[3]!;
    expect(s3.slice(0, 5)).toEqual(['أحمد محمد علي', '2026-11-10', 'حلقة الفجر', 'name-teacher-sub', '']);
    expect(s3[5]).toBe('البقرة 2:6 → 2:10');
    expect(s3[6]).toBe('البقرة 2:6 → 2:7 ؛ البقرة 2:6 → 2:10');
    expect(s3[7]).toBe('لا ؛ نعم');
    expect(table.rows[1]![11]).toBe(9);
    expect(table.rows[1]![12]).toBe(''); // no revision score
    expect(table.rows[1]![15]).toBe('ممتاز');
    expect(studentSessionsReportTable(report, 'en', new Map()).headers[0]).toBe('Student');
  });

  it('rangeText: one surah or several (a BACKWARD range keeps its stored first and last ayah)', () => {
    const names = new Map([[1, 'الفاتحة'], [2, 'البقرة']]);
    expect(rangeText(RANGE(1, 5), names)).toBe('البقرة 2:1 → 2:5');
    expect(rangeText({ unit: 'AYAHS', first: { surah: 2, ayah: 280 }, last: { surah: 1, ayah: 3 }, segments: [], ayahCount: 10 }, names)).toBe('البقرة 2:280 → الفاتحة 1:3');
    expect(rangeText({ unit: 'AYAHS', first: { surah: 3, ayah: 1 }, last: { surah: 3, ayah: 2 }, segments: [], ayahCount: 2 }, names)).toBe('3 3:1 → 3:2');
  });
});
