import type { ErrorMessageEntry } from '../../../03-error-localization/public';
import { RecitationErrorCodes as C } from '../../domain/errors/recitation-errors';

export const RECITATION_ERROR_MESSAGES: readonly ErrorMessageEntry[] = [
  { code: C.RECITATION_NOTHING_TO_SAVE, message: { ar: 'يجب إرسال الحفظ أو المراجعة (أو كليهما).', en: 'Send the memorization, the revision, or both.' } },
];
