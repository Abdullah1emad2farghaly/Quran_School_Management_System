import { SchoolDashboardService } from '../modules/16-schools/public';
import { getAttendanceService } from './attendance';
import { getClassSessionService } from './class-sessions';
import { getGroupService } from './groups';
import { getSchoolService } from './schools';
import { getStudentService } from './students';
import { getTeacherService } from './teachers';

let service: SchoolDashboardService | undefined;

/**
 * `GET /schools/{id}/dashboard` (Module 16, 0.76.0). Module 16 owns the endpoint and the school; every other figure comes from the owning module's PUBLIC contract, one scoped
 * read each, wired here (nothing reads another module's tables):
 *  - Module 19: ACTIVE students of the school (`COUNT(*)`), and which expected students are ACTIVE now;
 *  - Module 20: ACTIVE groups of the school (`COUNT(*)`), and who was in each group at each session's scheduled start (assignment history);
 *  - Module 18: Teachers with an ACTIVE link to the school (`COUNT(*)`);
 *  - Module 24: today's sessions of the school whose start has arrived (CANCELLED included, 0.77.2), and how many groups have an IN_PROGRESS session now (0.77.2);
 *  - Module 26: the persisted attendance records of those sessions.
 */
export function getSchoolDashboardService(): SchoolDashboardService {
  service ??= new SchoolDashboardService({
    schools: getSchoolService(),
    sources: {
      countActiveStudents: (organizationId, schoolId, tx) => getStudentService().countActiveStudentsOfSchools(organizationId, [schoolId], tx),
      countActiveGroups: (organizationId, schoolId, tx) => getGroupService().countActiveGroupsOfSchools(organizationId, [schoolId], tx),
      countActiveTeachers: (schoolId, tx) => getTeacherService().countTeachersOfSchool(schoolId, tx),
      countGroupsWithSessionInProgress: (schoolId, tx) => getClassSessionService().countGroupsWithSessionInProgressOfSchool(schoolId, tx),
      listStartedSessions: (schoolId, date, now, tx) => getClassSessionService().listStartedSessionsOfSchoolOnDate(schoolId, date, now, tx),
      listAttendanceRecords: (sessionIds, tx) => getAttendanceService().listStatusesOfSessions(sessionIds, tx),
      listStudentsInGroupsAt: (points, tx) => getGroupService().listStudentsAssignedAt(points, tx),
      listActiveStudentIds: (schoolId, studentIds, tx) => getStudentService().listActiveStudentIdsInSchool(schoolId, studentIds, tx),
    },
  });
  return service;
}
