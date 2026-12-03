import type { RoleCode } from '../../../09-roles-permissions/public';

/**
 * What an ENTITY is depends on the active role (Role -> Entity -> Permissions):
 *  - ORGANIZATION: the organization an ORGANIZATION_MANAGER manages;
 *  - SCHOOL: the school a SCHOOL_MANAGER manages, or a TEACHER teaches in through a valid active teaching assignment;
 *  - REGION_ASSIGNMENT: one Region Manager assignment (organization + Module 41 administrative unit); its id is the stable reference.
 */
export const ENTITY_KINDS = ['ORGANIZATION', 'SCHOOL', 'REGION_ASSIGNMENT'] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

export interface AvailableEntity {
  readonly id: string;
  readonly kind: EntityKind;
  /** The organization the entity belongs to (the organization itself, the school's organization, the assignment's organization). Ids only: no names are resolved here. */
  readonly organizationId: string | null;
  /** The administrative unit of a REGION_ASSIGNMENT (Module 41); null for the other kinds. */
  readonly administrativeUnitId: string | null;
  /**
   * The entity's display name, read from the owning module (0.72.1): the organization's name, the school's name, or the region assignment's administrative unit name
   * (in the country's default language). Optional for resolvers that do not supply it; the HTTP answer then shows `null`. Display only: never used for authorization.
   */
  readonly name?: string | null;
}

/**
 * The entities `userId` may act in RIGHT NOW under `role`, read from the CURRENT data of the owning modules on every call (revoked, inactive or expired
 * memberships are simply absent). Roles without an entity concept (MAIN_ADMIN, PARENT, ...) answer `entityKind: null` and no entities. Module 10 never
 * reads another module's data: the composition root implements this port through the public contracts of Modules 13, 16 and 18.
 */
export interface ActiveEntityResolver {
  entityKindOf(role: RoleCode): EntityKind | null;
  listAvailable(userId: string, role: RoleCode): Promise<AvailableEntity[]>;
}
