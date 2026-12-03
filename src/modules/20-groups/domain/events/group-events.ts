/**
 * Group domain events (outbox, same transaction as the change). Identifiers and statuses ONLY: never a name or a National ID.
 *  - GroupCreated / GroupUpdated (`changedFields`) / GroupTeacherChanged (`previousTeacherId` -> `teacherId`) / GroupArchived
 *  - GroupStudentAssigned / GroupStudentUnassigned (`reason`: MANUAL, MOVED, GROUP_ARCHIVED, STUDENT_ARCHIVED)
 * A move is a GroupStudentUnassigned (MOVED) followed by a GroupStudentAssigned in the same transaction.
 * 0.75.0 (owner request 2026-11-30): a move also carries `toGroupId` (on the MOVED unassignment), `fromGroupId` (on the following assignment) and `moveReason`, the reason the
 * School Manager gave. The reason is the ONE free-text field of these events: the parent's notification quotes it and the audit trail keeps it (no table column holds it).
 */
export const GroupEventTypes = {
  GROUP_CREATED: 'GroupCreated',
  GROUP_UPDATED: 'GroupUpdated',
  GROUP_TEACHER_CHANGED: 'GroupTeacherChanged',
  GROUP_ARCHIVED: 'GroupArchived',
  GROUP_STUDENT_ASSIGNED: 'GroupStudentAssigned',
  GROUP_STUDENT_UNASSIGNED: 'GroupStudentUnassigned',
} as const;
export type GroupEventType = (typeof GroupEventTypes)[keyof typeof GroupEventTypes];

export const GROUP_AGGREGATE_TYPE = 'Group';
export const GROUP_ASSIGNMENT_AGGREGATE_TYPE = 'GroupAssignment';

export interface GroupEventPayload {
  readonly groupId: string;
  readonly schoolId: string;
  readonly organizationId: string;
  /** The acting user; null when the system acted (a student was archived). */
  readonly actorId: string | null;
  readonly status?: string;
  readonly teacherId?: string | null;
  readonly previousTeacherId?: string | null;
  readonly changedFields?: readonly string[];
  readonly studentId?: string;
  readonly reason?: string;
  /** A move only (0.75.0): the group the student goes to (on the unassignment) / comes from (on the assignment), and the manager's reason. */
  readonly toGroupId?: string;
  readonly fromGroupId?: string;
  readonly moveReason?: string;
}
