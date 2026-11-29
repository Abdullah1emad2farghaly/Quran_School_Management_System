import type { RoleCode } from '../modules/09-roles-permissions/public';
import type { ActiveEntityResolver, AvailableEntity, EntityKind } from '../modules/10-sessions-jwt/public';
import { getOrganizationService } from './organization';
import { getRegionManagerService, getSchoolService } from './schools';
import { getTeacherService } from './teachers';

/**
 * The entity of each role (Role -> Entity -> Permissions), resolved ONLY through the public contracts of the owning modules and re-read on every call:
 *  - ORGANIZATION_MANAGER: the ACTIVE organizations they administer (Module 13);
 *  - SCHOOL_MANAGER: the ACTIVE schools they actively manage (Module 16);
 *  - TEACHER: the ACTIVE schools where they have an ACTIVE teaching link (Module 18 links; an unlinked/removed link is absent), never the school managers' relation;
 *  - REGION_MANAGER: their effective Region Manager assignments (Module 16: active, organization ACTIVE, role still held; areas come from Module 41 by id).
 * Roles without an entity (MAIN_ADMIN, PARENT, SUBSCRIPTION_COLLECTOR) answer no kind. A revoked, inactive or expired membership is simply not returned,
 * so it can neither be selected nor stay selected.
 */
const KINDS: Partial<Record<RoleCode, EntityKind>> = {
  ORGANIZATION_MANAGER: 'ORGANIZATION',
  SCHOOL_MANAGER: 'SCHOOL',
  TEACHER: 'SCHOOL',
  REGION_MANAGER: 'REGION_ASSIGNMENT',
};

async function activeSchools(schoolIds: readonly string[]): Promise<AvailableEntity[]> {
  const found: AvailableEntity[] = [];
  for (const schoolId of schoolIds) {
    const school = await getSchoolService().findById(schoolId);
    if (school && school.status === 'ACTIVE') found.push({ id: school.id, kind: 'SCHOOL', organizationId: school.organizationId, administrativeUnitId: null });
  }
  return found;
}

export function createActiveEntityResolver(): ActiveEntityResolver {
  return {
    entityKindOf: (role) => KINDS[role] ?? null,
    listAvailable: async (userId, role) => {
      switch (role) {
        case 'ORGANIZATION_MANAGER': {
          const found: AvailableEntity[] = [];
          for (const organizationId of await getOrganizationService().listAdministeredOrganizationIds(userId)) {
            const organization = await getOrganizationService().findById(organizationId);
            if (organization && organization.status === 'ACTIVE') found.push({ id: organization.id, kind: 'ORGANIZATION', organizationId: organization.id, administrativeUnitId: null });
          }
          return found;
        }
        case 'SCHOOL_MANAGER':
          return activeSchools(await getSchoolService().listManagedSchoolIds(userId));
        case 'TEACHER': {
          const teacher = await getTeacherService().findByUserId(userId);
          return teacher ? activeSchools(await getTeacherService().listActiveSchoolIds(teacher.id)) : [];
        }
        case 'REGION_MANAGER':
          return (await getRegionManagerService().listEffectiveForUser(userId)).map((a) => ({
            id: a.id,
            kind: 'REGION_ASSIGNMENT' as const,
            organizationId: a.organizationId,
            administrativeUnitId: a.administrativeUnitId,
          }));
        default:
          return [];
      }
    },
  };
}
