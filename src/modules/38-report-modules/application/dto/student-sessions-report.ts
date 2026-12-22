import type { ReportPeriodDto } from './payment-report';
import type { StudentReportRequest, StudentReportStudent } from './student-report';

/**
 * 0.91.0 (owner decisions of 2026-12-16): the per-session STUDENT report. ONE student; ONE row per session the student took part in (or should have), with the memorization,
 * the revision, the evaluation and the attendance of THAT session side by side. Data only: every value is what Modules 24, 26, 27, 28 and 29 stored, nothing is computed.
 */
export type StudentSessionsReportRequest = StudentReportRequest;

/** A Quran range as stored by Modules 27 / 28 (the Range Engine's result), in a compact, language-neutral form: the client formats it. */
export interface ReportRange {
  /** The unit the Teacher defined it in: AYAHS, SURAHS, PAGES, QUARTERS or LINES. */
  readonly unit: string;
  readonly first: { readonly surah: number; readonly ayah: number };
  readonly last: { readonly surah: number; readonly ayah: number };
  readonly segments: ReadonlyArray<{ readonly surah: number; readonly firstAyah: number; readonly lastAyah: number }>;
  readonly ayahCount: number;
  /** 0.93.0: a revision range of several parts: each part on its own (absent for a one-part range). */
  readonly parts?: readonly ReportRange[];
}

/** What was ASSIGNED for this session (the scheduled assignment the student had to recite). */
export interface SessionAssignmentCell {
  readonly assignmentId: string;
  readonly range: ReportRange;
  /** true when this assignment is a REPEAT: revision (0.93.0) the syllabus gave the same assignment again after the Teacher's mark; memorization (0.94.0) the Teacher pressed «إعادة». Shown as «إعادة». */
  readonly isRepeat?: boolean;
}

/** What the student RECITED in this session (one entry per record; a student may have several). `matchesAssignment`: true = exactly the assignment, false = different, null = nothing was assigned. */
export interface SessionRecordCell {
  readonly recordId: string;
  readonly assignmentId: string | null;
  readonly range: ReportRange;
  readonly matchesAssignment: boolean | null;
}

export interface SessionRecitation {
  readonly assigned: readonly SessionAssignmentCell[];
  readonly recited: readonly SessionRecordCell[];
}

/** The four stored scores (0-10, two decimals) of the session's evaluation; a category the student did not have is null. */
export interface SessionEvaluationCell {
  readonly scores: { readonly MEMORIZATION: number | null; readonly REVISION: number | null; readonly PERFORMANCE: number | null; readonly TAJWEED: number | null };
  readonly note: string | null;
}

export interface StudentSessionRow {
  readonly sessionId: string;
  /** The session's business date (Africa/Cairo, `YYYY-MM-DD`). */
  readonly date: string;
  readonly scheduledStart: string;
  readonly scheduledEnd: string;
  /** COMPLETED or IN_PROGRESS (a session that has not started or was cancelled is not listed). */
  readonly sessionStatus: string;
  readonly groupId: string;
  readonly groupName: string | null;
  /** The Teacher who acted in the session (the substitute when one is assigned to it). */
  readonly teacherId: string;
  readonly teacherName: string | null;
  /** PRESENT, ABSENT, or null when no attendance was recorded for the student. */
  readonly attendance: 'PRESENT' | 'ABSENT' | null;
  readonly memorization: SessionRecitation;
  readonly revision: SessionRecitation;
  /** null when the student was not evaluated in the session (or, for a Teacher, when another Teacher recorded the evaluation: Module 29 decision 2). */
  readonly evaluation: SessionEvaluationCell | null;
}

export interface StudentSessionsReport {
  readonly type: 'STUDENT_SESSIONS';
  readonly period: ReportPeriodDto;
  readonly generatedAt: string;
  readonly student: StudentReportStudent;
  /** MAX(join date, period start); null when the student joined after the period ended (no rows). */
  readonly effectiveStartDate: string | null;
  /** Oldest session first. The JSON holds ONE page (`meta`); the files hold every row. */
  readonly rows: readonly StudentSessionRow[];
}
