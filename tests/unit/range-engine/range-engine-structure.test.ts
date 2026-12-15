import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import type { AyahDto, PageDto } from '../../../src/modules/21-quran-structure/public';
import { QuranRangeEngine, type QuranRangeRequest, type QuranRangeResult, type RangeDirection, type RangeUnit } from '../../../src/modules/22-quran-range-engine/public';
import { createQuranHarness } from '../../helpers/quran-service-harness';

/**
 * The engine over the full SYNTHETIC structure (114 surahs with the real Hafs ayah counts, 604 pages, 240 quarters, banner and basmala lines,
 * lines holding two ayahs, ayahs spanning lines; placeholder text). The surah/ayah counts are real, so the examples below are real facts.
 * The line/page/quarter layout is synthetic: those expectations come from independent brute-force oracles over the same data.
 */
const TOTAL = 6236;

async function setup() {
  const { service, importSynthetic } = createQuranHarness();
  await importSynthetic();
  const engine = new QuranRangeEngine(service);
  const ayahs: AyahDto[] = [];
  for (let g = 1; g <= TOTAL; g += 1) ayahs.push((await service.getAyahByGlobalPosition(g))!);
  const pages: PageDto[] = [];
  for (let p = 1; p <= 604; p += 1) pages.push((await service.getPage(p))!);
  const quarters = await service.listQuarters();
  return { service, engine, ayahs, pages, quarters };
}

const show = (r: QuranRangeResult): string => r.segments.map((s) => `${s.surah}:${s.firstAyah}-${s.lastAyah}`).join(' ');
const request = (unit: RangeUnit, direction: RangeDirection, amount: number, start: QuranRangeRequest['start']): QuranRangeRequest => ({ unit, direction, amount, start });
async function outcome(engine: QuranRangeEngine, req: QuranRangeRequest): Promise<{ first: number; last: number; start: number } | 'EXCEEDS'> {
  try {
    const r = await engine.calculate(req);
    return { first: r.first.globalPosition, last: r.last.globalPosition, start: r.start.globalPosition };
  } catch (error) {
    if (error instanceof AppError && error.code === 'QURAN_RANGE_EXCEEDS_QURAN') return 'EXCEEDS';
    throw error;
  }
}

/**
 * 0.89.0: an INDEPENDENT oracle for BACKWARD (the order of the surahs; each surah read forward from the start ayah to its end, then the previous
 * surah from its first ayah). For each surah part, the units it holds are listed from the ayahs themselves; the range ends at the last ayah of the
 * part that the final counted unit reaches. Returns the last ayah read, or EXCEEDS.
 */
function backwardOracle(unit: 'QUARTERS' | 'PAGES' | 'LINES', ayahs: readonly AyahDto[], pages: readonly PageDto[], g: number, amount: number): number | 'EXCEEDS' {
  let remaining = amount;
  let from = g;
  for (;;) {
    const surah = ayahs[from - 1]!.surah;
    const part = ayahs.filter((a) => a.surah === surah && a.globalPosition >= from);
    const lastOfPart = part[part.length - 1]!;
    if (unit === 'QUARTERS' || unit === 'PAGES') {
      const firstUnit = unit === 'QUARTERS' ? part[0]!.quarter : part[0]!.firstPage;
      const lastUnit = unit === 'QUARTERS' ? lastOfPart.quarter : lastOfPart.lastPage;
      const available = lastUnit - firstUnit + 1;
      if (remaining <= available) {
        const finalUnit = firstUnit + remaining - 1;
        return Math.max(...part.filter((a) => (unit === 'QUARTERS' ? a.quarter : a.firstPage) <= finalUnit).map((a) => a.globalPosition));
      }
      remaining -= available;
    } else {
      const lines = pages
        .flatMap((p) => p.lines)
        .filter((l) => l.kind === 'TEXT' && l.lastAyah!.globalPosition >= from && l.firstAyah!.globalPosition <= lastOfPart.globalPosition)
        .filter((l) => l.page > part[0]!.firstPage || (l.page === part[0]!.firstPage && l.line >= part[0]!.firstLine));
      if (remaining <= lines.length) return Math.min(lines[remaining - 1]!.lastAyah!.globalPosition, lastOfPart.globalPosition);
      remaining -= lines.length;
    }
    if (surah === 1) return 'EXCEEDS';
    from = ayahs.find((a) => a.surah === surah - 1)!.globalPosition;
  }
}

