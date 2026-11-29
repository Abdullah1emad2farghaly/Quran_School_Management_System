import type { PageResult } from '../../../00-shared-kernel/public';
import type { RegionManagerAssignmentDto } from '../../application/dto/region-manager-dto';
import type { RegionManagerService } from '../../application/services/region-manager-service';

export type RegionManagerHandlerService = Pick<RegionManagerService, 'assign' | 'revoke' | 'listActiveForOrganization' | 'listHistoryForOrganization'>;

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

export function serializeRegionAssignment(a: RegionManagerAssignmentDto) {
  return {
    id: a.id,
    userId: a.userId,
    organizationId: a.organizationId,
    administrativeUnitId: a.administrativeUnitId,
    assignedAt: a.assignedAt.toISOString(),
    assignedBy: a.assignedBy,
    revokedAt: a.revokedAt === null ? null : a.revokedAt.toISOString(),
    revokedBy: a.revokedBy,
    active: a.active,
  };
}

/**
 * Framework-free handlers of the Region Manager assignment endpoints. The ORGANIZATION always comes from the URL and was already proven by the Authorization
 * Engine (the caller is the Organization Manager of exactly THAT organization, acting in it); `actorId` comes from the verified token. The body can never
 * choose another organization.
 */
export function createRegionManagerHandlers(getService: () => RegionManagerHandlerService) {
  return {
    assign: async (actorId: string, organizationId: string, body: unknown) =>
      serializeRegionAssignment(await getService().assign({ organizationId, userId: String(obj(body).userId), administrativeUnitId: String(obj(body).administrativeUnitId), actorId })),
    revoke: async (actorId: string, organizationId: string, assignmentId: string) => serializeRegionAssignment(await getService().revoke({ organizationId, assignmentId, actorId })),
    list: async (organizationId: string, page: { page: number; pageSize: number }) => {
      const result = await getService().listActiveForOrganization(organizationId, page);
      return { ...result, items: result.items.map(serializeRegionAssignment) } as PageResult<ReturnType<typeof serializeRegionAssignment>>;
    },
    history: async (organizationId: string) => (await getService().listHistoryForOrganization(organizationId)).map(serializeRegionAssignment),
  };
}
