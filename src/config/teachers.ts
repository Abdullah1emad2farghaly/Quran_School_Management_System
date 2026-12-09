import { SystemClock } from '../modules/00-shared-kernel/public';
import {
  SequelizeTeacherRepository,
  SequelizeTeacherSchoolLinkRepository,
  TeacherService,
  registerTeacherAuthorization,
} from '../modules/18-teachers/public';
import { getAuthorizationPolicyRegistry, getAuthorizationResolvers } from './authorization';
import { getSequelize, getUnitOfWork } from './database';
import { getIdentityService } from './identity';
import { getOutboxService } from './outbox';
import { getParentService } from './parents';
import { getRoleService } from './roles';
import { getGroupService } from './groups';
import { getSchoolManagementAccess, getSchoolService } from './schools';
import { getPersonAccountEditGuard } from './person-account-edit-guard';

let service: TeacherService | undefined;

/**
 * Inject into other modules' use cases (read-only: type it as `TeacherLookup`). Writes are protected at the routes by the Authorization Engine.
 * An existing account is matched by the canonical three-part name stored on the account itself (`users.full_name`, Module 08).
 */
export function getTeacherService(): TeacherService {
  if (!service) {
    const db = getSequelize();
    service = new TeacherService({
      teachers: new SequelizeTeacherRepository(db),
      links: new SequelizeTeacherSchoolLinkRepository(db),
      schools: getSchoolService(),
      identity: getIdentityService(),
      roles: getRoleService(),
      parents: getParentService(),
      // Module 20 (Groups): the ACTIVE groups of the Teacher in the school, counted inside the unlink transaction. Reached lazily (inside the
      // function): `groups.ts` imports this file too, and neither touches the other at import time.
      groupDependencies: {
        countGroupsOfTeacherInSchool: (teacherId, schoolId, tx) => getGroupService().countGroupsOfTeacherInSchool(teacherId, schoolId, tx),
        countGroupsOfTeachersInSchool: (teacherIds, schoolId, tx) => getGroupService().countGroupsOfTeachersInSchool(teacherIds, schoolId, tx),
      },
      // 0.81.0: may a manager change this account (name / phone / password)? Reached lazily: the guard reads Parents AND Teachers.
      accountGuard: { assess: (userId, requester, tx) => getPersonAccountEditGuard().assess(userId, requester, tx) },
      unitOfWork: getUnitOfWork(),
      outbox: getOutboxService(),
      clock: new SystemClock(),
    });
  }
  return service;
}

/** Teacher permissions and the MANAGEMENT/TEACHER scope resolver are registered ONCE, when this module is loaded, through the shared Authorization Engine. */
registerTeacherAuthorization({
  policies: getAuthorizationPolicyRegistry(),
  resolvers: getAuthorizationResolvers(),
  teachers: { listActiveSchoolIds: (teacherId) => getTeacherService().listActiveSchoolIds(teacherId) },
  access: { canManage: (query, tx) => getSchoolManagementAccess().canManage(query, tx) },
});
