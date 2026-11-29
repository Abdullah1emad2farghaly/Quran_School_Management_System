import { OrganizationUserService } from '../modules/16-schools/public';
import { getIdentityService } from './identity';
import { getOrganizationService } from './organization';
import { getParentService } from './parents';
import { getRegionManagerService, getSchoolService } from './schools';
import { getTeacherService } from './teachers';

let service: OrganizationUserService | undefined;

/**
 * The users linked to an organization (Module 16): each way of being linked is answered by the module that owns it, through its service; the names and
 * phones come from Identity (Module 08). Nothing here reads another module's tables.
 */
export function getOrganizationUserService(): OrganizationUserService {
  service ??= new OrganizationUserService({
    sources: [
      { link: 'ORGANIZATION_MANAGER', listUserIds: (organizationId, tx) => getOrganizationService().listOrganizationAdminUserIds(organizationId, tx) },
      { link: 'SCHOOL_MANAGER', listUserIds: (organizationId, tx) => getSchoolService().listActiveManagerUserIdsOfOrganization(organizationId, tx) },
      { link: 'REGION_MANAGER', listUserIds: (organizationId, tx) => getRegionManagerService().listActiveUserIdsOfOrganization(organizationId, tx) },
      { link: 'TEACHER', listUserIds: (organizationId, tx) => getTeacherService().listUserIdsOfOrganization(organizationId, tx) },
      { link: 'PARENT', listUserIds: (organizationId, tx) => getParentService().listUserIdsOfOrganization(organizationId, tx) },
    ],
    identity: getIdentityService(),
  });
  return service;
}
