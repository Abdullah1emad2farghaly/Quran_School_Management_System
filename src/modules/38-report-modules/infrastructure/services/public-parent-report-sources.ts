import type { ParentLookup } from '../../../17-parents/public';
import type { SchoolLookup } from '../../../16-schools/public';
import type { StudentChildrenReportLookup } from '../../../19-students/public';
import type { ParentReportSources } from '../../application/ports/parent-report-sources';

export interface PublicParentReportSourcesDeps {
  readonly schools: Pick<SchoolLookup, 'listSchoolIdsOfOrganizations'> & Partial<Pick<SchoolLookup, 'findById'>>;
  readonly parents: Pick<ParentLookup, 'findById' | 'findByUserId' | 'listActiveSchoolIds'> & Partial<Pick<ParentLookup, 'listParentsLinkedToSchoolsForReport'>>;
  readonly students: StudentChildrenReportLookup;
}

/** The PARENT report's own data, read ONLY through the public contracts of Modules 16, 17 and 19 (never their tables or repositories). The children's sections come from the STUDENT report. */
export class PublicParentReportSources implements ParentReportSources {
  constructor(private readonly deps: PublicParentReportSourcesDeps) {}

  schoolIdsOfOrganizations(organizationIds: readonly string[]) {
    return this.deps.schools.listSchoolIdsOfOrganizations(organizationIds);
  }

  async parentOfUser(userId: string): Promise<{ id: string } | undefined> {
    const parent = await this.deps.parents.findByUserId(userId);
    return parent ? { id: parent.id } : undefined;
  }

  async parentName(parentId: string): Promise<string | undefined> {
    return (await this.deps.parents.findById(parentId))?.name;
  }

  activeSchoolIdsOfParent(parentId: string) {
    return this.deps.parents.listActiveSchoolIds(parentId);
  }

  childrenOfParent(query: { parentId: string; schoolIds?: readonly string[] }) {
    return this.deps.students.listChildrenOfParentForReport(query);
  }

  // ---- 0.74.0: the Parent LIST report

  async parentsLinkedToSchools(query: { schoolIds: readonly string[]; page: { page: number; pageSize: number } }) {
    if (!this.deps.parents.listParentsLinkedToSchoolsForReport) throw new Error('PARENT_LIST_REPORT_SOURCES_NOT_CONFIGURED');
    const page = await this.deps.parents.listParentsLinkedToSchoolsForReport({ schoolIds: query.schoolIds, page: query.page });
    return { items: page.items, total: page.total };
  }

  childrenOfParents(query: { parentIds: readonly string[]; schoolIds: readonly string[] }) {
    return this.deps.students.listChildrenOfParentsForReport(query);
  }

  /** One read per DISTINCT school of the page (the same convention as the other reports' `schoolNames`). */
  async schoolNames(schoolIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    if (!this.deps.schools.findById) return names;
    for (const id of new Set(schoolIds)) {
      const school = await this.deps.schools.findById(id);
      if (school) names.set(id, school.name);
    }
    return names;
  }
}
