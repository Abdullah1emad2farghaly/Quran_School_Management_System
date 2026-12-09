import { SystemClock } from '../modules/00-shared-kernel/public';
import { GroupService, SequelizeGroupRepository, createStudentArchivedHandler, registerGroupAuthorization } from '../modules/20-groups/public';
import { getAuthorizationPolicyRegistry, getAuthorizationResolvers } from './authorization';
import { getSequelize, getUnitOfWork } from './database';
import { getEventHandlerRegistry, getOutboxService } from './outbox';
import { getParentService } from './parents';
import { getGroupScheduleService } from './schedules';
import { getSchoolManagementAccess, getSchoolService } from './schools';
import { getStudentService } from './students';
import { getTeacherService } from './teachers';
import { getClassSessionService } from './class-sessions';

let service: GroupService | undefined;

/**
 * Inject into other modules' use cases (read-only: type it as `GroupLookup`). Writes are protected at the routes by the Authorization Engine.
 * It also is the Groups implementation of Module 18's unlink guard and of Module 19's Teacher read access (see `teachers.ts` and `students.ts`,
 * which reach it lazily: the config files reference each other only inside functions, never at import time).
 */
export function getGroupService(): GroupService {
  if (!service) {
    service = new GroupService({
      groups: new SequelizeGroupRepository(getSequelize()),
      schools: getSchoolService(),
      teachers: getTeacherService(),
      students: getStudentService(),
      unitOfWork: getUnitOfWork(),
      outbox: getOutboxService(),
      clock: new SystemClock(),
      access: { canManage: (query, tx) => getSchoolManagementAccess().canManage(query, tx) },
      // Module 23, reached lazily (it reads this service back): a Teacher change is validated against the group's slots, an archive retires them.
      schedule: {
        assertTeacherCanTeach: (group, teacherId, tx) => getGroupScheduleService().assertTeacherCanTeach(group, teacherId, tx),
        onTeacherChanged: (groupId, teacherId, tx) => getGroupScheduleService().onTeacherChanged(groupId, teacherId, tx),
        retireSlotsOfArchivedGroup: (groupId, actorId, tx) => getGroupScheduleService().retireSlotsOfArchivedGroup(groupId, actorId, tx),
      },
    });
  }
  return service;
}

/**
 * Group permissions and the MANAGEMENT/GROUP scope resolver are registered ONCE, when this module is loaded, through the shared Authorization
 * Engine; the Students event consumer is registered with the outbox registry here too (before `startOutbox()`, which `server.ts` calls after the
 * routes are imported). The resolver reads through lazy lookups, so nothing touches the database at import.
 */
registerGroupAuthorization({
  policies: getAuthorizationPolicyRegistry(),
  resolvers: getAuthorizationResolvers(),
  groups: {
    findScopeById: (groupId) => getGroupService().findScopeById(groupId),
    isParentOfAnAssignedStudent: (groupId, parentId) => getGroupService().isParentOfAnAssignedStudent(groupId, parentId),
  },
  access: { canManage: (query, tx) => getSchoolManagementAccess().canManage(query, tx) },
  parents: { findByUserId: (userId) => getParentService().findByUserId(userId) },
  teachers: { findByUserId: (userId) => getTeacherService().findByUserId(userId) },
  // 0.82.0: a session's current substitute acts as the group's Teacher during that session's window (Module 24, reached lazily: class-sessions.ts imports this file too).
  substitutes: { listGroupIdsSubstitutedNow: (teacherId) => getClassSessionService().listGroupIdsSubstitutedNow(teacherId) },
});
getEventHandlerRegistry().register(createStudentArchivedHandler(getGroupService));
