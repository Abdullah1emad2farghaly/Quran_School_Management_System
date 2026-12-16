import { buildPageResult, pageOffset, type Clock, type PageRequest } from '../../../00-shared-kernel/public';
import { ReportPeriodService, authorizeRequestedIds, reportError, restrictToScope, type ReportRequester, type ReportScope, type ReportType } from '../../../37-reports-core/public';
import type { SessionEvaluationCell, StudentSessionRow, StudentSessionsReport, StudentSessionsReportRequest } from '../dto/student-sessions-report';
import type { ReportEvaluationFact, ReportRecordFact, ReportSessionFact, StudentSessionsReportSources } from '../ports/student-sessions-report-sources';
import type { StudentReportPageMeta } from './student-report-builder';

export interface StudentSessionsReportBuilderDeps {
  readonly scopes: { authorize(requester: ReportRequester, type: ReportType): Promise<ReportScope> };
  readonly periods: ReportPeriodService;
  readonly sources: StudentSessionsReportSources;
  readonly clock: Clock;
}

/** Sessions that took place (or are taking place). A SCHEDULED session has not started; a CANCELLED one did not happen. */
const HELD = new Set(['COMPLETED', 'IN_PROGRESS']);
const maxDate = (a: string, b: string): string => (a > b ? a : b);

/**
 * The per-session STUDENT report (0.91.0, owner decisions of 2026-12-16): ONE student, one row per session with the memorization, the revision, the evaluation, the attendance,
 * the group and the acting Teacher of that session. It is a view of the STUDENT report, so it is authorized EXACTLY like it (Module 37 type STUDENT, the same availability
 * matrix and scope proof), and NOTHING is read before that succeeds:
 *   1. `authorize(requester, 'STUDENT')` (REPORT_NOT_ALLOWED);
 *   2. the period (Module 37);
 *   3. the student is proven inside the scope (REPORT_SCOPE_FORBIDDEN, never revealing whether the id exists);
 *   4. only then data is read, through the owning modules' public contracts.
 * Which sessions: the COMPLETED / IN_PROGRESS sessions of every group the student belonged to while the session ran, plus any such session in which the student has attendance,
 * a record or an evaluation, inside the student window MAX(join date, period start) .. period end (§67). A session with nothing recorded is still listed (owner decision).
 * Teacher: only the groups they currently teach, and an evaluation only when they recorded it (Module 29 decision 2, as in the EVALUATION report).
 * Data only: no score, sum, average, rate or ranking is created.
 */
