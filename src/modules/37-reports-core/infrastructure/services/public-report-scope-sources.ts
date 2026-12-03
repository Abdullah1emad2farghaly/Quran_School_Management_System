import type { GroupLookup } from '../../../20-groups/public';
import type { OrganizationService } from '../../../13-organization-core/public';
import type { RegionManagerService, SchoolLookup } from '../../../16-schools/public';
import type { StudentService } from '../../../19-students/public';
import type { CollectorDirectory } from '../../../33-subscriptions/public';
import type { ReportRegionSources, ReportScopeSources } from '../../application/ports/report-scope-sources';

const PAGE_SIZE = 100;

export interface PublicReportScopeSourcesDeps {
  readonly organizations: Pick<OrganizationService, 'listAdministeredOrganizationIds'>;
  readonly schools: Pick<SchoolLookup, 'listManagedSchoolIds'>;
  readonly collectors: Pick<CollectorDirectory, 'listActiveSchoolIds'>;
  readonly groups: Pick<GroupLookup, 'listCurrentGroupIdsOfTeacherUser' | 'findScopeById'>;
  readonly regions: Pick<RegionManagerService, 'listSchoolIdsInScope'>;
  readonly students: Pick<StudentService, 'listChildrenOfParentUser'>;
  /**
   * 0.73.0, for the `administrativeUnitId` report filter (optional: without them the filter answers REPORT_SCOPE_FORBIDDEN). Typed structurally: Module 41 is a higher-numbered
   * module, so its service is passed in by the composition root, never imported here.
   */
  readonly geography?: { resolveUsableUnit(unitId: string): Promise<{ readonly countryId: string }> };
  readonly organizationCountries?: Pick<OrganizationService, 'findById'>;
  readonly regionAssignments?: Pick<RegionManagerService, 'isUnitInScope' | 'listEffectiveForUser'>;
  readonly schoolsInUnit?: { listSchoolIdsOfOrganizationInAdministrativeUnit(organizationId: string, unitId: string): Promise<string[]> };
}

/**
 * The production adapter: every answer comes from an assignment that its OWNING module stores and exposes through its public contract (Organizations 13, Schools 16, Subscriptions 33 Collector links,
 * Groups 20, Students 19). Module 37 reads no table. Region Managers: the assignment (organization + Module 41 unit) is owned by Module 16, which resolves the schools of that organization inside the unit's subtree.
 */
export class PublicReportScopeSources implements ReportScopeSources, ReportRegionSources {
  constructor(private readonly deps: PublicReportScopeSourcesDeps) {}

  organizationIdsOfAdmin(userId: string): Promise<string[]> {
    return this.deps.organizations.listAdministeredOrganizationIds(userId);
  }

  schoolIdsOfManager(userId: string): Promise<string[]> {
    return this.deps.schools.listManagedSchoolIds(userId);
  }

  schoolIdsOfCollector(userId: string): Promise<string[]> {
    return this.deps.collectors.listActiveSchoolIds(userId);
  }

  groupIdsOfTeacher(userId: string): Promise<string[]> {
    return this.deps.groups.listCurrentGroupIdsOfTeacherUser(userId);
  }

  async studentIdsOfParent(userId: string): Promise<string[]> {
    const ids: string[] = [];
    for (let page = 1; ; page += 1) {
      const result = await this.deps.students.listChildrenOfParentUser(userId, { page: { page, pageSize: PAGE_SIZE } });
      ids.push(...result.items.map((s) => s.id));
      if (result.items.length === 0 || ids.length >= result.total) break;
    }
    return ids;
  }

  async groupIdsOfTeacherInSchool(userId: string, schoolId: string): Promise<string[]> {
    const inSchool: string[] = [];
    for (const groupId of await this.deps.groups.listCurrentGroupIdsOfTeacherUser(userId)) {
      const group = await this.deps.groups.findScopeById(groupId);
      if (group && group.schoolId === schoolId) inSchool.push(groupId);
    }
    return inSchool;
  }

  schoolIdsOfRegionAssignment(userId: string, assignmentId: string): Promise<string[]> {
    return this.deps.regions.listSchoolIdsInScope(userId, assignmentId);
  }

  // ---------------------------------------------------------------------------------------------- administrative-region filter (0.73.0)

  async countryOfAdministrativeUnit(unitId: string): Promise<string | undefined> {
    if (!this.deps.geography) return undefined;
    try {
      return (await this.deps.geography.resolveUsableUnit(unitId)).countryId;
    } catch {
      return undefined; // unknown, inactive or unusable unit: the same answer (the caller turns it into REPORT_SCOPE_FORBIDDEN)
    }
  }

  async countryOfOrganization(organizationId: string): Promise<string | undefined> {
    return (await this.deps.organizationCountries?.findById(organizationId))?.countryId ?? undefined;
  }

  async isUnitInRegionAssignment(userId: string, assignmentId: string, unitId: string): Promise<boolean> {
    return this.deps.regionAssignments ? this.deps.regionAssignments.isUnitInScope(userId, assignmentId, unitId) : false;
  }

  async organizationOfRegionAssignment(userId: string, assignmentId: string): Promise<string | undefined> {
    if (!this.deps.regionAssignments) return undefined;
    return (await this.deps.regionAssignments.listEffectiveForUser(userId)).find((a) => a.id === assignmentId)?.organizationId;
  }

  async schoolIdsOfOrganizationInAdministrativeUnit(organizationId: string, unitId: string): Promise<string[]> {
    return this.deps.schoolsInUnit ? this.deps.schoolsInUnit.listSchoolIdsOfOrganizationInAdministrativeUnit(organizationId, unitId) : [];
  }
}
