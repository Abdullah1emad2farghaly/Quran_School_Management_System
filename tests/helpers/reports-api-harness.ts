import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { registerAllErrorMessages } from '../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../src/app/middleware/request-context.middleware';
import { createAuthRouter } from '../../src/modules/10-sessions-jwt/public';
import { PublicReportScopeSources, ReportPeriodService, ReportScopeResolver, type ReportScopeSources } from '../../src/modules/37-reports-core/public';
import { InMemoryMemorizationRepository } from '../../src/modules/27-memorization/public';
import { InMemoryRevisionRepository } from '../../src/modules/28-revision/public';
import { InMemoryEvaluationRepository, type EvaluationCategory } from '../../src/modules/29-evaluations/public';
import { ExamService, InMemoryExamRepository } from '../../src/modules/30-exams/public';
import { InMemoryAttendanceRepository, type ActorRole, type AttendanceStatus, type SubjectType } from '../../src/modules/26-attendance/public';
import { PublicAttendanceReportSources, PublicMemorizationReportSources, PublicEvaluationReportSources, PublicPaymentReportSources, PublicGroupReportSources, PublicParentReportSources, PublicRevisionReportSources, PublicStudentReportSources, PublicTeacherReportSources, ReportService, createReportRouter } from '../../src/modules/38-report-modules/public';
import type { StudentSessionsReportSources } from '../../src/modules/38-report-modules/public';
import { InMemoryOutboxStore, OutboxService } from '../../src/modules/06-domain-events-outbox/public';
import {
  AlertSettingsService, AnalyticsService, ConversationService, InMemoryAlertSettingsRepository, InMemoryConversationRepository, InsightService, PublicIntelligenceDirectory, PublicIntelligenceReports, PublicIntelligenceScopes, createIntelligenceRouter,
} from '../../src/modules/43-intelligence/public';
import { ScriptedRuntime } from './intelligence-fakes';
import { createEntitySessions } from './entity-sessions';
import { createPaymentsHarness } from './payments-harness';

export const REPORTS = '/api/v1/reports';
export const AUTH = '/api/v1/auth';
/** 0.96.0: Module 43 (QSMS Intelligence) is mounted on the same app, over the same real ReportService and scope resolver. */
export const INTELLIGENCE = '/api/v1/intelligence';

/**
 * The real Reports and Auth routers over the in-memory Payments harness (real sessions, real Module 37 scope resolver, real Modules 16/33/34 services behind the public contracts).
 * Since 0.71.1 the sessions carry an ACTIVE ENTITY as in production (`createEntitySessions`): a manager or Teacher with ONE organization / school has it selected at login; with several,
 * `switchEntity` selects one (the report scope never falls back to every organization, school or group of the account).
 * Organization administrators, school managers, collectors and PARENTS are the real ones (a Parent's scope is their real children); the harness has no teachers or area managers, so those scope sources answer nothing
 * (those roles are covered with fake sources in tests/unit/report-modules/report-service.test.ts).
 */
