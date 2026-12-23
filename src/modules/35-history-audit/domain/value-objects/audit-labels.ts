/**
 * 0.84.0 (owner decision of 2026-12-13): every readable part of an audit record in Arabic AND English. The response carries ONE language, chosen by the request's
 * `Accept-Language` (the same locale as the error messages); the stable machine values (`action`, `module`, `entityType`, the keys and values of `before` / `after`) are never
 * translated and stay in the response next to their labels.
 * Display only: nothing here changes what is recorded. An unknown key or value (a future event) falls back to the machine value, never a failing response.
 */
export type AuditLanguage = 'ar' | 'en';
export interface AuditText {
  readonly ar: string;
  readonly en: string;
}

const has = <T>(map: Readonly<Record<string, T>>, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);
const pick = (map: Readonly<Record<string, AuditText>>, key: string, language: AuditLanguage): string | null => (has(map, key) ? map[key]![language] : null);

/** The 13 actions of the closed list (`AUDIT_ACTIONS`). */
export const AUDIT_ACTION_LABELS: Readonly<Record<string, AuditText>> = Object.freeze({
  CREATE: { ar: 'إنشاء', en: 'Create' },
  UPDATE: { ar: 'تعديل', en: 'Update' },
  DELETE: { ar: 'حذف', en: 'Delete' },
  ACTIVATE: { ar: 'تفعيل', en: 'Activate' },
  DEACTIVATE: { ar: 'إيقاف', en: 'Deactivate' },
  ROLE_CHANGE: { ar: 'تغيير دور', en: 'Role change' },
  APPROVE: { ar: 'اعتماد', en: 'Approve' },
  REJECT: { ar: 'رفض', en: 'Reject' },
  PAYMENT: { ar: 'دفع', en: 'Payment' },
  WAIVER: { ar: 'إعفاء', en: 'Waiver' },
  RELATIONSHIP_CHANGE: { ar: 'تغيير ارتباط', en: 'Relationship change' },
  STATUS_CHANGE: { ar: 'تغيير حالة', en: 'Status change' },
  CORRECTION: { ar: 'تصحيح', en: 'Correction' },
});

/** Every `module` value the catalog uses (a unit test checks the catalog against this list). */
export const AUDIT_MODULE_LABELS: Readonly<Record<string, AuditText>> = Object.freeze({
  identity: { ar: 'الحسابات', en: 'Accounts' },
  roles: { ar: 'الأدوار', en: 'Roles' },
  organizations: { ar: 'المؤسسات', en: 'Organizations' },
  schools: { ar: 'المدارس', en: 'Schools' },
  parents: { ar: 'أولياء الأمور', en: 'Parents' },
  teachers: { ar: 'المعلمون', en: 'Teachers' },
  students: { ar: 'الطلاب', en: 'Students' },
  groups: { ar: 'الحلقات', en: 'Groups' },
  schedules: { ar: 'جداول الحلقات', en: 'Group schedules' },
  sessions: { ar: 'الجلسات', en: 'Sessions' },
  attendance: { ar: 'الحضور', en: 'Attendance' },
  memorization: { ar: 'الحفظ', en: 'Memorization' },
  revision: { ar: 'المراجعة', en: 'Revision' },
  evaluations: { ar: 'التقييمات', en: 'Evaluations' },
  exams: { ar: 'الاختبارات', en: 'Exams' },
  subscriptions: { ar: 'الاشتراكات', en: 'Subscriptions' },
  payments: { ar: 'المدفوعات', en: 'Payments' },
  intelligence: { ar: 'تحليلات QSMS', en: 'QSMS Intelligence' },
});

