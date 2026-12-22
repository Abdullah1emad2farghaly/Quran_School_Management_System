import { SystemClock } from '../modules/00-shared-kernel/public';
import {
  RevisionRangeResolver, RevisionService, RevisionSyllabusPlanner, SequelizeRevisionRepository, SequelizeRevisionSyllabusRepository, createApplyRevisionSyllabiOnSessionCompletedHandler,
  registerRevisionAuthorization,
} from '../modules/28-revision/public';
import { getAuthorizationPolicyRegistry } from './authorization';
import { getClassSessionService } from './class-sessions';
import { getSequelize, getUnitOfWork } from './database';
import { getGroupService } from './groups';
import { getEventHandlerRegistry, getOutboxService } from './outbox';
import { getQuranRangeEngine, getQuranStructureService } from './quran';
import { getSchoolService } from './schools';
import { getSmartGuard } from './smart-guard';
import { getTeacherService } from './teachers';

let service: RevisionService | undefined;

/** Module 28: the next-session revision assignment and the students' revision records (recording and corrections go through Smart Guard). */
export function getRevisionService(): RevisionService {
  if (!service) {
    const ranges = new RevisionRangeResolver({ engine: getQuranRangeEngine(), quran: getQuranStructureService() });
    service = new RevisionService({
      revision: new SequelizeRevisionRepository(getSequelize()),
      sessions: getClassSessionService(),
      smartGuard: getSmartGuard(),
      teachers: getTeacherService(),
      groups: getGroupService(),
      schools: getSchoolService(),
      ranges,
      unitOfWork: getUnitOfWork(),
      outbox: getOutboxService(),
      clock: new SystemClock(),
      // 0.93.0: the revision syllabus and the Teacher's repeat marks.
      syllabi: new SequelizeRevisionSyllabusRepository(getSequelize()),
      planner: new RevisionSyllabusPlanner({ ranges, quran: getQuranStructureService() }),
    });
  }
  return service;
}

/** The revision permissions are registered ONCE, when this module is loaded, through the shared Authorization Engine (the scope resolvers are Modules 19 and 20). */
registerRevisionAuthorization({ policies: getAuthorizationPolicyRegistry() });

let handlersRegistered = false;
/**
 * 0.93.0: call once at startup, before startOutbox(). When a session is COMPLETED, the revision syllabi of its group give the assignment of the next session (the next portion,
 * or the same assignment when the Teacher marked a repeat).
 */
export function registerRevisionEventHandlers(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;
  getEventHandlerRegistry().register(createApplyRevisionSyllabiOnSessionCompletedHandler(getRevisionService));
}
