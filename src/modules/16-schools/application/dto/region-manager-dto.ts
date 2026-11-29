import type { RegionManagerAssignment } from '../../domain/entities/region-manager-assignment';

export interface RegionManagerAssignmentDto {
  readonly id: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly administrativeUnitId: string;
  readonly assignedAt: Date;
  readonly assignedBy: string;
  readonly revokedAt: Date | null;
  readonly revokedBy: string | null;
  readonly active: boolean;
}

export function toRegionManagerAssignmentDto(assignment: RegionManagerAssignment): RegionManagerAssignmentDto {
  const s = assignment.snapshot;
  return {
    id: s.id,
    userId: s.userId,
    organizationId: s.organizationId,
    administrativeUnitId: s.administrativeUnitId,
    assignedAt: s.assignedAt,
    assignedBy: s.assignedBy,
    revokedAt: s.revokedAt,
    revokedBy: s.revokedBy,
    active: s.revokedAt === null,
  };
}
