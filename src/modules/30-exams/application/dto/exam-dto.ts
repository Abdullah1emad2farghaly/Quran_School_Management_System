import type { Exam } from '../../domain/entities/exam';
import type { ExamResultSnapshot } from '../../domain/entities/exam-result';
import { errorTotalsOf, fromHundredths, toHundredths, type ErrorDeductions, type ExamStatus, type QuestionErrorCounts } from '../../domain/value-objects/exam-rules';
import type { ExamStudentRow, ExamStudentStatus } from '../ports/exam-repository';

export interface ExaminerDto {
  readonly teacherId: string;
  readonly assignedAt: Date;
}

/** The exam as the School Manager and an assigned examiner see it: the configuration, the targets and the CURRENT examiners. Never any result. */
export interface ExamDto {
  readonly id: string;
  readonly schoolId: string;
  readonly status: ExamStatus;
  readonly wholeSchool: boolean;
  readonly groupIds: readonly string[];
  readonly startAt: Date;
  readonly endAt: Date | null;
  readonly questionCount: number;
  readonly maxScore: number;
  readonly maxTotal: number;
  readonly examiners: readonly ExaminerDto[];
  readonly createdAt: Date;
  /** 0.83.0: when the School Manager approved the results (null: not approved yet). */
  readonly resultsApprovedAt: Date | null;
  /** 0.94.0: the points each error costs (the scores are computed from the counters); null = an exam created before 0.94.0 whose scores the examiner types. */
  readonly errorDeductions: ErrorDeductions | null;
}

/** The schedule a Parent sees: when, for which school, and the status. Nothing about targets, examiners or other students. */
export interface ExamScheduleDto {
  readonly id: string;
  readonly schoolId: string;
  readonly status: ExamStatus;
  readonly wholeSchool: boolean;
  readonly startAt: Date;
  readonly endAt: Date | null;
  /** 0.83.0: whether the School Manager approved the results (before it a Parent sees no score). */
  readonly resultsApproved: boolean;
}

/** 0.83.0: one question of a recorded result: the score and the three counters (null for a result recorded before 0.83.0, when none was counted). */
export interface ExamQuestionResultDto {
  readonly question: number;
  readonly score: number;
  readonly hiddenErrors: number | null;
  readonly clearErrors: number | null;
  readonly prompts: number | null;
}

export interface ExamResultDto {
  readonly id: string;
  readonly examId: string;
  readonly studentId: string;
  readonly groupId: string;
  readonly scores: readonly number[];
  readonly total: number;
  readonly maxTotal: number;
  readonly recordedAt: Date;
  /** 0.83.0: every question with its score and counters. */
  readonly questions: readonly ExamQuestionResultDto[];
  /** 0.83.0: the counters summed over the questions; null for a result recorded before 0.83.0. */
  readonly errorTotals: QuestionErrorCounts | null;
}

export interface ExamAbsentDto {
  readonly studentId: string;
  readonly groupId: string;
  readonly fullName: string;
}

/** All the recorded results of an exam and its ABSENT students: School Manager only. The recording examiner is deliberately not part of it. */
export interface ExamResultsDto {
  readonly examId: string;
  readonly status: ExamStatus;
  readonly resultsApprovedAt: Date | null;
  readonly results: readonly ExamResultDto[];
  readonly absent: readonly ExamAbsentDto[];
}

export interface StudentExamOutcomeDto {
  readonly exam: ExamScheduleDto & { readonly questionCount: number; readonly maxScore: number };
  readonly outcome: 'EXAMINED' | 'ABSENT';
  /** 0.83.0: whether the exam's results are approved. For a Parent, before approval an EXAMINED outcome carries no result and an ABSENT outcome is not listed. */
  readonly resultApproved: boolean;
  /** null for ABSENT (no score and no result exist), and for a Parent before the approval. */
  readonly result: {
    readonly scores: readonly number[]; readonly total: number; readonly maxTotal: number; readonly recordedAt: Date;
    readonly questions: readonly ExamQuestionResultDto[]; readonly errorTotals: QuestionErrorCounts | null;
  } | null;
}

/**
 * One exam of the Student report (Module 38). `scores` and `total` are the RECORDED ones (Module 30 results are immutable); for an ABSENT student both are empty/null: no score exists.
 * `maxTotal` is the exam's own maximum (question count x maximum score per question), a property of the exam. Nothing is summed across exams.
 */