describe('the approved examples (real Hafs ayah counts)', () => {
  it('0.89.0: the owner\'s example: 10 AYAHS BACKWARD from Al-Baqarah 280 = Al-Baqarah 280-286 then Al-Fatiha 1-3', async () => {
    const { engine } = await setup();
    const r = await engine.calculate(request('AYAHS', 'BACKWARD', 10, { surah: 2, ayah: 280 }));
    expect(show(r)).toBe('2:280-286 1:1-3');
    expect(r.start).toMatchObject({ surah: 2, ayah: 280 });
    expect(r.end).toMatchObject({ surah: 1, ayah: 3 });
    expect(r.first).toMatchObject({ surah: 2, ayah: 280 });
    expect(r.last).toMatchObject({ surah: 1, ayah: 3 });
    expect(r.segments.map((s) => s.ayahCount)).toEqual([7, 3]);
    expect(r.totals.ayahs).toBe(10);
    // Al-Baqarah 1 with 10 ayahs BACKWARD stays inside Al-Baqarah: 1-10 (the case that was refused before 0.89.0)
    expect(show(await engine.calculate(request('AYAHS', 'BACKWARD', 10, { surah: 2, ayah: 1 })))).toBe('2:1-10');
    expect(show(await engine.calculate(request('AYAHS', 'BACKWARD', 10, { surah: 2 })))).toBe('2:1-10'); // a surah-only start = its first ayah
  });

  it('3 SURAHS BACKWARD from An-Nas = An-Nas, Al-Falaq and Al-Ikhlas, complete, in reading order', async () => {
    const { engine } = await setup();
    const r = await engine.calculate(request('SURAHS', 'BACKWARD', 3, { surah: 114 }));
    expect(show(r)).toBe('114:1-6 113:1-5 112:1-4');
    expect(r.segments.every((s) => s.complete)).toBe(true);
    expect(r.totals.surahs).toBe(3);
  });

  it('an explicit ayah anchors at that ayah: 10 AYAHS BACKWARD from 114:1 = An-Nas 1-6 then Al-Falaq 1-4', async () => {
    const { engine } = await setup();
    expect(show(await engine.calculate(request('AYAHS', 'BACKWARD', 10, { surah: 114, ayah: 1 })))).toBe('114:1-6 113:1-4');
  });

  it('one SURAH from anywhere inside Al-Baqarah is the complete Al-Baqarah (286 ayahs), never a partial range', async () => {
    const { engine } = await setup();
    for (const ayah of [1, 2, 142, 255, 286]) {
      for (const direction of ['FORWARD', 'BACKWARD'] as const) {
        const r = await engine.calculate(request('SURAHS', direction, 1, { surah: 2, ayah }));
        expect(show(r)).toBe('2:1-286');
        expect(r.start.ayah).toBe(ayah);
        expect(r.segments[0]!.complete).toBe(true);
      }
    }
  });

  it('crossing surah boundaries in both directions with real counts', async () => {
    const { engine } = await setup();
    expect(show(await engine.calculate(request('AYAHS', 'FORWARD', 10, { surah: 1, ayah: 5 })))).toBe('1:5-7 2:1-7');
    expect(show(await engine.calculate(request('AYAHS', 'BACKWARD', 290, { surah: 2, ayah: 3 })))).toBe('2:3-286 1:1-6');
    expect(show(await engine.calculate(request('AYAHS', 'FORWARD', TOTAL, { surah: 1, ayah: 1 }))).split(' ')).toHaveLength(114);
  });

  it('the Quran has exactly the documented boundaries (no wrap, no clamp)', async () => {
    const { engine } = await setup();
    expect(await outcome(engine, request('AYAHS', 'FORWARD', TOTAL + 1, { surah: 1, ayah: 1 }))).toBe('EXCEEDS');
    expect(await outcome(engine, request('AYAHS', 'FORWARD', 2, { surah: 114, ayah: 6 }))).toBe('EXCEEDS');
    expect(await outcome(engine, request('AYAHS', 'BACKWARD', 8, { surah: 1, ayah: 1 }))).toBe('EXCEEDS'); // Al-Fatiha has 7 ayahs and nothing before it
    expect(await outcome(engine, request('SURAHS', 'FORWARD', 115, { surah: 1 }))).toBe('EXCEEDS');
    expect(await outcome(engine, request('SURAHS', 'BACKWARD', 2, { surah: 1 }))).toBe('EXCEEDS');
    expect(show(await engine.calculate(request('SURAHS', 'FORWARD', 114, { surah: 1 }))).split(' ')).toHaveLength(114);
    expect(await outcome(engine, request('QUARTERS', 'FORWARD', 241, { surah: 1, ayah: 1 }))).toBe('EXCEEDS');
    expect(await outcome(engine, request('PAGES', 'FORWARD', 605, { surah: 1, ayah: 1 }))).toBe('EXCEEDS');
    expect(await outcome(engine, request('PAGES', 'BACKWARD', 100, { surah: 1, ayah: 1 }))).toBe('EXCEEDS');
  });

});

