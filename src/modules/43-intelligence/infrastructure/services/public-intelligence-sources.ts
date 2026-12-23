import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';
import { reportError, type ReportScope } from '../../../37-reports-core/public';
import type { AttendanceReport, AttendanceReportRequest, EvaluationFacts, EvaluationReportRequest } from '../../../38-report-modules/public';
import type {
  IntelligenceDirectory,
  IntelligenceReports,
  IntelligenceRequester,
  IntelligenceScope,
  IntelligenceScopes,
  ReportFilter,
} from '../../application/ports/intelligence-sources';
import type { PeriodRef } from '../../domain/contracts/intelligence-result';
import type { AttendanceInput, EvaluationFactInput } from '../../domain/services/aggregation';

/** The parts of Module 38's public ReportService that Module 43 reads. */
export interface ReportServiceReads {
  evaluationFacts(requester: IntelligenceRequester, request: EvaluationReportRequest): Promise<EvaluationFacts>;
  attendanceReport(requester: IntelligenceRequester, request: AttendanceReportRequest): Promise<AttendanceReport>;
}

const requestOf = (f: ReportFilter): EvaluationReportRequest => ({
  period: f.period,
  ...(f.schoolId !== undefined ? { schoolId: f.schoolId } : {}),
  ...(f.groupId !== undefined ? { groupId: f.groupId } : {}),
  ...(f.studentId !== undefined ? { studentId: f.studentId } : {}),
});

/** Module 38 (authorized by Module 37 on every call) as Module 43's fact source. */
export class PublicIntelligenceReports implements IntelligenceReports {
  constructor(private readonly reports: ReportServiceReads) {}

  async evaluationFacts(requester: IntelligenceRequester, filter: ReportFilter): Promise<{ period: PeriodRef; rows: readonly EvaluationFactInput[] }> {
    const facts = await this.reports.evaluationFacts(requester, requestOf(filter));
    return { period: facts.period, rows: facts.rows };
  }

  async attendance(requester: IntelligenceRequester, filter: ReportFilter): Promise<{ period: PeriodRef; rows: readonly AttendanceInput[] }> {
    const report = await this.reports.attendanceReport(requester, requestOf(filter));
    return { period: report.period, rows: report.rows };
  }
}

export interface PublicIntelligenceDirectoryDeps {
  readonly schools: {
    findById(id: string): Promise<{ id: string; name: string; organizationId: string } | undefined>;
    listActiveSchoolIdsOfOrganization(organizationId: string): Promise<string[]>;
  };
  readonly groups: {
    findScopeById(groupId: string): Promise<{ schoolId: string } | undefined>;
    countActiveGroupsOfSchools(organizationId: string, schoolIds: readonly string[]): Promise<number>;
    listCurrentStudentIdsOfGroup(groupId: string): Promise<string[]>;
  };
  readonly students: { countActiveStudentsOfSchools(organizationId: string, schoolIds: readonly string[]): Promise<number> };
  readonly teachers: {
    countTeachersOfSchool(schoolId: string): Promise<number>;
    listActiveSchoolIds(teacherId: string): Promise<string[]>;
    listTeachersOfOrganization(input: {
      organizationId: string;
      actor: { role: string | null; activeEntityId?: string | null } | undefined;
      page: PageRequest;
    }): Promise<PageResult<unknown>>;
  };
}

/** Current-state counts and lookups through the public contracts of Modules 16, 18, 19 and 20 (one scoped read each; no table of theirs is read here). */
export class PublicIntelligenceDirectory implements IntelligenceDirectory {
  constructor(private readonly deps: PublicIntelligenceDirectoryDeps) {}

  async organizationOfSchool(schoolId: string): Promise<string | undefined> {
    return (await this.deps.schools.findById(schoolId))?.organizationId;
  }

  async schoolOfGroup(groupId: string): Promise<string | undefined> {
    return (await this.deps.groups.findScopeById(groupId))?.schoolId;
  }

  activeSchoolIdsOfOrganization(organizationId: string): Promise<string[]> {
    return this.deps.schools.listActiveSchoolIdsOfOrganization(organizationId);
  }

  async schoolNames(schoolIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (const id of new Set(schoolIds)) {
      const school = await this.deps.schools.findById(id);
      if (school) names.set(id, school.name);
    }
    return names;
  }

  countActiveStudents(organizationId: string, schoolIds: readonly string[]): Promise<number> {
    return schoolIds.length === 0 ? Promise.resolve(0) : this.deps.students.countActiveStudentsOfSchools(organizationId, schoolIds);
  }

  countActiveGroups(organizationId: string, schoolIds: readonly string[]): Promise<number> {
    return schoolIds.length === 0 ? Promise.resolve(0) : this.deps.groups.countActiveGroupsOfSchools(organizationId, schoolIds);
  }

  async countTeachersOfOrganization(organizationId: string, requester: IntelligenceRequester): Promise<number> {
    // Module 18 checks again that the caller is the Organization Manager acting in exactly this organization.
    const page = await this.deps.teachers.listTeachersOfOrganization({ organizationId, actor: { role: requester.activeRole, activeEntityId: requester.activeEntityId ?? null }, page: { page: 1, pageSize: 1 } });
    return page.total;
  }

  countTeachersOfSchool(schoolId: string): Promise<number> {
    return this.deps.teachers.countTeachersOfSchool(schoolId);
  }

  currentStudentIdsOfGroup(groupId: string): Promise<string[]> {
    return this.deps.groups.listCurrentStudentIdsOfGroup(groupId);
  }

  activeSchoolIdsOfTeacher(teacherId: string): Promise<string[]> {
    return this.deps.teachers.listActiveSchoolIds(teacherId);
  }
}

/** Module 37's reporting scope (resolved from the verified session on every call), reduced to what Module 43 needs. */
export class PublicIntelligenceScopes implements IntelligenceScopes {
  constructor(
    private readonly resolver: { authorize(requester: IntelligenceRequester, type: 'EVALUATION'): Promise<ReportScope> },
    private readonly directory: Pick<IntelligenceDirectory, 'organizationOfSchool'>,
  ) {}

  async scopeOf(requester: IntelligenceRequester): Promise<IntelligenceScope> {
    // The EVALUATION report is available to every Intelligence role (Module 37 matrix); the scope it gives is the role's whole reporting scope.
    const scope = await this.resolver.authorize({ userId: requester.userId, activeRole: requester.activeRole, activeEntityId: requester.activeEntityId ?? null }, 'EVALUATION');
    if (scope.kind === 'ORGANIZATIONS' && scope.organizationIds.length === 1) return { level: 'ORGANIZATION', organizationId: scope.organizationIds[0]! };
    if (scope.kind === 'SCHOOLS' && scope.schoolIds.length === 1 && requester.activeRole === 'SCHOOL_MANAGER') {
      const organizationId = await this.directory.organizationOfSchool(scope.schoolIds[0]!);
      if (organizationId !== undefined) return { level: 'SCHOOL', organizationId, schoolId: scope.schoolIds[0]! };
    }
    if (scope.kind === 'GROUPS' && requester.activeRole === 'TEACHER') {
      // A Teacher's active entity is the school they work in (Module 37 limits the groups to it).
      const schoolId = typeof requester.activeEntityId === 'string' ? requester.activeEntityId : null;
      const organizationId = schoolId !== null ? ((await this.directory.organizationOfSchool(schoolId)) ?? null) : null;
      return { level: 'GROUPS', organizationId, schoolId, groupIds: scope.groupIds };
    }
    throw reportError('REPORT_NOT_ALLOWED');
  }
}
