import type { SchoolLookup } from '../../../16-schools/public';
import type { StudentLookup } from '../../../19-students/public';
import type { QuranStructureLookup } from '../../../21-quran-structure/public';
import type { TeacherLookup } from '../../../18-teachers/public';
import type { GroupService } from '../../../20-groups/public';
import { actingTeacherOf, type ClassSessionDto, type ClassSessionService } from '../../../24-sessions/public';
import type { AttendanceService } from '../../../26-attendance/public';
import type { MemorizationService } from '../../../27-memorization/public';
import type { RevisionService } from '../../../28-revision/public';
import type { EvaluationService } from '../../../29-evaluations/public';
import type { ReportRange } from '../../application/dto/student-sessions-report';
import type { ReportRecordFact, ReportSessionFact, StudentSessionsReportSources } from '../../application/ports/student-sessions-report-sources';

export interface PublicStudentSessionsReportSourcesDeps {
  readonly schools: Pick<SchoolLookup, 'findById' | 'listSchoolIdsOfOrganizations'>;
  readonly students: Pick<StudentLookup, 'findScopeById' | 'listReportFacts'>;
  readonly teachers: Pick<TeacherLookup, 'findById' | 'findByUserId'>;
  readonly groups: Pick<GroupService, 'isStudentInGroupOfTeacher' | 'listNamesByIds' | 'listAssignmentHistoryOfStudent'>;
  readonly sessions: Pick<ClassSessionService, 'listGroupSessions' | 'getSession'>;
  readonly attendance: Pick<AttendanceService, 'listStudentAttendance'>;
  readonly memorization: Pick<MemorizationService, 'listAllStudentRecordsForReport' | 'listScheduledForStudentSessions'>;
  readonly revision: Pick<RevisionService, 'listAllStudentRecordsForReport' | 'listScheduledForStudentSessions'>;
  readonly evaluation: Pick<EvaluationService, 'listAllStudentEvaluationsForReport'>;
  readonly quran: Pick<QuranStructureLookup, 'listSurahs'>;
}

const PAGE_SIZE = 100;

/** The stored Range Engine result (Modules 27 / 28), in the report's compact form. */
interface StoredRange {
  readonly request: { readonly unit: string };
  readonly first: { readonly surah: number; readonly ayah: number };
  readonly last: { readonly surah: number; readonly ayah: number };
  readonly segments: ReadonlyArray<{ readonly surah: number; readonly firstAyah: number; readonly lastAyah: number }>;
  readonly ayahCount: number;
  /** 0.93.0: Module 28's range of several parts. */
  readonly parts?: readonly StoredRange[];
}
const rangeOf = (range: StoredRange): ReportRange => ({
  unit: range.request.unit,
  first: { surah: range.first.surah, ayah: range.first.ayah },
  last: { surah: range.last.surah, ayah: range.last.ayah },
  segments: range.segments.map((s) => ({ surah: s.surah, firstAyah: s.firstAyah, lastAyah: s.lastAyah })),
  ayahCount: range.ayahCount,
  ...(range.parts && range.parts.length > 1 ? { parts: range.parts.map(rangeOf) } : {}),
});

const sessionFact = (s: ClassSessionDto): ReportSessionFact => ({
  id: s.id, groupId: s.groupId, occurrenceDate: s.occurrenceDate, scheduledStart: s.scheduledStart, scheduledEnd: s.scheduledEnd, status: s.status, teacherId: actingTeacherOf(s),
});

/**
 * The per-session STUDENT report's data (0.91.0), read ONLY through the public contracts of Modules 16, 18, 19, 20, 21, 24, 26, 27, 28 and 29 (never their tables or repositories).
 */
export class PublicStudentSessionsReportSources implements StudentSessionsReportSources {
  constructor(private readonly deps: PublicStudentSessionsReportSourcesDeps) {}

  schoolIdsOfOrganizations(organizationIds: readonly string[]) {
    return this.deps.schools.listSchoolIdsOfOrganizations(organizationIds);
  }

  async schoolIdOfStudent(studentId: string): Promise<string | undefined> {
    return (await this.deps.students.findScopeById(studentId))?.schoolId;
  }

  async isStudentInGroupOfTeacherUser(studentId: string, teacherUserId: string): Promise<boolean> {
    const teacher = await this.deps.teachers.findByUserId(teacherUserId);
    return teacher ? this.deps.groups.isStudentInGroupOfTeacher(studentId, teacher.id) : false;
  }

  async studentFacts(studentId: string) {
    const [fact] = await this.deps.students.listReportFacts([studentId]);
    return fact ? { fullName: fact.fullName, joinDate: fact.joinDate } : undefined;
  }

  assignmentHistoryOfStudent(studentId: string) {
    return this.deps.groups.listAssignmentHistoryOfStudent(studentId);
  }

