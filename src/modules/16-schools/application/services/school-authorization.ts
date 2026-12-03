import type { AuthorizationPolicyRegistry, AuthorizationResolvers } from '../../../12-authorization-engine/public';
import type { OrganizationLookup } from '../../../13-organization-core/public';
import type { SchoolManagementAccess } from './school-management-access';
import type { SchoolService } from './school-service';

/** Permissions of the school resource (registered ONLY through the shared Authorization Engine). */
export const SchoolPermissions = {
  CREATE: 'schools.school.create',
  LIST: 'schools.school.list',
  READ: 'schools.school.read',
  APPROVE: 'schools.school.approve',
  REJECT: 'schools.school.reject',
  DEACTIVATE: 'schools.school.deactivate',
  REACTIVATE: 'schools.school.reactivate',
  CORRECT_GPS: 'schools.school.correct-gps',
  SET_ADMINISTRATIVE_UNIT: 'schools.school.set-administrative-unit',
  ASSIGN_MANAGER: 'schools.manager.assign',
  REVOKE_MANAGER: 'schools.manager.revoke',
  /** 0.72.0: read the school's current manager and the assignment history (the roles that assign and revoke managers). */
  READ_MANAGER: 'schools.manager.read',
  /** Region Manager assignments: ONLY the Organization Manager of that organization (scope target ORGANIZATION). */
  REGION_ASSIGN: 'schools.region-manager.assign',
  REGION_REVOKE: 'schools.region-manager.revoke',
  REGION_LIST: 'schools.region-manager.list',
  ORGANIZATION_USERS_LIST: 'schools.organization.list-users',
} as const;

/** Scope target type of a school. */
export const SCHOOL_TARGET_TYPE = 'SCHOOL';

export interface SchoolAuthorizationDeps {
  readonly policies: Pick<AuthorizationPolicyRegistry, 'register'>;
  readonly resolvers: Pick<AuthorizationResolvers, 'registerScopeResolver'>;
  readonly schools: Pick<SchoolService, 'findById'>;
  readonly organizations: Pick<OrganizationLookup, 'isOrganizationAdmin'>;
  /** Role + entity + scope for SCHOOL_MANAGER and REGION_MANAGER (the single shared answer, see `SchoolManagementAccess`). */
  readonly access: Pick<SchoolManagementAccess, 'canManage'>;
}

/**
 * Module 16 registers what it owns (approved rules only; anything not listed stays denied):
 *   - ORGANIZATION_MANAGER: create a school in THEIR selected organization, and, for the schools of it, read, approve, reject, deactivate, reactivate, correct
 *     the GPS (only while PENDING), set the administrative unit and assign/revoke the School Manager; and assign / revoke / list Region Manager assignments of it.
 *   - REGION_MANAGER: the same SCHOOL operations, but only for schools of the organization of their ACTIVE assignment that lie in its administrative area
 *     (the unit and its descendants, Module 41). Creating or moving a school is further validated by the service against that area. They can NOT touch
 *     organization settings or the Region Manager assignments (those permissions are the Organization Manager's alone).
 *   - SCHOOL_MANAGER: list and read ONLY their selected school (an active manager link). No write permission.
 *   - MAIN_ADMIN: no school permission (see docs/AUTHORIZATION-MATRIX.md).
 * The MANAGEMENT/SCHOOL scope resolver loads the school from the server (never a client-claimed organization) and answers `true` only on positive proof,
 * per role AND per entity: Permission AND Active assignment/membership AND Organization AND Administrative scope. Call once per process.
 */
export function registerSchoolAuthorization(deps: SchoolAuthorizationDeps): void {
  const orgOrRegion = ['ORGANIZATION_MANAGER', 'REGION_MANAGER'] as const;
  deps.policies.register({ code: SchoolPermissions.CREATE, roles: orgOrRegion, scope: 'MANAGEMENT' });
  deps.policies.register({ code: SchoolPermissions.LIST, roles: ['ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER'], scope: 'UNSCOPED' });
  deps.policies.register({ code: SchoolPermissions.READ, roles: ['ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER'], scope: 'MANAGEMENT' });
  for (const code of [
    SchoolPermissions.APPROVE,
    SchoolPermissions.REJECT,
    SchoolPermissions.DEACTIVATE,
    SchoolPermissions.REACTIVATE,
    SchoolPermissions.CORRECT_GPS,
    SchoolPermissions.SET_ADMINISTRATIVE_UNIT,
    SchoolPermissions.ASSIGN_MANAGER,
    SchoolPermissions.REVOKE_MANAGER,
    SchoolPermissions.READ_MANAGER,
  ]) {
    deps.policies.register({ code, roles: orgOrRegion, scope: 'MANAGEMENT' });
  }
  for (const code of [SchoolPermissions.REGION_ASSIGN, SchoolPermissions.REGION_REVOKE, SchoolPermissions.REGION_LIST, SchoolPermissions.ORGANIZATION_USERS_LIST]) {
    deps.policies.register({ code, roles: ['ORGANIZATION_MANAGER'], scope: 'MANAGEMENT' });
  }

  deps.resolvers.registerScopeResolver('MANAGEMENT', SCHOOL_TARGET_TYPE, {
    covers: async ({ userId, role, kind, target, activeEntityId }) => {
      if (kind !== 'MANAGEMENT' || target.type !== SCHOOL_TARGET_TYPE) return false;
      const school = await deps.schools.findById(target.id);
      if (!school) return false;
      if (role === 'ORGANIZATION_MANAGER') {
        // The entity of an Organization Manager IS the organization: with a session only the selected one is covered.
        if (activeEntityId !== undefined && activeEntityId !== school.organizationId) return false;
        return deps.organizations.isOrganizationAdmin(userId, school.organizationId);
      }
      return deps.access.canManage({ userId, role, schoolId: school.id, ...(activeEntityId !== undefined ? { activeEntityId } : {}) });
    },
  });
}
