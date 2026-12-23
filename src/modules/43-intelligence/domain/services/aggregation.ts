import { CATEGORY_OF, isScoreMetric, round2, type EntityType, type Metric } from '../value-objects/intelligence-metrics';

/** The authorized EVALUATION fact rows (Module 38 `evaluationFacts`): exact counts and sums per category, one row per student, group and school of the record. */
export interface EvaluationFactInput {
  readonly studentId: string;
  readonly studentName: string | null;
  readonly schoolId: string;
  readonly schoolName: string | null;
  readonly groupId: string;
  readonly groupName: string | null;
  readonly evaluations: number;
  readonly categories: ReadonlyArray<{ readonly category: string; readonly count: number; readonly sumHundredths: number }>;
}

/** The authorized ATTENDANCE rows (Module 38 `attendanceReport`): one row per subject (STUDENT or TEACHER), group and school of the record. */
export interface AttendanceInput {
  readonly subjectType: 'STUDENT' | 'TEACHER';
  readonly subjectId: string;
  readonly subjectName: string | null;
  readonly schoolId: string;
  readonly schoolName: string | null;
  readonly groupId: string;
  readonly groupName: string | null;
  readonly present: number;
  readonly absent: number;
}

export interface Totals {
  evaluations: number;
  readonly scores: Record<'MEMORIZATION' | 'REVISION' | 'PERFORMANCE' | 'TAJWEED', { count: number; sumHundredths: number }>;
  present: number;
  absent: number;
}

export const emptyTotals = (): Totals => ({
  evaluations: 0,
  scores: { MEMORIZATION: { count: 0, sumHundredths: 0 }, REVISION: { count: 0, sumHundredths: 0 }, PERFORMANCE: { count: 0, sumHundredths: 0 }, TAJWEED: { count: 0, sumHundredths: 0 } },
  present: 0,
  absent: 0,
});

export interface Aggregate {
  readonly id: string;
  name: string | null;
  readonly totals: Totals;
  /** The schools and groups the records came from (names for display). */
  readonly schools: Map<string, string | null>;
  readonly groups: Map<string, string | null>;
}

const addEvaluation = (t: Totals, row: EvaluationFactInput): void => {
  t.evaluations += row.evaluations;
  for (const c of row.categories) {
    const slot = t.scores[c.category as keyof Totals['scores']];
    if (!slot) continue;
    slot.count += c.count;
    slot.sumHundredths += c.sumHundredths;
  }
};

/**
 * Adds the rows up PER ENTITY with exact integer sums:
 *  - STUDENT: evaluations and STUDENT attendance by student (every group of the period);
 *  - GROUP / SCHOOL: evaluations and STUDENT attendance by the group / school of the record;
 *  - TEACHER: the Teacher's OWN attendance rows only (no evaluation belongs to a teacher).
 */
export function aggregateBy(entity: EntityType, evaluations: readonly EvaluationFactInput[], attendance: readonly AttendanceInput[]): Map<string, Aggregate> {
  const out = new Map<string, Aggregate>();
  const slot = (id: string, name: string | null): Aggregate => {
    let a = out.get(id);
    if (!a) {
      a = { id, name, totals: emptyTotals(), schools: new Map(), groups: new Map() };
      out.set(id, a);
    }
    if (a.name === null && name !== null) a.name = name;
    return a;
  };
  if (entity !== 'TEACHER') {
    for (const row of evaluations) {
      const [id, name] = entity === 'STUDENT' ? [row.studentId, row.studentName] : entity === 'GROUP' ? [row.groupId, row.groupName] : [row.schoolId, row.schoolName];
      const a = slot(id, name);
      addEvaluation(a.totals, row);
      a.schools.set(row.schoolId, row.schoolName);
      a.groups.set(row.groupId, row.groupName);
    }
  }
  for (const row of attendance) {
    if ((entity === 'TEACHER') !== (row.subjectType === 'TEACHER')) continue;
    const [id, name] = entity === 'STUDENT' || entity === 'TEACHER' ? [row.subjectId, row.subjectName] : entity === 'GROUP' ? [row.groupId, row.groupName] : [row.schoolId, row.schoolName];
    const a = slot(id, name);
    a.totals.present += row.present;
    a.totals.absent += row.absent;
    a.schools.set(row.schoolId, row.schoolName);
    a.groups.set(row.groupId, row.groupName);
  }
  return out;
}

/** Everything in one total (the whole scope): evaluations and STUDENT attendance; the teachers' own attendance is returned apart. */
export function totalOf(evaluations: readonly EvaluationFactInput[], attendance: readonly AttendanceInput[]): { students: Totals; teacherPresent: number; teacherAbsent: number } {
  const students = emptyTotals();
  for (const row of evaluations) addEvaluation(students, row);
  let teacherPresent = 0;
  let teacherAbsent = 0;
  for (const row of attendance) {
    if (row.subjectType === 'STUDENT') {
      students.present += row.present;
      students.absent += row.absent;
    } else {
      teacherPresent += row.present;
      teacherAbsent += row.absent;
    }
  }
  return { students, teacherPresent, teacherAbsent };
}

export interface MetricValue {
  readonly value: number | null;
  readonly records: number;
}

export const scoreAverage = (s: { count: number; sumHundredths: number }): number | null => (s.count === 0 ? null : round2(s.sumHundredths / s.count / 100));
export const attendanceRate = (present: number, absent: number): number | null => (present + absent === 0 ? null : round2((present * 100) / (present + absent)));

export function metricValue(totals: Totals, metric: Metric): MetricValue {
  if (isScoreMetric(metric)) {
    const s = totals.scores[CATEGORY_OF[metric]];
    return { value: scoreAverage(s), records: s.count };
  }
  return { value: attendanceRate(totals.present, totals.absent), records: totals.present + totals.absent };
}

/** Standard competition ranking (1, 2, 2, 4) over values already sorted in the wanted direction. */
export function competitionRanks(values: readonly number[]): number[] {
  const ranks: number[] = [];
  values.forEach((v, i) => ranks.push(i > 0 && v === values[i - 1] ? ranks[i - 1]! : i + 1));
  return ranks;
}

export function changeOf(value: number | null, comparison: number | null): { change: number | null; changePercent: number | null; trend: 'UP' | 'DOWN' | 'FLAT' | null } {
  if (value === null || comparison === null) return { change: null, changePercent: null, trend: null };
  const change = round2(value - comparison);
  return { change, changePercent: comparison === 0 ? null : round2((change / comparison) * 100), trend: change > 0 ? 'UP' : change < 0 ? 'DOWN' : 'FLAT' };
}