describe('independent oracles over every surah, page, quarter and line of the structure', () => {
  it('SURAHS: every start surah, both directions, several amounts', async () => {
    const { engine, service } = await setup();
    const surahs = await service.listSurahs();
    for (const s of surahs) {
      for (const amount of [1, 2, 5, 114]) {
        const forwardEnd = s.number + amount - 1;
        const got = await outcome(engine, request('SURAHS', 'FORWARD', amount, { surah: s.number }));
        if (forwardEnd > 114) expect(got).toBe('EXCEEDS');
        else expect(got).toMatchObject({ first: s.firstGlobalPosition, last: surahs[forwardEnd - 1]!.firstGlobalPosition + surahs[forwardEnd - 1]!.ayahCount - 1 });
        const backwardEnd = s.number - amount + 1; // 0.89.0: the start surah first, then the previous ones; `last` is the end of the earliest surah read
        const back = await outcome(engine, request('SURAHS', 'BACKWARD', amount, { surah: s.number }));
        if (backwardEnd < 1) expect(back).toBe('EXCEEDS');
        else expect(back).toMatchObject({ first: s.firstGlobalPosition, last: surahs[backwardEnd - 1]!.firstGlobalPosition + surahs[backwardEnd - 1]!.ayahCount - 1 });
      }
    }
  });

  it('QUARTERS: every ayah sampled, both directions, several amounts (BACKWARD: 0.89.0 oracle)', async () => {
    const { engine, ayahs, quarters } = await setup();
    const start = (q: number) => quarters[q - 1]!.start.globalPosition;
    for (let g = 1; g <= TOTAL; g += 53) {
      const a = ayahs[g - 1]!;
      for (const amount of [1, 2, 8, 240]) {
        const fwd = a.quarter + amount - 1;
        const got = await outcome(engine, request('QUARTERS', 'FORWARD', amount, { surah: a.surah, ayah: a.ayah }));
        if (fwd > 240) expect(got).toBe('EXCEEDS');
        else expect(got).toMatchObject({ first: g, last: fwd === 240 ? TOTAL : start(fwd + 1) - 1 });
        const back = await outcome(engine, request('QUARTERS', 'BACKWARD', amount, { surah: a.surah, ayah: a.ayah }));
        const expected = backwardOracle('QUARTERS', ayahs, [], g, amount);
        if (expected === 'EXCEEDS') expect(back, `${g} bwd ${amount}`).toBe('EXCEEDS');
        else expect(back, `${g} bwd ${amount}`).toMatchObject({ first: g, last: expected });
      }
    }
  });

  it('PAGES: every ayah sampled, both directions, several amounts (the range ends at the page\'s last/first ayah)', async () => {
    const { engine, ayahs, pages } = await setup();
    for (let g = 1; g <= TOTAL; g += 47) {
      const a = ayahs[g - 1]!;
      for (const amount of [1, 2, 7, 604]) {
        const endPage = a.firstPage + amount - 1;
        const got = await outcome(engine, request('PAGES', 'FORWARD', amount, { surah: a.surah, ayah: a.ayah }));
        if (endPage > 604) expect(got).toBe('EXCEEDS');
        else expect(got).toMatchObject({ first: g, last: pages[endPage - 1]!.lastAyah.globalPosition });
        const back = await outcome(engine, request('PAGES', 'BACKWARD', amount, { surah: a.surah, ayah: a.ayah }));
        const expected = backwardOracle('PAGES', ayahs, pages, g, amount);
        if (expected === 'EXCEEDS') expect(back, `${g} bwd ${amount}`).toBe('EXCEEDS');
        else expect(back, `${g} bwd ${amount}`).toMatchObject({ first: g, last: expected });
      }
    }
  });

  it('LINES: a flat list of ALL text lines is the oracle; banners and basmala lines are never counted', async () => {
    const { engine, ayahs, pages } = await setup();
    const text = pages.flatMap((p) => p.lines).filter((l) => l.kind === 'TEXT');
    expect(text.length).toBe(pages.flatMap((p) => p.lines).length - 114 - 112);
    const indexOf = (page: number, line: number) => text.findIndex((l) => l.page === page && l.line === line);
    for (let g = 1; g <= TOTAL; g += 31) {
      const a = ayahs[g - 1]!;
      const first = indexOf(a.firstPage, a.firstLine);
      expect(first).toBeGreaterThanOrEqual(0);
      for (const amount of [1, 2, 5, 15, 40, 100]) {
        const fwd = first + amount - 1;
        const got = await outcome(engine, request('LINES', 'FORWARD', amount, { surah: a.surah, ayah: a.ayah }));
        if (fwd >= text.length) expect(got, `${g} fwd ${amount}`).toBe('EXCEEDS');
        else expect(got, `${g} fwd ${amount}`).toMatchObject({ first: g, last: text[fwd]!.lastAyah!.globalPosition });
        const back = await outcome(engine, request('LINES', 'BACKWARD', amount, { surah: a.surah, ayah: a.ayah }));
        const expected = backwardOracle('LINES', ayahs, pages, g, amount);
        if (expected === 'EXCEEDS') expect(back, `${g} bwd ${amount}`).toBe('EXCEEDS');
        else expect(back, `${g} bwd ${amount}`).toMatchObject({ first: g, last: expected });
      }
    }
  });
});

