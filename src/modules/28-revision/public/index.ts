// Public contract of Module 28 (Revision, Master Specification §49 and the approved Module 28 decisions): the assignment of the NEXT session (defined by the session's
// Teacher during the current session, changeable only while it is IN_PROGRESS, one shared assignment for a GROUP-mode group, one per student for an INDIVIDUAL group, carried
// forward unchanged when the target session is cancelled, rescheduled or the Teacher is absent) and the student's revision records (recorded only by the assigned Teacher
// through Smart Guard, overlapping ranges allowed, corrected only during the same session with the original kept; nothing is ever deleted). The READ interface for the
// half-session reminder is `RevisionService.getScheduledRevision(sessionId)` (Notifications modules 31-34 deliver the reminder; nothing is notified here).
// Events: RevisionAssignmentDefined / Modified / Cancelled, RevisionRecorded, RevisionRecordCorrected. Permissions go through `registerRevisionAuthorization`.
export {
  RevisionService,
  type RevisionReportLookup, type RevisionServiceDeps, type GpsInput, type DefineAssignmentInput, type RecordRevisionInput, type RecordAsAssignedInput, type CorrectRecordInput, type StudentRecordsInput,
  type SetSyllabusInput, type RepeatInput, type SessionRepeatsDto,
} from '../application/services/revision-service';
// 0.93.0: the revision syllabus (School Manager), the Teacher's repeat marks, and the assignment the system gives when a session is COMPLETED.
export type { RevisionSyllabusRepository } from '../application/ports/revision-syllabus-repository';
export { RevisionSyllabusPlanner, type RevisionSyllabusPlannerDeps, type SyllabusCursor, type SyllabusPortion } from '../application/services/revision-syllabus-planner';
export { createApplyRevisionSyllabiOnSessionCompletedHandler } from '../application/handlers/apply-syllabi-on-session-completed';
export {
  RevisionSyllabus, MAX_SYLLABUS_AMOUNT, SYLLABUS_STATUSES, SYLLABUS_ACTIONS, type RevisionSyllabusSnapshot, type SyllabusHistoryEntry, type SyllabusState, type SyllabusStatus, type SyllabusAction,
} from '../domain/entities/revision-syllabus';
export { RevisionRepeatMark, REPEAT_MARK_STATUSES, type RevisionRepeatMarkSnapshot, type RepeatMarkStatus } from '../domain/entities/revision-repeat-mark';
export { InMemoryRevisionSyllabusRepository } from '../infrastructure/services/in-memory-revision-syllabus-repository';
export { SequelizeRevisionSyllabusRepository } from '../infrastructure/persistence/sequelize/repositories/sequelize-revision-syllabus-repository';
export type { RevisionRepository, RevisionReportQuery, RevisionReportRow } from '../application/ports/revision-repository';
export type {
  AsAssignedOutcome, AsAssignedResultDto, AssignmentDto, RecordDto, SessionRevisionDto, RecordBatchResultDto, RecordCorrectionResultDto, ScheduledRevisionDto, SyllabusDto, RepeatMarkDto, SetSyllabusResultDto,
} from '../application/dto/revision-dto';
export { RevisionPermissions, registerRevisionAuthorization, type RevisionAuthorizationDeps } from '../application/services/revision-authorization';
export { REVISION_ERROR_MESSAGES } from '../application/services/revision-error-messages';
export { RevisionAssignment, subjectKeyOf, type RevisionAssignmentSnapshot, type AssignmentHistoryEntry } from '../domain/entities/revision-assignment';
export { RevisionRecord, normalizeOptionalReason, type RevisionRecordSnapshot, type RevisionCorrection } from '../domain/entities/revision-record';
export { RevisionRangeResolver, type RevisionRangeResolverDeps } from '../application/services/revision-range-resolver';
export { RevisionErrorCodes, revisionError, type RevisionErrorCode } from '../domain/errors/revision-errors';
export {
  RevisionEventTypes, REVISION_ASSIGNMENT_AGGREGATE_TYPE, REVISION_RECORD_AGGREGATE_TYPE, REVISION_SYLLABUS_AGGREGATE_TYPE, type RevisionAssignmentEventPayload, type RevisionRecordEventPayload,
  type RevisionSyllabusEventPayload,
} from '../domain/events/revision-events';
export {
  ASSIGNMENT_STATUSES, ASSIGNMENT_ACTIONS, ASSIGNMENT_ORIGINS, REVISION_UNITS, MAX_BATCH_RECORDS, MAX_REASON_LENGTH, MAX_RANGE_PARTS, GROUP_SUBJECT_KEY, sameQuranRange, toRevisionRange,
  combineRevisionRanges, overlappingParts,
  type AssignmentStatus, type AssignmentAction, type AssignmentOrigin, type RevisionRange, type RevisionRangeInput, type SingleRevisionRangeInput, type RevisionUnit, type AyahRef, type RangeSegment,
} from '../domain/value-objects/revision-range';
export { InMemoryRevisionRepository } from '../infrastructure/services/in-memory-revision-repository';
export { SequelizeRevisionRepository } from '../infrastructure/persistence/sequelize/repositories/sequelize-revision-repository';
export { createRevisionRouter, REVISION_LIST_SPEC, type RevisionRouterDeps } from '../presentation/http/revision-routes';
export { revisionApiDoc } from '../presentation/http/revision.openapi';
// 0.85.0: the response shapes of the session view, the assignment and the record batch, reused UNCHANGED by Module 42 (one endpoint for memorization and revision).
export { serializeAssignment as serializeRevisionAssignment, serializeBatch as serializeRevisionBatch, serializeRecord as serializeRevisionRecord, serializeSession as serializeRevisionSession } from '../presentation/http/revision-serializer';
// 0.93.0: the response of the Teacher's repeat marks, served by Module 42 (`/recitation/sessions/:id/revision-repeats`).
export { serializeRepeats as serializeRevisionRepeats } from '../presentation/http/revision-serializer';
