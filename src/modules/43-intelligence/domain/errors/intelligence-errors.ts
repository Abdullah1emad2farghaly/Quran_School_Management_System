import { AppError, type ErrorKind } from '../../../00-shared-kernel/public';

export const IntelligenceErrorCodes = {
  /** The active role has no QSMS Intelligence (only Organization Manager, School Manager and Teacher have it), or the session has no usable active entity. */
  INTELLIGENCE_NOT_ALLOWED: 'INTELLIGENCE_NOT_ALLOWED',
  /** The entity type may not be analysed by the active role (for example a Teacher asking about schools or other teachers). */
  INTELLIGENCE_ENTITY_NOT_ALLOWED: 'INTELLIGENCE_ENTITY_NOT_ALLOWED',
  /** The metric does not exist for the entity type (a Teacher has only ATTENDANCE_RATE). */
  INTELLIGENCE_METRIC_NOT_APPLICABLE: 'INTELLIGENCE_METRIC_NOT_APPLICABLE',
  /** A comparison needs 2 to 10 different ids. */
  INTELLIGENCE_COMPARISON_IDS_INVALID: 'INTELLIGENCE_COMPARISON_IDS_INVALID',
  /** A trend of one entity needs both `entityType` and `entityId`. */
  INTELLIGENCE_TREND_SUBJECT_INVALID: 'INTELLIGENCE_TREND_SUBJECT_INVALID',
  /** An alert rule is unknown, repeated, or one of its parameters is missing or out of range (`details.field`). */
  INTELLIGENCE_ALERT_RULE_INVALID: 'INTELLIGENCE_ALERT_RULE_INVALID',
  /** Only the Organization Manager and (when allowed) the School Manager manage alert settings. */
  INTELLIGENCE_SETTINGS_NOT_ALLOWED: 'INTELLIGENCE_SETTINGS_NOT_ALLOWED',
  /** The Organization Manager has not allowed School Managers to customise alert rules. */
  INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED: 'INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED',
  /** Phase 2: no such conversation for this user, role and active entity (the same answer for another user's conversation). */
  INTELLIGENCE_CONVERSATION_NOT_FOUND: 'INTELLIGENCE_CONVERSATION_NOT_FOUND',
  /** Phase 2: no such assistant answer in the conversation, or it has nothing to recompute. */
  INTELLIGENCE_MESSAGE_NOT_FOUND: 'INTELLIGENCE_MESSAGE_NOT_FOUND',
  /** Phase 2: the question is empty or longer than 1000 characters. */
  INTELLIGENCE_MESSAGE_INVALID: 'INTELLIGENCE_MESSAGE_INVALID',
  /** Phase 2: the user already reached the daily number of AI questions (`details.limit`, Retry-After). */
  INTELLIGENCE_AI_QUOTA_EXCEEDED: 'INTELLIGENCE_AI_QUOTA_EXCEEDED',
  /** Phase 2: the user's previous question is still being answered. */
  INTELLIGENCE_AI_REQUEST_IN_PROGRESS: 'INTELLIGENCE_AI_REQUEST_IN_PROGRESS',
} as const;
export type IntelligenceErrorCode = (typeof IntelligenceErrorCodes)[keyof typeof IntelligenceErrorCodes];

const KIND: Record<IntelligenceErrorCode, ErrorKind> = {
  INTELLIGENCE_NOT_ALLOWED: 'FORBIDDEN',
  INTELLIGENCE_ENTITY_NOT_ALLOWED: 'FORBIDDEN',
  INTELLIGENCE_METRIC_NOT_APPLICABLE: 'VALIDATION',
  INTELLIGENCE_COMPARISON_IDS_INVALID: 'VALIDATION',
  INTELLIGENCE_TREND_SUBJECT_INVALID: 'VALIDATION',
  INTELLIGENCE_ALERT_RULE_INVALID: 'VALIDATION',
  INTELLIGENCE_SETTINGS_NOT_ALLOWED: 'FORBIDDEN',
  INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED: 'BUSINESS_RULE',
  INTELLIGENCE_CONVERSATION_NOT_FOUND: 'NOT_FOUND',
  INTELLIGENCE_MESSAGE_NOT_FOUND: 'NOT_FOUND',
  INTELLIGENCE_MESSAGE_INVALID: 'VALIDATION',
  INTELLIGENCE_AI_QUOTA_EXCEEDED: 'RATE_LIMITED',
  INTELLIGENCE_AI_REQUEST_IN_PROGRESS: 'CONFLICT',
};

export const intelligenceErrorKind = (code: IntelligenceErrorCode): ErrorKind => KIND[code];

export function intelligenceError(code: IntelligenceErrorCode, details?: Record<string, unknown>): AppError {
  return new AppError(code, KIND[code], details);
}
