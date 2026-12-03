import type { StudentGroupLookup } from '../modules/19-students/public';
import { getGroupService } from './groups';

/**
 * 0.78.0: Module 19's `StudentGroupLookup` answered by Module 20's public read (`GroupService.listCurrentGroupsOfStudents`, ONE query per school; the open assignment period of each
 * student inside that school). Kept in its own file so the students and groups composition files do not import each other.
 */
export function getStudentGroupLookup(): StudentGroupLookup {
  return {
    listCurrentGroupsOfStudents: async (studentIds, schoolId, tx) => [...(await getGroupService().listCurrentGroupsOfStudents(studentIds, schoolId, tx)).values()],
  };
}
