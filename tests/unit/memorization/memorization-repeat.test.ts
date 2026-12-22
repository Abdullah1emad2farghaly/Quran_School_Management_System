import { describe, expect, it } from 'vitest';
import { MANAGER, OTHER_TEACHER, S1, S2, TEACHER, createMemorizationFakes, range } from '../../helpers/memorization-fakes';

/** 0.94.0 (owner decision of 2026-12-21): «إعادة» for memorization: the next session's assignment = the same range as this session's own assignment, at once. */
const reject = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });

describe('memorization «إعادة»', () => {
  it('GROUP mode: the whole group gets the same range again as the next assignment (origin REPEAT), with the ordinary event', async () => {
    const f = createMemorizationFakes();
    const first = await f.service.defineAssignment(S1, TEACHER.userId, { range: range(2, 1, 3) });
    expect(first.origin).toBe('MANUAL');
    f.endFirstSession();
    f.startSecond();
    f.events.length = 0;
    const [again] = await f.service.repeatAssignment(S2, TEACHER.userId, {});
    expect(again).toMatchObject({ studentId: null, definedInSessionId: S2, origin: 'REPEAT', status: 'ACTIVE' });
    expect(again!.range.segments).toEqual(first.range.segments);
    expect(f.types()).toEqual(['MemorizationAssignmentDefined']);
    await reject(f.service.repeatAssignment(S2, TEACHER.userId, {}), 'MEMORIZATION_ASSIGNMENT_ALREADY_DEFINED'); // once per session; cancel to change
    await f.service.cancelAssignment(again!.id, TEACHER.userId);
    expect((await f.service.repeatAssignment(S2, TEACHER.userId, {}))[0]!.origin).toBe('REPEAT');
  });

  it('refused with nothing to repeat, for another Teacher, outside the session, with students in GROUP mode, or with a bad list', async () => {
    const f = createMemorizationFakes();
    await reject(f.service.repeatAssignment(S1, TEACHER.userId, {}), 'MEMORIZATION_REPEAT_NOTHING_SCHEDULED');
    await f.service.defineAssignment(S1, TEACHER.userId, { range: range(2, 1, 3) });
    f.endFirstSession();
    await reject(f.service.repeatAssignment(S2, TEACHER.userId, {}), 'MEMORIZATION_ASSIGNMENT_WINDOW_CLOSED');
    f.startSecond();
    await reject(f.service.repeatAssignment(S2, OTHER_TEACHER.userId, {}), 'MEMORIZATION_NOT_SESSION_TEACHER');
    await reject(f.service.repeatAssignment(S2, MANAGER, {}), 'MEMORIZATION_NOT_SESSION_TEACHER');
    await reject(f.service.repeatAssignment(S2, TEACHER.userId, { studentIds: ['student-1'] }), 'MEMORIZATION_GROUP_ASSIGNMENT_NO_STUDENT');
    await reject(f.service.repeatAssignment(S2, TEACHER.userId, { studentIds: 'x' }), 'MEMORIZATION_STUDENT_IDS_INVALID');
  });

  it('INDIVIDUAL group: per student, all or nothing', async () => {
    const f = createMemorizationFakes({ learningMode: 'INDIVIDUAL' });
    await f.service.defineAssignment(S1, TEACHER.userId, { studentId: 'student-1', range: range(2, 1, 3) });
    f.endFirstSession();
    f.startSecond();
    await reject(f.service.repeatAssignment(S2, TEACHER.userId, {}), 'MEMORIZATION_STUDENT_REQUIRED');
    await expect(f.service.repeatAssignment(S2, TEACHER.userId, { studentIds: ['student-1', 'student-2'] })).rejects.toMatchObject({ code: 'MEMORIZATION_REPEAT_NOTHING_SCHEDULED', details: { studentIds: ['student-2'] } });
    const out = await f.service.repeatAssignment(S2, TEACHER.userId, { studentIds: ['student-1', 'student-1'] });
    expect(out.map((a) => [a.studentId, a.origin])).toEqual([['student-1', 'REPEAT']]);
  });
});
