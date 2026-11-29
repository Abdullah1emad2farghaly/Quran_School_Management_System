import { SystemClock } from '../modules/00-shared-kernel/public';
import { administrativeSubtreeCte } from '../modules/41-administrative-geography/public';
import {
  OrganizationRegistrationService,
  SchoolService,
  RegionManagerService,
  SchoolManagementAccess,
  SequelizeRegionManagerRepository,
  registerSchoolAuthorization,
  generateApplicantPassword,
  SequelizeSchoolCodeSequence,
  SequelizeSchoolManagerRepository,
  SequelizeSchoolRepository,
} from '../modules/16-schools/public';
import { getAdministrativeGeographyService } from './administrative-geography';
import { getAuthorizationPolicyRegistry, getAuthorizationResolvers } from './authorization';
import { getSequelize, getUnitOfWork } from './database';
import { getIdentityService } from './identity';
import { getOrganizationService } from './organization';
import { getOutboxService } from './outbox';
import { getRoleService } from './roles';

let service: SchoolService | undefined;
let schoolRepository: SequelizeSchoolRepository | undefined;
let regionManagers: RegionManagerService | undefined;
let managementAccess: SchoolManagementAccess | undefined;
let registration: OrganizationRegistrationService | undefined;

/** Inject into other modules' use cases (read-only: type it as `SchoolLookup`). Writes are protected at the routes by the Authorization Engine. */
export function getSchoolService(): SchoolService {
  if (!service) {
    const db = getSequelize();
    service = new SchoolService({
      repository: getSchoolRepository(),
      regions: getRegionManagerService(),
      managers: new SequelizeSchoolManagerRepository(db),
      codes: new SequelizeSchoolCodeSequence(db),
      unitOfWork: getUnitOfWork(),
      outbox: getOutboxService(),
      organizations: getOrganizationService(),
      identity: getIdentityService(),
      roles: getRoleService(),
      administrativeUnits: getAdministrativeGeographyService(),
      generateApplicantPassword,
      clock: new SystemClock(),
    });
  }
  return service;
}

function getSchoolRepository(): SequelizeSchoolRepository {
  schoolRepository ??= new SequelizeSchoolRepository(getSequelize(), administrativeSubtreeCte);
  return schoolRepository;
}

/**
 * Region Manager assignments (Module 16). Module 41 is the ONLY source of the hierarchy (unit eligibility and ancestor chains) through its service; the
 * school repository is read for the school's organization and unit. Nothing here reads another module's tables.
 */
export function getRegionManagerService(): RegionManagerService {
  regionManagers ??= new RegionManagerService({
    repository: new SequelizeRegionManagerRepository(getSequelize()),
    schools: getSchoolRepository(),
    unitOfWork: getUnitOfWork(),
    outbox: getOutboxService(),
    organizations: getOrganizationService(),
    identity: getIdentityService(),
    roles: getRoleService(),
    hierarchy: getAdministrativeGeographyService(),
    clock: new SystemClock(),
  });
  return regionManagers;
}

/** THE shared Role + Entity + Scope answer for school-scoped modules (see `SchoolManagementAccess`). */
export function getSchoolManagementAccess(): SchoolManagementAccess {
  managementAccess ??= new SchoolManagementAccess({
    schools: { isSchoolManager: (userId, schoolId, tx) => getSchoolService().isSchoolManager(userId, schoolId, tx) },
    regions: { isSchoolInScope: (userId, assignmentId, schoolId, tx) => getRegionManagerService().isSchoolInScope(userId, assignmentId, schoolId, tx) },
  });
  return managementAccess;
}

/**
 * Abuse limit of the PUBLIC school submissions (per client IP, in memory). Provisional default chosen for this module:
 * the project has no approved figure; change it here.
 */
export const PUBLIC_SUBMISSION_RATE_LIMIT = { maxRequests: 10, windowMs: 60 * 60 * 1000 } as const;

/** Organization registration workflow (public endpoint POST /organizations) and the organization-scoped reads. */
export function getOrganizationRegistrationService(): OrganizationRegistrationService {
  registration ??= new OrganizationRegistrationService({
    organizations: getOrganizationService(),
    administrativeUnits: getAdministrativeGeographyService(),
    identity: getIdentityService(),
    roles: getRoleService(),
    unitOfWork: getUnitOfWork(),
    generateApplicantPassword,
    clock: new SystemClock(),
  });
  return registration;
}

/**
 * Schools permissions and the MANAGEMENT/SCHOOL scope resolver are registered ONCE, when this module is loaded, through the shared
 * Authorization Engine (never a second framework). The resolver reads through lazy lookups, so nothing touches the database at import.
 */
registerSchoolAuthorization({
  policies: getAuthorizationPolicyRegistry(),
  resolvers: getAuthorizationResolvers(),
  schools: { findById: (id) => getSchoolService().findById(id) },
  organizations: { isOrganizationAdmin: (userId, organizationId) => getOrganizationService().isOrganizationAdmin(userId, organizationId) },
  access: { canManage: (query, tx) => getSchoolManagementAccess().canManage(query, tx) },
});