export async function buildStudentSessionsReport(
  deps: StudentSessionsReportBuilderDeps,
  requester: ReportRequester,
  request: StudentSessionsReportRequest,
  page?: PageRequest,
): Promise<{ report: StudentSessionsReport; meta: StudentReportPageMeta }> {
  const { sources } = deps;
  const forbidden = () => reportError('REPORT_SCOPE_FORBIDDEN');
  const scope = await deps.scopes.authorize(requester, 'STUDENT');
  const period = deps.periods.resolvePeriod(request.period);
  const studentId = request.studentId;
  const targets = restrictToScope(scope, { studentIds: [studentId] });

  let teacherGroupIds: readonly string[] | undefined;
  if (scope.kind === 'ORGANIZATIONS' || scope.kind === 'SCHOOLS') {
    const scopeSchools = scope.kind === 'ORGANIZATIONS' ? await sources.schoolIdsOfOrganizations(targets.allowedIds) : scope.schoolIds;
    const school = await sources.schoolIdOfStudent(studentId);
    if (school === undefined || !scopeSchools.includes(school)) throw forbidden();
  } else if (scope.kind === 'GROUPS') {
    if (!(await sources.isStudentInGroupOfTeacherUser(studentId, requester.userId))) throw forbidden();
    teacherGroupIds = [...targets.allowedIds];
  } else if (scope.kind === 'STUDENTS') {
    authorizeRequestedIds([studentId], scope.studentIds);
  } else {
    throw reportError('REPORT_NOT_ALLOWED');
  }

  const facts = await sources.studentFacts(studentId);
  const schoolId = await sources.schoolIdOfStudent(studentId);
  if (!facts || schoolId === undefined) throw forbidden();
  const window = deps.periods.studentWindow(period, facts.joinDate);
  const effectiveStart = period.startDate !== null ? maxDate(period.startDate, facts.joinDate) : facts.joinDate;
  const schoolNames = await sources.schoolNames([schoolId]);
  const head = {
    type: 'STUDENT_SESSIONS' as const,
    period: { kind: period.kind, startDate: period.startDate, endDate: period.endDate },
    generatedAt: deps.clock.now().toISOString(),
    student: { id: studentId, name: facts.fullName, schoolId, schoolName: schoolNames.get(schoolId) ?? null, joinDate: facts.joinDate },
  };
  const paging = (total: number): PageRequest => page ?? { page: 1, pageSize: Math.max(total, 1) };
  if (window.isEmpty) {
    const empty = buildPageResult<StudentSessionRow>([], 0, paging(0));
    return { report: { ...head, effectiveStartDate: null, rows: [] }, meta: { page: empty.page, pageSize: empty.pageSize, total: 0, totalPages: empty.totalPages } };
  }

  const inWindow = (s: ReportSessionFact) =>
    s.scheduledStart.getTime() >= window.start.getTime() && (window.endExclusive === null || s.scheduledStart.getTime() < window.endExclusive.getTime());
  const teacherMay = (groupId: string) => teacherGroupIds === undefined || teacherGroupIds.includes(groupId);

  // 1. The sessions of the groups the student belonged to while each session ran.
  const sessions = new Map<string, ReportSessionFact>();
  for (const a of await sources.assignmentHistoryOfStudent(studentId)) {
    if (!teacherMay(a.groupId)) continue;
    const from = a.assignedAt.getTime() > window.start.getTime() ? a.assignedAt : window.start;
    const until = a.unassignedAt === null ? window.endExclusive : window.endExclusive === null || a.unassignedAt.getTime() < window.endExclusive.getTime() ? a.unassignedAt : window.endExclusive;
    if (until !== null && until.getTime() <= from.getTime()) continue;
    for (const s of await sources.heldSessionsOfGroup(a.groupId, from, until)) {
      if (HELD.has(s.status) && inWindow(s)) sessions.set(s.id, s);
    }
  }

  // 2. The student's own data (every module's records of this student), and any held session it points to that step 1 did not list.
  const [attendance, memorization, revision, evaluations] = await Promise.all([
    sources.attendanceOfStudent(studentId),
    sources.memorizationRecordsOfStudent(studentId),
    sources.revisionRecordsOfStudent(studentId),
    sources.evaluationsOfStudent(studentId),
  ]);
  const referenced = new Set<string>([...attendance.keys(), ...memorization.map((r) => r.sessionId), ...revision.map((r) => r.sessionId), ...evaluations.map((e) => e.sessionId)]);
  const missing = [...referenced].filter((id) => !sessions.has(id));
  if (missing.length > 0) {
    for (const s of await sources.sessionsByIds(missing)) {
      if (HELD.has(s.status) && inWindow(s) && teacherMay(s.groupId)) sessions.set(s.id, s);
    }
  }

  const ordered = [...sessions.values()].sort((x, y) => x.scheduledStart.getTime() - y.scheduledStart.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const pageRequest = paging(ordered.length);
  const pageResult = buildPageResult(ordered.slice(pageOffset(pageRequest), pageOffset(pageRequest) + pageRequest.pageSize), ordered.length, pageRequest);
  const shown = pageResult.items;

  // 3. Only for the rows returned: what was assigned, the names.
  const shownIds = shown.map((s) => s.id);
  const [assignedMemorization, assignedRevision, teacherNames, groupNames] = await Promise.all([
    shownIds.length > 0 ? sources.scheduledMemorization(studentId, shownIds) : Promise.resolve(new Map()),
    shownIds.length > 0 ? sources.scheduledRevision(studentId, shownIds) : Promise.resolve(new Map()),
    sources.teacherNames([...new Set(shown.map((s) => s.teacherId))]),
    sources.groupNames([...new Set(shown.map((s) => s.groupId))]),
  ]);

  const bySession = <T extends { sessionId: string }>(items: readonly T[]) => {
    const map = new Map<string, T[]>();
    for (const item of items) map.set(item.sessionId, [...(map.get(item.sessionId) ?? []), item]);
    return map;
  };
  const memorizationOf = bySession(memorization);
  const revisionOf = bySession(revision);
  const evaluationOf = new Map<string, ReportEvaluationFact>(evaluations.map((e) => [e.sessionId, e]));
  const recited = (records: readonly ReportRecordFact[] | undefined) =>
    (records ?? []).map((r) => ({ recordId: r.recordId, assignmentId: r.assignmentId, range: r.range, matchesAssignment: r.matchesAssignment }));
  const evaluationCell = (e: ReportEvaluationFact | undefined): SessionEvaluationCell | null => {
    if (!e) return null;
    if (teacherGroupIds !== undefined && e.recordedBy !== requester.userId) return null; // Module 29 decision 2
    const score = (category: string) => e.scores.find((s) => s.category === category)?.score ?? null;
    return { scores: { MEMORIZATION: score('MEMORIZATION'), REVISION: score('REVISION'), PERFORMANCE: score('PERFORMANCE'), TAJWEED: score('TAJWEED') }, note: e.note };
  };

  const rows: StudentSessionRow[] = shown.map((s) => ({
    sessionId: s.id,
    date: s.occurrenceDate,
    scheduledStart: s.scheduledStart.toISOString(),
    scheduledEnd: s.scheduledEnd.toISOString(),
    sessionStatus: s.status,
    groupId: s.groupId,
    groupName: groupNames.get(s.groupId) ?? null,
    teacherId: s.teacherId,
    teacherName: teacherNames.get(s.teacherId) ?? null,
    attendance: attendance.get(s.id) ?? null,
    memorization: { assigned: [...(assignedMemorization.get(s.id) ?? [])], recited: recited(memorizationOf.get(s.id)) },
    revision: { assigned: [...(assignedRevision.get(s.id) ?? [])], recited: recited(revisionOf.get(s.id)) },
    evaluation: evaluationCell(evaluationOf.get(s.id)),
  }));

  return {
    report: { ...head, effectiveStartDate: effectiveStart, rows },
    meta: { page: pageResult.page, pageSize: pageResult.pageSize, total: pageResult.total, totalPages: pageResult.totalPages },
  };
}
