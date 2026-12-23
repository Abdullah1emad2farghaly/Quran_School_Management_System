/**
 * Arabic and English labels of every audit `entityType` (0.74.0). `entityType` is the audited domain event's aggregate type, a stable machine value that never changes; these labels
 * are display only. The list is EVERY aggregate type the modules declare (a unit test reads the sources and fails if one is missing). An unknown or future type has no label
 * (`entityTypeName: null`), never a failing response.
 */
export interface AuditEntityTypeName {
  readonly ar: string;
  readonly en: string;
}

export const AUDIT_ENTITY_TYPE_NAMES: Readonly<Record<string, AuditEntityTypeName>> = Object.freeze({
  User: { ar: 'حساب مستخدم', en: 'User account' },
  AuthSession: { ar: 'جلسة دخول', en: 'Login session' },
  PasswordRecovery: { ar: 'استعادة كلمة المرور', en: 'Password recovery' },
  RoleAssignment: { ar: 'تعيين دور', en: 'Role assignment' },
  Organization: { ar: 'مؤسسة', en: 'Organization' },
  OrganizationAdminAssignment: { ar: 'تعيين مدير مؤسسة', en: 'Organization manager assignment' },
  School: { ar: 'مدرسة', en: 'School' },
  SchoolManagerAssignment: { ar: 'تعيين مدير مدرسة', en: 'School manager assignment' },
  RegionManagerAssignment: { ar: 'تعيين مدير منطقة', en: 'Region manager assignment' },
  Parent: { ar: 'ولي أمر', en: 'Parent' },
  ParentSchoolLink: { ar: 'ربط ولي أمر بمدرسة', en: 'Parent–school link' },
  Teacher: { ar: 'معلم', en: 'Teacher' },
  TeacherSchoolLink: { ar: 'ربط معلم بمدرسة', en: 'Teacher–school link' },
  Student: { ar: 'طالب', en: 'Student' },
  Group: { ar: 'حلقة', en: 'Group' },
  GroupAssignment: { ar: 'تسكين طالب في حلقة', en: 'Group assignment' },
  GroupScheduleSlot: { ar: 'موعد في جدول الحلقة', en: 'Group schedule slot' },
  ClassSession: { ar: 'جلسة حلقة', en: 'Class session' },
  AttendanceRecord: { ar: 'سجل حضور', en: 'Attendance record' },
  MemorizationAssignment: { ar: 'مقرر حفظ', en: 'Memorization assignment' },
  MemorizationRecord: { ar: 'تسميع حفظ', en: 'Memorization record' },
  RevisionAssignment: { ar: 'مقرر مراجعة', en: 'Revision assignment' },
  RevisionRecord: { ar: 'تسميع مراجعة', en: 'Revision record' },
  RevisionSyllabus: { ar: 'منهج مراجعة', en: 'Revision syllabus' },
  IntelligenceAlertSettings: { ar: 'إعدادات تنبيهات التحليلات', en: 'Intelligence alert settings' },
  Evaluation: { ar: 'تقييم', en: 'Evaluation' },
  Exam: { ar: 'اختبار', en: 'Exam' },
  ExamResult: { ar: 'نتيجة اختبار', en: 'Exam result' },
  Subscription: { ar: 'اشتراك', en: 'Subscription' },
  SubscriptionBatch: { ar: 'دفعة اشتراكات', en: 'Subscription batch' },
  CollectorSchoolLink: { ar: 'ربط محصل بمدرسة', en: 'Collector–school link' },
  Payment: { ar: 'دفعة', en: 'Payment' },
});

/** The labels of a type, or null for a type this version does not know (the record is still returned). */
export function auditEntityTypeName(entityType: string): AuditEntityTypeName | null {
  return Object.prototype.hasOwnProperty.call(AUDIT_ENTITY_TYPE_NAMES, entityType) ? AUDIT_ENTITY_TYPE_NAMES[entityType]! : null;
}
