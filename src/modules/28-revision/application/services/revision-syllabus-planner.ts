import type { QuranRangeSource } from '../../../22-quran-range-engine/public';
import type { RangeSegment, RevisionRange, RevisionUnit } from '../../domain/value-objects/revision-range';
import type { RevisionRangeResolver } from './revision-range-resolver';

export interface RevisionSyllabusPlannerDeps {
  /** Turns the chosen ayahs into a stored range through Module 22 (the only place a range is calculated). */
  readonly ranges: Pick<RevisionRangeResolver, 'resolveSegments'>;
  /** Module 21's read-only lookup: the page and the quarter of an ayah (read only for the PAGES and QUARTERS units). */
  readonly quran: Pick<QuranRangeSource, 'getAyah'>;
}

/** What `next` needs of a syllabus. */
export interface SyllabusCursor {
  readonly range: RevisionRange;
  readonly unit: RevisionUnit;
  readonly amount: number;
  readonly position: number;
}

/** The next portion: its range and where the syllabus stands after it (an ayah count in the syllabus order; equal to the syllabus size at its end). */
export interface SyllabusPortion {
  readonly range: RevisionRange;
  readonly to: number;
}

/**
 * 0.93.0 (owner decisions of 2026-12-20): the next portion of a revision syllabus. The syllabus is read in its own order: its segments one after the other (each part as entered,
 * each part in its reading order). From `position` (the ayahs already given) it takes `amount` units:
 *   AYAHS    each ayah is one unit;
 *   SURAHS   a run of ayahs of the same surah is one unit;
 *   PAGES    a run of ayahs that begin on the same Mushaf page is one unit (an ayah belongs to the page it begins on);
 *   QUARTERS a run of ayahs of the same quarter is one unit.
 * A portion may continue from one part into the next. It never goes past the end of the syllabus: the last portion may be shorter, and the next one starts again from the
 * beginning (the caller moves the position back to 0). A position that starts inside a page / quarter / surah counts the rest of it as the first unit.
 */
export class RevisionSyllabusPlanner {
  constructor(private readonly deps: RevisionSyllabusPlannerDeps) {}

  async next(cursor: SyllabusCursor): Promise<SyllabusPortion> {
    const total = cursor.range.segments.reduce((sum, s) => sum + (s.lastAyah - s.firstAyah + 1), 0);
    const start = cursor.position > 0 && cursor.position < total ? cursor.position : 0;
    const chosen: Array<{ surah: number; firstAyah: number; lastAyah: number }> = [];
    let offset = 0;
    let taken = 0;
    let units = 0;
    let lastKey: string | undefined;
    outer: for (const segment of cursor.range.segments) {
      const length = segment.lastAyah - segment.firstAyah + 1;
      if (offset + length <= start) {
        offset += length;
        continue;
      }
      const from = segment.firstAyah + Math.max(0, start - offset);
      offset += length;
      for (let ayah = from; ayah <= segment.lastAyah; ayah += 1) {
        const key = await this.keyOf(cursor.unit, segment.surah, ayah);
        if (key !== lastKey) {
          units += 1;
          if (units > cursor.amount) break outer;
          lastKey = key;
        }
        const top = chosen[chosen.length - 1];
        if (top && top.surah === segment.surah && top.lastAyah === ayah - 1) top.lastAyah = ayah;
        else chosen.push({ surah: segment.surah, firstAyah: ayah, lastAyah: ayah });
        taken += 1;
      }
    }
    const segments: RangeSegment[] = chosen.map((c) => ({ surah: c.surah, firstAyah: c.firstAyah, lastAyah: c.lastAyah }));
    return { range: await this.deps.ranges.resolveSegments(segments), to: start + taken };
  }

  private async keyOf(unit: RevisionUnit, surah: number, ayah: number): Promise<string> {
    if (unit === 'AYAHS') return `${surah}:${ayah}`;
    if (unit === 'SURAHS') return String(surah);
    const found = await this.deps.quran.getAyah(surah, ayah);
    if (!found) return `${surah}:${ayah}`;
    return unit === 'PAGES' ? `p${found.firstPage}` : `q${found.quarter}`;
  }
}
