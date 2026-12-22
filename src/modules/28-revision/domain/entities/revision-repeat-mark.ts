import { newUuid, type Clock } from '../../../00-shared-kernel/public';

export const REPEAT_MARK_STATUSES = ['ACTIVE', 'CANCELLED'] as const;
export type RepeatMarkStatus = (typeof REPEAT_MARK_STATUSES)[number];

export interface RevisionRepeatMarkSnapshot {
  readonly id: string;
  readonly sessionId: string;
  readonly schoolId: string;
  readonly groupId: string;
  /** null = the whole GROUP-mode group; otherwise one student of an INDIVIDUAL group. */
  readonly studentId: string | null;
  readonly status: RepeatMarkStatus;
  readonly markedBy: string;
  readonly markedAt: Date;
  readonly cancelledBy: string | null;
  readonly cancelledAt: Date | null;
}

/**
 * 0.93.0 (owner decision of 2026-12-20): the session's Teacher marks, during the session, that the revision assignment of THIS session must be repeated (the whole group in
 * GROUP mode, chosen students in an INDIVIDUAL group). When the session is COMPLETED the system then gives the same assignment again instead of the next syllabus portion.
 * The Teacher may withdraw the mark while the session is in progress (it is kept as CANCELLED; nothing is deleted).
 */
export class RevisionRepeatMark {
  private constructor(private state: RevisionRepeatMarkSnapshot) {}

  static mark(input: { sessionId: string; schoolId: string; groupId: string; studentId: string | null; actorUserId: string; clock: Clock }): RevisionRepeatMark {
    return new RevisionRepeatMark({
      id: newUuid(), sessionId: input.sessionId, schoolId: input.schoolId, groupId: input.groupId, studentId: input.studentId, status: 'ACTIVE', markedBy: input.actorUserId,
      markedAt: input.clock.now(), cancelledBy: null, cancelledAt: null,
    });
  }

  static rehydrate(snapshot: RevisionRepeatMarkSnapshot): RevisionRepeatMark {
    return new RevisionRepeatMark(snapshot);
  }

  get snapshot(): RevisionRepeatMarkSnapshot {
    return this.state;
  }

  cancel(input: { actorUserId: string; clock: Clock }): void {
    this.state = { ...this.state, status: 'CANCELLED', cancelledBy: input.actorUserId, cancelledAt: input.clock.now() };
  }
}
