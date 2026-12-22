import { serializeMemorizationAssignment, serializeMemorizationRecord } from '../../../27-memorization/public';
import { serializeRevisionAssignment, serializeRevisionRecord } from '../../../28-revision/public';
import type { EvaluationBatchResultDto, EvaluationDto, SessionEvaluationsDto } from '../../application/dto/evaluation-dto';

const iso = (d: Date): string => d.toISOString();


/**
 * The public JSON of an evaluation: current scores, the note and when it was recorded (instants are UTC ISO-8601; `occurrenceDate` is the Cairo business date of the session).
 * Deliberately NO previous values, NO modification time and NO actor: a Parent never sees how an evaluation changed (approved).
 */
export const serializeEvaluation = (e: EvaluationDto) => ({
  id: e.id,
  sessionId: e.sessionId,
  schoolId: e.schoolId,
  groupId: e.groupId,
  studentId: e.studentId,
  occurrenceDate: e.occurrenceDate,
  scheduledStart: iso(e.scheduledStart),
  // 0.94.1: the embedded assignments use Modules 27 / 28's own public serializers, so new fields (origin, syllabusId) are never missed again.
  scores: e.scores.map((s) => ({
    category: s.category,
    score: s.score,
    memorizationAssignmentId: s.memorizationAssignmentId,
    ...(s.memorizationAssignment ? { memorizationAssignment: serializeMemorizationAssignment(s.memorizationAssignment) } : {}),
    revisionAssignmentId: s.revisionAssignmentId,
    ...(s.revisionAssignment ? { revisionAssignment: serializeRevisionAssignment(s.revisionAssignment) } : {}),
  })),
  note: e.note,
  recordedAt: iso(e.recordedAt),
});

export const serializeBatch = (b: EvaluationBatchResultDto) => ({
  sessionId: b.sessionId,
  results: b.results.map((r) => ({
    studentId: r.studentId,
    outcome: r.outcome,
    evaluation: serializeEvaluation(r.evaluation),
    // 0.90.0: the "as assigned" records, in the same JSON as Modules 27 / 28 give them (null when not requested).
    memorizationRecord: r.memorizationRecord ? serializeMemorizationRecord(r.memorizationRecord) : null,
    memorizationRecordOutcome: r.memorizationRecordOutcome,
    revisionRecord: r.revisionRecord ? serializeRevisionRecord(r.revisionRecord) : null,
    revisionRecordOutcome: r.revisionRecordOutcome,
  })),
});

export const serializeSessionEvaluations = (s: SessionEvaluationsDto) => ({ sessionId: s.sessionId, evaluations: s.evaluations.map(serializeEvaluation) });
