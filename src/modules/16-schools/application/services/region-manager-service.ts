import { AppError, SystemClock, buildPageResult, type Clock, type PageRequest, type PageResult, type TransactionContext, type UnitOfWork } from '../../../00-shared-kernel/public';
import type { OutboxService } from '../../../06-domain-events-outbox/public';
import type { IdentityService } from '../../../08-identity-core/public';
import { isAssignableRole, type RoleService } from '../../../09-roles-permissions/public';
import type { OrganizationLookup } from '../../../13-organization-core/public';
import { RegionManagerAssignment } from '../../domain/entities/region-manager-assignment';
import { schoolError } from '../../domain/errors/school-errors';
import { toRegionManagerAssignmentDto, type RegionManagerAssignmentDto } from '../dto/region-manager-dto';
import type { AdministrativeHierarchyPort } from '../ports/administrative-unit-port';
import type { RegionManagerRepository } from '../ports/region-manager-repository';
import type { SchoolRepository } from '../ports/school-repository';

export interface RegionManagerServiceDeps {
  readonly repository: RegionManagerRepository;
  readonly schools: Pick<SchoolRepository, 'findById' | 'list'>;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  readonly organizations: Pick<OrganizationLookup, 'requireById' | 'requireOrganizationCountryId'>;
  readonly identity: Pick<IdentityService, 'findById'>;
  readonly roles: Pick<RoleService, 'hasRole' | 'assignRole'>;
  /** Module 41 contract: unit eligibility and ancestor chains. This module never reads the hierarchy tables. */
  readonly hierarchy: AdministrativeHierarchyPort;
  readonly clock?: Clock;
}

/** An assignment that may act NOW: still active, its organization ACTIVE, and the user still holding the REGION_MANAGER role. */
export type EffectiveRegionAssignment = RegionManagerAssignmentDto;

/**
 * Region Manager assignments (Module 16). One generic REGION_MANAGER role; WHAT the person manages is the assignment: an organization plus a Module 41
 * administrative unit of a non-terminal type (villages/localities are never manageable). Rules (approved 0.65.0):
 *  - the same user cannot hold two ACTIVE assignments in one organization whose units are equal, ancestor or descendant of each other (checked under a
 *    per-(user, organization) lock, so concurrent attempts are serialized; the unique index is the final guard for the exact duplicate);
 *  - assignments in different organizations may overlap geographically; revoked rows never take part and are never deleted (history);
 *  - assigning also grants the REGION_MANAGER role when missing. Revoking an assignment does NOT revoke the role (same convention as School Manager links: a user can never lose
 *    their last role, Module 09 rule LAST_ACTIVE_ROLE); the role alone grants NOTHING, because scope, entities and every permission decision come from ACTIVE assignments only.
 * WHO may assign or revoke is NOT decided here: the route requires the ORGANIZATION_MANAGER of that organization through the Authorization Engine.
 * The effective SCHOOL scope of an assignment is: schools of ITS organization that lie in its unit or a descendant of it (see `isSchoolInScope`).
 */
export class RegionManagerService {
  private readonly clock: Clock;
  private readonly repository: RegionManagerRepository;
  private readonly schools: RegionManagerServiceDeps['schools'];
  private readonly unitOfWork: UnitOfWork;
  private readonly outbox: OutboxService;
  private readonly organizations: RegionManagerServiceDeps['organizations'];
  private readonly identity: RegionManagerServiceDeps['identity'];
  private readonly roles: RegionManagerServiceDeps['roles'];
  private readonly hierarchy: AdministrativeHierarchyPort;

  constructor(deps: RegionManagerServiceDeps) {
    this.repository = deps.repository;
    this.schools = deps.schools;
    this.unitOfWork = deps.unitOfWork;
    this.outbox = deps.outbox;
    this.organizations = deps.organizations;
    this.identity = deps.identity;
    this.roles = deps.roles;
    this.hierarchy = deps.hierarchy;
    this.clock = deps.clock ?? new SystemClock();
  }

  // ---------------------------------------------------------------------------------------------- lifecycle

