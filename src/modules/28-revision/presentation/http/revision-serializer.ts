import type { AssignmentDto, RecordBatchResultDto, RecordCorrectionResultDto, RecordDto, RepeatMarkDto, SessionRevisionDto, SetSyllabusResultDto, SyllabusDto } from '../../application/dto/revision-dto';
import type { SessionRepeatsDto } from '../../application/services/revision-service';

const iso = (d: Date): string => d.toISOString();

export const serializeAssignment = (a: AssignmentDto) => ({
  id: a.id,
  schoolId: a.schoolId,
  groupId: a.groupId,
  studentId: a.studentId,
  definedInSessionId: a.definedInSessionId,
  definedByUserId: a.definedByUserId,
  range: a.range,
  status: a.status,
  origin: a.origin,
  syllabusId: a.syllabusId,
  createdAt: iso(a.createdAt),
  updatedAt: iso(a.updatedAt),
});

/** 0.93.0. */
export const serializeSyllabus = (x: SyllabusDto) => ({
  id: x.id,
  schoolId: x.schoolId,
  groupId: x.groupId,
  studentId: x.studentId,
  range: x.range,
  unit: x.unit,
  amount: x.amount,
  position: x.position,
  totalAyahs: x.totalAyahs,
  cycle: x.cycle,
  status: x.status,
  createdBy: x.createdBy,
  createdAt: iso(x.createdAt),
  updatedBy: x.updatedBy,
  updatedAt: iso(x.updatedAt),
});
export const serializeSetSyllabus = (r: SetSyllabusResultDto) => ({ outcome: r.outcome, syllabus: serializeSyllabus(r.syllabus) });
export const serializeRepeat = (m: RepeatMarkDto) => ({ studentId: m.studentId, markedBy: m.markedBy, markedAt: iso(m.markedAt) });
export const serializeRepeats = (r: SessionRepeatsDto) => ({ sessionId: r.sessionId, repeats: r.repeats.map(serializeRepeat) });

export const serializeRecord = (r: RecordDto) => ({
  id: r.id,
  sessionId: r.sessionId,
  schoolId: r.schoolId,
  groupId: r.groupId,
  studentId: r.studentId,
  assignmentId: r.assignmentId,
  range: r.range,
  matchesAssignment: r.matchesAssignment,
  recordedBy: r.recordedBy,
  recordedAt: iso(r.recordedAt),
  updatedBy: r.updatedBy,
  updatedAt: iso(r.updatedAt),
});

export const serializeSession = (s: SessionRevisionDto) => ({
  sessionId: s.sessionId,
  scheduled: s.scheduled.map(serializeAssignment),
  defined: s.defined.map(serializeAssignment),
  records: s.records.map(serializeRecord),
  syllabi: s.syllabi.map(serializeSyllabus),
  repeats: s.repeats.map(serializeRepeat),
});

export const serializeBatch = (b: RecordBatchResultDto) => ({
  sessionId: b.sessionId,
  results: b.results.map((r) => ({ studentId: r.studentId, outcome: r.outcome, record: serializeRecord(r.record) })),
});

export const serializeCorrection = (c: RecordCorrectionResultDto) => ({ outcome: c.outcome, record: serializeRecord(c.record) });
