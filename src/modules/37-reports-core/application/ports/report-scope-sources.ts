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
  /** Groups a Teacher CURRENTLY teaches in every school (Module 20). Since 0.71.1 the resolver no longer uses it (a Teacher is always scoped to the selected school through `groupIdsOfTeacherInSchool`); kept so existing wirings stay valid. */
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

/**
 * What the OPTIONAL administrative-region filter of the reports needs (0.73.0): the existing Module 41 hierarchy and the Module 13/16 data, through public contracts (composition root).
 * The filter only NARROWS a scope the requester already has; nothing here grants access.
 */
export interface ReportRegionSources {
  /** The administrative unit's country when the unit exists and is usable (Module 41); undefined otherwise. */
  countryOfAdministrativeUnit(unitId: string): Promise<string | undefined>;
  /** The organization's country (Module 13); undefined when unknown or not set. */
  countryOfOrganization(organizationId: string): Promise<string | undefined>;
  /** Is the unit the region assignment's own unit or one of its descendants (Module 16 over the Module 41 hierarchy; false for an assignment that is not the user's or no longer effective)? */
  isUnitInRegionAssignment(userId: string, assignmentId: string, unitId: string): Promise<boolean>;
  /** The organization of the user's EFFECTIVE region assignment (Module 16); undefined when it is not effective. */
  organizationOfRegionAssignment(userId: string, assignmentId: string): Promise<string | undefined>;
  /** Every school (any status) of ONE organization in the unit and its descendants, resolved by the database (Module 16 + Module 41 subtree). */
  schoolIdsOfOrganizationInAdministrativeUnit(organizationId: string, unitId: string): Promise<string[]>;
}

