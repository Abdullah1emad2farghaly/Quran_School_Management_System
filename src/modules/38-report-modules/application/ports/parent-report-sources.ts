import type { StudentChildReportDto } from '../../../19-students/public';

/**
 * Where the PARENT report gets what the STUDENT report does not already provide. Every method is a read through the OWNING module's public contract (Module 38 owns no table, §102); the report proves the Parent and
 * the children lie inside the requester's scope before it reads a child's data.
 */
export interface ParentReportSources {
  /** Every school of the organizations (any status). */
  schoolIdsOfOrganizations(organizationIds: readonly string[]): Promise<string[]>;
  /** The Parent record of a login account (the PARENT role), or undefined. */
  parentOfUser(userId: string): Promise<{ id: string } | undefined>;
  /** The Parent's name, or undefined when there is no such Parent. */
  parentName(parentId: string): Promise<string | undefined>;
  /** The schools the Parent is CURRENTLY linked to (Module 17). */
  activeSchoolIdsOfParent(parentId: string): Promise<string[]>;
  /** The Parent's children of ANY lifecycle status, optionally only in the given schools (Module 19). */
  childrenOfParent(query: { parentId: string; schoolIds?: readonly string[] }): Promise<StudentChildReportDto[]>;

  // ---- 0.74.0: the Parent LIST report (optional: a wiring without them answers PARENT_LIST_REPORT_SOURCES_NOT_CONFIGURED, never an unscoped list)
  /** A page of the Parents with an ACTIVE link to any of the schools (Module 17, SQL EXISTS: one row per Parent); `schoolIds` of a row only lists links inside the given schools. */
  parentsLinkedToSchools?(query: { schoolIds: readonly string[]; page: { page: number; pageSize: number } }): Promise<{
    items: ReadonlyArray<{ id: string; name: string | null; phone: string | null; schoolIds: readonly string[] }>;
    total: number;
  }>;
  /** The children of those Parents inside the schools only, in one batched read (Module 19). */
  childrenOfParents?(query: { parentIds: readonly string[]; schoolIds: readonly string[] }): Promise<ReadonlyArray<StudentChildReportDto & { parentId: string }>>;
  /** School names (Module 16); a school that cannot be read has no entry. */
  schoolNames?(schoolIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
