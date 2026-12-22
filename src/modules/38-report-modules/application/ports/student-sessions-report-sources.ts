import type { StudentAssignmentDto } from '../../../20-groups/public';
import type { ReportRange } from '../dto/student-sessions-report';

/** A session as the per-session report needs it (Module 24). */
export interface ReportSessionFact {
  readonly id: string;
  readonly groupId: string;
  readonly occurrenceDate: string;
  readonly scheduledStart: Date;
  readonly scheduledEnd: Date;
  readonly status: string;
  /** The ACTING Teacher (the substitute while one is assigned). */
  readonly teacherId: string;
}

export interface ReportRecordFact {
  readonly recordId: string;
  readonly sessionId: string;
  readonly assignmentId: string | null;
  readonly range: ReportRange;
  readonly matchesAssignment: boolean | null;
}

export interface ReportEvaluationFact {
  readonly sessionId: string;
  readonly scores: ReadonlyArray<{ readonly category: string; readonly score: number }>;
  readonly note: string | null;
  readonly recordedBy: string;
}

/**
 * Where the per-session STUDENT report (0.91.0) reads its data. Every method is a read through the OWNING module's public contract (Module 38 owns no table, §102); the report has
 * already proven the student lies inside the requester's scope before it asks for anything beyond the scope checks.
 */
export interface StudentSessionsReportSources {
  schoolIdsOfOrganizations(organizationIds: readonly string[]): Promise<string[]>;
  schoolIdOfStudent(studentId: string): Promise<string | undefined>;
  isStudentInGroupOfTeacherUser(studentId: string, teacherUserId: string): Promise<boolean>;
  studentFacts(studentId: string): Promise<{ fullName: string; joinDate: string } | undefined>;
  /** The student's group periods (Module 20). */
  assignmentHistoryOfStudent(studentId: string): Promise<StudentAssignmentDto[]>;
  /** The COMPLETED and IN_PROGRESS sessions of a group whose scheduled start lies in [from, toExclusive) (Module 24). */
  heldSessionsOfGroup(groupId: string, from: Date, toExclusive: Date | null): Promise<ReportSessionFact[]>;
  /** Sessions by id (those the student has data in, outside their group periods); unknown ids are left out. */
  sessionsByIds(sessionIds: readonly string[]): Promise<ReportSessionFact[]>;
  /** The student's attendance per session (Module 26). */
  attendanceOfStudent(studentId: string): Promise<ReadonlyMap<string, 'PRESENT' | 'ABSENT'>>;
  memorizationRecordsOfStudent(studentId: string): Promise<ReportRecordFact[]>;
  revisionRecordsOfStudent(studentId: string): Promise<ReportRecordFact[]>;
  evaluationsOfStudent(studentId: string): Promise<ReportEvaluationFact[]>;
  /** For each session, the assignments scheduled for this student in it (Modules 27 / 28, their own rule). */
  scheduledMemorization(studentId: string, sessionIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlyArray<{ assignmentId: string; range: ReportRange; isRepeat?: boolean }>>>;
  scheduledRevision(studentId: string, sessionIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlyArray<{ assignmentId: string; range: ReportRange; isRepeat?: boolean }>>>;
  teacherNames(teacherIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** The Arabic surah names by number (Module 21), for the CSV / Excel files. */
  surahNames(): Promise<ReadonlyMap<number, string>>;
  groupNames(groupIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  schoolNames(schoolIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