export async function createReportsApi() {
  registerAllErrorMessages();
  const t = await createPaymentsHarness();
  const attendanceRepo = new InMemoryAttendanceRepository();
  const memorizationRepo = new InMemoryMemorizationRepository();
  const revisionRepo = new InMemoryRevisionRepository();
  const evaluationRepo = new InMemoryEvaluationRepository();
  const examRepo = new InMemoryExamRepository();
  const examService = new ExamService({ exams: examRepo } as never); // only the read-only report method is used here
  const sources: ReportScopeSources = {
    organizationIdsOfAdmin: (userId) => t.organizations.listAdministeredOrganizationIds(userId),
    schoolIdsOfManager: (userId) => t.service.listManagedSchoolIds(userId),
    schoolIdsOfCollector: (userId) => t.collectors.listActiveSchoolIds(userId),
    groupIdsOfTeacher: (userId) => t.groups.listCurrentGroupIdsOfTeacherUser(userId),
    studentIdsOfParent: async (userId) => (await t.students.listChildrenOfParentUser(userId, { page: { page: 1, pageSize: 100 } })).items.map((child) => child.id),
    // The groups the Teacher currently teaches INSIDE the selected school (as `PublicReportScopeSources` does in production).
    groupIdsOfTeacherInSchool: async (userId, schoolId) => {
      const inSchool: string[] = [];
      for (const groupId of await t.groups.listCurrentGroupIdsOfTeacherUser(userId)) if ((await t.groups.findScopeById(groupId))?.schoolId === schoolId) inSchool.push(groupId);
      return inSchool;
    },
    // 0.73.0: the Region Manager's ACTIVE assignment, as in production (Module 16 resolves the organization's schools inside the unit's subtree).
    schoolIdsOfRegionAssignment: (userId, assignmentId) => t.regions.listSchoolIdsInScope(userId, assignmentId),
  };
  /**
   * 0.91.0: the per-session STUDENT report over the same in-memory stores. The harness has no class sessions, so each session is derived from the data stored for it (a COMPLETED
   * session in the record's group at the record's session start); nothing is scheduled (no assignment). The scope checks are the production adapter's (real Modules 16, 18, 19, 20).
   */
  const scopeOfStudent = new PublicStudentReportSources({ schools: t.service, students: t.students, teachers: t.teachers, groups: t.groups, exams: examService, subscriptions: t.subscriptions });
  type DerivedSession = { id: string; groupId: string; occurrenceDate: string; scheduledStart: Date; scheduledEnd: Date; status: string; teacherId: string };
  const derivedSessions = (): Map<string, DerivedSession> => {
    const found = new Map<string, DerivedSession>();
    const add = (sessionId: string, groupId: string, at: Date) =>
      found.set(sessionId, { id: sessionId, groupId, occurrenceDate: at.toISOString().slice(0, 10), scheduledStart: at, scheduledEnd: new Date(at.getTime() + 3_600_000), status: 'COMPLETED', teacherId: '00000000-0000-0000-0000-0000000000aa' });
    for (const r of attendanceRepo.rows.values()) add(r.sessionId, r.groupId, r.scheduledStart);
    for (const r of memorizationRepo.records.values()) add(r.sessionId, r.groupId, r.sessionScheduledStart);
    for (const r of revisionRepo.records.values()) add(r.sessionId, r.groupId, r.sessionScheduledStart);
    for (const r of evaluationRepo.rows.values()) add(r.sessionId, r.groupId, r.scheduledStart);
    return found;
  };
  const rangeOf = (range: { request: { unit: string }; first: { surah: number; ayah: number }; last: { surah: number; ayah: number }; segments: ReadonlyArray<{ surah: number; firstAyah: number; lastAyah: number }>; ayahCount: number }) => ({
    unit: range.request.unit, first: range.first, last: range.last, segments: range.segments, ayahCount: range.ayahCount,
  });
  const studentSessions: StudentSessionsReportSources = {
    schoolIdsOfOrganizations: (ids) => scopeOfStudent.schoolIdsOfOrganizations(ids),
    schoolIdOfStudent: (id) => scopeOfStudent.schoolIdOfStudent(id),
    isStudentInGroupOfTeacherUser: (studentId, userId) => scopeOfStudent.isStudentInGroupOfTeacherUser(studentId, userId),
    studentFacts: (id) => scopeOfStudent.studentFacts(id),
    assignmentHistoryOfStudent: (id) => scopeOfStudent.assignmentHistoryOfStudent(id),
    heldSessionsOfGroup: async () => [],
    sessionsByIds: async (ids) => {
      const all = derivedSessions();
      return ids.flatMap((id) => (all.has(id) ? [all.get(id)!] : []));
    },
    attendanceOfStudent: async (studentId) => new Map([...attendanceRepo.rows.values()].filter((r) => r.subjectType === 'STUDENT' && r.subjectId === studentId).map((r) => [r.sessionId, r.status] as const)),
    memorizationRecordsOfStudent: async (studentId) =>
      [...memorizationRepo.records.values()].filter((r) => r.studentId === studentId).map((r) => ({ recordId: r.id, sessionId: r.sessionId, assignmentId: r.assignmentId, range: rangeOf(r.range), matchesAssignment: r.matchesAssignment })),
    revisionRecordsOfStudent: async (studentId) =>
      [...revisionRepo.records.values()].filter((r) => r.studentId === studentId).map((r) => ({ recordId: r.id, sessionId: r.sessionId, assignmentId: r.assignmentId, range: rangeOf(r.range), matchesAssignment: r.matchesAssignment })),
    evaluationsOfStudent: async (studentId) =>
      [...evaluationRepo.rows.values()].filter((r) => r.studentId === studentId).map((r) => ({ sessionId: r.sessionId, scores: r.scores.map((x) => ({ category: x.category, score: x.score })), note: r.note, recordedBy: r.recordedBy })),
    scheduledMemorization: async () => new Map(),
    scheduledRevision: async () => new Map(),
    teacherNames: async (ids) => new Map(ids.map((id) => [id, 'معلم الحلقة'] as const)),
    surahNames: async () => new Map([[1, 'الفاتحة']]),
    groupNames: (ids) => t.groups.listNamesByIds(ids),
    schoolNames: (ids) => scopeOfStudent.schoolNames(ids),
  };
  // 0.73.0: the `administrativeUnitId` filter uses the PRODUCTION adapter over the harness's real Modules 13, 16 and 41 services.
  const scopeResolver = new ReportScopeResolver(
    sources,
    new PublicReportScopeSources({
      geography: t.administrativeUnits,
      organizationCountries: t.organizations,
      regionAssignments: t.regions,
      schoolsInUnit: t.service,
    } as unknown as ConstructorParameters<typeof PublicReportScopeSources>[0]),
  );
  const reports = new ReportService({
    scopes: scopeResolver,
    periods: new ReportPeriodService({ clock: t.clock }),
    payments: new PublicPaymentReportSources({ schools: t.service, subscriptions: t.subscriptions, payments: t.payments }),
    attendance: new PublicAttendanceReportSources({
      schools: t.service,
      students: t.students,
      teachers: t.teachers,
      groups: t.groups,
      attendance: { summarizeForReport: (query) => attendanceRepo.summarizeForReport(query) },
    }),
    memorization: new PublicMemorizationReportSources({
      schools: t.service,
      students: t.students,
      teachers: t.teachers,
      groups: t.groups,
      memorization: { summarizeForReport: (query) => memorizationRepo.summarizeForReport(query) },
    }),
    revision: new PublicRevisionReportSources({
      schools: t.service,
      students: t.students,
      teachers: t.teachers,
      groups: t.groups,
      revision: { summarizeForReport: (query) => revisionRepo.summarizeForReport(query) },
    }),
    evaluation: new PublicEvaluationReportSources({
      schools: t.service,
      students: t.students,
      teachers: t.teachers,
      groups: t.groups,
      evaluation: { summarizeForReport: (query) => evaluationRepo.summarizeForReport(query) },
    }),
    teacher: new PublicTeacherReportSources({ schools: t.service, teachers: t.teachers, groups: t.groups }),
    group: new PublicGroupReportSources({ schools: t.service, students: t.students, groups: t.groups, exams: examService }),
    parent: new PublicParentReportSources({ schools: t.service, parents: t.parents, students: t.students }),
    student: new PublicStudentReportSources({ schools: t.service, students: t.students, teachers: t.teachers, groups: t.groups, exams: examService, subscriptions: t.subscriptions }),
    studentSessions,
    clock: t.clock,
  });
  const { sessions, requireAuthentication, requireAuthenticationAllowingPasswordChange } = createEntitySessions(t);
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.use(REPORTS, createReportRouter({ getReports: () => reports, requireAuthentication }));
  // 0.96.0: QSMS Intelligence with the PRODUCTION adapters over the same real services (Modules 16, 18, 19, 20, 37, 38).
  const intelligenceDirectory = new PublicIntelligenceDirectory({ schools: t.service, groups: t.groups, students: t.students, teachers: t.teachers } as never);
  const intelligenceScopes = new PublicIntelligenceScopes(scopeResolver, intelligenceDirectory);
  const intelligenceReports = new PublicIntelligenceReports(reports);
  const alertRepository = new InMemoryAlertSettingsRepository();
  const intelligenceOutbox = new InMemoryOutboxStore();
  const alertSettings = new AlertSettingsService({
    scopes: intelligenceScopes, directory: intelligenceDirectory, repository: alertRepository, unitOfWork: { run: (work) => work({} as never) }, outbox: new OutboxService(intelligenceOutbox, t.clock), clock: t.clock,
  });
  const analytics = new AnalyticsService({ scopes: intelligenceScopes, reports: intelligenceReports, directory: intelligenceDirectory, clock: t.clock });
  const insights = new InsightService({ scopes: intelligenceScopes, reports: intelligenceReports, directory: intelligenceDirectory, settings: alertSettings, clock: t.clock });
  // 0.97.0: Phase 2 conversations with a SCRIPTED model (no live AI in automated tests).
  const intelligenceAi = new ScriptedRuntime();
  const conversations = new ConversationService({
    scopes: intelligenceScopes, analytics, insights, directory: intelligenceDirectory, runtime: intelligenceAi, repository: new InMemoryConversationRepository(),
    unitOfWork: { run: (work) => work({} as never) }, options: { dailyMessagesPerUser: 30, retentionDays: 90, phrasing: true }, clock: t.clock,
  });
  app.use(INTELLIGENCE, createIntelligenceRouter({ getAnalytics: () => analytics, getInsights: () => insights, getAlertSettings: () => alertSettings, getConversations: () => conversations, requireAuthentication }));
  app.use(
    AUTH,
    createAuthRouter({
      getService: () => sessions,
      requireAuthentication,
      requireAuthenticationAllowingPasswordChange,
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  const login = async (u: { phone: string; password: string }) => {
    const res = await request(app).post(`${AUTH}/login`).send({ phone: u.phone, password: u.password });
    if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.body)}`);
    return { Authorization: `Bearer ${res.body.data.accessToken}` };
  };
  /**
   * A Collector's account is created with a mandatory password change (like Parent and Teacher accounts): until it is made, the verified token only reaches change-password and the logouts,
   * and every report is refused with 403 PASSWORD_CHANGE_REQUIRED. Returns the `blocked` response of a report request made BEFORE the change (the change lifts the restriction for
   * the account, so the same token works afterwards) and the header of a new login after the change.
   */
  const firstLoginAndChange = async (u: { phone: string; password: string }) => {
    const first = await request(app).post(`${AUTH}/login`).send({ phone: u.phone, password: u.password });
    if (first.status !== 200) throw new Error(`login failed: ${JSON.stringify(first.body)}`);
    const pending = { Authorization: `Bearer ${first.body.data.accessToken}` };
    const blocked = await request(app).get(`${REPORTS}/payment?period=ACROSS_TIME`).set(pending);
    const changed = await request(app).post(`${AUTH}/change-password`).set(pending).send({ currentPassword: u.password, newPassword: 'new-pass-12' });
    if (changed.status !== 204) throw new Error(`change-password failed: ${JSON.stringify(changed.body)}`);
    return { blocked, auth: await login({ phone: u.phone, password: 'new-pass-12' }) };
  };
  /** Stores one attendance record straight in the in-memory store (the report only reads it; recording is Module 26's own, separately tested, workflow). */
  const recordAttendance = (r: { schoolId: string; groupId: string; subjectType: SubjectType; subjectId: string; status: AttendanceStatus; date: string; sessionId?: string }) => {
    const id = randomUUID();
    const at = new Date(`${r.date}T09:00:00Z`);
    const who = '00000000-0000-0000-0000-000000000001';
    attendanceRepo.rows.set(id, {
      id, sessionId: r.sessionId ?? randomUUID(), schoolId: r.schoolId, groupId: r.groupId, subjectType: r.subjectType, subjectId: r.subjectId, status: r.status, occurrenceDate: r.date,
      scheduledStart: at, recordedBy: who, recordedByRole: 'SCHOOL_MANAGER' as ActorRole, recordedAt: at, updatedBy: who, updatedByRole: 'SCHOOL_MANAGER' as ActorRole, updatedAt: at,
    });
  };
  /** Stores one memorization record straight in the in-memory store (the report only reads it; recording is Module 27's own, separately tested, workflow). `matches` is the stored fulfilment state. */
  const recordMemorization = (r: { schoolId: string; groupId: string; studentId: string; matches: boolean | null; sessionStart: string; sessionId?: string }) => {
    const id = randomUUID();
    const at = new Date(r.sessionStart);
    const who = '00000000-0000-0000-0000-000000000001';
    memorizationRepo.records.set(id, {
      id, sessionId: r.sessionId ?? randomUUID(), schoolId: r.schoolId, groupId: r.groupId, studentId: r.studentId, assignmentId: r.matches === null ? null : randomUUID(),
      range: { request: { start: { surah: 1, ayah: 1 }, unit: 'AYAHS', amount: 7, direction: 'FORWARD' }, first: { surah: 1, ayah: 1 }, last: { surah: 1, ayah: 7 }, segments: [{ surah: 1, firstAyah: 1, lastAyah: 7 }], ayahCount: 7 },
      matchesAssignment: r.matches, recordedBy: who, recordedAt: at, updatedBy: who, updatedAt: at, sessionScheduledStart: at,
    });
  };
  /** Stores one revision record straight in the in-memory store (the report only reads it; recording is Module 28's own, separately tested, workflow). `matches` is the stored fulfilment state. */
  const recordRevision = (r: { schoolId: string; groupId: string; studentId: string; matches: boolean | null; sessionStart: string }) => {
    const id = randomUUID();
    const at = new Date(r.sessionStart);
    const who = '00000000-0000-0000-0000-000000000001';
    revisionRepo.records.set(id, {
      id, sessionId: randomUUID(), schoolId: r.schoolId, groupId: r.groupId, studentId: r.studentId, assignmentId: r.matches === null ? null : randomUUID(),
      range: { input: { form: 'START_UNIT_AMOUNT', unit: 'AYAHS', surah: 1, start: 1, amount: 7, direction: 'FORWARD' }, request: { start: { surah: 1, ayah: 1 }, unit: 'AYAHS', amount: 7, direction: 'FORWARD' }, first: { surah: 1, ayah: 1 }, last: { surah: 1, ayah: 7 }, segments: [{ surah: 1, firstAyah: 1, lastAyah: 7 }], ayahCount: 7 },
      matchesAssignment: r.matches, recordedBy: who, recordedAt: at, updatedBy: who, updatedAt: at, sessionScheduledStart: at,
    });
  };
  /** Stores one evaluation straight in the in-memory store (the report only reads it; recording is Module 29's own, separately tested, workflow). `recordedBy` is the Teacher's user id. */
  const recordEvaluation = (r: { schoolId: string; groupId: string; studentId: string; recordedBy: string; sessionStart: string; scores: Partial<Record<EvaluationCategory, number>>; sessionId?: string; note?: string }) => {
    const id = randomUUID();
    const at = new Date(r.sessionStart);
    evaluationRepo.rows.set(id, {
      id, sessionId: r.sessionId ?? randomUUID(), schoolId: r.schoolId, groupId: r.groupId, studentId: r.studentId, occurrenceDate: r.sessionStart.slice(0, 10), scheduledStart: at, note: r.note ?? null,
      scores: (Object.entries(r.scores) as Array<[EvaluationCategory, number]>).map(([category, score]) => ({ category, score, memorizationAssignmentId: null, revisionAssignmentId: null })),
      recordedBy: r.recordedBy, recordedAt: at, updatedBy: r.recordedBy, updatedAt: at,
    });
  };
  /** Stores one exam outcome straight in the in-memory store (the report only reads it; running exams is Module 30's own, separately tested, workflow). `scores` only for EXAMINED. */
  /** 0.83.0: the exam is ENDED and its results APPROVED unless `approved: false` (an unapproved result is hidden from a Parent). */
  const recordExam = (r: { schoolId: string; groupId: string; studentId: string; startAt: string; outcome: 'EXAMINED' | 'ABSENT'; scores?: number[]; questionCount?: number; maxScore?: number; approved?: boolean }) => {
    const id = randomUUID();
    const at = new Date(r.startAt);
    const scores = r.scores ?? [];
    examRepo.exams.set(id, {
      id, schoolId: r.schoolId, wholeSchool: false, groupIds: [r.groupId], startAt: at, endAt: null, questionCount: r.questionCount ?? Math.max(scores.length, 1), maxScore: r.maxScore ?? 10, status: 'ENDED', examiners: [],
      createdBy: '00000000-0000-0000-0000-000000000001', createdAt: at, updatedAt: at, scheduledAt: null, startedAt: at, completedAt: at, endedAt: at, cancelledAt: null, deletedAt: null,
      resultsApprovedAt: r.approved === false ? null : at, resultsApprovedBy: null,
    });
    examRepo.students.push({ examId: id, studentId: r.studentId, groupId: r.groupId, groupName: 'g', fullName: 'n', status: r.outcome });
    if (r.outcome === 'EXAMINED') {
      const resultId = randomUUID();
      examRepo.results.set(resultId, {
        id: resultId, examId: id, schoolId: r.schoolId, groupId: r.groupId, studentId: r.studentId, scores, total: scores.reduce((a, b) => a + b, 0),
        examinerTeacherId: randomUUID(), examinerUserId: randomUUID(), recordedAt: at,
      });
    }
  };
  return { app, t, login, firstLoginAndChange, reports, intelligence: { analytics, insights, alertSettings, conversations }, intelligenceAi, intelligenceOutbox, attendanceRepo, recordAttendance, memorizationRepo, recordMemorization, revisionRepo, recordRevision, evaluationRepo, recordEvaluation, examRepo, recordExam };
}
