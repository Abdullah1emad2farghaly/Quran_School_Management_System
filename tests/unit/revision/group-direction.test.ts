import { describe, expect, it } from 'vitest';
import { S1, TEACHER, createRevisionFakes, range } from '../../helpers/revision-fakes';
import { TEACHER as M_TEACHER, S1 as M_S1, GPS as M_GPS, createMemorizationFakes, range as mRange } from '../../helpers/memorization-fakes';

/**
 * 0.89.0 (owner decision of 2026-12-15): the direction of a memorization or revision range is the GROUP's progression; a direction sent with the range is
 * ignored. BACKWARD = the order of the SURAHS: the start surah is read to its end, then the previous surah from its first ayah (Module 22).
 * Revision runs the REAL resolver and engine over the mini Quran (S1 = 3 ayahs, S2 = 6, S3 = 4, S4 = 2).
 */
const show = (r: { segments: readonly { surah: number; firstAyah: number; lastAyah: number }[] }) => r.segments.map((s) => `${s.surah}:${s.firstAyah}-${s.lastAyah}`).join(' ');
const noDirection = (surah: number, ayah: number, amount: number) => ({ unit: 'AYAHS', surah, start: ayah, amount });

describe('the range direction comes from the group', () => {
  it('revision, BACKWARD group: 2:5 + 4 ayahs = the end of surah 2, then the START of surah 1 (no direction needed in the request)', async () => {
    const f = createRevisionFakes({ progression: 'BACKWARD' });
    const a = await f.service.defineAssignment(S1, TEACHER.userId, { range: noDirection(2, 5, 4) });
    expect(show(a.range)).toBe('2:5-6 1:1-2');
    expect(a.range.request.direction).toBe('BACKWARD');
  });

  it('revision: a direction sent with the range is ignored (FORWARD group, BACKWARD sent)', async () => {
    const f = createRevisionFakes({ progression: 'FORWARD' });
    const a = await f.service.defineAssignment(S1, TEACHER.userId, { range: range(2, 5, 4, 'BACKWARD') });
    expect(show(a.range)).toBe('2:5-6 3:1-2');
    expect(a.range.request.direction).toBe('FORWARD');
  });

  it('revision, BACKWARD group: pages and quarters start at the FIRST ayah of the page / quarter; FROM_SURAH_TO_SURAH keeps its own order', async () => {
    const define = (r: unknown) => createRevisionFakes({ progression: 'BACKWARD' }).service.defineAssignment(S1, TEACHER.userId, { range: r });
    const page = await define({ unit: 'PAGES', start: 3, amount: 1 });
    expect(show(page.range)).toBe('2:6-6'); // g8 (2:5) begins on page 2, so page 3's first starting ayah is g9 (2:6); page 3's part of surah 2 ends there
    const quarter = await define({ unit: 'QUARTERS', start: 3, amount: 2 });
    expect(show(quarter.range)).toBe('3:1-4');
    const surahs = await define({ fromSurah: 3, toSurah: 1 });
    expect(show(surahs.range)).toBe('3:1-4 2:1-6 1:1-3');
  });

  it('memorization, BACKWARD group: the request needs no direction and the stored range records BACKWARD', async () => {
    const f = createMemorizationFakes({ progression: 'BACKWARD' });
    const { direction: _ignored, ...withoutDirection } = mRange(2, 280, 7);
    const a = await f.service.defineAssignment(M_S1, M_TEACHER.userId, { range: withoutDirection });
    expect(a.range.request.direction).toBe('BACKWARD');
    expect(a.range.segments).toEqual([{ surah: 2, firstAyah: 280, lastAyah: 286 }]);
    const r = await f.service.recordMemorization(M_S1, M_TEACHER.userId, { gps: M_GPS, records: [{ studentId: 'student-1', range: mRange(2, 280, 7, 'FORWARD') }] });
    expect(r.results[0]!.record.range.request.direction).toBe('BACKWARD');
  });
});
