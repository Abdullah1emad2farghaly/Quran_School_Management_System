/**
 * Once-only keys (Module 31 writes one per recipient account BEFORE the notification, and never deletes it). Module 32 builds them from the id of the
 * business event (an outbox event is delivered at least once, so a retry produces the SAME key) or, for a reminder, from the subject and the instant it is about.
 * A key never contains a name, a score or any content. Every key is far below the 191-character limit.
 */
export const dedupKeys = {
  schoolRequest: (eventId: string): string => `school-request:${eventId}`,
  schoolDecision: (eventId: string): string => `school-decision:${eventId}`,
  schoolManagerRevoked: (eventId: string): string => `school-manager-revoked:${eventId}`,
  groupChange: (eventId: string, audience: 'parent' | 'teacher' | 'previous-teacher'): string => `group-change:${eventId}:${audience}`,
  assignmentChange: (eventId: string, studentId: string): string => `assignment-change:${eventId}:${studentId}`,
  evaluation: (eventId: string): string => `evaluation:${eventId}`,
  examEventStudent: (eventId: string, studentId: string): string => `exam-event:${eventId}:${studentId}`,
  examEventExaminer: (eventId: string, teacherId: string): string => `exam-event:${eventId}:examiner:${teacherId}`,
  examResult: (eventId: string): string => `exam-result:${eventId}`,
  /** 0.83.0: one per approval event and student (the final total, or the absence). */
  examResultsApproved: (eventId: string, studentId: string): string => `exam-approved:${eventId}:${studentId}`,
  /** Bound to the START TIME, so an exam moved to another time is reminded again for the new time, and the same time is never reminded twice. */
  examReminderStudent: (examId: string, startAtMs: number, studentId: string): string => `exam-reminder:${examId}:${startAtMs}:${studentId}`,
  examReminderExaminer: (examId: string, startAtMs: number, teacherId: string): string => `exam-reminder:${examId}:${startAtMs}:examiner:${teacherId}`,
  sessionHalfTime: (sessionId: string): string => `session-half-time:${sessionId}`,
  /** 0.82.0: one notification per substitute change event. */
  sessionSubstitute: (eventId: string): string => `session-substitute:${eventId}`,
  sessionEvaluationWarning: (sessionId: string): string => `session-evaluation-warning:${sessionId}`,
  subscriptionsCreated: (eventId: string): string => `subscriptions-created:${eventId}`,
  /** One per recorded PAYMENT (a subscription paid again after a reversal is a new payment and notifies the Parent again). */
  paymentRecorded: (paymentId: string): string => `payment-recorded:${paymentId}`,
  /** One per subscription, ever: the 3-day reminder can never reach the same parent twice for the same subscription. */
  subscriptionUnpaid3d: (subscriptionId: string): string => `subscription-unpaid-3d:${subscriptionId}`,
  /** One per subscription (a subscription belongs to exactly one school and month), so once per school and month for every parent. */
  subscriptionMonthEndParent: (subscriptionId: string): string => `subscription-month-end:${subscriptionId}:parent`,
  /** One per bulk batch (= school and month): once per school and month for the collectors and for the school manager (the once-only key is also per recipient). */
  subscriptionMonthEndCollector: (batchId: string): string => `subscription-month-end:${batchId}:collector`,
  subscriptionMonthEndManager: (batchId: string): string => `subscription-month-end:${batchId}:manager`,
} as const;
