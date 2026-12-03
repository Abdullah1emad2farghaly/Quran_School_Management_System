import type { ReportScope } from '../../domain/value-objects/report-scope';
import { isReportAvailableTo, type ReportType } from '../../domain/value-objects/report-types';
import { reportError } from '../../domain/errors/report-errors';
import type { ReportRegionSources, ReportScopeSources } from '../ports/report-scope-sources';

const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

/** The roles that act IN an entity (the same four the Authorization Engine treats as entity-bound): their reporting scope is ALWAYS the session's active entity. */
const ENTITY_BOUND_REPORT_ROLES: readonly string[] = ['ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'];

/** The requester as proven by the verified session: the user id and the ACTIVE role (a user with several roles reports under the role they are currently using, never the union). */
export interface ReportRequester {
  readonly userId: string;
  readonly activeRole: string;
  /**
   * The ENTITY the session acts in (`req.auth.activeEntityId`: organization, school or region assignment, by role). For the roles that act IN an entity (ORGANIZATION_MANAGER,
   * REGION_MANAGER, SCHOOL_MANAGER, TEACHER) the scope is ALWAYS exactly that entity: a missing (absent, `null` or empty) entity, or one the user no longer holds, gives NO scope
   * (403 REPORT_NOT_ALLOWED). There is no fallback to every organization, school or group of the account (0.71.1). Other roles ignore it.
   */
  readonly activeEntityId?: string | null;
  /**
   * OPTIONAL administrative-region filter (0.73.0, query `administrativeUnitId`): the unit and its descendants (Module 41). It only NARROWS the scope computed from the session:
   *  - ORGANIZATION_MANAGER: the ACTIVE organization's schools inside the unit (the unit must belong to the organization's country);
   *  - REGION_MANAGER: the ACTIVE assignment's schools inside the unit (the unit must be the assignment's unit or one of its descendants).
   * Any other role, an unknown or unusable unit, or a unit outside the allowed geography: 403 REPORT_SCOPE_FORBIDDEN (existence is never revealed). Because every report and
   * export authorizes through `ReportScopeResolver.authorize` with this requester (including the reports nested in the detailed ones), they all apply the same narrowed scope.
   */
  readonly administrativeUnitId?: string;
}

/** The roles whose reporting scope is geographic (organization or region) and may therefore be narrowed to an administrative unit. */
const REGION_FILTER_ROLES: readonly string[] = ['ORGANIZATION_MANAGER', 'REGION_MANAGER'];

/**
 * Computes the reporting scope of a requester and checks report availability. Everything here is deny-by-default and server-side:
 *  - MAIN_ADMIN is a separate system-level role: it is NEVER given organization-wide reporting access (it is not an Organization Manager); with no defined reporting rule it has no scope;
 *  - STUDENT and any unknown role: no scope;
 *  - an assignment that cannot be proven (no school, group, child, area) is a denial, never "everything".
 */
export class ReportScopeResolver {
  constructor(
    private readonly sources: ReportScopeSources,
    /** Needed only for the `administrativeUnitId` filter; a request using the filter without it is a configuration error (never an unfiltered answer). */
    private readonly regions?: ReportRegionSources,
  ) {}

  async resolve(requester: ReportRequester): Promise<ReportScope> {
    const { userId } = requester;
    const entityId = requester.activeEntityId;
    // Roles that act IN an entity need one: a missing entity (absent, null or empty) is NO scope, never "everything the user has" (0.71.1: the old fallback for an absent
    // entity is removed). An entity the user does not (or no longer) hold is filtered away below and also ends as NO scope.
    const needsEntity = ENTITY_BOUND_REPORT_ROLES.includes(requester.activeRole);
    if (needsEntity && (typeof entityId !== 'string' || entityId === '')) return { kind: 'NONE', reason: 'NO_ACTIVE_ENTITY' };
    const only = (ids: readonly string[]): string[] => ids.filter((id) => id === entityId);
    switch (requester.activeRole) {
      case 'ORGANIZATION_MANAGER':
        return this.of(only(await this.sources.organizationIdsOfAdmin(userId)), (organizationIds) => ({ kind: 'ORGANIZATIONS', organizationIds }));
      case 'REGION_MANAGER':
        // The ACTIVE assignment only: organization INTERSECT administrative area. Assignments are never merged.
        return this.of(await this.sources.schoolIdsOfRegionAssignment(userId, entityId as string), (schoolIds) => ({ kind: 'SCHOOLS', schoolIds }));
      case 'SCHOOL_MANAGER':
        return this.of(only(await this.sources.schoolIdsOfManager(userId)), (schoolIds) => ({ kind: 'SCHOOLS', schoolIds }));
      case 'SUBSCRIPTION_COLLECTOR':
        return this.of(await this.sources.schoolIdsOfCollector(userId), (schoolIds) => ({ kind: 'SCHOOLS', schoolIds }));
      case 'TEACHER':
        // The groups the Teacher currently teaches IN the selected school only (never their groups of every school).
        return this.of(await this.sources.groupIdsOfTeacherInSchool(userId, entityId as string), (groupIds) => ({ kind: 'GROUPS', groupIds }));
      case 'PARENT':
        return this.of(await this.sources.studentIdsOfParent(userId), (studentIds) => ({ kind: 'STUDENTS', studentIds }));
      default:
        return { kind: 'NONE', reason: 'ROLE_HAS_NO_REPORT_ACCESS' };
    }
  }

