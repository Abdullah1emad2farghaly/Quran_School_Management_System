import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '../../../src/modules/00-shared-kernel/public';
import { createApplyRevisionSyllabiOnSessionCompletedHandler } from '../../../src/modules/28-revision/public';
import { GPS, MANAGER, OTHER_TEACHER, OTHER_USER, S1, S2, S3, TEACHER, createRevisionFakes, range } from '../../helpers/revision-fakes';

/**
 * 0.93.0 (owner decisions of 2026-12-20): the REVISION SYLLABUS. Only the School Manager sets it (one for a GROUP-mode group, one per student of an INDIVIDUAL group); while it
 * is active the Teacher defines no revision assignment; when a session is COMPLETED the system gives the next portion as the next session's assignment, or the same assignment
 * again when the Teacher marked a repeat. Mini Quran: surah 2 = 6 ayahs, surah 3 = 4 ayahs.
 */
const reject = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });
const seg = (surah: number, firstAyah: number, lastAyah: number) => ({ surah, firstAyah, lastAyah });
/** "سورة 2 + سورة 3", four ayahs a session (10 ayahs in all). */
const SYLLABUS = { range: { parts: [{ fromSurah: 2, toSurah: 2 }, { fromSurah: 3, toSurah: 3 }] }, unit: 'AYAHS', amount: 4 };

describe('setting a syllabus (School Manager only)', () => {
  it('the School Manager defines it (CREATED, event, history); the same again changes nothing; only the manager of the school', async () => {
    const f = createRevisionFakes({ syllabus: true });
    const set = await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    expect(set.outcome).toBe('CREATED');
    expect(set.syllabus).toMatchObject({ groupId: 'group-1', studentId: null, unit: 'AYAHS', amount: 4, position: 0, totalAyahs: 10, cycle: 0, status: 'ACTIVE', createdBy: MANAGER });
    expect(set.syllabus.range.segments).toEqual([seg(2, 1, 6), seg(3, 1, 4)]);
    expect(f.types()).toEqual(['RevisionSyllabusDefined']);
    expect((await f.service.setSyllabus('group-1', MANAGER, SYLLABUS)).outcome).toBe('UNCHANGED');
    expect((await f.service.listSyllabusHistory(set.syllabus.id)).map((h) => h.action)).toEqual(['DEFINED']);
    await reject(f.service.setSyllabus('group-1', OTHER_USER, SYLLABUS), 'REVISION_SYLLABUS_NOT_ALLOWED');
    await reject(f.service.setSyllabus('group-1', TEACHER.userId, SYLLABUS), 'REVISION_SYLLABUS_NOT_ALLOWED');
    expect(await f.service.listSyllabi('group-1')).toHaveLength(1);
  });

  it('validates the subject, the portion, the range and the group', async () => {
    const f = createRevisionFakes({ syllabus: true });
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, studentId: 'student-1' }), 'REVISION_GROUP_ASSIGNMENT_NO_STUDENT');
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, unit: 'LINES' }), 'REVISION_SYLLABUS_UNIT_INVALID');
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, amount: 0 }), 'REVISION_SYLLABUS_AMOUNT_INVALID');
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, amount: 1001 }), 'REVISION_SYLLABUS_AMOUNT_INVALID');
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, amount: '4' }), 'REVISION_SYLLABUS_AMOUNT_INVALID');
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, range: { parts: [range(2, 1, 3), range(2, 2, 2)] } }), 'REVISION_RANGE_PARTS_OVERLAP');
    f.state.groupStatus = 'ARCHIVED';
    await reject(f.service.setSyllabus('group-1', MANAGER, SYLLABUS), 'REVISION_SYLLABUS_GROUP_NOT_ACTIVE');
    expect(f.syllabusRepo.syllabi.size).toBe(0);
  });

  it('a change applies from the next portion: the position is kept for the same ayahs in the same order, otherwise it starts again; stopping keeps it (STOPPED)', async () => {
    const f = createRevisionFakes({ syllabus: true });
    const { syllabus } = await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    f.endFirstSession();
    await f.service.applySyllabiAfterSession(S1);
    expect((await f.service.listSyllabi('group-1'))[0]!.position).toBe(4);
    const amount = await f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, amount: 2 });
    expect(amount).toMatchObject({ outcome: 'CHANGED', syllabus: { amount: 2, position: 4 } });
    const other = await f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, range: { fromSurah: 2, toSurah: 3 } }); // the same ayahs, in the same order
    expect(other).toMatchObject({ outcome: 'CHANGED', syllabus: { position: 4 } });
    const reordered = await f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, range: { parts: [{ fromSurah: 3, toSurah: 3 }, { fromSurah: 2, toSurah: 2 }] } });
    expect(reordered).toMatchObject({ outcome: 'CHANGED', syllabus: { position: 0, id: syllabus.id } });
    const stopped = await f.service.stopSyllabus('group-1', MANAGER, {});
    expect(stopped.status).toBe('STOPPED');
    expect(await f.service.listSyllabi('group-1')).toEqual([]);
    await reject(f.service.stopSyllabus('group-1', MANAGER, {}), 'REVISION_SYLLABUS_NOT_FOUND');
    await reject(f.service.stopSyllabus('group-1', OTHER_USER, {}), 'REVISION_SYLLABUS_NOT_ALLOWED');
    expect((await f.service.listSyllabusHistory(syllabus.id)).map((h) => h.action)).toEqual(['DEFINED', 'ADVANCED', 'CHANGED', 'CHANGED', 'CHANGED', 'STOPPED']);
    expect(f.syllabusRepo.syllabi.size).toBe(1); // never deleted
    // a new one can be defined after the stop
    expect((await f.service.setSyllabus('group-1', MANAGER, SYLLABUS)).outcome).toBe('CREATED');
  });
});

