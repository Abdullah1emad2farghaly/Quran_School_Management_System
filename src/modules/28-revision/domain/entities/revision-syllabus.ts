import { AggregateRoot, newUuid, type Clock } from '../../../00-shared-kernel/public';
import { createDomainEvent } from '../../../06-domain-events-outbox/public';
import { REVISION_SYLLABUS_AGGREGATE_TYPE, RevisionEventTypes, type RevisionSyllabusEventPayload } from '../events/revision-events';
import type { RevisionRange, RevisionUnit } from '../value-objects/revision-range';

export const SYLLABUS_STATUSES = ['ACTIVE', 'STOPPED'] as const;
export type SyllabusStatus = (typeof SYLLABUS_STATUSES)[number];
export const SYLLABUS_ACTIONS = ['DEFINED', 'CHANGED', 'STOPPED', 'ADVANCED', 'REPEATED'] as const;
export type SyllabusAction = (typeof SYLLABUS_ACTIONS)[number];
/** 0.93.0: the largest portion per session (in the syllabus unit). */
export const MAX_SYLLABUS_AMOUNT = 1000;

export interface RevisionSyllabusSnapshot {
  readonly id: string;
  readonly schoolId: string;
  readonly groupId: string;
  /** null = the ONE syllabus of a GROUP-mode group; otherwise the student of an INDIVIDUAL group. */
  readonly studentId: string | null;
  /** The whole range to revise (one or several parts), calculated by Module 22. Its `segments`, one after the other, are the order the syllabus is revised in. */
  readonly range: RevisionRange;
  /** The portion of each session: `amount` units of `unit`, counted from `position`. */
  readonly unit: RevisionUnit;
  readonly amount: number;
  /** How many ayahs of the syllabus (in its order) were already given; the next portion starts there. */
  readonly position: number;
  readonly totalAyahs: number;
  /** How many times the whole syllabus was finished (it then starts again from its beginning). */
  readonly cycle: number;
  readonly status: SyllabusStatus;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

/** The part of the state the append-only history keeps before and after each change. */
export interface SyllabusState {
  readonly range: RevisionRange;
  readonly unit: RevisionUnit;
  readonly amount: number;
  readonly position: number;
  readonly cycle: number;
  readonly status: SyllabusStatus;
}

/** One entry of the APPEND-ONLY history of a syllabus: never updated, never deleted. `changedBy` null = the system (a portion given or repeated after a session). */
export interface SyllabusHistoryEntry {
  readonly id: string;
  readonly syllabusId: string;
  readonly action: SyllabusAction;
  /** ADVANCED / REPEATED: the session after which the system gave the assignment. */
  readonly sessionId: string | null;
  /** ADVANCED / REPEATED: the assignment the system defined. */
  readonly assignmentId: string | null;
  readonly previous: SyllabusState | null;
  readonly next: SyllabusState | null;
  readonly changedBy: string | null;
  readonly changedAt: Date;
}

const sameOrder = (a: RevisionRange, b: RevisionRange): boolean =>
  a.segments.length === b.segments.length && a.segments.every((s, i) => s.surah === b.segments[i]!.surah && s.firstAyah === b.segments[i]!.firstAyah && s.lastAyah === b.segments[i]!.lastAyah);

/**
 * 0.93.0 (owner decisions of 2026-12-20): the REVISION SYLLABUS of a group (GROUP mode: one for the whole group) or of one student of an INDIVIDUAL group. Only the School
 * Manager defines, changes or stops it. While it is ACTIVE the Teacher does not define revision assignments: when a session of the group is COMPLETED the system gives the
 * next portion (`amount` units of `unit` from `position`, in the syllabus order) as the assignment of the next session, or, when the Teacher marked a repeat in that session,
 * the same assignment again. After the last ayah it starts again from the beginning (`cycle` + 1). A change takes effect from the next portion: the position is kept when the
 * syllabus covers the same ayahs in the same order, otherwise it starts from the beginning. Nothing is deleted; a stopped syllabus is kept with its history.
 */
export class RevisionSyllabus extends AggregateRoot<string> {
  private constructor(private state: RevisionSyllabusSnapshot) {
    super(state.id);
  }

