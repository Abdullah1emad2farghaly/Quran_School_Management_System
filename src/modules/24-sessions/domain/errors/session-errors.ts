import { AppError, type ErrorKind } from '../../../00-shared-kernel/public';

export const ClassSessionErrorCodes = {
  /** The session does not exist (or is not in the group named in the path: one neutral code). */
  CLASS_SESSION_NOT_FOUND: 'CLASS_SESSION_NOT_FOUND',
  /** A cancellation needs a non-empty reason. */
  CLASS_SESSION_CANCEL_REASON_REQUIRED: 'CLASS_SESSION_CANCEL_REASON_REQUIRED',
  CLASS_SESSION_CANCEL_REASON_TOO_LONG: 'CLASS_SESSION_CANCEL_REASON_TOO_LONG',
  /** A COMPLETED or already CANCELLED session cannot be cancelled (the original cancellation is kept). */
  CLASS_SESSION_NOT_CANCELLABLE: 'CLASS_SESSION_NOT_CANCELLABLE',
  /** Only the Teacher assigned to the session may cancel it. */
  CLASS_SESSION_NOT_ASSIGNED_TEACHER: 'CLASS_SESSION_NOT_ASSIGNED_TEACHER',
  /** 0.82.0: a substitute can be assigned / removed only from the session's opening until 30 minutes after its scheduled end, and never for a cancelled session. */
  CLASS_SESSION_SUBSTITUTE_WINDOW_CLOSED: 'CLASS_SESSION_SUBSTITUTE_WINDOW_CLOSED',
  /** 0.82.0: the session already has a substitute (remove it first). */
  CLASS_SESSION_SUBSTITUTE_ALREADY_ASSIGNED: 'CLASS_SESSION_SUBSTITUTE_ALREADY_ASSIGNED',
  /** 0.82.0: the session has no substitute to remove. */
  CLASS_SESSION_NO_SUBSTITUTE: 'CLASS_SESSION_NO_SUBSTITUTE',
  /** 0.82.0: the substitute must be a Teacher actively linked to the session's school and not the group's own Teacher. */
  CLASS_SESSION_SUBSTITUTE_NOT_ELIGIBLE: 'CLASS_SESSION_SUBSTITUTE_NOT_ELIGIBLE',
  /** 0.82.0: the substitute has a session (own or as a substitute) or a schedule slot at the same time. */
  CLASS_SESSION_SUBSTITUTE_BUSY: 'CLASS_SESSION_SUBSTITUTE_BUSY',
  /** 0.82.0: the session has an active substitute (the group's Teacher cannot cancel it). */
  CLASS_SESSION_SUBSTITUTE_ACTIVE: 'CLASS_SESSION_SUBSTITUTE_ACTIVE',
  /** 0.82.0: the reason is longer than 500 characters. */
  CLASS_SESSION_SUBSTITUTE_REASON_TOO_LONG: 'CLASS_SESSION_SUBSTITUTE_REASON_TOO_LONG',
} as const;
export type ClassSessionErrorCode = (typeof ClassSessionErrorCodes)[keyof typeof ClassSessionErrorCodes];

const KIND: Record<ClassSessionErrorCode, ErrorKind> = {
  CLASS_SESSION_NOT_FOUND: 'NOT_FOUND',
  CLASS_SESSION_CANCEL_REASON_REQUIRED: 'VALIDATION',
  CLASS_SESSION_CANCEL_REASON_TOO_LONG: 'VALIDATION',
  CLASS_SESSION_NOT_CANCELLABLE: 'CONFLICT',
  CLASS_SESSION_NOT_ASSIGNED_TEACHER: 'FORBIDDEN',
  CLASS_SESSION_SUBSTITUTE_WINDOW_CLOSED: 'BUSINESS_RULE',
  CLASS_SESSION_SUBSTITUTE_ALREADY_ASSIGNED: 'CONFLICT',
  CLASS_SESSION_NO_SUBSTITUTE: 'BUSINESS_RULE',
  CLASS_SESSION_SUBSTITUTE_NOT_ELIGIBLE: 'BUSINESS_RULE',
  CLASS_SESSION_SUBSTITUTE_BUSY: 'CONFLICT',
  CLASS_SESSION_SUBSTITUTE_ACTIVE: 'CONFLICT',
  CLASS_SESSION_SUBSTITUTE_REASON_TOO_LONG: 'VALIDATION',
};

export function classSessionError(code: ClassSessionErrorCode, details?: unknown): AppError {
  return new AppError(code, KIND[code], details);
}
