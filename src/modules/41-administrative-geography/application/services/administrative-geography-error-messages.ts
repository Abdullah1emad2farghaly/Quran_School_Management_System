import type { ErrorMessageEntry } from '../../../03-error-localization/public';
import { AdministrativeGeographyErrorCodes as C } from '../../domain/errors/administrative-geography-errors';

export const ADMINISTRATIVE_GEOGRAPHY_ERROR_MESSAGES: readonly ErrorMessageEntry[] = [
  { code: C.ADMINISTRATIVE_COUNTRY_NOT_FOUND, message: { ar: 'الدولة غير موجودة.', en: 'The country was not found.' } },
  { code: C.ADMINISTRATIVE_COUNTRY_INACTIVE, message: { ar: 'الدولة غير مفعّلة.', en: 'The country is not active.' } },
  { code: C.ADMINISTRATIVE_SCHEME_NOT_FOUND, message: { ar: 'لا يوجد نظام تقسيم إداري افتراضي مفعّل لهذه الدولة.', en: 'The country has no active default administrative scheme.' } },
  { code: C.ADMINISTRATIVE_UNIT_NOT_FOUND, message: { ar: 'الوحدة الإدارية غير موجودة.', en: 'The administrative unit was not found.' } },
  { code: C.ADMINISTRATIVE_UNIT_INACTIVE, message: { ar: 'الوحدة الإدارية غير مفعّلة أو خارج فترة صلاحيتها.', en: 'The administrative unit is not active or is outside its validity period.' } },
  { code: C.ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE, message: { ar: 'لا يمكن إسناد الإدارة إلى هذه الوحدة الإدارية (وحدة نهائية مثل القرية).', en: 'This administrative unit cannot be a management area (it is a terminal unit such as a locality).' } },
  { code: C.ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH, message: { ar: 'الوحدة الإدارية لا تتبع دولة هذه المدرسة.', en: "The administrative unit does not belong to the school's country." } },
  { code: C.ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE, message: { ar: 'الوحدة الإدارية ليست ضمن نظام التقسيم الإداري الافتراضي المفعّل للدولة.', en: "The administrative unit is not part of the country's active default scheme." } },
  { code: C.ADMINISTRATIVE_HIERARCHY_INVALID, message: { ar: 'العلاقة بين الوحدة الإدارية والوحدة الأعلى غير صالحة.', en: 'The parent-child relationship of the administrative unit is not valid.' } },
  { code: C.ADMINISTRATIVE_SEED_INVALID, message: { ar: 'ملف بيانات الدولة غير صالح.', en: 'The country seed module is not valid.' } },
];
