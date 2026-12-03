import type { ParentChildrenCounter } from '../modules/17-parents/public';
import { getStudentService } from './students';

/**
 * 0.78.0: Module 17's `ParentChildrenCounter` answered by Module 19's public read (`StudentService.countStudentsOfParentsInSchool`, ONE grouped query: the Parents' students in
 * that school, every status). Kept in its own file so the parents and students composition files do not import each other.
 */
export function getParentChildrenCounter(): ParentChildrenCounter {
  return { countChildrenInSchool: (parentIds, schoolId, tx) => getStudentService().countStudentsOfParentsInSchool(parentIds, schoolId, tx) };
}
