import { describe, expect, it } from 'vitest';
import { createEvaluationHarness } from '../../helpers/evaluation-harness';

/**
 * 0.91.0: `listScheduledForStudentSessions` (Modules 27 / 28, read for the per-session STUDENT report) gives, for each session, EXACTLY what the existing rule
 * (`getScheduledMemorization` / `getScheduledRevision`) gives for that session, over the real services (storage in memory). Setup of evaluation-integration.test.ts:
 * session 1 defines the assignments, session 2 is the one they are scheduled for.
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


describe('scheduled assignments per student and session (Modules 27 / 28, 0.91.0)', () => {
  it('equal the existing rule for each session; the defining session has none; an unknown session has no entry', async () => {
    const { t, s1, sessionId } = await setup();
    const first = [...t.sessionRepo.rows.keys()].find((id) => id !== sessionId)!;
    const memorization = await t.memorization.listScheduledForStudentSessions(s1.id, [first, sessionId, '00000000-0000-4000-8000-000000000000']);
    const revision = await t.revision.listScheduledForStudentSessions(s1.id, [first, sessionId]);
    expect(memorization.get(sessionId)!.map((a) => a.id)).toEqual((await t.memorization.getScheduledMemorization(sessionId)).assignments.map((a) => a.id));
    expect(revision.get(sessionId)!.map((a) => a.id)).toEqual((await t.revision.getScheduledRevision(sessionId)).assignments.map((a) => a.id));
    expect(memorization.get(sessionId)![0]!.range).toEqual((await t.memorization.getScheduledMemorization(sessionId)).assignments[0]!.range);
    expect(memorization.get(first)).toEqual([]); // the assignment is for the NEXT session, not the one that defined it
    expect(memorization.has('00000000-0000-4000-8000-000000000000')).toBe(false);
  });

  it('once fulfilled, the assignment is not scheduled for a later session (same rule as before)', async () => {
    const { t, s1, sessionId, record } = await setup();
    await record([{ studentId: s1.id, scores: ALL4(9), memorizationAsAssigned: true }]);
    t.sessionClock.set(at('2026-11-09T17:30:00Z'));
    await t.classSessions.advanceDueSessions();
    t.sessionClock.set(at('2026-11-16T15:45:00Z'));
    await t.classSessions.generateDueSessions();
    const third = [...t.sessionRepo.rows.keys()].find((id) => t.sessionRepo.rows.get(id)!.occurrenceDate === '2026-11-16')!;
    const found = await t.memorization.listScheduledForStudentSessions(s1.id, [sessionId, third]);
    expect(found.get(sessionId)).toHaveLength(1); // still what WAS scheduled for session 2
    expect(found.get(third)).toEqual((await t.memorization.getScheduledMemorization(third)).assignments);
    expect(found.get(third)).toEqual([]);
  });

  it('every record of one student, oldest first, across pages (listAllStudentRecordsForReport)', async () => {
    const { t, s1, sessionId, record } = await setup();
    await record([{ studentId: s1.id, scores: ALL4(9), memorizationAsAssigned: true, revisionAsAssigned: true }]);
    const mem = await t.memorization.listAllStudentRecordsForReport(s1.id);
    const rev = await t.revision.listAllStudentRecordsForReport(s1.id);
    expect(mem.map((r) => [r.sessionId, r.matchesAssignment])).toEqual([[sessionId, true]]);
    expect(rev.map((r) => [r.sessionId, r.matchesAssignment])).toEqual([[sessionId, true]]);
    const evaluations = await t.evaluations.listAllStudentEvaluationsForReport(s1.id);
    expect(evaluations).toHaveLength(1);
    expect(evaluations[0]).toMatchObject({ sessionId, note: null });
    expect(evaluations[0]!.recordedBy).toBeTruthy();
  });
});