  assign(input: { organizationId: string; userId: string; administrativeUnitId: string; actorId: string }, tx?: TransactionContext): Promise<RegionManagerAssignmentDto> {
    return this.inTransaction(tx, async (t) => {
      // Serialize every attempt of this (user, organization) FIRST, before ANY read: the transaction's snapshot is then taken after the wait, so it contains
      // whatever a concurrent attempt committed (the overlap check and the role check below cannot see a stale state). A failed validation rolls the lock row back.
      if (typeof input.userId === 'string' && typeof input.organizationId === 'string') await this.repository.lockUserInOrganization(input.userId, input.organizationId, t);
      const organization = await this.organizations.requireById(input.organizationId, t);
      if (organization.status !== 'ACTIVE') throw schoolError('SCHOOL_ORGANIZATION_INACTIVE');
      await this.requireEligible(input.userId, t);
      const countryId = await this.organizations.requireOrganizationCountryId(input.organizationId, t);
      const unit = await this.hierarchy.resolveAssignableUnit(input.administrativeUnitId, t, countryId);

      const chain = new Set(await this.hierarchy.selfAndAncestorIds(unit.id, t));
      for (const existing of await this.repository.listActiveByUserInOrganization(input.userId, input.organizationId, t)) {
        // The new unit is the same as, or inside, an assigned unit (the assigned one is in the new unit's chain) ...
        if (chain.has(existing.administrativeUnitId)) throw schoolError('REGION_ASSIGNMENT_OVERLAP');
        // ... or an assigned unit is inside the new one (the new unit is in the assigned unit's chain).
        if ((await this.hierarchy.selfAndAncestorIds(existing.administrativeUnitId, t)).includes(unit.id)) throw schoolError('REGION_ASSIGNMENT_OVERLAP');
      }

      const assignment = RegionManagerAssignment.assign({ userId: input.userId, organizationId: input.organizationId, administrativeUnitId: unit.id, assignedBy: input.actorId, clock: this.clock });
      await this.repository.insert(assignment, t);
      if (!(await this.roles.hasRole(input.userId, 'REGION_MANAGER', t))) {
        try {
          await this.roles.assignRole({ userId: input.userId, roleCode: 'REGION_MANAGER', assignedBy: input.actorId }, t);
        } catch (error) {
          // A concurrent assignment (another organization, so another lock) granted the role between our snapshot read and this insert: the user HAS the role,
          // which is all this step needs. Only that exact conflict is absorbed; anything else is a real failure.
          if (!(error instanceof AppError && error.code === 'ROLE_ALREADY_ASSIGNED')) throw error;
        }
      }
      await this.outbox.publishFrom(assignment, t);
      return toRegionManagerAssignmentDto(assignment);
    });
  }

  /** Revokes an ACTIVE assignment OF THIS ORGANIZATION (an id of another organization is "not found": nothing is disclosed). History stays. */
  revoke(input: { organizationId: string; assignmentId: string; actorId: string }, tx?: TransactionContext): Promise<RegionManagerAssignmentDto> {
    return this.inTransaction(tx, async (t) => {
      const assignment = await this.repository.lockActiveInOrganization(input.assignmentId, input.organizationId, t);
      if (!assignment) throw schoolError('REGION_ASSIGNMENT_NOT_FOUND');
      assignment.revoke(input.actorId, this.clock);
      await this.repository.update(assignment, t);
      await this.outbox.publishFrom(assignment, t);
      return toRegionManagerAssignmentDto(assignment);
    });
  }

  // ---------------------------------------------------------------------------------------------- reads (organization side)

