import type { AuditText } from './audit-labels';

/**
 * 0.84.0 (owner decision of 2026-12-13): one readable sentence per audited event, in Arabic and English (the response carries the request's language).
 * Placeholders: `{actor}` the actor's name (or "the system"), `{entity}` the changed record's name (or its type), `{field}` the readable value of a key of `after`,
 * `{before.field}` of a key of `before`. A missing value reads "(unknown)". A record written before 0.84.0 has no event type: it gets the generic sentence below.
 * A unit test checks that every event of the catalog has a sentence here.
 */
export const AUDIT_EVENT_DESCRIPTIONS: Readonly<Record<string, AuditText>> = Object.freeze({
  // Accounts (Module 08)
  UserCreated: { ar: 'أنشأ {actor} حساب المستخدم {entity}', en: '{actor} created the user account {entity}' },
  UserDeactivated: { ar: 'أوقف {actor} حساب المستخدم {entity}', en: '{actor} deactivated the user account {entity}' },
  UserActivated: { ar: 'فعّل {actor} حساب المستخدم {entity}', en: '{actor} activated the user account {entity}' },
  UserPasswordChanged: { ar: 'غيّر {actor} كلمة مرور الحساب {entity}', en: '{actor} changed the password of the account {entity}' },
  UserPasswordReset: { ar: 'أعاد {actor} تعيين كلمة مرور الحساب {entity} بكلمة مرور مؤقتة', en: '{actor} reset the password of the account {entity} to a temporary one' },
  UserPhoneChanged: { ar: 'صحّح {actor} رقم هاتف الحساب {entity}', en: '{actor} corrected the phone number of the account {entity}' },
  UserFullNameCorrected: { ar: 'صحّح {actor} اسم الحساب {entity}', en: '{actor} corrected the name of the account {entity}' },
  PasswordResetCompleted: { ar: 'استعاد {entity} كلمة المرور عن طريق رمز التحقق', en: '{entity} recovered the password with a verification code' },
  // Roles (Module 09)
  RoleAssigned: { ar: 'منح {actor} الدور «{roleCode}» للمستخدم {userId}', en: '{actor} gave the role "{roleCode}" to {userId}' },
  RoleRevoked: { ar: 'سحب {actor} الدور «{roleCode}» من المستخدم {userId}', en: '{actor} removed the role "{roleCode}" from {userId}' },
  // Organizations (Module 13)
  OrganizationCreated: { ar: 'أنشأ {actor} المؤسسة {entity}', en: '{actor} created the organization {entity}' },
  OrganizationCountryAssigned: { ar: 'حدّد {actor} دولة المؤسسة {organizationId}: {countryId}', en: '{actor} set the country of the organization {organizationId} to {countryId}' },
  OrganizationAdminAssigned: { ar: 'عيّن {actor} المستخدم {userId} مديرًا للمؤسسة {organizationId}', en: '{actor} made {userId} a manager of the organization {organizationId}' },
  // Schools (Module 16)
  SchoolCreated: { ar: 'أنشأ {actor} المدرسة {entity}', en: '{actor} created the school {entity}' },
  SchoolApproved: { ar: 'اعتمد {actor} المدرسة {entity}', en: '{actor} approved the school {entity}' },
  SchoolRejected: { ar: 'رفض {actor} المدرسة {entity}', en: '{actor} rejected the school {entity}' },
  SchoolDeactivated: { ar: 'أوقف {actor} المدرسة {entity}', en: '{actor} deactivated the school {entity}' },
  SchoolReactivated: { ar: 'أعاد {actor} تفعيل المدرسة {entity}', en: '{actor} reactivated the school {entity}' },
  SchoolGpsCorrected: { ar: 'صحّح {actor} موقع المدرسة {entity}', en: '{actor} corrected the location of the school {entity}' },
  SchoolManagerAssigned: { ar: 'عيّن {actor} المستخدم {userId} مديرًا للمدرسة {schoolId}', en: '{actor} made {userId} a manager of the school {schoolId}' },
  SchoolManagerRevoked: { ar: 'أنهى {actor} إدارة المستخدم {userId} للمدرسة {schoolId}', en: '{actor} ended the management of the school {schoolId} by {userId}' },
  // Parents (Module 17)
  ParentRegistered: { ar: 'سجّل {actor} ولي الأمر {entity}', en: '{actor} registered the parent {entity}' },
  ParentAddressChanged: { ar: 'عدّل {actor} عنوان ولي الأمر {entity}', en: '{actor} changed the address of the parent {entity}' },
  ParentSchoolLinked: { ar: 'ربط {actor} ولي الأمر {parentId} بالمدرسة {schoolId}', en: '{actor} linked the parent {parentId} to the school {schoolId}' },
  ParentSchoolLinkRemoved: { ar: 'ألغى {actor} ربط ولي الأمر {parentId} بالمدرسة {schoolId}', en: '{actor} unlinked the parent {parentId} from the school {schoolId}' },
  // Teachers (Module 18)
  TeacherRegistered: { ar: 'سجّل {actor} المعلم {entity}', en: '{actor} registered the teacher {entity}' },
  TeacherSchoolLinked: { ar: 'ربط {actor} المعلم {teacherId} بالمدرسة {schoolId}', en: '{actor} linked the teacher {teacherId} to the school {schoolId}' },
  TeacherSchoolLinkRemoved: { ar: 'ألغى {actor} ربط المعلم {teacherId} بالمدرسة {schoolId}', en: '{actor} unlinked the teacher {teacherId} from the school {schoolId}' },
  // Students (Module 19)
  StudentRegistered: { ar: 'سجّل {actor} الطالب {entity} في المدرسة {schoolId}', en: '{actor} registered the student {entity} at the school {schoolId}' },
  StudentUpdated: { ar: 'عدّل {actor} بيانات الطالب {entity} ({changedFields})', en: '{actor} updated the student {entity} ({changedFields})' },
  StudentStatusChanged: { ar: 'غيّر {actor} حالة الطالب {entity} من «{before.status}» إلى «{status}»', en: '{actor} changed the status of the student {entity} from "{before.status}" to "{status}"' },
  // Groups (Module 20)
  GroupCreated: { ar: 'أنشأ {actor} الحلقة {entity}', en: '{actor} created the group {entity}' },
  GroupUpdated: { ar: 'عدّل {actor} بيانات الحلقة {entity} ({changedFields})', en: '{actor} updated the group {entity} ({changedFields})' },
  GroupTeacherChanged: { ar: 'غيّر {actor} معلم الحلقة {entity} من {before.teacherId} إلى {teacherId}', en: '{actor} changed the teacher of the group {entity} from {before.teacherId} to {teacherId}' },
  GroupArchived: { ar: 'أرشف {actor} الحلقة {entity}', en: '{actor} archived the group {entity}' },
  GroupStudentAssigned: { ar: 'سكّن {actor} الطالب {studentId} في الحلقة {groupId}', en: '{actor} placed the student {studentId} in the group {groupId}' },
  GroupStudentUnassigned: { ar: 'أخرج {actor} الطالب {studentId} من الحلقة {groupId} ({reason})', en: '{actor} removed the student {studentId} from the group {groupId} ({reason})' },
  // Schedules (Module 23)
  GroupScheduleSlotCreated: { ar: 'أضاف {actor} موعدًا للحلقة {groupId}: {dayOfWeek} من {startTime} إلى {endTime}', en: '{actor} added a slot to the group {groupId}: {dayOfWeek} {startTime}-{endTime}' },
  GroupScheduleSlotRetired: { ar: 'أوقف {actor} موعد الحلقة {groupId} يوم {dayOfWeek} من {startTime} إلى {endTime} ({reason})', en: '{actor} retired the slot of the group {groupId} on {dayOfWeek} {startTime}-{endTime} ({reason})' },
  // Sessions (Module 24)
  ClassSessionCancelled: { ar: 'أُلغيت جلسة الحلقة {groupId} بتاريخ {occurrenceDate} (بواسطة: {cancelSource})', en: 'The session of the group {groupId} on {occurrenceDate} was cancelled (by: {cancelSource})' },
  ClassSessionSubstituteAssigned: { ar: 'عيّن {actor} المعلم {substituteTeacherId} احتياطيًا في جلسة الحلقة {groupId} بتاريخ {occurrenceDate} بدلًا من {teacherId}', en: '{actor} assigned {substituteTeacherId} as substitute in the session of the group {groupId} on {occurrenceDate} instead of {teacherId}' },
  ClassSessionSubstituteRemoved: { ar: 'أزال {actor} المعلم الاحتياطي من جلسة الحلقة {groupId} بتاريخ {occurrenceDate}', en: '{actor} removed the substitute teacher from the session of the group {groupId} on {occurrenceDate}' },
  // Attendance (Module 26)
  AttendanceCorrected: { ar: 'صحّح {actor} حضور {subjectId} في الحلقة {groupId} من «{before.status}» إلى «{status}»', en: '{actor} corrected the attendance of {subjectId} in the group {groupId} from "{before.status}" to "{status}"' },
  // Memorization (Module 27)
  MemorizationAssignmentDefined: { ar: 'حدّد {actor} مقرر حفظ في الحلقة {groupId}', en: '{actor} set a memorization assignment in the group {groupId}' },
  MemorizationAssignmentModified: { ar: 'عدّل {actor} مقرر حفظ في الحلقة {groupId}', en: '{actor} changed a memorization assignment in the group {groupId}' },
  MemorizationAssignmentCancelled: { ar: 'ألغى {actor} مقرر حفظ في الحلقة {groupId}', en: '{actor} cancelled a memorization assignment in the group {groupId}' },
  MemorizationRecordCorrected: { ar: 'صحّح {actor} تسميع الحفظ للطالب {studentId} في الحلقة {groupId}', en: '{actor} corrected the memorization record of the student {studentId} in the group {groupId}' },
  // Revision (Module 28)
  RevisionAssignmentDefined: { ar: 'حدّد {actor} مقرر مراجعة في الحلقة {groupId}', en: '{actor} set a revision assignment in the group {groupId}' },
  RevisionAssignmentModified: { ar: 'عدّل {actor} مقرر مراجعة في الحلقة {groupId}', en: '{actor} changed a revision assignment in the group {groupId}' },
  RevisionAssignmentCancelled: { ar: 'ألغى {actor} مقرر مراجعة في الحلقة {groupId}', en: '{actor} cancelled a revision assignment in the group {groupId}' },
  RevisionRecordCorrected: { ar: 'صحّح {actor} تسميع المراجعة للطالب {studentId} في الحلقة {groupId}', en: '{actor} corrected the revision record of the student {studentId} in the group {groupId}' },
  RevisionSyllabusDefined: { ar: 'حدّد {actor} منهج مراجعة في الحلقة {groupId}', en: '{actor} set a revision syllabus in the group {groupId}' },
  RevisionSyllabusChanged: { ar: 'عدّل {actor} منهج المراجعة في الحلقة {groupId}', en: '{actor} changed the revision syllabus in the group {groupId}' },
  RevisionSyllabusStopped: { ar: 'أوقف {actor} منهج المراجعة في الحلقة {groupId}', en: '{actor} stopped the revision syllabus in the group {groupId}' },
  IntelligenceAlertPolicyChanged: { ar: 'غيّر {actor} سماح المدارس بتخصيص قواعد التنبيه', en: '{actor} changed whether schools may customise alert rules' },
  IntelligenceAlertRulesChanged: { ar: 'عدّل {actor} قواعد التنبيه', en: '{actor} changed the alert rules' },
  // Exams (Module 30)
  ExamScheduled: { ar: 'جدول {actor} اختبارًا في المدرسة {schoolId} يبدأ {startAt}', en: '{actor} scheduled an exam at the school {schoolId} starting {startAt}' },
  ExamUpdated: { ar: 'عدّل {actor} الاختبار ({changedFields})', en: '{actor} changed the exam ({changedFields})' },
  ExamCancelled: { ar: 'ألغى {actor} الاختبار', en: '{actor} cancelled the exam' },
  ExamDeleted: { ar: 'حذف {actor} الاختبار', en: '{actor} deleted the exam' },
  ExamEndTimeChanged: { ar: 'غيّر {actor} وقت انتهاء الاختبار إلى {endAt}', en: '{actor} changed the end time of the exam to {endAt}' },
  ExamExaminerAssigned: { ar: 'عيّن {actor} المعلم {teacherId} ممتحنًا في الاختبار', en: '{actor} assigned the teacher {teacherId} as an examiner' },
  ExamExaminerRemoved: { ar: 'أزال {actor} المعلم {teacherId} من ممتحني الاختبار', en: '{actor} removed the teacher {teacherId} from the examiners' },
  ExamStudentTargeted: { ar: 'أُضيف الطالب {studentId} إلى الاختبار', en: 'The student {studentId} was added to the exam' },
  ExamStudentUntargeted: { ar: 'أُزيل الطالب {studentId} من الاختبار', en: 'The student {studentId} was removed from the exam' },
  ExamResultsApproved: { ar: 'اعتمد {actor} نتائج الاختبار', en: '{actor} approved the exam results' },
  ExamResultRecorded: { ar: 'سجّل {actor} نتيجة الطالب {studentId} في الاختبار: {total} من {maxTotal}', en: '{actor} recorded the result of the student {studentId}: {total} of {maxTotal}' },
  // Subscriptions (Module 33)
  SubscriptionsCreated: { ar: 'أنشأ {actor} {count} اشتراكًا لشهر {month} في المدرسة {schoolId}', en: '{actor} created {count} subscriptions for {month} at the school {schoolId}' },
  SubscriptionCreated: { ar: 'أنشأ {actor} اشتراك الطالب {studentId} لشهر {month}', en: '{actor} created the subscription of the student {studentId} for {month}' },
  SubscriptionPaid: { ar: 'سُجّل اشتراك الطالب {studentId} لشهر {month} مدفوعًا', en: 'The subscription of the student {studentId} for {month} was marked paid' },
  SubscriptionWaived: { ar: 'أعفى {actor} الطالب {studentId} من اشتراك شهر {month}', en: '{actor} waived the subscription of the student {studentId} for {month}' },
  SubscriptionMarkedUnpaid: { ar: 'أُعيد اشتراك الطالب {studentId} لشهر {month} إلى غير مدفوع', en: 'The subscription of the student {studentId} for {month} went back to unpaid' },
  CollectorSchoolLinked: { ar: 'ربط {actor} المحصل {userId} بالمدرسة {schoolId}', en: '{actor} linked the collector {userId} to the school {schoolId}' },
  CollectorSchoolLinkRemoved: { ar: 'ألغى {actor} ربط المحصل {userId} بالمدرسة {schoolId}', en: '{actor} unlinked the collector {userId} from the school {schoolId}' },
  // Payments (Module 34)
  PaymentRecorded: { ar: 'سجّل {actor} دفع اشتراك الطالب {studentId} لشهر {month}', en: '{actor} recorded the payment of the student {studentId} for {month}' },
  PaymentReversed: { ar: 'ألغى {actor} دفع اشتراك الطالب {studentId} لشهر {month} ({reason})', en: '{actor} reversed the payment of the student {studentId} for {month} ({reason})' },
});

/** A record without an event type (written before 0.84.0) or an event this version does not describe. */
export const AUDIT_GENERIC_DESCRIPTION: AuditText = { ar: '{actor}: {action} — {entityType} {entity}', en: '{actor}: {action} — {entityType} {entity}' };
