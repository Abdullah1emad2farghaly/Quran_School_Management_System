import type { TransactionContext } from '../../../00-shared-kernel/public';

/**
 * The CURRENT group of students (0.78.0, `groupId` / `groupName` of the student read endpoints). Groups belong to Module 20, which depends on this module, so the answer comes
 * through this port, wired by the composition root (`src/config/student-group-lookup.ts`) to Module 20's public read; this module never reads Module 20's tables.
 */
export interface StudentGroupLookup {
  /** The current group (open assignment period) of each given student inside `schoolId`; a student without one is absent. ONE read. */
  listCurrentGroupsOfStudents(studentIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<ReadonlyArray<{ readonly studentId: string; readonly groupId: string; readonly groupName: string }>>;
}
