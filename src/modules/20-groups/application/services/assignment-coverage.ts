import type { GroupInstant, GroupInstantStudentRow } from '../ports/group-repository';

/** One assignment period of a student in a group, as epoch milliseconds (`to` is null while the period is open). */
export interface AssignmentPeriod {
  readonly groupId: string;
  readonly studentId: string;
  readonly from: number;
  readonly to: number | null;
}

/** The students whose period in the point's group covers the point's instant (`from <= at` and still open or ended after `at`), one row per point and student. */
export function coveringPeriods(
  points: readonly GroupInstant[],
  periods: readonly AssignmentPeriod[],
): GroupInstantStudentRow[] {
  const out: GroupInstantStudentRow[] = [];
  for (const point of points) {
    const at = point.at.getTime();
    const seen = new Set<string>();
    for (const p of periods) {
      if (p.groupId !== point.groupId || p.from > at || (p.to !== null && p.to <= at) || seen.has(p.studentId)) continue;
      seen.add(p.studentId);
      out.push({ groupId: point.groupId, at: new Date(at), studentId: p.studentId });
    }
  }
  return out;
}
