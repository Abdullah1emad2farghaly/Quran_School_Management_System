import { SystemClock } from '../modules/00-shared-kernel/public';
import { AttendanceService, SequelizeAttendanceRepository, TeacherAbsenceScheduler, createMarkTeacherAbsentOnSessionEndHandler, registerAttendanceAuthorization } from '../modules/26-attendance/public';
import { getAuthorizationPolicyRegistry } from './authorization';
import { getClassSessionService } from './class-sessions';
import { getEvaluationService } from './evaluations';
import { getSequelize, getUnitOfWork } from './database';
import { getGroupService } from './groups';
import { logger } from './logger';
import { getEventHandlerRegistry, getOutboxService } from './outbox';
import { getSchoolManagementAccess, getSchoolService } from './schools';
import { getSmartGuard } from './smart-guard';
import { getTeacherService } from './teachers';

let service: AttendanceService | undefined;

/** Module 26: attendance of the students and the Teacher for a class session (Teacher actions go through Smart Guard). */
export function getAttendanceService(): AttendanceService {
  if (!service) {
    service = new AttendanceService({
      attendance: new SequelizeAttendanceRepository(getSequelize()),
      sessions: getClassSessionService(),
      smartGuard: getSmartGuard(),
      teachers: getTeacherService(),
      groups: getGroupService(),
      schools: getSchoolService(),
      access: getSchoolManagementAccess(),
      unitOfWork: getUnitOfWork(),
      outbox: getOutboxService(),
      // Approved Module 29 rule: a student who already has an evaluation for the session cannot be marked ABSENT. The veto is resolved LAZILY (at call time), because Module 29 itself
      // depends on this service; Module 26 never imports Module 29.
      evaluationGuard: { findEvaluatedStudents: (sessionId, studentIds, tx) => getEvaluationService().findEvaluatedStudents(sessionId, studentIds, tx) },
      clock: new SystemClock(),
    });
  }
  return service;
}

/** The attendance permissions are registered ONCE, when this module is loaded, through the shared Authorization Engine (the scope resolvers are Modules 19 and 20). */
registerAttendanceAuthorization({ policies: getAuthorizationPolicyRegistry() });

let handlersRegistered = false;
/**
 * Call once at startup, before startOutbox(): the cancellation half of the ONE automatic rule. A Teacher who cancels the session is ABSENT in it (recorded by the system from
 * Module 24's event). The other half (no check-in 30 minutes after the end) is `startTeacherAbsenceScheduler`. Students are never marked automatically.
 */
export function registerAttendanceEventHandlers(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;
  getEventHandlerRegistry().register(createMarkTeacherAbsentOnSessionEndHandler(getAttendanceService));
}

let teacherAbsenceScheduler: TeacherAbsenceScheduler | undefined;

/**
 * Starts the background job (polls every 30 seconds, no Redis): a Teacher who has not recorded their attendance 30 minutes after the scheduled end of a COMPLETED session is
 * ABSENT in it (recorded by the system). The Teacher may record attendance until then, so this is no longer done when the session is COMPLETED.
 */
export function startTeacherAbsenceScheduler(): void {
  if (teacherAbsenceScheduler) return;
  teacherAbsenceScheduler = new TeacherAbsenceScheduler(getAttendanceService(), logger);
  teacherAbsenceScheduler.start();
}

export async function stopTeacherAbsenceScheduler(): Promise<void> {
  if (!teacherAbsenceScheduler) return;
  await teacherAbsenceScheduler.stop();
  teacherAbsenceScheduler = undefined;
}