  /** The one entry point every report endpoint and export must use: the role must be allowed this report type AND have a non-empty scope; otherwise a 403 (REPORT_NOT_ALLOWED). */
  async authorize(requester: ReportRequester, type: ReportType): Promise<ReportScope> {
    if (!isReportAvailableTo(requester.activeRole, type)) throw reportError('REPORT_NOT_ALLOWED');
    const scope = await this.resolve(requester);
    if (scope.kind === 'NONE') throw reportError('REPORT_NOT_ALLOWED');
    return requester.administrativeUnitId === undefined ? scope : this.narrowToAdministrativeUnit(requester, scope, requester.administrativeUnitId);
  }

  /**
   * Active scope INTERSECT the selected administrative unit and its descendants (0.73.0). Always a SCHOOLS scope, possibly EMPTY (a region of the organization with no school):
   * an empty narrowed scope gives empty aggregated reports, and every requested school / group / student / teacher outside it is REPORT_SCOPE_FORBIDDEN. Never wider than `scope`.
   */
  private async narrowToAdministrativeUnit(requester: ReportRequester, scope: ReportScope, unitId: string): Promise<ReportScope> {
    const forbidden = () => reportError('REPORT_SCOPE_FORBIDDEN');
    if (!REGION_FILTER_ROLES.includes(requester.activeRole) || typeof unitId !== 'string' || unitId === '') throw forbidden();
    if (!this.regions) throw new Error('REPORT_REGION_SOURCES_NOT_CONFIGURED');
    const unitCountry = await this.regions.countryOfAdministrativeUnit(unitId);
    if (unitCountry === undefined) throw forbidden();
    if (scope.kind === 'ORGANIZATIONS' && requester.activeRole === 'ORGANIZATION_MANAGER') {
      // Exactly one organization (the active one, see `resolve`); the unit must lie in its country (an organization without a recorded country, a legacy row, is not
      // checked: the result is still only its own schools inside the unit).
      const schoolIds: string[] = [];
      for (const organizationId of scope.organizationIds) {
        const organizationCountry = await this.regions.countryOfOrganization(organizationId);
        if (organizationCountry !== undefined && organizationCountry !== unitCountry) throw forbidden();
        schoolIds.push(...(await this.regions.schoolIdsOfOrganizationInAdministrativeUnit(organizationId, unitId)));
      }
      return { kind: 'SCHOOLS', schoolIds: unique(schoolIds) };
    }
    if (scope.kind === 'SCHOOLS' && requester.activeRole === 'REGION_MANAGER') {
      const assignmentId = requester.activeEntityId as string;
      if (!(await this.regions.isUnitInRegionAssignment(requester.userId, assignmentId, unitId))) throw forbidden();
      const organizationId = await this.regions.organizationOfRegionAssignment(requester.userId, assignmentId);
      if (organizationId === undefined) throw forbidden();
      const allowed = new Set(scope.schoolIds);
      return { kind: 'SCHOOLS', schoolIds: (await this.regions.schoolIdsOfOrganizationInAdministrativeUnit(organizationId, unitId)).filter((id) => allowed.has(id)) };
    }
    throw forbidden();
  }

