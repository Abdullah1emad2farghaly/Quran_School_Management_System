import { AppError, type ErrorKind, type ErrorMessageParams } from '../../../00-shared-kernel/public';

/** Module 42 owns ONE error: everything else is answered, unchanged, by Modules 27 (memorization), 28 (revision), 25 (Smart Guard), 22 (ranges) and 24 (sessions). */
export const RecitationErrorCodes = {
  /** Neither a memorization nor a revision part was sent (both absent or empty). */
  RECITATION_NOTHING_TO_SAVE: 'RECITATION_NOTHING_TO_SAVE',
} as const;
export type RecitationErrorCode = (typeof RecitationErrorCodes)[keyof typeof RecitationErrorCodes];

const KINDS: Readonly<Record<RecitationErrorCode, ErrorKind>> = { RECITATION_NOTHING_TO_SAVE: 'VALIDATION' };

export const recitationError = (code: RecitationErrorCode, details?: Record<string, unknown>, params?: ErrorMessageParams): AppError => new AppError(code, KINDS[code], details, params);