/** The keys of `before` / `after`: every payload key of the audited events (a unit test reads the event payload types and fails if one has no label). */
export const AUDIT_FIELD_LABELS: Readonly<Record<string, AuditText>> = Object.freeze({
  absentStudentIds: { ar: 'الطلاب الغائبون', en: 'Absent students' },
  allowSchoolOverride: { ar: 'السماح للمدارس بتخصيص التنبيهات', en: 'Schools may customise alerts' },
  disabledRuleCodes: { ar: 'قواعد التنبيه الموقوفة', en: 'Disabled alert rules' },
  enabledRuleCodes: { ar: 'قواعد التنبيه المفعّلة', en: 'Enabled alert rules' },
  actorRole: { ar: 'دور المنفذ', en: 'Actor role' },
  administrativeUnitId: { ar: 'الوحدة الإدارية', en: 'Administrative unit' },
  aggregateId: { ar: 'السجل', en: 'Record' },
  approvedResults: { ar: 'النتائج المعتمدة', en: 'Approved results' },
  assignmentId: { ar: 'التعيين', en: 'Assignment' },
  batchId: { ar: 'الدفعة', en: 'Batch' },
  cancelSource: { ar: 'مصدر الإلغاء', en: 'Cancelled by' },
  changedFields: { ar: 'البيانات المعدلة', en: 'Changed fields' },
  code: { ar: 'الكود', en: 'Code' },
  count: { ar: 'العدد', en: 'Count' },
  countryId: { ar: 'الدولة', en: 'Country' },
  dayOfWeek: { ar: 'اليوم', en: 'Day' },
  definedInSessionId: { ar: 'جلسة التحديد', en: 'Defined in session' },
  endAt: { ar: 'وقت الانتهاء', en: 'End time' },
  endTime: { ar: 'وقت النهاية', en: 'End time' },
  evaluationId: { ar: 'التقييم', en: 'Evaluation' },
  eventId: { ar: 'الحدث', en: 'Event' },
  examId: { ar: 'الاختبار', en: 'Exam' },
  fromGroupId: { ar: 'من حلقة', en: 'From group' },
  frozenStudentCount: { ar: 'عدد الطلاب المستهدفين', en: 'Targeted students' },
  groupId: { ar: 'الحلقة', en: 'Group' },
  groupIds: { ar: 'الحلقات', en: 'Groups' },
  linkId: { ar: 'الربط', en: 'Link' },
  matchesAssignment: { ar: 'مطابق للمقرر', en: 'Matches the assignment' },
  maxTotal: { ar: 'الدرجة العظمى', en: 'Maximum total' },
  method: { ar: 'الطريقة', en: 'Method' },
  month: { ar: 'الشهر', en: 'Month' },
  moveReason: { ar: 'سبب النقل', en: 'Move reason' },
  note: { ar: 'ملاحظة', en: 'Note' },
  occurrenceDate: { ar: 'تاريخ الجلسة', en: 'Session date' },
  organizationId: { ar: 'المؤسسة', en: 'Organization' },
  parentId: { ar: 'ولي الأمر', en: 'Parent' },
  paymentId: { ar: 'الدفعة المالية', en: 'Payment' },
  reason: { ar: 'السبب', en: 'Reason' },
  recordId: { ar: 'السجل', en: 'Record' },
  recoveryId: { ar: 'طلب الاستعادة', en: 'Recovery request' },
  replacedBySlotId: { ar: 'الموعد البديل', en: 'Replacement slot' },
  requestId: { ar: 'الطلب', en: 'Request' },
  resultId: { ar: 'النتيجة', en: 'Result' },
  roleCode: { ar: 'الدور', en: 'Role' },
  scheduledEnd: { ar: 'النهاية المحددة', en: 'Scheduled end' },
  scheduledStart: { ar: 'البداية المحددة', en: 'Scheduled start' },
  schoolId: { ar: 'المدرسة', en: 'School' },
  scores: { ar: 'الدرجات', en: 'Scores' },
  sessionId: { ar: 'الجلسة', en: 'Session' },
  slotId: { ar: 'موعد الجدول', en: 'Schedule slot' },
  slotRetireReason: { ar: 'سبب إيقاف الموعد', en: 'Slot retirement reason' },
  startAt: { ar: 'وقت البدء', en: 'Start time' },
  startTime: { ar: 'وقت البداية', en: 'Start time' },
  status: { ar: 'الحالة', en: 'Status' },
  studentId: { ar: 'الطالب', en: 'Student' },
  subjectId: { ar: 'صاحب السجل', en: 'Recorded for' },
  subjectType: { ar: 'نوع صاحب السجل', en: 'Recorded for (type)' },
  subscriptionId: { ar: 'الاشتراك', en: 'Subscription' },
  substituteTeacherId: { ar: 'المعلم الاحتياطي', en: 'Substitute teacher' },
  syllabusId: { ar: 'منهج المراجعة', en: 'Revision syllabus' },
  teacherId: { ar: 'المعلم', en: 'Teacher' },
  toGroupId: { ar: 'إلى حلقة', en: 'To group' },
  total: { ar: 'المجموع', en: 'Total' },
  truncated: { ar: 'تم اختصار البيانات لكبر حجمها', en: 'Data shortened (too large)' },
  userId: { ar: 'المستخدم', en: 'User' },
  wasScheduled: { ar: 'كان مجدولًا', en: 'Was scheduled' },
  wholeSchool: { ar: 'المدرسة كلها', en: 'Whole school' },
});