describe('while a syllabus is active the Teacher defines no revision assignment', () => {
  it('defining or modifying is refused (REVISION_SYLLABUS_ACTIVE); after the stop the Teacher defines again', async () => {
    const f = createRevisionFakes({ syllabus: true });
    const manual = await f.service.defineAssignment(S1, TEACHER.userId, { range: range(2, 1, 3) });
    await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    await reject(f.service.modifyAssignment(manual.id, TEACHER.userId, { range: range(2, 1, 2) }), 'REVISION_SYLLABUS_ACTIVE');
    await f.service.cancelAssignment(manual.id, TEACHER.userId); // cancelling the Teacher's own is still possible
    await reject(f.service.defineAssignment(S1, TEACHER.userId, { range: range(2, 1, 3) }), 'REVISION_SYLLABUS_ACTIVE');
    await f.service.stopSyllabus('group-1', MANAGER, {});
    expect((await f.service.defineAssignment(S1, TEACHER.userId, { range: range(2, 1, 3) })).origin).toBe('MANUAL');
  });
});

describe('the assignment of the next session comes from the syllabus when a session is COMPLETED', () => {
  it('the next portion each session (SYLLABUS), the same one again after a repeat (SYLLABUS_REPEAT); idempotent', async () => {
    const f = createRevisionFakes({ syllabus: true });
    const { syllabus } = await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    expect(await f.service.applySyllabiAfterSession(S1)).toEqual([]); // S1 is still in progress
    f.endFirstSession();
    const [first] = await f.service.applySyllabiAfterSession(S1);
    expect(first).toMatchObject({ studentId: null, definedInSessionId: S1, definedByUserId: MANAGER, origin: 'SYLLABUS', syllabusId: syllabus.id, status: 'ACTIVE' });
    expect(first!.range.segments).toEqual([seg(2, 1, 4)]);
    expect(await f.service.applySyllabiAfterSession(S1)).toEqual([]); // delivered again: nothing new
    expect(f.types().filter((t) => t === 'RevisionAssignmentDefined')).toHaveLength(1);

    // S2: the portion is scheduled; the Teacher records it; then the next portion (it continues into the next part)
    f.startSecond();
    const view = await f.service.getSessionRevision(S2, TEACHER.userId);
    expect(view.scheduled.map((a) => a.id)).toEqual([first!.id]);
    expect(view.syllabi.map((x) => x.id)).toEqual([syllabus.id]);
    expect(view.repeats).toEqual([]);
    await f.service.recordAsAssigned(S2, TEACHER.userId, { gps: GPS, studentIds: ['student-1'] });
    f.endSecond();
    const [second] = await f.service.applySyllabiAfterSession(S2);
    expect(second).toMatchObject({ origin: 'SYLLABUS', definedInSessionId: S2 });
    expect(second!.range.segments).toEqual([seg(2, 5, 6), seg(3, 1, 2)]);

    // S3: the Teacher marks a repeat (and may withdraw and mark it again): the same assignment again, the syllabus does not move
    f.startThird();
    expect((await f.service.markRepeat(S3, TEACHER.userId, {})).repeats).toMatchObject([{ studentId: null, markedBy: TEACHER.userId }]);
    expect((await f.service.markRepeat(S3, TEACHER.userId, {})).repeats).toHaveLength(1); // marking again changes nothing
    expect((await f.service.unmarkRepeat(S3, TEACHER.userId, {})).repeats).toEqual([]);
    await f.service.markRepeat(S3, TEACHER.userId, { studentIds: [] });
    expect((await f.service.getSessionRevision(S3, MANAGER)).repeats).toHaveLength(1);
    f.endThird();
    const [repeat] = await f.service.applySyllabiAfterSession(S3);
    expect(repeat).toMatchObject({ origin: 'SYLLABUS_REPEAT', definedInSessionId: S3, syllabusId: syllabus.id });
    expect(repeat!.range.segments).toEqual(second!.range.segments);
    const now = (await f.service.listSyllabi('group-1'))[0]!;
    expect(now.position).toBe(8);
    const history = await f.service.listSyllabusHistory(syllabus.id);
    expect(history.map((h) => h.action)).toEqual(['DEFINED', 'ADVANCED', 'ADVANCED', 'REPEATED']);
    expect(history.slice(1).map((h) => [h.sessionId, h.changedBy])).toEqual([[S1, null], [S2, null], [S3, null]]);
    expect(f.syllabusRepo.marks.size).toBe(2); // the withdrawn mark is kept (CANCELLED)
  });

  it('a session in which NO revision was recorded moves nothing: the assignment stays for the next actual session', async () => {
    const f = createRevisionFakes({ syllabus: true });
    await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    f.endFirstSession();
    const [first] = await f.service.applySyllabiAfterSession(S1);
    f.startSecond();
    f.endSecond();
    expect(await f.service.applySyllabiAfterSession(S2)).toEqual([]);
    f.startThird();
    expect((await f.service.getSessionRevision(S3, TEACHER.userId)).scheduled.map((a) => a.id)).toEqual([first!.id]);
    expect((await f.service.listSyllabi('group-1'))[0]!.position).toBe(4);
  });

  it('after the last portion the syllabus starts again from its beginning (cycle + 1)', async () => {
    const f = createRevisionFakes({ syllabus: true });
    await f.service.setSyllabus('group-1', MANAGER, { range: { fromSurah: 2, toSurah: 2 }, unit: 'PAGES', amount: 1 });
    f.endFirstSession();
    expect((await f.service.applySyllabiAfterSession(S1))[0]!.range.segments).toEqual([seg(2, 1, 5)]);
    f.startSecond();
    await f.service.recordAsAssigned(S2, TEACHER.userId, { gps: GPS, studentIds: ['student-1'] });
    f.endSecond();
    expect((await f.service.applySyllabiAfterSession(S2))[0]!.range.segments).toEqual([seg(2, 6, 6)]); // the last, shorter portion
    expect((await f.service.listSyllabi('group-1'))[0]).toMatchObject({ position: 0, cycle: 1 });
    f.startThird();
    await f.service.recordRevision(S3, TEACHER.userId, { gps: GPS, records: [{ studentId: 'student-2', range: range(3, 1, 1) }] }); // any record counts as revised
    f.endThird();
    expect((await f.service.applySyllabiAfterSession(S3))[0]!.range.segments).toEqual([seg(2, 1, 5)]);
  });

  it('the Teacher\'s own assignment defined before the syllabus existed is kept for its session (nothing given on top of it)', async () => {
    const f = createRevisionFakes({ syllabus: true });
    const manual = await f.service.defineAssignment(S1, TEACHER.userId, { range: range(3, 1, 2) });
    await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    f.endFirstSession();
    expect(await f.service.applySyllabiAfterSession(S1)).toEqual([]);
    f.startSecond();
    expect((await f.service.getSessionRevision(S2, TEACHER.userId)).scheduled.map((a) => a.id)).toEqual([manual.id]);
    await f.service.recordAsAssigned(S2, TEACHER.userId, { gps: GPS, studentIds: ['student-1'] });
    f.endSecond();
    expect((await f.service.applySyllabiAfterSession(S2))[0]!.range.segments).toEqual([seg(2, 1, 4)]); // the syllabus starts here
  });
});

