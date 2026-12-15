import type { ErrorMessageEntry } from '../../../03-error-localization/public';
import { ParentErrorCodes } from '../../domain/errors/parent-errors';

export const PARENT_ERROR_MESSAGES: readonly ErrorMessageEntry[] = [
  { code: ParentErrorCodes.INVALID_PARENT_NAME, message: { ar: 'اسم ولي الأمر غير صالح: يجب أن يتكوّن من ثلاثة أجزاء بالضبط ولا يتجاوز 200 حرف (الاسم المركّب مثل «عبد الله» أو «صلاح الدين» يُحسب جزءًا واحدًا).', en: 'The parent name is not valid: it must have exactly three parts and at most 200 characters (a compound name such as Abdullah «عبد الله» or Salah El-Din «صلاح الدين» counts as one part).' } },
  { code: ParentErrorCodes.PARENT_SCHOOL_ADDRESS_MISSING, message: { ar: 'عنوان المدرسة غير مكتمل: لا توجد وحدة إدارية للمدرسة، فلا يمكن اشتقاق عنوان ولي الأمر منها. حدّد الوحدة الإدارية للمدرسة أولاً.', en: 'The school has no administrative unit, so the parent address cannot be derived from it. Set the school administrative unit first.' } },
  { code: ParentErrorCodes.PARENT_UPDATE_EMPTY, message: { ar: 'لا يوجد أي تعديل مطلوب: أرسل الاسم (name) أو رقم الهاتف (phone) أو اسم القرية / المنطقة (villageName).', en: 'Nothing to update: send name, phone or villageName.' } },
  { code: ParentErrorCodes.PARENT_NOT_FOUND, message: { ar: 'ولي الأمر غير موجود.', en: 'The parent was not found.' } },
  { code: ParentErrorCodes.PARENT_IDENTITY_CONFLICT, message: { ar: 'رقم الهاتف مسجّل لحساب آخر ولا يمكن التأكد من أنه نفس الشخص؛ لم يتم دمج الحسابات.', en: 'This phone number belongs to an existing account and it cannot be confirmed to be the same person; accounts are never merged automatically.' } },
  { code: ParentErrorCodes.PARENT_ORGANIZATION_CONFLICT, message: { ar: 'ولي الأمر هذا مسجّل في مؤسسة أخرى ولا يمكن استخدامه عبر المؤسسات.', en: 'This parent belongs to another organization and cannot be reused across organizations.' } },
  { code: ParentErrorCodes.PARENT_ALREADY_LINKED_TO_SCHOOL, message: { ar: 'ولي الأمر مرتبط بهذه المدرسة بالفعل.', en: 'The parent is already linked to this school.' } },
  { code: ParentErrorCodes.PARENT_SCHOOL_LINK_NOT_FOUND, message: { ar: 'ولي الأمر غير مرتبط بهذه المدرسة.', en: 'The parent is not linked to this school.' } },
  { code: ParentErrorCodes.PARENT_SCHOOL_NOT_ACTIVE, message: { ar: 'المدرسة غير موجودة أو غير نشطة.', en: 'The school does not exist or is not active.' } },
  { code: ParentErrorCodes.PARENT_ACCOUNT_INACTIVE, message: { ar: 'الحساب المسجّل بهذا الرقم معطّل.', en: 'The account registered with this phone number is inactive.' } },
  { code: ParentErrorCodes.PARENT_HAS_STUDENTS_IN_SCHOOL, message: { ar: 'لا يمكن إزالة ارتباط ولي الأمر بالمدرسة لأن لديه طلابًا فيها.', en: 'The parent cannot be unlinked from this school because they still have students in it.' } },
  { code: ParentErrorCodes.PARENT_ACCOUNT_PRIVILEGED, message: { ar: 'هذا الحساب له صلاحيات إدارية؛ لا يمكن لمدير المدرسة تغيير كلمة مروره أو اسمه أو رقم هاتفه.', en: 'This account has administrative roles; a school manager cannot change its password, name or phone.' } },
  { code: ParentErrorCodes.PARENT_ACCOUNT_SHARED, message: { ar: 'هذا الحساب مرتبط أيضًا بمدارس لا تديرها؛ لا يمكن تغيير الاسم أو رقم الهاتف من هنا.', en: 'This account is also linked to schools you do not manage; its name and phone cannot be changed here.' } },
  { code: ParentErrorCodes.PARENT_CONCURRENT_MODIFICATION, message: { ar: 'تم تعديل ولي الأمر بواسطة عملية أخرى؛ أعد المحاولة.', en: 'The parent was changed by another operation; try again.' } },
];
