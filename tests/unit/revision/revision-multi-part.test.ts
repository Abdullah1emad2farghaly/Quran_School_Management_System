import { describe, expect, it } from 'vitest';
import { QuranRangeEngine } from '../../../src/modules/22-quran-range-engine/public';
import { RevisionRangeResolver, RevisionSyllabusPlanner, sameQuranRange, type RevisionUnit } from '../../../src/modules/28-revision/public';
import { GPS, S1, S2, TEACHER, createRevisionFakes, range } from '../../helpers/revision-fakes';
import { createMiniQuran } from '../../helpers/range-mini-quran';

/**
 * 0.93.0 (owner decisions of 2026-12-20): a revision range of SEVERAL parts, and the portions of a revision syllabus. Over the hand-built mini Quran:
 *   S1 = 1:1-3 (page 1, quarter 1)   S2 = 2:1-6 (2:1-5 begin on page 2, 2:6 on page 3; 2:1 is in quarter 1, 2:2-6 in quarter 2)
 *   S3 = 3:1-4 (3:1 page 3, 3:2-4 page 4; 3:1-3 quarter 3, 3:4 quarter 4)   S4 = 4:1-2
 */
const resolver = new RevisionRangeResolver({ engine: new QuranRangeEngine(createMiniQuran()), quran: createMiniQuran() });
const planner = new RevisionSyllabusPlanner({ ranges: resolver, quran: createMiniQuran() });
const seg = (surah: number, firstAyah: number, lastAyah: number) => ({ surah, firstAyah, lastAyah });
const reject = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });

describe('a revision range of several parts (form C)', () => {
  it('each part is calculated by Module 22 as on its own; the whole lists the parts one after the other', async () => {
    const r = await resolver.resolve({ parts: [range(2, 1, 2), { fromSurah: 3, toSurah: 3 }] });
    expect(r.input.form).toBe('MULTI_PART');
    expect(r.parts).toHaveLength(2);
    expect(r.segments).toEqual([seg(2, 1, 2), seg(3, 1, 4)]);
    expect(r.first).toEqual({ surah: 2, ayah: 1 });
    expect(r.last).toEqual({ surah: 3, ayah: 4 });
    expect(r.ayahCount).toBe(6);
    expect(r.request).toEqual(r.parts![0]!.request);
  });

  it('the parts keep the order entered (e.g. a later surah first)', async () => {
    const r = await resolver.resolve({ parts: [{ fromSurah: 3, toSurah: 3 }, { fromSurah: 1, toSurah: 1 }] });
    expect(r.segments).toEqual([seg(3, 1, 4), seg(1, 1, 3)]);
    expect(r.first).toEqual({ surah: 3, ayah: 1 });
    expect(r.last).toEqual({ surah: 1, ayah: 3 });
  });

  it('ONE part gives that part\'s range (no MULTI_PART wrapper)', async () => {
    const r = await resolver.resolve({ parts: [range(2, 1, 3)] });
    expect(r.input.form).toBe('START_UNIT_AMOUNT');
    expect(r.parts).toBeUndefined();
  });

  it('refuses overlapping parts, no / too many parts, nested parts, and a form field beside `parts`', async () => {
    await reject(resolver.resolve({ parts: [range(2, 1, 3), range(2, 3, 2)] }), 'REVISION_RANGE_PARTS_OVERLAP');
    await expect(resolver.resolve({ parts: [range(2, 1, 3), { fromSurah: 1, toSurah: 2 }] })).rejects.toMatchObject({ code: 'REVISION_RANGE_PARTS_OVERLAP', details: { parts: [1, 2] } });
    await reject(resolver.resolve({ parts: [] }), 'REVISION_RANGE_PARTS_INVALID');
    await reject(resolver.resolve({ parts: 'x' }), 'REVISION_RANGE_PARTS_INVALID');
    await reject(resolver.resolve({ parts: Array.from({ length: 11 }, (_, i) => range(1, 1, 1 + (i % 1))) }), 'REVISION_RANGE_PARTS_INVALID');
    await reject(resolver.resolve({ parts: [{ parts: [range(2, 1, 1)] }] }), 'REVISION_RANGE_PARTS_INVALID');
    await reject(resolver.resolve({ parts: [range(2, 1, 1)], unit: 'AYAHS' }), 'REVISION_RANGE_FORM_INVALID');
    await reject(resolver.resolve({ parts: [{ unit: 'LINES', start: 1, amount: 1 }] }), 'REVISION_UNIT_NOT_SUPPORTED'); // a part's own error
  });

  it('the same ayahs are the same range, in one part or several (adjacent parts of a surah are merged)', async () => {
    const whole = await resolver.resolve(range(2, 1, 6));
    const split = await resolver.resolve({ parts: [range(2, 1, 3), range(2, 4, 3)] });
    const half = await resolver.resolve({ parts: [range(2, 1, 3)] });
    expect(sameQuranRange(whole, split)).toBe(true);
    expect(sameQuranRange(split, whole)).toBe(true);
    expect(sameQuranRange(split, half)).toBe(false);
  });

  it('a Teacher\'s multi-part assignment is fulfilled by a record of exactly the same ayahs, in any parts', async () => {
    const f = createRevisionFakes();
    const a = await f.service.defineAssignment(S1, TEACHER.userId, { range: { parts: [range(2, 1, 3), { fromSurah: 3, toSurah: 3 }] } });
    expect(a.range.parts).toHaveLength(2);
    f.endFirstSession();
    f.startSecond();
    const out = await f.service.recordRevision(S2, TEACHER.userId, {
      gps: GPS,
      records: [{ studentId: 'student-1', range: { parts: [{ fromSurah: 3, toSurah: 3 }, range(2, 1, 3)] } }, { studentId: 'student-2', range: range(2, 1, 3) }],
    });
    expect(out.results.map((r) => r.record.matchesAssignment)).toEqual([true, false]);
    const asAssigned = await f.service.recordAsAssigned(S2, TEACHER.userId, { gps: GPS, studentIds: ['student-3'] });
    expect(asAssigned.results[0]!.record.range.segments).toEqual([seg(2, 1, 3), seg(3, 1, 4)]);
    expect(asAssigned.results[0]!.record.matchesAssignment).toBe(true);
  });
});

