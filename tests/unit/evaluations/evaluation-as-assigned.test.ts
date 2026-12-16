import { describe, expect, it } from 'vitest';
import { GPS, TEACHER, createEvaluationFakes } from '../../helpers/evaluation-fakes';

/**
 * 0.90.0 (owner decision of 2026-12-16): `memorizationAsAssigned` / `revisionAsAssigned` on each record of the evaluation batch also record the recitation EXACTLY as the
 * scheduled assignment (Modules 27 / 28 `recordAsAssigned`), in the SAME transaction, with the SAME GPS reading. Decisions: no assignment of that kind = the whole request
 * is refused (EVALUATION_NO_ASSIGNMENT_TO_RECORD); an assignment already fulfilled in the session = ALREADY_RECORDED (nothing new); allowed with a creation and a
 * modification; absent / false = the former behaviour exactly. The real rules of Modules 27 / 28 are covered in evaluation-as-assigned-integration.test.ts.
 */
type Fakes = ReturnType<typeof createEvaluationFakes>;
const refused = async (promise: Promise<unknown>, code: string, details?: unknown) =>
  expect(promise).rejects.toMatchObject({ code, ...(details === undefined ? {} : { details }) });
const MEM3 = [{ category: 'MEMORIZATION', score: 8.5 }, { category: 'PERFORMANCE', score: 9 }, { category: 'TAJWEED', score: 7.75 }];
const ALL4 = [{ category: 'MEMORIZATION', score: 8 }, { category: 'REVISION', score: 9 }, { category: 'PERFORMANCE', score: 7 }, { category: 'TAJWEED', score: 6 }];
const send = (t: Fakes, records: unknown) => t.service.recordEvaluations('session-1', TEACHER.userId, { gps: GPS, records });