/** Which entity an id field names (its CURRENT name is shown next to the id). `subjectId` depends on `subjectType` (resolved by the caller). */
export const AUDIT_ID_FIELD_TYPES: Readonly<Record<string, string>> = Object.freeze({
  schoolId: 'School',
  organizationId: 'Organization',
  studentId: 'Student',
  absentStudentIds: 'Student',
  parentId: 'Parent',
  teacherId: 'Teacher',
  substituteTeacherId: 'Teacher',
  groupId: 'Group',
  groupIds: 'Group',
  fromGroupId: 'Group',
  toGroupId: 'Group',
  userId: 'User',
  countryId: 'Country',
});

/** Fixed values, per field. A value not listed (free text, a future code) is shown as recorded. */
const STATUS: Readonly<Record<string, AuditText>> = {
  ACTIVE: { ar: 'نشط', en: 'Active' },
  INACTIVE: { ar: 'غير نشط', en: 'Inactive' },
  ARCHIVED: { ar: 'مؤرشف', en: 'Archived' },
  SCHEDULED: { ar: 'مجدول', en: 'Scheduled' },
  OPEN: { ar: 'مفتوحة', en: 'Open' },
  IN_PROGRESS: { ar: 'جارية', en: 'In progress' },
  COMPLETED: { ar: 'مكتمل', en: 'Completed' },
  CANCELLED: { ar: 'ملغى', en: 'Cancelled' },
  DRAFT: { ar: 'مسودة', en: 'Draft' },
  STARTED: { ar: 'بدأ', en: 'Started' },
  ENDED: { ar: 'منتهٍ', en: 'Ended' },
  PRESENT: { ar: 'حاضر', en: 'Present' },
  ABSENT: { ar: 'غائب', en: 'Absent' },
  PAID: { ar: 'مدفوع', en: 'Paid' },
  UNPAID: { ar: 'غير مدفوع', en: 'Unpaid' },
  WAIVED: { ar: 'معفى', en: 'Waived' },
  PENDING: { ar: 'قيد الانتظار', en: 'Pending' },
  APPROVED: { ar: 'معتمد', en: 'Approved' },
  REJECTED: { ar: 'مرفوض', en: 'Rejected' },
  EXAMINED: { ar: 'تم اختباره', en: 'Examined' },
};
const ROLES: Readonly<Record<string, AuditText>> = {
  MAIN_ADMIN: { ar: 'المدير العام', en: 'Main admin' },
  ORGANIZATION_MANAGER: { ar: 'مدير مؤسسة', en: 'Organization manager' },
  REGION_MANAGER: { ar: 'مدير منطقة', en: 'Region manager' },
  SCHOOL_MANAGER: { ar: 'مدير مدرسة', en: 'School manager' },
  TEACHER: { ar: 'معلم', en: 'Teacher' },
  STUDENT: { ar: 'طالب', en: 'Student' },
  PARENT: { ar: 'ولي أمر', en: 'Parent' },
  SUBSCRIPTION_COLLECTOR: { ar: 'محصل اشتراكات', en: 'Subscription collector' },
};
const DAYS: Readonly<Record<string, AuditText>> = {
  SATURDAY: { ar: 'السبت', en: 'Saturday' },
  SUNDAY: { ar: 'الأحد', en: 'Sunday' },
  MONDAY: { ar: 'الاثنين', en: 'Monday' },
  TUESDAY: { ar: 'الثلاثاء', en: 'Tuesday' },
  WEDNESDAY: { ar: 'الأربعاء', en: 'Wednesday' },
  THURSDAY: { ar: 'الخميس', en: 'Thursday' },
  FRIDAY: { ar: 'الجمعة', en: 'Friday' },
};
const CHANGED_FIELDS: Readonly<Record<string, AuditText>> = {
  FULL_NAME: { ar: 'الاسم', en: 'Name' },
  NAME: { ar: 'الاسم', en: 'Name' },
  GENDER: { ar: 'النوع', en: 'Gender' },
  JOIN_DATE: { ar: 'تاريخ الالتحاق', en: 'Join date' },
  NATIONAL_ID: { ar: 'الرقم القومي', en: 'National ID' },
  LEARNING_MODE: { ar: 'نظام التعلم', en: 'Learning mode' },
  PROGRESSION: { ar: 'اتجاه الحفظ', en: 'Progression' },
  STARTING_SURAH: { ar: 'سورة البداية', en: 'Starting surah' },
  targets: { ar: 'الحلقات المستهدفة', en: 'Targeted groups' },
  startAt: { ar: 'وقت البدء', en: 'Start time' },
  endAt: { ar: 'وقت الانتهاء', en: 'End time' },
  questionCount: { ar: 'عدد الأسئلة', en: 'Number of questions' },
  maxScore: { ar: 'الدرجة العظمى للسؤال', en: 'Maximum score per question' },
};
/** Reason CODES some events record (group unassignment, slot retirement, a substitute's attendance correction). Free-text reasons are shown as typed. */
const REASON_CODES: Readonly<Record<string, AuditText>> = {
  MANUAL: { ar: 'إلغاء يدوي', en: 'Removed manually' },
  MOVED: { ar: 'نقل إلى حلقة أخرى', en: 'Moved to another group' },
  GROUP_ARCHIVED: { ar: 'أرشفة الحلقة', en: 'Group archived' },
  STUDENT_ARCHIVED: { ar: 'أرشفة الطالب', en: 'Student archived' },
  REPLACED: { ar: 'استبدال بموعد آخر', en: 'Replaced by another slot' },
  REMOVED: { ar: 'حذف الموعد', en: 'Slot removed' },
  SUBSTITUTE_ASSIGNED: { ar: 'تعيين معلم احتياطي', en: 'Substitute teacher assigned' },
  SUBSTITUTE_REMOVED: { ar: 'إزالة المعلم الاحتياطي', en: 'Substitute teacher removed' },
};
const VALUE_LABELS_BY_FIELD: Readonly<Record<string, Readonly<Record<string, AuditText>>>> = Object.freeze({
  status: STATUS,
  roleCode: ROLES,
  actorRole: ROLES,
  subjectType: { STUDENT: { ar: 'طالب', en: 'Student' }, TEACHER: { ar: 'معلم', en: 'Teacher' } },
  cancelSource: { TEACHER: { ar: 'المعلم', en: 'The teacher' }, SCHEDULE_SLOT_RETIRED: { ar: 'إيقاف موعد الجدول', en: 'Schedule slot retired' } },
  slotRetireReason: REASON_CODES,
  reason: REASON_CODES,
  dayOfWeek: DAYS,
  changedFields: CHANGED_FIELDS,
});
const BOOLEAN: Readonly<Record<string, AuditText>> = { true: { ar: 'نعم', en: 'Yes' }, false: { ar: 'لا', en: 'No' } };