  static define(input: {
    schoolId: string; groupId: string; studentId: string | null; range: RevisionRange; unit: RevisionUnit; amount: number; actorUserId: string; clock: Clock;
  }): { syllabus: RevisionSyllabus; history: SyllabusHistoryEntry } {
    const now = input.clock.now();
    const syllabus = new RevisionSyllabus({
      id: newUuid(), schoolId: input.schoolId, groupId: input.groupId, studentId: input.studentId, range: input.range, unit: input.unit, amount: input.amount, position: 0,
      totalAyahs: input.range.ayahCount, cycle: 0, status: 'ACTIVE', createdBy: input.actorUserId, createdAt: now, updatedBy: input.actorUserId, updatedAt: now,
    });
    syllabus.publish(RevisionEventTypes.SYLLABUS_DEFINED, input.clock, input.actorUserId);
    return { syllabus, history: syllabus.entry('DEFINED', null, syllabus.stateOf(), input.actorUserId, now) };
  }

  static rehydrate(snapshot: RevisionSyllabusSnapshot): RevisionSyllabus {
    return new RevisionSyllabus(snapshot);
  }

  get snapshot(): RevisionSyllabusSnapshot {
    return this.state;
  }

  /** Changes the range and/or the portion. undefined when nothing changed (the same ayahs in the same order, unit and amount). */
  change(input: { range: RevisionRange; unit: RevisionUnit; amount: number; actorUserId: string; clock: Clock }): SyllabusHistoryEntry | undefined {
    const keepOrder = sameOrder(this.state.range, input.range);
    if (keepOrder && this.state.unit === input.unit && this.state.amount === input.amount) return undefined;
    const now = input.clock.now();
    const previous = this.stateOf();
    this.state = {
      ...this.state, range: input.range, unit: input.unit, amount: input.amount, totalAyahs: input.range.ayahCount,
      position: keepOrder ? this.state.position : 0, cycle: keepOrder ? this.state.cycle : 0, updatedBy: input.actorUserId, updatedAt: now,
    };
    this.publish(RevisionEventTypes.SYLLABUS_CHANGED, input.clock, input.actorUserId);
    return this.entry('CHANGED', previous, this.stateOf(), input.actorUserId, now);
  }

  stop(input: { actorUserId: string; clock: Clock }): SyllabusHistoryEntry {
    const now = input.clock.now();
    const previous = this.stateOf();
    this.state = { ...this.state, status: 'STOPPED', updatedBy: input.actorUserId, updatedAt: now };
    this.publish(RevisionEventTypes.SYLLABUS_STOPPED, input.clock, input.actorUserId);
    return this.entry('STOPPED', previous, this.stateOf(), input.actorUserId, now);
  }

  /** The system gave the portion that ends at `to` (an ayah count in the syllabus order); at the end the syllabus starts again from 0. */
  advance(input: { to: number; sessionId: string; assignmentId: string; clock: Clock }): SyllabusHistoryEntry {
    const now = input.clock.now();
    const previous = this.stateOf();
    const finished = input.to >= this.state.totalAyahs;
    this.state = { ...this.state, position: finished ? 0 : input.to, cycle: finished ? this.state.cycle + 1 : this.state.cycle, updatedAt: now };
    return { ...this.entry('ADVANCED', previous, this.stateOf(), null, now), sessionId: input.sessionId, assignmentId: input.assignmentId };
  }

  /** The system gave the same assignment again (the Teacher marked a repeat): the position does not move. */
  noteRepeat(input: { sessionId: string; assignmentId: string; clock: Clock }): SyllabusHistoryEntry {
    const now = input.clock.now();
    const state = this.stateOf();
    return { ...this.entry('REPEATED', state, state, null, now), sessionId: input.sessionId, assignmentId: input.assignmentId };
  }

  private stateOf(): SyllabusState {
    const s = this.state;
    return { range: s.range, unit: s.unit, amount: s.amount, position: s.position, cycle: s.cycle, status: s.status };
  }

  private entry(action: SyllabusAction, previous: SyllabusState | null, next: SyllabusState | null, actor: string | null, at: Date): SyllabusHistoryEntry {
    return { id: newUuid(), syllabusId: this.state.id, action, sessionId: null, assignmentId: null, previous, next, changedBy: actor, changedAt: at };
  }

  private publish(eventType: (typeof RevisionEventTypes)[keyof typeof RevisionEventTypes], clock: Clock, actor: string): void {
    const s = this.state;
    this.addDomainEvent(
      createDomainEvent<RevisionSyllabusEventPayload>(
        { eventType, aggregateType: REVISION_SYLLABUS_AGGREGATE_TYPE, aggregateId: s.id, payload: { syllabusId: s.id, schoolId: s.schoolId, groupId: s.groupId, studentId: s.studentId, actorUserId: actor } },
        clock,
      ),
    );
  }
}
