import { AggregateRoot, newUuid, type Clock } from '../../../00-shared-kernel/public';
import { createDomainEvent } from '../../../06-domain-events-outbox/public';
import { REGION_MANAGER_AGGREGATE_TYPE, SchoolEventTypes, type RegionManagerEventPayload } from '../events/school-events';

export interface RegionManagerAssignmentSnapshot {
  readonly id: string;
  readonly userId: string;
  readonly organizationId: string;
  /** A Module 41 administrative unit (never a locality: terminal units are refused by the service). */
  readonly administrativeUnitId: string;
  readonly assignedAt: Date;
  /** The organization manager who made the assignment. */
  readonly assignedBy: string;
  readonly revokedAt: Date | null;
  readonly revokedBy: string | null;
  readonly version: number;
}

/**
 * One period of "this user manages this administrative area FOR THIS ORGANIZATION" (never deleted: history is the revoked rows, same pattern as
 * school managers and role assignments). The assignment, not the REGION_MANAGER role alone, ties a person to an organization and an area, and it is
 * the stable reference stored as the session's active entity. Overlap rules need the hierarchy and the other assignments, so they are enforced by
 * the application service under a lock, not here.
 */
export class RegionManagerAssignment extends AggregateRoot<string> {
  private constructor(private state: RegionManagerAssignmentSnapshot) {
    super(state.id);
  }

  static assign(input: { userId: string; organizationId: string; administrativeUnitId: string; assignedBy: string; clock: Clock; id?: string }): RegionManagerAssignment {
    const assignment = new RegionManagerAssignment({
      id: input.id ?? newUuid(),
      userId: input.userId,
      organizationId: input.organizationId,
      administrativeUnitId: input.administrativeUnitId,
      assignedAt: input.clock.now(),
      assignedBy: input.assignedBy,
      revokedAt: null,
      revokedBy: null,
      version: 1,
    });
    assignment.record(SchoolEventTypes.REGION_MANAGER_ASSIGNED, input.assignedBy, input.clock);
    return assignment;
  }

  static rehydrate(snapshot: RegionManagerAssignmentSnapshot): RegionManagerAssignment {
    return new RegionManagerAssignment(snapshot);
  }

  revoke(revokedBy: string, clock: Clock): void {
    if (this.state.revokedAt !== null) throw new Error('Assignment already revoked');
    this.state = { ...this.state, revokedAt: clock.now(), revokedBy };
    this.record(SchoolEventTypes.REGION_MANAGER_REVOKED, revokedBy, clock);
  }

  private record(eventType: typeof SchoolEventTypes.REGION_MANAGER_ASSIGNED | typeof SchoolEventTypes.REGION_MANAGER_REVOKED, actorId: string, clock: Clock): void {
    this.addDomainEvent(
      createDomainEvent<RegionManagerEventPayload>(
        {
          eventType,
          aggregateType: REGION_MANAGER_AGGREGATE_TYPE,
          aggregateId: this.id,
          payload: {
            assignmentId: this.id,
            organizationId: this.state.organizationId,
            administrativeUnitId: this.state.administrativeUnitId,
            userId: this.state.userId,
            actorId,
          },
        },
        clock,
      ),
    );
  }

  get snapshot(): RegionManagerAssignmentSnapshot {
    return this.state;
  }
  get userId(): string {
    return this.state.userId;
  }
  get organizationId(): string {
    return this.state.organizationId;
  }
  get administrativeUnitId(): string {
    return this.state.administrativeUnitId;
  }
  get isActive(): boolean {
    return this.state.revokedAt === null;
  }
  get version(): number {
    return this.state.version;
  }
}