export interface StudentExamReportRowDto {
  readonly examId: string;
  readonly schoolId: string;
  /** The group the student was targeted in (the group at the time). */
  readonly groupId: string;
  readonly startAt: Date;
  readonly outcome: 'EXAMINED' | 'ABSENT';
  readonly questionCount: number;
  readonly maxScorePerQuestion: number;
  readonly scores: readonly number[];
  readonly total: number | null;
  readonly maxTotal: number;
  /**
   * 0.83.0: whether the School Manager approved the exam's results (Module 38 hides an unapproved result from a Parent). Module 30 ALWAYS sets the three 0.83.0 fields; they are
   * optional in the type only so that report fixtures written before 0.83.0 stay valid.
   */
  readonly resultsApproved?: boolean;
  /** 0.83.0: per question (same order as `scores`); null for ABSENT and for a result recorded before 0.83.0. */
  readonly errors?: readonly QuestionErrorCounts[] | null;
  /** 0.83.0: the counters summed over the questions; null when `errors` is null. */
  readonly errorTotals?: QuestionErrorCounts | null;
}

export interface PendingGroupDto {
  readonly groupId: string;
  readonly groupName: string;
  readonly total: number;
  readonly pending: number;
}

export interface PendingStudentDto {
  readonly studentId: string;
  readonly fullName: string;
  readonly groupId: string;
  readonly groupName: string;
  /** Always PENDING: the examiner sees only the students not yet examined. */
  readonly examinationStatus: 'PENDING';
}

export interface ExamResultReceiptDto {
  readonly examId: string;
  readonly studentId: string;
  readonly groupId: string;
}

export interface ExamReminderStatusDto {
  readonly examId: string;
  readonly schoolId: string;
  readonly status: ExamStatus;
  readonly startAt: Date;
  /** 24 hours before the start: when the reminder is due (only while the exam is SCHEDULED). */
  readonly reminderDueAt: Date;
  readonly examinerTeacherIds: readonly string[];
}

export const maxTotalOf = (exam: Exam): number => fromHundredths(toHundredths(exam.snapshot.maxScore) * exam.snapshot.questionCount);

export function toExamDto(exam: Exam): ExamDto {
  const s = exam.snapshot;
  return {
    id: s.id, schoolId: s.schoolId, status: s.status, wholeSchool: s.wholeSchool, groupIds: [...s.groupIds], startAt: s.startAt, endAt: s.endAt, questionCount: s.questionCount, maxScore: s.maxScore, maxTotal: maxTotalOf(exam),
    examiners: s.examiners.filter((e) => e.releasedAt === null).map((e) => ({ teacherId: e.teacherId, assignedAt: e.assignedAt })), createdAt: s.createdAt,
    resultsApprovedAt: s.resultsApprovedAt ?? null, errorDeductions: s.errorDeductions ?? null,
  };
}

export const toScheduleDto = (exam: Exam): ExamScheduleDto => {
  const s = exam.snapshot;
  return { id: s.id, schoolId: s.schoolId, status: s.status, wholeSchool: s.wholeSchool, startAt: s.startAt, endAt: s.endAt, resultsApproved: exam.resultsApproved };
};

/** 0.83.0: the questions of a recorded result (score + counters; the counters are null for a result recorded before 0.83.0). */
export const questionsOf = (r: ExamResultSnapshot): ExamQuestionResultDto[] =>
  r.scores.map((score, i) => {
    const e = r.errors?.[i];
    return { question: i + 1, score, hiddenErrors: e?.hiddenErrors ?? null, clearErrors: e?.clearErrors ?? null, prompts: e?.prompts ?? null };
  });

export const toResultDto = (r: ExamResultSnapshot, maxTotal: number): ExamResultDto => ({
  id: r.id, examId: r.examId, studentId: r.studentId, groupId: r.groupId, scores: [...r.scores], total: r.total, maxTotal, recordedAt: r.recordedAt, questions: questionsOf(r), errorTotals: errorTotalsOf(r.errors),
});

export const toPendingStudentDto = (row: ExamStudentRow): PendingStudentDto => ({ studentId: row.studentId, fullName: row.fullName, groupId: row.groupId, groupName: row.groupName, examinationStatus: 'PENDING' });

export type { ExamStudentStatus };
