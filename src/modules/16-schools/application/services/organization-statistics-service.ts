import type { TransactionContext } from '../../../00-shared-kernel/public';
import { authorizationError } from '../../../12-authorization-engine/public';
import type { ActingContext } from './school-management-access';

/** The counts owned by OTHER modules (Groups, Students), answered through their public contracts and wired by the composition root; this module never reads their tables. */
export interface OrganizationStatisticsCounters {
  /** `COUNT(*)` of the ACTIVE groups of the organization inside the given schools. */
  countActiveGroups(organizationId: string, schoolIds: readonly string[], tx?: TransactionContext): Promise<number>;
  /** `COUNT(*)` of the ACTIVE students of the organization inside the given schools. */
  countActiveStudents(organizationId: string, schoolIds: readonly string[], tx?: TransactionContext): Promise<number>;
}

export interface OrganizationStatisticsDeps {
  readonly schools: {
    listActiveSchoolIdsOfOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]>;
    /** 0.72.0 (dashboard): `COUNT(*)` per school status of the organization. */
    countSchoolsByStatusOfOrganization(organizationId: string, tx?: TransactionContext): Promise<Record<'PENDING' | 'ACTIVE' | 'INACTIVE' | 'REJECTED', number>>;
  };
  readonly counters: OrganizationStatisticsCounters;
}

/** `GET /organizations/{id}/statistics`. */
export interface OrganizationStatisticsDto {
  readonly organizationId: string;
  /** ACTIVE schools of the organization (PENDING, INACTIVE and REJECTED schools are not counted). */
  readonly schoolsCount: number;
  /** ACTIVE groups of those ACTIVE schools (ARCHIVED groups and groups of non-active schools are not counted). */
  readonly groupsCount: number;
  /** ACTIVE students of those ACTIVE schools (INACTIVE and ARCHIVED students and students of non-active schools are not counted). */
  readonly studentsCount: number;
}

/**
 * `GET /organizations/{id}/dashboard` (0.72.0). Every count is a database `COUNT(*)` over the schools of THIS organization only.
 * A school "request" is not a separate record in this system: a submitted or created school IS the request while it is `PENDING` (approve -> ACTIVE, reject -> REJECTED),
 * so `schoolRequests.pending` is the number of PENDING schools (the same number as `schools.pending`, exposed under its own name for the request screen).
 */
export interface OrganizationDashboardDto {
  readonly organizationId: string;
  readonly schools: {
    /** Every school of the organization, in any status (= active + pending + inactive + rejected). */
    readonly total: number;
    readonly active: number;
    readonly pending: number;
    readonly inactive: number;
    readonly rejected: number;
  };
  readonly schoolRequests: { readonly pending: number };
}

/**
 * Dashboard counts of ONE organization, computed by the database over the WHOLE organization (never from a page of a list).
 * The route is guarded by `organizations.organization.read` (Organization Manager of THIS organization, acting in it). The service checks again, independently of the route, that the
 * session acts as ORGANIZATION_MANAGER and that its ACTIVE ENTITY is exactly the requested organization: another organization the account also administers, no entity, or no session
 * context at all are refused with 403 ACCESS_DENIED. Nothing is read before that check.
 */
export class OrganizationStatisticsService {
  constructor(private readonly deps: OrganizationStatisticsDeps) {}

  async statisticsOf(organizationId: string, actor: ActingContext | undefined, tx?: TransactionContext): Promise<OrganizationStatisticsDto> {
    requireActiveOrganization(organizationId, actor);
    const schoolIds = await this.deps.schools.listActiveSchoolIdsOfOrganization(organizationId, tx);
    const [groupsCount, studentsCount] = await Promise.all([
      this.deps.counters.countActiveGroups(organizationId, schoolIds, tx),
      this.deps.counters.countActiveStudents(organizationId, schoolIds, tx),
    ]);
    return { organizationId, schoolsCount: schoolIds.length, groupsCount, studentsCount };
  }

  /** The school counts per status (0.72.0). Same check as `statisticsOf`, before anything is read. */
  async dashboardOf(organizationId: string, actor: ActingContext | undefined, tx?: TransactionContext): Promise<OrganizationDashboardDto> {
    requireActiveOrganization(organizationId, actor);
    const c = await this.deps.schools.countSchoolsByStatusOfOrganization(organizationId, tx);
    return {
      organizationId,
      schools: { total: c.ACTIVE + c.PENDING + c.INACTIVE + c.REJECTED, active: c.ACTIVE, pending: c.PENDING, inactive: c.INACTIVE, rejected: c.REJECTED },
      schoolRequests: { pending: c.PENDING },
    };
  }
}

/** The session acts as ORGANIZATION_MANAGER in EXACTLY this organization; anything else (no context, no entity, another organization, another role) is 403 ACCESS_DENIED. */
function requireActiveOrganization(organizationId: string, actor: ActingContext | undefined): void {
  if (!actor || actor.role !== 'ORGANIZATION_MANAGER' || typeof actor.activeEntityId !== 'string' || actor.activeEntityId !== organizationId) {
    throw authorizationError('ACCESS_DENIED');
  }
}
