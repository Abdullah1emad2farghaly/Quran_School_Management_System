import { businessDateOf, buildPageResult, pageOffset, type Clock, type PageRequest } from '../../../00-shared-kernel/public';
import { ReportPeriodService, reportError, restrictToScope, type ReportRequester } from '../../../37-reports-core/public';
import type { AttendanceReport } from '../dto/attendance-report';
import type { GroupReport } from '../dto/group-report';
import type { TeacherReport, TeacherReportRequest, TeacherSubstituteGroup, TeacherTaughtGroup } from '../dto/teacher-report';
import type { TeacherReportSources } from '../ports/teacher-report-sources';
import type { StudentReportPageMeta, StudentReportScopes } from './student-report-builder';

/** The two existing reports the TEACHER report reuses unchanged, for ONE group and ONE stint (the same authorization and scope, so a group outside the requester's scope can never be reported). */
export interface TeacherReportDelegates {
  groupReport(requester: ReportRequester, request: { period: { kind: string; startDate: string; endDate: string }; groupId: string }): Promise<GroupReport>;
  attendanceReport(requester: ReportRequester, request: { period: { kind: string; startDate: string; endDate: string }; groupId: string }): Promise<AttendanceReport>;
}

/**
 * 0.97.1 (performance only, no rule changed): the stints are independent reads of the existing reports, so up to STINTS_AT_ONCE run at the same time instead of one after the
 * other (each stint is several database round trips; on a remote database a Teacher with several stints exceeded the client's 15 s timeout). Results keep the stints' order.
 */
const STINTS_AT_ONCE = 4;
async function mapInOrder<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!);
    }
  });
  await Promise.all(lanes);
  return out;
}

export interface TeacherReportBuilderDeps {
  readonly scopes: StudentReportScopes;
  readonly periods: ReportPeriodService;
  readonly sources: TeacherReportSources;
  readonly clock: Clock;
}

/**
 * The TEACHER report (Master Specification §68), data only, limited to the REQUESTER'S AUTHORIZED SCHOOLS. The chain is the same as every report and nothing about the Teacher is read before it succeeds:
 *   1. Module 37's scope computation, `authorize(requester, 'TEACHER')`: only the Organization Manager and the School Manager (a Teacher, even for themselves, the Parent, the Collector, MAIN_ADMIN, geographic managers
 *      and Student: REPORT_NOT_ALLOWED);
 *   2. the period (Module 37);
 *   3. the authorized schools: the schools of the organizations, or the actively managed schools. EVERY later read is given ONLY these school ids, so the Teacher's work in any other school (or organization) is invisible;
 *   4. the Teacher is proven inside the scope: they are currently linked to an authorized school OR taught a group of one at some time (so a Teacher who has left that school keeps their history there). Otherwise,
 *      and for a Teacher that does not exist, the SAME 403 REPORT_SCOPE_FORBIDDEN;
 *   5. only then the Teacher's name, the authorized schools they are linked to, and each stint.
 * A stint is a continuous time the Teacher taught a group, derived only from the group's authoritative history (never from who owns it now). Every figure of a stint is the existing GROUP and ATTENDANCE reports
 * for exactly the stint's dates (clipped to the period); a stint is one entry (a Teacher who left a group and came back has two). Only the requested page of entries is computed; `page` undefined: all (files).
 */
