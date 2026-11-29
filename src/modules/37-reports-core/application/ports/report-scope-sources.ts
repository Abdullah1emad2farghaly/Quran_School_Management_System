/**
 * What the scope resolver needs to know about a user's CURRENT assignments. Each port is read through the owning module's public contract by an adapter in the composition root;
 * Module 37 itself reads no table and imports no service of another module. Every method answers from stored assignments (never from anything the client sent).
 */
export interface ReportScopeSources {
  /** Organizations the user administers (Module 13). */
  organizationIdsOfAdmin(userId: string): Promise<string[]>;
  /** Schools the user currently manages (Module 16). */
  schoolIdsOfManager(userId: string): Promise<string[]>;
  /** Schools a Subscription Collector is CURRENTLY assigned to (Module 33; an ended assignment grants nothing). */
  schoolIdsOfCollector(userId: string): Promise<string[]>;
  /** Groups a Teacher CURRENTLY teaches (Module 20). */
  groupIdsOfTeacher(userId: string): Promise<string[]>;
  /** The Parent's own linked children (Module 19). */
  studentIdsOfParent(userId: string): Promise<string[]>;
  /** The groups a Teacher currently teaches INSIDE one school (the school the session acts in). */
  groupIdsOfTeacherInSchool(userId: string, schoolId: string): Promise<string[]>;
  /**
   * The schools of a Region Manager's ACTIVE assignment: the schools of the assignment's organization inside its administrative unit and descendants (Module 16, hierarchy from
   * Module 41). Empty when the assignment is not the caller's, revoked, or its organization is inactive.
   */
  schoolIdsOfRegionAssignment(userId: string, assignmentId: string): Promise<string[]>;
}