describe('the next portion of a revision syllabus', () => {
  const syllabusOf = (input: unknown) => resolver.resolve(input);
  const next = async (input: unknown, unit: RevisionUnit, amount: number, position: number) => planner.next({ range: await syllabusOf(input), unit, amount, position });
  const S2S3 = { parts: [{ fromSurah: 2, toSurah: 2 }, { fromSurah: 3, toSurah: 3 }] };

  it('AYAHS: a portion continues into the next part; the last one may be shorter', async () => {
    expect((await next(S2S3, 'AYAHS', 4, 0)).range.segments).toEqual([seg(2, 1, 4)]);
    const crossing = await next(S2S3, 'AYAHS', 4, 4);
    expect(crossing.range.segments).toEqual([seg(2, 5, 6), seg(3, 1, 2)]);
    expect(crossing.to).toBe(8);
    expect(crossing.range.parts).toHaveLength(2);
    const last = await next(S2S3, 'AYAHS', 4, 8);
    expect(last.range.segments).toEqual([seg(3, 3, 4)]);
    expect(last.to).toBe(10);
  });

  it('PAGES: the ayahs that begin on the same page are one unit; a position inside a page takes the rest of it', async () => {
    expect(await next(S2S3, 'PAGES', 1, 0)).toMatchObject({ to: 5, range: { segments: [seg(2, 1, 5)] } });
    expect(await next(S2S3, 'PAGES', 1, 5)).toMatchObject({ to: 7, range: { segments: [seg(2, 6, 6), seg(3, 1, 1)] } }); // page 3 spans two surahs
    expect(await next(S2S3, 'PAGES', 1, 7)).toMatchObject({ to: 10, range: { segments: [seg(3, 2, 4)] } });
    expect(await next(S2S3, 'PAGES', 1, 2)).toMatchObject({ to: 5, range: { segments: [seg(2, 3, 5)] } });
    expect(await next(S2S3, 'PAGES', 2, 0)).toMatchObject({ to: 7 });
  });

  it('QUARTERS and SURAHS', async () => {
    expect(await next(S2S3, 'QUARTERS', 1, 0)).toMatchObject({ to: 1, range: { segments: [seg(2, 1, 1)] } });
    expect(await next(S2S3, 'QUARTERS', 1, 1)).toMatchObject({ to: 6, range: { segments: [seg(2, 2, 6)] } });
    expect(await next(S2S3, 'QUARTERS', 1, 6)).toMatchObject({ to: 9, range: { segments: [seg(3, 1, 3)] } });
    const reversed = { parts: [{ fromSurah: 3, toSurah: 3 }, { fromSurah: 1, toSurah: 1 }] };
    expect(await next(reversed, 'SURAHS', 1, 0)).toMatchObject({ to: 4, range: { segments: [seg(3, 1, 4)] } });
    expect(await next(reversed, 'SURAHS', 1, 4)).toMatchObject({ to: 7, range: { segments: [seg(1, 1, 3)] } });
    expect(await next(reversed, 'SURAHS', 5, 0)).toMatchObject({ to: 7 });
  });

  it('a position at or past the end starts from the beginning', async () => {
    expect((await next(S2S3, 'AYAHS', 2, 10)).range.segments).toEqual([seg(2, 1, 2)]);
  });
});