export async function buildTeacherReport(
  deps: TeacherReportBuilderDeps,
  delegates: TeacherReportDelegates,
  requester: ReportRequester,
  request: TeacherReportRequest,
  page?: PageRequest,
): Promise<{ report: TeacherReport; meta: StudentReportPageMeta }> {
  const { sources } = deps;
  const forbidden = () => reportError('REPORT_SCOPE_FORBIDDEN');
  const scope = await deps.scopes.authorize(requester, 'TEACHER');
  const period = deps.periods.resolvePeriod(request.period);
  if (scope.kind !== 'ORGANIZATIONS' && scope.kind !== 'SCHOOLS') throw reportError('REPORT_NOT_ALLOWED');
  const targets = restrictToScope(scope, {});
  const authorizedSchools = [...new Set(scope.kind === 'ORGANIZATIONS' ? await sources.schoolIdsOfOrganizations(targets.allowedIds) : scope.schoolIds)];
  // 0.73.0: a region filter can narrow the scope to no school; no Teacher can then be inside it (and nothing is read with an empty school list).
  if (authorizedSchools.length === 0) throw forbidden();
  const teacherId = request.teacherId;

  const linkedHere = (await sources.activeSchoolIdsOfTeacher(teacherId)).filter((id) => authorizedSchools.includes(id));
  if (linkedHere.length === 0 && (await sources.taughtGroups({ teacherId, schoolIds: authorizedSchools })).length === 0) throw forbidden();
  const name = await sources.teacherName(teacherId);
  if (name === undefined) throw forbidden();

  const range = { ...(period.start !== null ? { from: period.start } : {}), ...(period.endExclusive !== null ? { toExclusive: period.endExclusive } : {}) };
  const stints = await sources.taughtGroups({ teacherId, schoolIds: authorizedSchools, ...range });
  // 0.82.0: the sessions covered as a substitute, in the authorized schools only (the same school list as everything else).
  const substituteRows = sources.substituteSessions ? await sources.substituteSessions({ teacherId, schoolIds: authorizedSchools, ...range }) : [];
  const schoolNames = await sources.schoolNames([...linkedHere, ...stints.map((s) => s.schoolId), ...substituteRows.map((r) => r.schoolId)]);
  const substituteGroupNames = substituteRows.length > 0 && sources.groupNames ? await sources.groupNames([...new Set(substituteRows.map((r) => r.groupId))]) : new Map<string, string>();
  const entries = [...stints].sort(
    (a, b) => (schoolNames.get(a.schoolId) ?? '').localeCompare(schoolNames.get(b.schoolId) ?? '') || a.schoolId.localeCompare(b.schoolId) || a.groupName.localeCompare(b.groupName) || a.groupId.localeCompare(b.groupId) || a.from.getTime() - b.from.getTime(),
  );

  const today = businessDateOf(deps.clock.now());
  const paging: PageRequest = page ?? { page: 1, pageSize: Math.max(entries.length, 1) };
  const pageResult = buildPageResult(entries.slice(pageOffset(paging), pageOffset(paging) + paging.pageSize), entries.length, paging);

  /** The stint's own dates (clipped to the period) as a CUSTOM period, and the request every reused report gets for it. */
  const stintRequestOf = (stint: (typeof entries)[number]) => {
    const taughtFrom = businessDateOf(stint.from);
    const taughtTo = stint.to === null ? today : businessDateOf(new Date(stint.to.getTime() - 1)); // `to` is exclusive: the last instant of the stint decides the last day
    const stintPeriod = { kind: 'CUSTOM', startDate: taughtFrom, endDate: taughtTo < taughtFrom ? taughtFrom : taughtTo };
    return { period: stintPeriod, groupId: stint.groupId };
  };
  const ownAttendanceOf = async (stint: (typeof entries)[number]) => {
    const base = stintRequestOf(stint);
    const attendance = await delegates.attendanceReport(requester, base);
    const own = attendance.rows.filter((row) => row.subjectType === 'TEACHER' && row.subjectId === teacherId);
    return { present: own.reduce((n, r) => n + r.present, 0), absent: own.reduce((n, r) => n + r.absent, 0), total: own.reduce((n, r) => n + r.total, 0) };
  };

  // 0.82.0: the own-session summary covers EVERY stint of the period (not just the page); the page's stints reuse the same figures.
  const ownByStint = new Map<(typeof entries)[number], { present: number; absent: number; total: number }>();
  const ownFigures = await mapInOrder(entries, STINTS_AT_ONCE, ownAttendanceOf);
  entries.forEach((stint, i) => ownByStint.set(stint, ownFigures[i]!));
  const ownSessions = [...ownByStint.values()].reduce((sum, c) => ({ present: sum.present + c.present, absent: sum.absent + c.absent, total: sum.total + c.total }), { present: 0, absent: 0, total: 0 });
  const substituteGroups: TeacherSubstituteGroup[] = substituteRows
    .map((r) => ({ schoolId: r.schoolId, schoolName: schoolNames.get(r.schoolId) ?? null, groupId: r.groupId, groupName: substituteGroupNames.get(r.groupId) ?? null, sessions: r.sessions }))
    .sort((a, b) => (a.schoolName ?? '').localeCompare(b.schoolName ?? '') || a.schoolId.localeCompare(b.schoolId) || (a.groupName ?? '').localeCompare(b.groupName ?? '') || a.groupId.localeCompare(b.groupId));

  const groups: TeacherTaughtGroup[] = await mapInOrder(pageResult.items, STINTS_AT_ONCE, async (stint): Promise<TeacherTaughtGroup> => {
    const base = stintRequestOf(stint);
    const stintPeriod = base.period;
    const taughtFrom = stintPeriod.startDate;
    const group = await delegates.groupReport(requester, base);
    const teacherAttendance = ownByStint.get(stint) ?? (await ownAttendanceOf(stint));
    return {
      groupId: stint.groupId,
      groupName: stint.groupName,
      schoolId: stint.schoolId,
      schoolName: schoolNames.get(stint.schoolId) ?? null,
      learningMode: stint.learningMode,
      taughtFrom,
      taughtTo: stintPeriod.endDate,
      stillTeaching: stint.stillTeaching,
      teacherAttendance,
      students: group.totals.students,
      attendance: group.totals.attendance,
      memorization: group.totals.memorization,
      revision: group.totals.revision,
      evaluations: group.totals.evaluations,
      exams: group.totals.exams,
    };
  });

  const report: TeacherReport = {
    type: 'TEACHER',
    period: { kind: period.kind, startDate: period.startDate, endDate: period.endDate },
    generatedAt: deps.clock.now().toISOString(),
    teacher: { id: teacherId, name, schools: [...new Set(linkedHere)].map((id) => ({ id, name: schoolNames.get(id) ?? null })).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id)) },
    summary: { ownSessions, substituteSessions: { total: substituteGroups.reduce((n, g) => n + g.sessions, 0), groups: substituteGroups } },
    groups,
  };
  return { report, meta: { page: pageResult.page, pageSize: pageResult.pageSize, total: pageResult.total, totalPages: pageResult.totalPages } };
}