export const auditActionLabel = (action: string, language: AuditLanguage): string => pick(AUDIT_ACTION_LABELS, action, language) ?? action;
export const auditModuleLabel = (module: string, language: AuditLanguage): string => pick(AUDIT_MODULE_LABELS, module, language) ?? module;
/** A key without a label (a future event) is shown as the key itself. */
export const auditFieldLabel = (field: string, language: AuditLanguage): string => pick(AUDIT_FIELD_LABELS, field, language) ?? field;

/** The label of one fixed value of a field, or null when the value is not a known code of that field (shown as recorded). */
export function auditValueLabel(field: string, value: unknown, language: AuditLanguage): string | null {
  if (typeof value === 'boolean') return BOOLEAN[String(value)]![language];
  if (typeof value !== 'string' || !has(VALUE_LABELS_BY_FIELD, field)) return null;
  return pick(VALUE_LABELS_BY_FIELD[field]!, value, language);
}

/** Words used when composing descriptions and list values. */
export const AUDIT_WORDS: Readonly<Record<'system' | 'someone' | 'unknown' | 'listSeparator', AuditText>> = Object.freeze({
  system: { ar: 'النظام', en: 'The system' },
  someone: { ar: 'مستخدم', en: 'A user' },
  unknown: { ar: '(غير معروف)', en: '(unknown)' },
  listSeparator: { ar: '، ', en: ', ' },
});