describe('marking a repeat (the session\'s Teacher, during the session)', () => {
  it('only with an active syllabus, only when something was assigned, only the session\'s Teacher, only in progress', async () => {
    const f = createRevisionFakes({ syllabus: true });
    await reject(f.service.markRepeat(S1, TEACHER.userId, {}), 'REVISION_REPEAT_NO_SYLLABUS');
    await f.service.setSyllabus('group-1', MANAGER, SYLLABUS);
    await reject(f.service.markRepeat(S1, TEACHER.userId, {}), 'REVISION_REPEAT_NOTHING_SCHEDULED');
    await reject(f.service.markRepeat(S1, OTHER_TEACHER.userId, {}), 'REVISION_NOT_SESSION_TEACHER');
    await reject(f.service.markRepeat(S1, MANAGER, {}), 'REVISION_NOT_SESSION_TEACHER');
    await reject(f.service.markRepeat(S1, TEACHER.userId, { studentIds: ['student-1'] }), 'REVISION_GROUP_ASSIGNMENT_NO_STUDENT');
    await reject(f.service.markRepeat(S1, TEACHER.userId, { studentIds: 'student-1' }), 'REVISION_STUDENT_IDS_INVALID');
    f.endFirstSession();
    await reject(f.service.markRepeat(S1, TEACHER.userId, {}), 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
    await reject(f.service.unmarkRepeat(S1, TEACHER.userId, {}), 'REVISION_ASSIGNMENT_WINDOW_CLOSED');
    expect(f.syllabusRepo.marks.size).toBe(0);
  });
});

describe('INDIVIDUAL group: one syllabus per student', () => {
  it('the student is required and must be in the group; only that student\'s assignments come from it; repeats per student', async () => {
    const f = createRevisionFakes({ learningMode: 'INDIVIDUAL', syllabus: true });
    await reject(f.service.setSyllabus('group-1', MANAGER, SYLLABUS), 'REVISION_STUDENT_REQUIRED');
    await reject(f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, studentId: 'student-9' }), 'REVISION_STUDENT_NOT_IN_GROUP');
    const { syllabus } = await f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, studentId: 'student-1' });
    expect(syllabus.studentId).toBe('student-1');
    await reject(f.service.defineAssignment(S1, TEACHER.userId, { studentId: 'student-1', range: range(2, 1, 3) }), 'REVISION_SYLLABUS_ACTIVE');
    const manual = await f.service.defineAssignment(S1, TEACHER.userId, { studentId: 'student-2', range: range(3, 1, 2) }); // no syllabus for student-2
    expect(manual.origin).toBe('MANUAL');
    f.endFirstSession();
    const given = await f.service.applySyllabiAfterSession(S1);
    expect(given.map((a) => [a.studentId, a.origin])).toEqual([['student-1', 'SYLLABUS']]);

    f.startSecond();
    await reject(f.service.markRepeat(S2, TEACHER.userId, {}), 'REVISION_STUDENT_REQUIRED');
    await expect(f.service.markRepeat(S2, TEACHER.userId, { studentIds: ['student-1', 'student-2'] })).rejects.toMatchObject({ code: 'REVISION_REPEAT_NO_SYLLABUS', details: { studentIds: ['student-2'] } });
    await reject(f.service.markRepeat(S2, TEACHER.userId, { studentIds: ['student-9'] }), 'REVISION_STUDENT_NOT_IN_GROUP');
    expect((await f.service.markRepeat(S2, TEACHER.userId, { studentIds: ['student-1', 'student-1'] })).repeats).toMatchObject([{ studentId: 'student-1' }]);
    const view = await f.service.getSessionRevision(S2, TEACHER.userId);
    expect(view.syllabi.map((x) => x.studentId)).toEqual(['student-1']);
    f.endSecond();
    const again = await f.service.applySyllabiAfterSession(S2); // a repeat needs no record
    expect(again.map((a) => [a.studentId, a.origin])).toEqual([['student-1', 'SYLLABUS_REPEAT']]);
    expect(again[0]!.range.segments).toEqual(given[0]!.range.segments);
  });

  it('a student who left the group gets nothing; a syllabus of the other mode is ignored', async () => {
    const f = createRevisionFakes({ learningMode: 'INDIVIDUAL', syllabus: true });
    await f.service.setSyllabus('group-1', MANAGER, { ...SYLLABUS, studentId: 'student-1' });
    f.assigned.set('student-1', []);
    f.endFirstSession();
    expect(await f.service.applySyllabiAfterSession(S1)).toEqual([]);
    f.state.learningMode = 'GROUP'; // the group became collective: the per-student syllabus no longer applies
    f.assigned.set('student-1', ['group-1']);
    expect(await f.service.applySyllabiAfterSession(S1)).toEqual([]);
    await reject(f.service.defineAssignment(S2, TEACHER.userId, { range: range(2, 1, 1) }), 'REVISION_ASSIGNMENT_WINDOW_CLOSED'); // S2 not started: unrelated to the syllabus
  });
});

describe('the session-completed handler', () => {
  it('passes the session of a ClassSessionCompleted event to the service and ignores an event without one', async () => {
    const seen: string[] = [];
    const handler = createApplyRevisionSyllabiOnSessionCompletedHandler(() => ({ applySyllabiAfterSession: async (id: string) => { seen.push(id); return []; } }));
    expect(handler.eventTypes).toEqual(['ClassSessionCompleted']);
    await handler.handle({ eventType: 'ClassSessionCompleted', payload: { sessionId: 'session-7' } } as unknown as DomainEvent);
    await handler.handle({ eventType: 'ClassSessionCompleted', payload: null } as unknown as DomainEvent);
    expect(seen).toEqual(['session-7']);
  });
});
