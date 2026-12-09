import type { ErrorMessageEntry } from '../../../03-error-localization/public';
import { ClassSessionErrorCodes } from '../../domain/errors/session-errors';

export const CLASS_SESSION_ERROR_MESSAGES: readonly ErrorMessageEntry[] = [
  { code: ClassSessionErrorCodes.CLASS_SESSION_NOT_FOUND, message: { ar: 'الجلسة غير موجودة.', en: 'The session does not exist.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_CANCEL_REASON_REQUIRED, message: { ar: 'سبب إلغاء الجلسة مطلوب ولا يمكن أن يكون فارغًا.', en: 'A reason for cancelling the session is required and cannot be empty.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_CANCEL_REASON_TOO_LONG, message: { ar: 'سبب الإلغاء أطول من الحد المسموح (500 حرف).', en: 'The cancellation reason is longer than the allowed 500 characters.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_NOT_CANCELLABLE, message: { ar: 'لا يمكن إلغاء جلسة مكتملة أو ملغاة بالفعل.', en: 'A completed or already cancelled session cannot be cancelled.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_NOT_ASSIGNED_TEACHER, message: { ar: 'يمكن للمعلم المكلّف بالجلسة فقط إلغاؤها.', en: 'Only the Teacher assigned to the session can cancel it.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_SUBSTITUTE_WINDOW_CLOSED, message: { ar: 'لا يمكن تعيين أو إزالة معلم احتياطي الآن: متاح من فتح الجلسة حتى 30 دقيقة بعد نهايتها، ولا يُسمح لجلسة ملغاة.', en: 'A substitute cannot be assigned or removed now: it is possible from the session opening until 30 minutes after its end, and never for a cancelled session.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_SUBSTITUTE_ALREADY_ASSIGNED, message: { ar: 'للجلسة معلم احتياطي بالفعل؛ أزِله أولًا.', en: 'The session already has a substitute; remove it first.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_NO_SUBSTITUTE, message: { ar: 'لا يوجد معلم احتياطي لهذه الجلسة.', en: 'This session has no substitute.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_SUBSTITUTE_NOT_ELIGIBLE, message: { ar: 'المعلم الاحتياطي يجب أن يكون معلمًا مرتبطًا بنفس المدرسة وليس معلم الحلقة نفسه.', en: 'The substitute must be a Teacher linked to the same school and not the group\'s own Teacher.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_SUBSTITUTE_BUSY, message: { ar: 'هذا المعلم لديه جلسة أو موعد آخر في نفس الوقت.', en: 'This Teacher has another session or schedule slot at the same time.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_SUBSTITUTE_ACTIVE, message: { ar: 'للجلسة معلم احتياطي معيَّن؛ لا يمكن لمعلم الحلقة إلغاؤها.', en: 'The session has a substitute; the group\'s Teacher cannot cancel it.' } },
  { code: ClassSessionErrorCodes.CLASS_SESSION_SUBSTITUTE_REASON_TOO_LONG, message: { ar: 'السبب أطول من الحد المسموح (500 حرف).', en: 'The reason is longer than the allowed 500 characters.' } },
];