describe('invariants that hold for every unit, direction and start', () => {
  it('segments are in reading order, contiguous inside their surahs, and add up to the totals', async () => {
    const { engine, ayahs } = await setup();
    const units: RangeUnit[] = ['SURAHS', 'AYAHS', 'QUARTERS', 'PAGES', 'LINES'];
    for (const unit of units) {
      for (const direction of ['FORWARD', 'BACKWARD'] as const) {
        for (let g = 1; g <= TOTAL; g += 211) {
          const a = ayahs[g - 1]!;
          let r: QuranRangeResult;
          try {
            r = await engine.calculate(request(unit, direction, 3, { surah: a.surah, ayah: a.ayah }));
          } catch (error) {
            expect((error as AppError).code).toBe('QURAN_RANGE_EXCEEDS_QURAN');
            continue;
          }
          expect(r.segments.reduce((sum, s) => sum + s.ayahCount, 0)).toBe(r.totals.ayahs);
          if (direction === 'FORWARD') expect(r.totals.ayahs).toBe(r.last.globalPosition - r.first.globalPosition + 1);
          expect(r.totals.surahs).toBe(r.segments.length);
          // segments are in READING order: surahs ascend going FORWARD and descend going BACKWARD (0.89.0); every surah is read forward
          r.segments.forEach((s, i) => {
            expect(s.ayahCount).toBe(s.lastAyah - s.firstAyah + 1);
            if (i > 0) expect(s.surah).toBe(r.segments[i - 1]!.surah + (direction === 'FORWARD' ? 1 : -1));
            if (i > 0) expect(s.firstAyah).toBe(1);
            if (i < r.segments.length - 1) expect(s.lastAyah).toBe(ayahs.filter((x) => x.surah === s.surah).length);
          });
          expect(r.first).toMatchObject({ surah: r.segments[0]!.surah, ayah: r.segments[0]!.firstAyah });
          expect(r.last).toMatchObject({ surah: r.segments[r.segments.length - 1]!.surah, ayah: r.segments[r.segments.length - 1]!.lastAyah });
          // the range begins at the start ayah (SURAHS: at the start of its surah) and ends at its last ayah read
          expect(r.end.globalPosition).toBe(r.last.globalPosition);
          if (unit !== 'SURAHS') expect(r.first.globalPosition).toBe(r.start.globalPosition);
        }
      }
    }
  });

  it('chaining ranges (next start = the ayah after the end) walks the whole Quran exactly once: AYAHS, QUARTERS, PAGES, SURAHS and LINES, FORWARD', async () => {
    const { engine, ayahs } = await setup();
    for (const [unit, amount] of [['AYAHS', 100], ['QUARTERS', 1], ['PAGES', 1], ['SURAHS', 3], ['LINES', 9]] as const) {
      const covered: number[] = [];
      let next = 1;
      while (next <= TOTAL) {
        const a = ayahs[next - 1]!;
        let r: QuranRangeResult;
        try {
          r = await engine.calculate(request(unit, 'FORWARD', amount, { surah: a.surah, ayah: a.ayah }));
        } catch (error) {
          expect((error as AppError).code).toBe('QURAN_RANGE_EXCEEDS_QURAN');
          r = await engine.calculate(request(unit, 'FORWARD', 1, { surah: a.surah, ayah: a.ayah })); // the tail: one unit at a time
        }
        expect(r.first.globalPosition).toBe(next);
        for (let g = r.first.globalPosition; g <= r.last.globalPosition; g += 1) covered.push(g);
        next = r.last.globalPosition + 1;
        if (unit === 'SURAHS') expect(r.segments.every((s) => s.complete)).toBe(true);
        if (unit === 'SURAHS') expect(r.first.ayah).toBe(1);
      }
      expect(covered).toHaveLength(TOTAL);
      expect(covered.every((g, i) => g === i + 1)).toBe(true);
    }
  });

  it('0.89.0: chaining BACKWARD (next start = the ayah after the end, or the first ayah of the previous surah) walks every surah, last to first, exactly once', async () => {
    const { engine, ayahs, service } = await setup();
    const surahs = await service.listSurahs();
    for (const [unit, amount] of [['AYAHS', 100], ['QUARTERS', 1], ['PAGES', 1], ['LINES', 9]] as const) {
      const covered: number[] = [];
      let next = surahs[113]!.firstGlobalPosition; // the first ayah of An-Nas
      let done = false;
      while (!done) {
        const a = ayahs[next - 1]!;
        let r: QuranRangeResult;
        try {
          r = await engine.calculate(request(unit, 'BACKWARD', amount, { surah: a.surah, ayah: a.ayah }));
        } catch (error) {
          expect((error as AppError).code).toBe('QURAN_RANGE_EXCEEDS_QURAN');
          r = await engine.calculate(request(unit, 'BACKWARD', 1, { surah: a.surah, ayah: a.ayah }));
        }
        expect(r.first.globalPosition).toBe(next);
        for (const seg of r.segments) {
          const base = surahs[seg.surah - 1]!.firstGlobalPosition - 1;
          for (let ayah = seg.firstAyah; ayah <= seg.lastAyah; ayah += 1) covered.push(base + ayah);
        }
        const last = r.last;
        const surah = surahs[last.surah - 1]!;
        if (last.ayah < surah.ayahCount) next = last.globalPosition + 1;
        else if (last.surah > 1) next = surahs[last.surah - 2]!.firstGlobalPosition;
        else done = true;
      }
      const expected = [...surahs].reverse().flatMap((s) => Array.from({ length: s.ayahCount }, (_, i) => s.firstGlobalPosition + i));
      expect(covered, unit).toEqual(expected);
    }
  });
});
