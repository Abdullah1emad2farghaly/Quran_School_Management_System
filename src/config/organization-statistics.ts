import { OrganizationStatisticsService } from '../modules/16-schools/public';
import { getGroupService } from './groups';
import { getSchoolService } from './schools';
import { getStudentService } from './students';

let service: OrganizationStatisticsService | undefined;

/**
 * `GET /organizations/{id}/statistics` (Module 16): the ACTIVE schools come from Module 16, the counts of ACTIVE groups and ACTIVE students from Modules 20 and 19 through their public
 * contracts (one `COUNT(*)` each, filtered by organization and by those schools). Nothing here reads another module's tables.
 */
export function getOrganizationStatisticsService(): OrganizationStatisticsService {
  service ??= new OrganizationStatisticsService({
    schools: getSchoolService(),
    counters: {
      countActiveGroups: (organizationId, schoolIds, tx) => getGroupService().countActiveGroupsOfSchools(organizationId, schoolIds, tx),
      countActiveStudents: (organizationId, schoolIds, tx) => getStudentService().countActiveStudentsOfSchools(organizationId, schoolIds, tx),
    },
  });
  return service;
}