  /** The users with an ACTIVE Region Manager assignment in the organization. Read-only, for the organization's user list; it authorizes nothing. */
  listActiveUserIdsOfOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]> {
    return this.repository.listActiveUserIdsByOrganization(organizationId, tx);
  }

  async listActiveForOrganization(organizationId: string, page: PageRequest, tx?: TransactionContext): Promise<PageResult<RegionManagerAssignmentDto>> {
    const { items, total } = await this.repository.listActiveByOrganization(organizationId, page, tx);
    return buildPageResult(items.map(toRegionManagerAssignmentDto), total, page);
  }

  async listHistoryForOrganization(organizationId: string, tx?: TransactionContext): Promise<RegionManagerAssignmentDto[]> {
    return (await this.repository.listHistoryByOrganization(organizationId, tx)).map(toRegionManagerAssignmentDto);
  }

  // ---------------------------------------------------------------------------------------------- reads (the acting manager's side)

  /**
   * The assignments through which `userId` may act RIGHT NOW: active, organization ACTIVE, user ACTIVE and still holding REGION_MANAGER. Anything
   * else is simply absent: a revoked or stale assignment can never be selected or keep granting access.
   */
  async listEffectiveForUser(userId: string, tx?: TransactionContext): Promise<EffectiveRegionAssignment[]> {
    if (!(await this.isUsableAccount(userId, tx))) return [];
    const result: EffectiveRegionAssignment[] = [];
    for (const assignment of await this.repository.listActiveByUser(userId, tx)) {
      if (await this.isOrganizationActive(assignment.organizationId, tx)) result.push(toRegionManagerAssignmentDto(assignment));
    }
    return result;
  }

  /** The effective assignment with this id for exactly this user (another user's id, a revoked row or an inactive organization: undefined). */
  async findEffective(userId: string, assignmentId: string, tx?: TransactionContext): Promise<EffectiveRegionAssignment | undefined> {
    const assignment = await this.repository.findActiveById(assignmentId, tx);
    if (!assignment || assignment.userId !== userId) return undefined;
    if (!(await this.isUsableAccount(userId, tx)) || !(await this.isOrganizationActive(assignment.organizationId, tx))) return undefined;
    return toRegionManagerAssignmentDto(assignment);
  }

  // ---------------------------------------------------------------------------------------------- effective school scope

  /**
   * Is the school inside the assignment's scope: it belongs to the assignment's ORGANIZATION AND its administrative unit is the assigned unit or one of
   * its descendants (the unit's ancestor chain contains the assigned unit). The school is loaded here (never a client-claimed organization or unit);
   * a school without a unit is never in a regional scope. Anything unproven is false.
   */
  async isSchoolInScope(userId: string, assignmentId: string, schoolId: string, tx?: TransactionContext): Promise<boolean> {
    const assignment = await this.findEffective(userId, assignmentId, tx);
    if (!assignment) return false;
    const school = await this.schools.findById(schoolId, tx);
    if (!school || school.organizationId !== assignment.organizationId) return false;
    const unitId = school.snapshot.administrativeUnitId;
    if (!unitId) return false;
    return (await this.hierarchy.selfAndAncestorIds(unitId, tx)).includes(assignment.administrativeUnitId);
  }

  /** Does the user's EFFECTIVE assignment belong to exactly this organization? (Organization scope of a Region Manager: never another organization.) */
  async coversOrganization(userId: string, assignmentId: string, organizationId: string, tx?: TransactionContext): Promise<boolean> {
    const assignment = await this.findEffective(userId, assignmentId, tx);
    return assignment !== undefined && assignment.organizationId === organizationId;
  }

  /** Is this administrative unit the assignment's unit or one of its descendants (used to validate where a Region Manager creates or moves a school)? */
  async isUnitInScope(userId: string, assignmentId: string, unitId: string, tx?: TransactionContext): Promise<boolean> {
    const assignment = await this.findEffective(userId, assignmentId, tx);
    if (!assignment) return false;
    return (await this.hierarchy.selfAndAncestorIds(unitId, tx)).includes(assignment.administrativeUnitId);
  }

  /** Every school (any status) of the assignment's organization inside its unit's subtree, resolved by the database (Module 41 subtree), for lists and reports. */
  async listSchoolIdsInScope(userId: string, assignmentId: string, tx?: TransactionContext): Promise<string[]> {
    const assignment = await this.findEffective(userId, assignmentId, tx);
    if (!assignment) return [];
    const found: string[] = [];
    for (let page = 1; ; page += 1) {
      const { items, total } = await this.schools.list(
        {
          organizationIds: [assignment.organizationId],
          administrativeUnit: { id: assignment.administrativeUnitId, includeDescendants: true },
          sort: 'createdAt',
          direction: 'asc',
          page: { page, pageSize: 100 },
        },
        tx,
      );
      found.push(...items.map((school) => school.snapshot.id));
      if (items.length === 0 || found.length >= total) return found;
    }
  }

  // ---------------------------------------------------------------------------------------------- helpers

  private async requireEligible(userId: string, t: TransactionContext): Promise<void> {
    const user = typeof userId === 'string' ? await this.identity.findById(userId, t) : undefined;
    if (!user || !user.isActive || !isAssignableRole('REGION_MANAGER')) throw schoolError('REGION_MANAGER_NOT_ELIGIBLE');
  }

  private async isUsableAccount(userId: string, tx?: TransactionContext): Promise<boolean> {
    const user = typeof userId === 'string' ? await this.identity.findById(userId, tx) : undefined;
    return !!user && user.isActive && (await this.roles.hasRole(userId, 'REGION_MANAGER', tx));
  }

  private async isOrganizationActive(organizationId: string, tx?: TransactionContext): Promise<boolean> {
    try {
      return (await this.organizations.requireById(organizationId, tx)).status === 'ACTIVE';
    } catch {
      return false;
    }
  }

  private inTransaction<T>(tx: TransactionContext | undefined, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.unitOfWork.run(work);
  }
}
