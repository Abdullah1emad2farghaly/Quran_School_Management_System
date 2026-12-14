// Public contract of Module 42 (Session Recitation, 0.85.0, owner decision of 2026-12-14): ONE endpoint for the Teacher to read, record and assign the memorization AND the
// revision of a session. It owns no rule, data or table: each part is delegated unchanged to Modules 27 and 28, inside ONE transaction (everything or nothing).
export {
  SessionRecitationService, type SessionRecitationServiceDeps, type SessionRecitationDto, type RecordRecitationInput, type RecitationBatchDto,
  type DefineRecitationAssignmentsInput, type RecitationAssignmentsDto, type RecitationMemorization, type RecitationRevision,
} from '../application/services/session-recitation-service';
export { RECITATION_ERROR_MESSAGES } from '../application/services/recitation-error-messages';
export { RecitationErrorCodes, recitationError, type RecitationErrorCode } from '../domain/errors/recitation-errors';
export { createRecitationRouter, type RecitationRouterDeps } from '../presentation/http/recitation-routes';
export { recitationApiDoc } from '../presentation/http/recitation.openapi';