  private of(ids: readonly string[], build: (ids: string[]) => ReportScope): ReportScope {
    const list = unique(ids);
    return list.length === 0 ? { kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' } : build(list);
  }
}

/**
 * Checks ids that a client REQUESTED (a school, group, student or area filter) against the ids the scope allows. It returns the requested ids when every one is allowed and throws
 * REPORT_SCOPE_FORBIDDEN otherwise (the same answer whether the id exists or not: existence is never revealed). With nothing requested it returns all the allowed ids, so
 * a report without filters covers exactly the whole scope and nothing more. Use it for filters, pagination targets, aggregates and exports alike.
 */
export function authorizeRequestedIds(requested: readonly string[] | undefined, allowed: readonly string[]): string[] {
  if (requested === undefined || requested.length === 0) return unique(allowed);
  const allowedSet = new Set(allowed);
  const wanted = unique(requested);
  if (wanted.some((id) => !allowedSet.has(id))) throw reportError('REPORT_SCOPE_FORBIDDEN');
  return wanted;
}

/** What a client may ask a report to narrow to. Every list is only a REQUEST that is checked against the scope; none of it grants anything. */
export interface RequestedReportTargets {
  readonly organizationIds?: readonly string[];
  readonly schoolIds?: readonly string[];
  readonly groupIds?: readonly string[];
  readonly studentIds?: readonly string[];
}

/** The result of checking a request against the scope: the scope's own allowed ids (narrowed by the request when it names the same dimension) and the finer-grained ids that the report must still prove lie inside the scope. */
export interface ScopedReportTargets {
  readonly scope: ReportScope;
  /** The ids of the scope's own dimension (organizations, areas, schools, groups or students) the report may read: the whole scope, or the requested subset of it. */
  readonly allowedIds: readonly string[];
  /** Requested ids of a FINER dimension than the scope (e.g. a school inside an Organization Manager's organization, a student inside a Teacher's groups). They are NOT yet proven to be inside the scope: the report must verify containment through the owning module before reading, and must treat a miss exactly like REPORT_SCOPE_FORBIDDEN. */
  readonly mustBeContained: Readonly<Partial<Record<'schoolIds' | 'groupIds' | 'studentIds', readonly string[]>>>;
}

const DIMENSION_RANK = { organizationIds: 5, areaIds: 4, schoolIds: 3, groupIds: 2, studentIds: 1 } as const;

const scopeDimension = (scope: Exclude<ReportScope, { kind: 'NONE' }>): { key: keyof typeof DIMENSION_RANK; ids: readonly string[] } => {
  switch (scope.kind) {
    case 'ORGANIZATIONS':
      return { key: 'organizationIds', ids: scope.organizationIds };
    case 'GEOGRAPHIC':
      return { key: 'areaIds', ids: scope.areaIds };
    case 'SCHOOLS':
      return { key: 'schoolIds', ids: scope.schoolIds };
    case 'GROUPS':
      return { key: 'groupIds', ids: scope.groupIds };
    case 'STUDENTS':
      return { key: 'studentIds', ids: scope.studentIds };
  }
};

/**
 * THE single place where a request is checked against a scope, for filters, requested ids, aggregates, counts and exports alike (so no report re-implements it):
 *  - a requested dimension BROADER than the scope's own (an organization for a School Manager, a school for a Teacher, a group for a Parent) is forbidden: REPORT_SCOPE_FORBIDDEN;
 *  - the SAME dimension must be a subset of the scope (`authorizeRequestedIds`); with no request the whole scope is used, never more;
 *  - a FINER dimension is returned in `mustBeContained` for the report to verify through the owning module (it can never widen `allowedIds`).
 * A NONE scope never gets here (`ReportScopeResolver.authorize` refuses it first); it is refused again as a safety net.
 */
export function restrictToScope(scope: ReportScope, requested: RequestedReportTargets = {}): ScopedReportTargets {
  if (scope.kind === 'NONE') throw reportError('REPORT_NOT_ALLOWED');
  const own = scopeDimension(scope);
  const asked: Record<'organizationIds' | 'schoolIds' | 'groupIds' | 'studentIds', readonly string[] | undefined> = {
    organizationIds: requested.organizationIds,
    schoolIds: requested.schoolIds,
    groupIds: requested.groupIds,
    studentIds: requested.studentIds,
  };
  let allowedIds: string[] = unique(own.ids);
  const mustBeContained: { schoolIds?: readonly string[]; groupIds?: readonly string[]; studentIds?: readonly string[] } = {};
  for (const key of ['organizationIds', 'schoolIds', 'groupIds', 'studentIds'] as const) {
    const ids = asked[key];
    if (ids === undefined || ids.length === 0) continue;
    const rank = DIMENSION_RANK[key];
    const ownRank = DIMENSION_RANK[own.key];
    if (rank > ownRank) throw reportError('REPORT_SCOPE_FORBIDDEN');
    if (rank === ownRank) allowedIds = authorizeRequestedIds(ids, own.ids);
    else if (key !== 'organizationIds') mustBeContained[key] = unique(ids);
  }
  return { scope, allowedIds, mustBeContained };
}
