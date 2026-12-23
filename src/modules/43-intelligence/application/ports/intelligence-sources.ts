import type { AttendanceInput, EvaluationFactInput } from '../../domain/services/aggregation';
import type { PeriodRef } from '../../domain/contracts/intelligence-result';

/** The verified session of a caller (the same shape as Module 37's ReportRequester). */
export interface IntelligenceRequester {
  readonly userId: string;
  readonly activeRole: string;
  readonly activeEntityId?: string | null;
}

export interface ReportFilter {
  readonly period: { readonly kind: string; readonly startDate?: string | undefined; readonly endDate?: string | undefined };
  readonly schoolId?: string | undefined;
  readonly groupId?: string | undefined;
  readonly studentId?: string | undefined;
}

/**
 * The FACTS, read through Module 38's public ReportService: authorized by Module 37's reporting scope on EVERY call (an id outside the scope is 403 REPORT_SCOPE_FORBIDDEN), with
 * the student join-date windows (§67) and the group of each record at the time (§65). Module 43 never reads another module's tables and never computes its own scope for data.
 */
export interface IntelligenceReports {
  evaluationFacts(requester: IntelligenceRequester, filter: ReportFilter): Promise<{ period: PeriodRef; rows: readonly EvaluationFactInput[] }>;
  attendance(requester: IntelligenceRequester, filter: ReportFilter): Promise<{ period: PeriodRef; rows: readonly AttendanceInput[] }>;
}

/** The caller's verified scope (Module 37), reduced to what Module 43 needs. */
export type IntelligenceScope =
  | { readonly level: 'ORGANIZATION'; readonly organizationId: string }
  | { readonly level: 'SCHOOL'; readonly organizationId: string; readonly schoolId: string }
  | { readonly level: 'GROUPS'; readonly organizationId: string | null; readonly schoolId: string | null; readonly groupIds: readonly string[] };

export interface IntelligenceScopes {
  /** Throws 403 REPORT_NOT_ALLOWED when the session has no reporting scope (no or foreign active entity). */
  scopeOf(requester: IntelligenceRequester): Promise<IntelligenceScope>;
}

/** Current-state counts and lookups, each through the owning module's public contract. */
export interface IntelligenceDirectory {
  organizationOfSchool(schoolId: string): Promise<string | undefined>;
  schoolOfGroup(groupId: string): Promise<string | undefined>;
  activeSchoolIdsOfOrganization(organizationId: string): Promise<string[]>;
  schoolNames(schoolIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  countActiveStudents(organizationId: string, schoolIds: readonly string[]): Promise<number>;
  countActiveGroups(organizationId: string, schoolIds: readonly string[]): Promise<number>;
  /** Distinct Teachers of the organization (a Teacher of two schools counts once). */
  countTeachersOfOrganization(organizationId: string, requester: IntelligenceRequester): Promise<number>;
  countTeachersOfSchool(schoolId: string): Promise<number>;
  currentStudentIdsOfGroup(groupId: string): Promise<string[]>;
  /** The schools a Teacher (Teacher record id) has an ACTIVE link to. */
  activeSchoolIdsOfTeacher(teacherId: string): Promise<string[]>;
}
