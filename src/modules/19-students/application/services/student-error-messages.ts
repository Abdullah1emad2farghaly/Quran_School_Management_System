import type { ErrorMessageEntry } from '../../../03-error-localization/public';
import { StudentErrorCodes } from '../../domain/errors/student-errors';

export const STUDENT_ERROR_MESSAGES: readonly ErrorMessageEntry[] = [
  { code: StudentErrorCodes.INVALID_STUDENT_NAME, message: { ar: 'اسم الطالب غير صالح: يجب أن يتكوّن من ثلاثة أجزاء على الأقل ولا يتجاوز 200 حرف (الاسم المركّب مثل «عبد الله» أو «صلاح الدين» يُحسب جزءًا واحدًا).', en: 'The student name is not valid: it must have at least three parts and at most 200 characters (a compound name such as Abdullah «عبد الله» or Salah El-Din «صلاح الدين» counts as one part).' } },
  { code: StudentErrorCodes.STUDENT_NAME_NOT_FOUR_PARTS, message: { ar: 'اسم الطالب يجب أن يكون رباعيًا: اسم الطالب ثم اسم ولي الأمر الثلاثي (الاسم المركّب مثل «عبد الله» أو «صلاح الدين» يُحسب جزءًا واحدًا).', en: 'The student name must have exactly four parts: the student\'s name followed by the parent\'s three-part name (a compound name such as Abdullah «عبد الله» or Salah El-Din «صلاح الدين» counts as one part).' } },
  { code: StudentErrorCodes.STUDENT_DUPLICATE_CHILD_NAME, message: { ar: 'لولي الأمر هذا ابن مسجّل بنفس الاسم بالفعل.', en: 'This parent already has a child registered with the same name.' } },
  { code: StudentErrorCodes.STUDENT_NAME_PARENT_MISMATCH, message: { ar: 'اسم الطالب لا يطابق اسم ولي الأمر: الاسم الثاني هو الاسم الأول لولي الأمر والاسم الثالث هو الاسم الثاني لولي الأمر.', en: 'The student name does not match the parent name: the second name must be the parent\'s first name and the third name the parent\'s second name.' } },
  { code: StudentErrorCodes.INVALID_STUDENT_NATIONAL_ID, message: { ar: 'الرقم القومي غير صالح: يجب أن يتكوّن من 14 رقمًا بالضبط.', en: 'The national ID is not valid: it must be exactly 14 digits.' } },
  { code: StudentErrorCodes.INVALID_STUDENT_JOIN_DATE, message: { ar: 'تاريخ الالتحاق غير صالح: استخدم الصيغة YYYY-MM-DD.', en: 'The join date is not valid: use the format YYYY-MM-DD.' } },
  { code: StudentErrorCodes.INVALID_STUDENT_GENDER, message: { ar: 'النوع غير صالح: اختر ذكر أو أنثى (MALE أو FEMALE).', en: 'The gender is not valid: choose male or female (MALE or FEMALE).' } },
  { code: StudentErrorCodes.INVALID_STUDENT_REASON, message: { ar: 'السبب غير صالح: نص لا يتجاوز 500 حرف.', en: 'The reason is not valid: text of at most 500 characters.' } },
  { code: StudentErrorCodes.STUDENT_UPDATE_EMPTY, message: { ar: 'لا يوجد أي تعديل مطلوب: أرسل الاسم أو النوع أو تاريخ الالتحاق أو الرقم القومي.', en: 'Nothing to update: send the name, the gender, the join date or the national ID.' } },
  { code: StudentErrorCodes.STUDENT_NATIONAL_ID_REASON_REQUIRED, message: { ar: 'تصحيح الرقم القومي يتطلب ذكر السبب (reason).', en: 'Correcting the national ID requires a reason.' } },
  { code: StudentErrorCodes.STUDENT_NOT_FOUND, message: { ar: 'الطالب غير موجود.', en: 'The student was not found.' } },
  { code: StudentErrorCodes.STUDENT_SCHOOL_NOT_ACTIVE, message: { ar: 'المدرسة غير موجودة أو غير نشطة.', en: 'The school does not exist or is not active.' } },
  { code: StudentErrorCodes.STUDENT_PARENT_NOT_LINKED_TO_SCHOOL, message: { ar: 'ولي الأمر غير موجود أو غير مرتبط بهذه المدرسة.', en: 'The parent does not exist or is not linked to this school.' } },
  { code: StudentErrorCodes.STUDENT_NATIONAL_ID_CONFLICT, message: { ar: 'الرقم القومي مسجّل بالفعل لطالب آخر في النظام؛ لم يتم نقل الطالب أو استبداله.', en: 'This national ID is already registered for a student in the system; no student was moved or replaced.' } },
  { code: StudentErrorCodes.STUDENT_INVALID_STATUS_TRANSITION, message: { ar: 'لا يمكن تنفيذ هذا الإجراء على الطالب في حالته الحالية.', en: 'This action cannot be applied to the student in the current status.' } },
  { code: StudentErrorCodes.STUDENT_ARCHIVED, message: { ar: 'الطالب مؤرشف ولا يمكن تعديله.', en: 'The student is archived and cannot be changed.' } },
  { code: StudentErrorCodes.STUDENT_CONCURRENT_MODIFICATION, message: { ar: 'تم تعديل الطالب بواسطة عملية أخرى؛ أعد المحاولة.', en: 'The student was changed by another operation; try again.' } },
];
