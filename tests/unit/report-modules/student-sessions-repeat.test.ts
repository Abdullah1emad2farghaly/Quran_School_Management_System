import { describe, expect, it } from 'vitest';
import { PublicStudentSessionsReportSources, rangeText, studentSessionsReportTable, type StudentSessionsReport } from '../../../src/modules/38-report-modules/public';

/** 0.93.0: the per-session student report writes a revision range of several parts part by part, and marks a repeat given by the revision syllabus. */
const names = new Map([[2, 'البقرة'], [3, 'آل عمران']]);
const one = (surah: number, first: number, last: number) => ({ unit: 'AYAHS', first: { surah, ayah: first }, last: { surah, ayah: last }, segments: [{ surah, firstAyah: first, lastAyah: last }], ayahCount: last - first + 1 });
const multi = { ...one(2, 5, 6), last: { surah: 3, ayah: 2 }, segments: [...one(2, 5, 6).segments, ...one(3, 1, 2).segments], ayahCount: 4, parts: [one(2, 5, 6), one(3, 1, 2)] };

describe('student sessions report: parts and repeats', () => {
  it('rangeText writes the parts joined with " + "', () => {
    expect(rangeText(multi, names)).toBe('البقرة 2:5 → 2:6 + آل عمران 3:1 → 3:2');
  });

  it('a repeated revision assignment is written with «إعادة» / "Repeat"', () => {
    const empty = { assigned: [], recited: [] };
    const report = {
      type: 'STUDENT_SESSIONS', period: {} as never, generatedAt: '', student: { id: 's', name: 'أحمد' } as never, effectiveStartDate: '2026-11-01',
      rows: [{
        sessionId: 'x', date: '2026-11-09', scheduledStart: '', scheduledEnd: '', sessionStatus: 'COMPLETED', groupId: 'g', groupName: 'حلقة', teacherId: 't', teacherName: 'معلم', attendance: 'PRESENT',
        memorization: empty, revision: { assigned: [{ assignmentId: 'a', range: multi, isRepeat: true }, { assignmentId: 'b', range: one(2, 1, 2), isRepeat: false }], recited: [] }, evaluation: null,
      }],
    } as unknown as StudentSessionsReport;
    expect(studentSessionsReportTable(report, 'ar', names).rows[0]![8]).toBe('البقرة 2:5 → 2:6 + آل عمران 3:1 → 3:2 (إعادة) ؛ البقرة 2:1 → 2:2');
    expect(studentSessionsReportTable(report, 'en', names).rows[0]![8]).toBe('البقرة 2:5 → 2:6 + آل عمران 3:1 → 3:2 (Repeat) ؛ البقرة 2:1 → 2:2');
  });

  it('the sources flag a SYLLABUS_REPEAT assignment and keep the parts of a range', async () => {
    const stored = (r: ReturnType<typeof one>) => ({ ...r, request: { unit: 'AYAHS' } });
    const revision = {
      listScheduledForStudentSessions: async () => new Map([['x', [
        { id: 'a', origin: 'SYLLABUS_REPEAT', range: { ...stored(multi), parts: [stored(one(2, 5, 6)), stored(one(3, 1, 2))] } },
        { id: 'b', origin: 'SYLLABUS', range: stored(one(2, 1, 2)) },
      ]]]),
    };
    const sources = new PublicStudentSessionsReportSources({ revision } as never);
    const cells = (await sources.scheduledRevision('s', ['x'])).get('x')!;
    expect(cells.map((c) => [c.assignmentId, c.isRepeat])).toEqual([['a', true], ['b', false]]);
    expect(cells[0]!.range.parts).toHaveLength(2);
    expect(cells[1]!.range.parts).toBeUndefined();
  });
});