describe('evaluation + recitation "as assigned" in one request', () => {
  it('without the flags (absent, null or false) nothing is recorded and the result carries null records: the former behaviour', async () => {
    const t = createEvaluationFakes();
    const { results } = await send(t, [
      { studentId: 'student-1', scores: MEM3 },
      { studentId: 'student-2', scores: MEM3, memorizationAsAssigned: false, revisionAsAssigned: null },
    ]);
    expect(t.state.asAssignedCalls).toEqual([]);
    for (const r of results) expect(r).toMatchObject({ outcome: 'RECORDED', memorizationRecord: null, memorizationRecordOutcome: null, revisionRecord: null, revisionRecordOutcome: null });
  });

  it('memorizationAsAssigned: ONE call to Module 27 for the flagged students only, with the same GPS reading, INSIDE the evaluation transaction', async () => {
    const t = createEvaluationFakes();
    const { results } = await send(t, [
      { studentId: 'student-1', scores: MEM3, memorizationAsAssigned: true },
      { studentId: 'student-2', scores: MEM3 },
      { studentId: 'student-3', scores: MEM3, memorizationAsAssigned: true },
    ]);
    expect(t.state.asAssignedCalls).toEqual([{ kind: 'MEMORIZATION', studentIds: ['student-1', 'student-3'], gps: GPS, insideUnitOfWork: true }]);
    expect(results.map((r) => [r.studentId, r.memorizationRecordOutcome, r.memorizationRecord?.id ?? null])).toEqual([
      ['student-1', 'RECORDED', 'memorization-record-student-1'],
      ['student-2', null, null],
      ['student-3', 'RECORDED', 'memorization-record-student-3'],
    ]);
    expect(results.every((r) => r.revisionRecord === null && r.revisionRecordOutcome === null)).toBe(true);
  });

  it('both flags: one call per module; each student gets both records beside the evaluation', async () => {
    const t = createEvaluationFakes();
    t.state.revision = [{ id: 'rev-group', studentId: null }];
    const { results } = await send(t, [{ studentId: 'student-1', scores: ALL4, memorizationAsAssigned: true, revisionAsAssigned: true }]);
    expect(t.state.asAssignedCalls.map((c) => [c.kind, c.studentIds])).toEqual([['MEMORIZATION', ['student-1']], ['REVISION', ['student-1']]]);
    expect(results[0]).toMatchObject({
      outcome: 'RECORDED',
      memorizationRecordOutcome: 'RECORDED', memorizationRecord: { assignmentId: 'mem-group', matchesAssignment: true },
      revisionRecordOutcome: 'RECORDED', revisionRecord: { assignmentId: 'rev-group', matchesAssignment: true },
    });
  });

  it('decision 1: a student without an ACTIVE assignment of that kind refuses the WHOLE request (EVALUATION_NO_ASSIGNMENT_TO_RECORD, kind + students)', async () => {
    const t = createEvaluationFakes(); // only a memorization assignment exists
    await refused(
      send(t, [{ studentId: 'student-1', scores: MEM3, memorizationAsAssigned: true, revisionAsAssigned: true }]),
      'EVALUATION_NO_ASSIGNMENT_TO_RECORD', { kind: 'REVISION', studentIds: ['student-1'] },
    );
  });

  it('decision 2: an assignment already fulfilled in the session is not recorded again: ALREADY_RECORDED with the existing record', async () => {
    const t = createEvaluationFakes();
    t.state.alreadyRecorded.add('MEMORIZATION:student-1');
    const { results } = await send(t, [{ studentId: 'student-1', scores: MEM3, memorizationAsAssigned: true }]);
    expect(results[0]).toMatchObject({ outcome: 'RECORDED', memorizationRecordOutcome: 'ALREADY_RECORDED', memorizationRecord: { id: 'memorization-record-student-1' } });
  });

  it('decision 3: allowed with a MODIFICATION (and with UNCHANGED scores) of an existing evaluation, not only with a creation', async () => {
    const t = createEvaluationFakes();
    await send(t, [{ studentId: 'student-1', scores: MEM3 }]);
    const updated = await send(t, [{ studentId: 'student-1', scores: [{ category: 'TAJWEED', score: 5 }], memorizationAsAssigned: true }]);
    expect(updated.results[0]).toMatchObject({ outcome: 'UPDATED', memorizationRecordOutcome: 'RECORDED' });
    const same = await send(t, [{ studentId: 'student-1', scores: [{ category: 'TAJWEED', score: 5 }], memorizationAsAssigned: true }]);
    expect(same.results[0]).toMatchObject({ outcome: 'UNCHANGED', memorizationRecordOutcome: 'RECORDED' });
  });

  it('an ABSENT student is refused (EVALUATION_STUDENT_ABSENT) before anything is recorded', async () => {
    const t = createEvaluationFakes();
    t.state.attendance.set('student-1', 'ABSENT');
    await refused(send(t, [{ studentId: 'student-1', scores: MEM3, memorizationAsAssigned: true }]), 'EVALUATION_STUDENT_ABSENT');
    expect(t.state.asAssignedCalls).toEqual([]);
  });

  it('a refusal of Module 27 / 28 propagates unchanged (the whole request fails; the transaction rolls back)', async () => {
    const t = createEvaluationFakes();
    t.state.asAssignedRejects = Object.assign(new Error('x'), { code: 'MEMORIZATION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT' });
    await refused(send(t, [{ studentId: 'student-1', scores: MEM3, memorizationAsAssigned: true }]), 'MEMORIZATION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT');
  });

  it('a flag that is not a boolean is an invalid record (400), before Smart Guard is called', async () => {
    const t = createEvaluationFakes();
    await refused(send(t, [{ studentId: 'student-1', scores: MEM3, memorizationAsAssigned: 'yes' }]), 'EVALUATION_INVALID_RECORD');
    await refused(send(t, [{ studentId: 'student-1', scores: MEM3, revisionAsAssigned: 1 }]), 'EVALUATION_INVALID_RECORD');
    expect(t.state.guardCalls).toHaveLength(0);
    expect(t.state.asAssignedCalls).toHaveLength(0);
  });
});
