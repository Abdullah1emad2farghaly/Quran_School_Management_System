import { describe, expect, it } from 'vitest';
import { createEvaluationHarness } from '../../helpers/evaluation-harness';

/**
 * 0.90.0 (owner decision of 2026-12-16): the evaluation batch records the memorization / revision "as assigned" through the REAL Modules 27 / 28 (`recordAsAssigned`),
 * over the real Smart Guard, sessions, group assignments and attendance (storage in memory). Same setup as evaluation-integration.test.ts: session 1 defines the
 * assignments (memorization surah 2 ayahs 1-3, revision surah 2 ayahs 4-5); session 2 (2026-11-09 16:00Z-17:00Z) is evaluated.
 */
const GPS = { latitude: 30.0444 + 0.0004, longitude: 31.2357, accuracyMeters: 10 }; // about 44 m from the school's official GPS
const MEM_RANGE = { start: { surah: 2, ayah: 1 }, unit: 'AYAHS', amount: 3, direction: 'FORWARD' }; // the mini Quran: surah 2 has 6 ayahs
const REV_RANGE = { unit: 'AYAHS', surah: 2, start: 4, amount: 2, direction: 'FORWARD' };
const at = (iso: string) => new Date(iso);
const ALL4 = (s = 8) => [{ category: 'MEMORIZATION', score: s }, { category: 'REVISION', score: s }, { category: 'PERFORMANCE', score: s }, { category: 'TAJWEED', score: s }];

/**
 * Evaluations over the REAL Smart Guard, Module 24 sessions, Module 20 group assignments and the REAL Attendance, Memorization and Revision services. Session 1 (Monday
 * 2026-11-02) defines the assignments; session 2 (Monday 2026-11-09, 16:00Z-17:00Z) is the one that is evaluated. Nothing is stubbed except storage (in memory).
 */
async function setup(assignments: { memorization: boolean; revision: boolean } = { memorization: true, revision: true }) {
  const t = await createEvaluationHarness();
  const school = await t.newSchool('مدرسة أ');
  const manager = await t.newSchoolManager(school.id);
  const teacher = await t.newTeacher(school.id, manager.id);
  const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
  const parent = await t.newParent(school.id, manager.id);
  const s1 = await t.registerStudent(school.id, parent.id, manager.id);
  const s2 = await t.registerStudent(school.id, parent.id, manager.id);
  const s3 = await t.registerStudent(school.id, parent.id, manager.id);
  for (const s of [s1, s2, s3]) await t.groups.assignStudent(group.id, s.id, manager.id);
  await t.schedules.addSlot(group.id, { dayOfWeek: 'MONDAY', startTime: '18:00', endTime: '19:00' }, manager.id);
  t.sessionClock.set(at('2026-11-02T15:45:00Z'));
  await t.classSessions.generateDueSessions();
  const first = [...t.sessionRepo.rows.keys()][0]!;
  t.sessionClock.set(at('2026-11-02T16:10:00Z'));
  await t.classSessions.advanceDueSessions();
  if (assignments.memorization) await t.memorization.defineAssignment(first, teacher.userId, { range: MEM_RANGE });
  if (assignments.revision) await t.revision.defineAssignment(first, teacher.userId, { range: REV_RANGE });
  t.sessionClock.set(at('2026-11-02T17:30:00Z'));
  await t.classSessions.advanceDueSessions();
  t.sessionClock.set(at('2026-11-09T15:45:00Z'));
  await t.classSessions.generateDueSessions();
  const sessionId = [...t.sessionRepo.rows.keys()].find((id) => id !== first)!;
  t.sessionClock.set(at('2026-11-09T16:10:00Z'));
  await t.classSessions.advanceDueSessions();
  const record = (records: unknown, over: { gps?: unknown; userId?: string } = {}) => t.evaluations.recordEvaluations(sessionId, over.userId ?? teacher.userId, { gps: 'gps' in over ? over.gps : GPS, records });
  return { t, school, manager, teacher, group, s1, s2, s3, sessionId, record };
}


const recordsOf = async (t: Awaited<ReturnType<typeof setup>>['t'], sessionId: string, userId: string) => ({
  memorization: (await t.memorization.getSessionMemorization(sessionId, userId)).records,
  revision: (await t.revision.getSessionRevision(sessionId, userId)).records,
});

