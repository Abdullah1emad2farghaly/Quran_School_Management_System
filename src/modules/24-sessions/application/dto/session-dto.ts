import type { ClassSession } from '../../domain/entities/class-session';
import type { CancelSource, SessionStatus, SlotRetirementReason } from '../../domain/value-objects/session-status';

export interface ClassSessionDto {
  readonly id: string;
  readonly schoolId: string;
  readonly groupId: string;
  readonly teacherId: string;
  readonly slotId: string;
  /** Business date (Africa/Cairo), `YYYY-MM-DD`. */
  readonly occurrenceDate: string;
  readonly scheduledStart: Date;
  readonly scheduledEnd: Date;
  readonly status: SessionStatus;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly cancelledBy: string | null;
  readonly cancelSource: CancelSource | null;
  readonly cancelReason: string | null;
  readonly slotRetireReason: SlotRetirementReason | null;
  /**
   * 0.82.0: the substitute Teacher of THIS session (assigned by a School Manager), present only while one is assigned. `teacherId` always stays the group's own Teacher.
   * Use `actingTeacherOf(session)` for "who acts in this session" (ownership of every protected Teacher action).
   */
  readonly substituteTeacherId?: string | null;
}

/** 0.82.0: the Teacher who acts in the session now: its substitute when one is assigned, else the group's own Teacher. */
export const actingTeacherOf = (session: { readonly teacherId: string; readonly substituteTeacherId?: string | null }): string => session.substituteTeacherId ?? session.teacherId;

export const toSessionDto = (session: ClassSession): ClassSessionDto => ({ ...session.snapshot });