  /** Every COMPLETED / IN_PROGRESS session of the group, oldest first, kept when its scheduled start lies in [from, toExclusive). */
  async heldSessionsOfGroup(groupId: string, from: Date, toExclusive: Date | null): Promise<ReportSessionFact[]> {
    const out: ReportSessionFact[] = [];
    for (let page = 1; ; page += 1) {
      const result = await this.deps.sessions.listGroupSessions(groupId, { status: ['COMPLETED', 'IN_PROGRESS'], direction: 'asc', page: { page, pageSize: PAGE_SIZE } });
      for (const s of result.items) {
        const at = s.scheduledStart.getTime();
        if (at >= from.getTime() && (toExclusive === null || at < toExclusive.getTime())) out.push(sessionFact(s));
      }
      if (page >= result.totalPages || result.items.length === 0) return out;
    }
  }

  async sessionsByIds(sessionIds: readonly string[]): Promise<ReportSessionFact[]> {
    const out: ReportSessionFact[] = [];
    for (const id of new Set(sessionIds)) {
      try {
        out.push(sessionFact(await this.deps.sessions.getSession(id)));
      } catch {
        // an unknown session is left out
      }
    }
    return out;
  }

  async attendanceOfStudent(studentId: string): Promise<ReadonlyMap<string, 'PRESENT' | 'ABSENT'>> {
    const out = new Map<string, 'PRESENT' | 'ABSENT'>();
    for (let page = 1; ; page += 1) {
      const result = await this.deps.attendance.listStudentAttendance(studentId, { direction: 'asc', page: { page, pageSize: PAGE_SIZE } });
      for (const r of result.items) if (r.subjectType === 'STUDENT' && r.subjectId === studentId) out.set(r.sessionId, r.status);
      if (page >= result.totalPages || result.items.length === 0) return out;
    }
  }

  async memorizationRecordsOfStudent(studentId: string): Promise<ReportRecordFact[]> {
    return (await this.deps.memorization.listAllStudentRecordsForReport(studentId)).map((r) => ({
      recordId: r.id, sessionId: r.sessionId, assignmentId: r.assignmentId, range: rangeOf(r.range), matchesAssignment: r.matchesAssignment,
    }));
  }

  async revisionRecordsOfStudent(studentId: string): Promise<ReportRecordFact[]> {
    return (await this.deps.revision.listAllStudentRecordsForReport(studentId)).map((r) => ({
      recordId: r.id, sessionId: r.sessionId, assignmentId: r.assignmentId, range: rangeOf(r.range), matchesAssignment: r.matchesAssignment,
    }));
  }

  async evaluationsOfStudent(studentId: string) {
    return (await this.deps.evaluation.listAllStudentEvaluationsForReport(studentId)).map((e) => ({ sessionId: e.sessionId, scores: e.scores, note: e.note, recordedBy: e.recordedBy }));
  }

  async scheduledMemorization(studentId: string, sessionIds: readonly string[]) {
    const found = await this.deps.memorization.listScheduledForStudentSessions(studentId, sessionIds);
    // 0.94.0: a memorization «إعادة» is flagged too.
    return new Map([...found].map(([id, list]) => [id, list.map((a) => ({ assignmentId: a.id, range: rangeOf(a.range), isRepeat: a.origin === 'REPEAT' }))] as const));
  }

  async scheduledRevision(studentId: string, sessionIds: readonly string[]) {
    const found = await this.deps.revision.listScheduledForStudentSessions(studentId, sessionIds);
    // 0.93.0: a repeat given by the revision syllabus (the Teacher marked it) is flagged, so the report shows «إعادة».
    return new Map([...found].map(([id, list]) => [id, list.map((a) => ({ assignmentId: a.id, range: rangeOf(a.range), isRepeat: a.origin === 'SYLLABUS_REPEAT' }))] as const));
  }

  private surahs: ReadonlyMap<number, string> | undefined;
  async surahNames(): Promise<ReadonlyMap<number, string>> {
    this.surahs ??= new Map((await this.deps.quran.listSurahs()).map((s) => [s.number, s.nameAr] as const));
    return this.surahs;
  }

  /** The Teachers' names only (never a phone number). */
  async teacherNames(teacherIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (const id of new Set(teacherIds)) {
      const teacher = await this.deps.teachers.findById(id);
      if (teacher) names.set(id, teacher.name);
    }
    return names;
  }

  groupNames(groupIds: readonly string[]) {
    return this.deps.groups.listNamesByIds(groupIds);
  }

  async schoolNames(schoolIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (const id of new Set(schoolIds)) {
      const school = await this.deps.schools.findById(id);
      if (school) names.set(id, school.name);
    }
    return names;
  }
}