describe('evaluation + recitation "as assigned" over the real Modules 27 and 28', () => {
  it('records each kind with EXACTLY the scheduled assignment\'s range (matchesAssignment true), beside the evaluation, and publishes the Recorded events', async () => {
    const { t, s1, teacher, sessionId, record } = await setup();
    const { results } = await record([{ studentId: s1.id, scores: ALL4(9), memorizationAsAssigned: true, revisionAsAssigned: true }]);
    const mem = (await t.memorization.getScheduledMemorization(sessionId)).assignments[0]!;
    const rev = (await t.revision.getScheduledRevision(sessionId)).assignments[0]!;
    expect(results[0]).toMatchObject({ outcome: 'RECORDED', memorizationRecordOutcome: 'RECORDED', revisionRecordOutcome: 'RECORDED' });
    expect(results[0]!.memorizationRecord).toMatchObject({ studentId: s1.id, assignmentId: mem.id, matchesAssignment: true, range: mem.range });
    expect(results[0]!.revisionRecord).toMatchObject({ studentId: s1.id, assignmentId: rev.id, matchesAssignment: true, range: rev.range });
    const stored = await recordsOf(t, sessionId, teacher.userId);
    expect(stored.memorization.map((r) => r.id)).toEqual([results[0]!.memorizationRecord!.id]);
    expect(stored.revision.map((r) => r.id)).toEqual([results[0]!.revisionRecord!.id]);
    const types = t.h.store.messages.map((m) => m.eventType);
    expect(types.filter((x) => x === 'MemorizationRecorded')).toHaveLength(1);
    expect(types.filter((x) => x === 'RevisionRecorded')).toHaveLength(1);
    expect(types).toContain('EvaluationRecorded');
  });

  it('the assignment now counts as fulfilled for the session (the half-session view sees the record)', async () => {
    const { t, s1, sessionId, record } = await setup();
    await record([{ studentId: s1.id, scores: ALL4(9), memorizationAsAssigned: true }]);
    const scheduled = await t.memorization.getScheduledMemorization(sessionId);
    expect(scheduled.studentsWithRecords).toContain(s1.id);
  });

  it('decision 2: sending it again (with a modification) writes nothing new: ALREADY_RECORDED with the same record', async () => {
    const { t, s1, teacher, sessionId, record } = await setup();
    const first = await record([{ studentId: s1.id, scores: ALL4(9), memorizationAsAssigned: true }]);
    const again = await record([{ studentId: s1.id, scores: [{ category: 'TAJWEED', score: 4 }], memorizationAsAssigned: true }]);
    expect(again.results[0]).toMatchObject({ outcome: 'UPDATED', memorizationRecordOutcome: 'ALREADY_RECORDED' });
    expect(again.results[0]!.memorizationRecord!.id).toBe(first.results[0]!.memorizationRecord!.id);
    expect((await recordsOf(t, sessionId, teacher.userId)).memorization).toHaveLength(1);
    expect(t.h.store.messages.filter((m) => m.eventType === 'MemorizationRecorded')).toHaveLength(1);
  });

  it('a previous record that does NOT match the assignment does not count: the "as assigned" record is added beside it', async () => {
    const { t, s1, teacher, sessionId, record } = await setup();
    await t.memorization.recordMemorization(sessionId, teacher.userId, { gps: GPS, records: [{ studentId: s1.id, range: { start: { surah: 2, ayah: 1 }, unit: 'AYAHS', amount: 1 } }] });
    const { results } = await record([{ studentId: s1.id, scores: ALL4(9), memorizationAsAssigned: true }]);
    expect(results[0]!.memorizationRecordOutcome).toBe('RECORDED');
    const stored = (await recordsOf(t, sessionId, teacher.userId)).memorization;
    // Both records share the same recordedAt (the test clock does not move), so their order is the id tie-break: compare by id, not by position.
    expect(stored).toHaveLength(2);
    const added = stored.find((r) => r.id === results[0]!.memorizationRecord!.id)!;
    expect(added.matchesAssignment).toBe(true);
    expect(stored.filter((r) => r.id !== added.id).map((r) => r.matchesAssignment)).toEqual([false]);
  });

  it('decision 1: no memorization assignment scheduled: EVALUATION_NO_ASSIGNMENT_TO_RECORD (kind MEMORIZATION) and no memorization record is written', async () => {
    const { t, s1, teacher, sessionId, record } = await setup({ memorization: false, revision: true });
    const scores = [{ category: 'REVISION', score: 8 }, { category: 'PERFORMANCE', score: 8 }, { category: 'TAJWEED', score: 8 }];
    await expect(record([{ studentId: s1.id, scores, memorizationAsAssigned: true }])).rejects.toMatchObject({ code: 'EVALUATION_NO_ASSIGNMENT_TO_RECORD', details: { kind: 'MEMORIZATION', studentIds: [s1.id] } });
    expect((await recordsOf(t, sessionId, teacher.userId)).memorization).toHaveLength(0);
  });

  it('works in the 30 minutes after the scheduled end, like the evaluation itself (the recording window is the same Smart Guard window)', async () => {
    const { t, s1, record } = await setup();
    t.sessionClock.set(at('2026-11-09T17:20:00Z'));
    const { results } = await record([{ studentId: s1.id, scores: ALL4(7), memorizationAsAssigned: true }]);
    expect(results[0]!.memorizationRecordOutcome).toBe('RECORDED');
    t.sessionClock.set(at('2026-11-09T17:30:01Z'));
    await expect(record([{ studentId: s1.id, scores: [{ category: 'TAJWEED', score: 1 }], memorizationAsAssigned: true }])).rejects.toMatchObject({ code: 'SMART_GUARD_OUTSIDE_SESSION_WINDOW' });
  });

  it('an ABSENT student: EVALUATION_STUDENT_ABSENT and nothing recorded', async () => {
    const { t, s2, manager, teacher, sessionId, record } = await setup();
    await t.attendance.setStudentAttendanceByManager(sessionId, s2.id, manager.id, { status: 'ABSENT' });
    await expect(record([{ studentId: s2.id, scores: ALL4(7), memorizationAsAssigned: true }])).rejects.toMatchObject({ code: 'EVALUATION_STUDENT_ABSENT' });
    expect((await recordsOf(t, sessionId, teacher.userId)).memorization).toHaveLength(0);
  });
});
