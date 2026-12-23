import type { ErrorMessageEntry } from '../../../03-error-localization/public';
import { IntelligenceErrorCodes as C } from '../../domain/errors/intelligence-errors';

export const INTELLIGENCE_ERROR_MESSAGES: readonly ErrorMessageEntry[] = [
  { code: C.INTELLIGENCE_NOT_ALLOWED, message: { ar: 'تحليلات QSMS غير متاحة لدورك الحالي.', en: 'QSMS Intelligence is not available to your current role.' } },
  { code: C.INTELLIGENCE_ENTITY_NOT_ALLOWED, message: { ar: 'لا يمكنك تحليل هذا النوع من البيانات بدورك الحالي.', en: 'You cannot analyse this kind of entity with your current role.' } },
  { code: C.INTELLIGENCE_METRIC_NOT_APPLICABLE, message: { ar: 'هذا المؤشر غير متاح لهذا النوع.', en: 'This metric does not exist for this entity type.' } },
  { code: C.INTELLIGENCE_COMPARISON_IDS_INVALID, message: { ar: 'المقارنة تحتاج من 2 إلى 10 معرّفات مختلفة.', en: 'A comparison needs 2 to 10 different ids.' } },
  { code: C.INTELLIGENCE_TREND_SUBJECT_INVALID, message: { ar: 'اتجاه عنصر واحد يحتاج نوع العنصر ومعرّفه معًا.', en: 'A trend of one entity needs both the entity type and its id.' } },
  { code: C.INTELLIGENCE_ALERT_RULE_INVALID, message: { ar: 'قاعدة التنبيه غير صحيحة أو مكررة أو أحد معاملاتها ناقص أو خارج النطاق.', en: 'The alert rule is unknown, repeated, or one of its parameters is missing or out of range.' } },
  { code: C.INTELLIGENCE_SETTINGS_NOT_ALLOWED, message: { ar: 'غير مسموح لك بإدارة إعدادات التنبيهات.', en: 'You are not allowed to manage alert settings.' } },
  { code: C.INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED, message: { ar: 'مدير المؤسسة لم يسمح بتخصيص قواعد التنبيه على مستوى المدرسة.', en: 'The Organization Manager has not allowed school-level customisation of alert rules.' } },
  { code: C.INTELLIGENCE_CONVERSATION_NOT_FOUND, message: { ar: 'المحادثة غير موجودة.', en: 'The conversation was not found.' } },
  { code: C.INTELLIGENCE_MESSAGE_NOT_FOUND, message: { ar: 'الرد غير موجود أو لا يحتوي على نتيجة.', en: 'The answer was not found or has no result.' } },
  { code: C.INTELLIGENCE_MESSAGE_INVALID, message: { ar: 'السؤال مطلوب ولا يزيد عن 1000 حرف.', en: 'The question is required and must not exceed 1000 characters.' } },
  { code: C.INTELLIGENCE_AI_QUOTA_EXCEEDED, message: { ar: 'وصلت للحد اليومي لأسئلة المساعد الذكي. حاول لاحقًا.', en: 'You reached the daily limit of AI assistant questions. Please try later.' } },
  { code: C.INTELLIGENCE_AI_REQUEST_IN_PROGRESS, message: { ar: 'سؤالك السابق ما زال قيد المعالجة.', en: 'Your previous question is still being answered.' } },
];
