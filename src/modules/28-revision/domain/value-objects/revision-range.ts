import type { QuranRangeResult, RangeDirection, RangeUnit } from '../../../22-quran-range-engine/public';

export interface AyahRef {
  readonly surah: number;
  readonly ayah: number;
}
export interface RangeSegment {
  readonly surah: number;
  readonly firstAyah: number;
  readonly lastAyah: number;
}

/** The units a revision range may be entered in (Master Specification §49 and the approved Module 28 decisions). LINES is not offered for revision. */
export const REVISION_UNITS = ['AYAHS', 'PAGES', 'QUARTERS', 'SURAHS'] as const;
export type RevisionUnit = (typeof REVISION_UNITS)[number];

/**
 * What the Teacher entered, kept as entered (historical context):
 *  - START_UNIT_AMOUNT: `start` is a number whose meaning depends on the unit (AYAHS: the ayah number inside `surah`, which is then required; PAGES: the Mushaf page;
 *    QUARTERS: the quarter number; SURAHS: the surah number), `amount` units, `direction`.
 *  - FROM_SURAH_TO_SURAH: complete surahs from `fromSurah` to `toSurah`, both included; FORWARD when fromSurah <= toSurah, BACKWARD otherwise.
 */
export type SingleRevisionRangeInput =
  | { readonly form: 'START_UNIT_AMOUNT'; readonly unit: RevisionUnit; readonly surah: number | null; readonly start: number; readonly amount: number; readonly direction: RangeDirection }
  | { readonly form: 'FROM_SURAH_TO_SURAH'; readonly fromSurah: number; readonly toSurah: number };
/**
 * 0.93.0 (owner decision of 2026-12-20): a revision range may be made of SEVERAL parts (e.g. "سورة فاطر + من الجمعة إلى التحريم"), each one of the two forms above,
 * at most MAX_RANGE_PARTS, never overlapping. The parts are kept in the order entered.
 */
export type RevisionRangeInput = SingleRevisionRangeInput | { readonly form: 'MULTI_PART'; readonly parts: readonly SingleRevisionRangeInput[] };

/** 0.93.0: the most parts one revision range may be entered in. */
export const MAX_RANGE_PARTS = 10;

/**
 * A revision range: what was entered (`input`), the Module 22 request it was translated to (`request`: always a surah/ayah anchor, a unit, an amount, a direction) and the
 * result Module 22 calculated (first/last ayah in Quran order, per-surah segments). Stored as a snapshot, so history never changes.
 */
export interface RevisionRange {
  readonly input: RevisionRangeInput;
  readonly request: { readonly start: { readonly surah: number; readonly ayah: number | null }; readonly unit: RangeUnit; readonly amount: number; readonly direction: RangeDirection };
  readonly first: AyahRef;
  readonly last: AyahRef;
  readonly segments: readonly RangeSegment[];
  readonly ayahCount: number;
  /**
   * 0.93.0: present ONLY for a range of several parts (`input.form` MULTI_PART): each part exactly as Module 22 calculated it, in the order entered. The fields above then
   * describe the whole: `segments` = the parts' segments one after the other (each part in its own reading order), `first` = the first ayah of the first part, `last` = the
   * last ayah of the last part, `ayahCount` = the sum, `request` = the first part's request.
   */
  readonly parts?: readonly RevisionRange[];
}

export function toRevisionRange(input: SingleRevisionRangeInput, result: QuranRangeResult): RevisionRange {
  return {
    input,
    request: { start: { surah: result.request.start.surah, ayah: result.request.start.ayah }, unit: result.request.unit, amount: result.request.amount, direction: result.request.direction },
    first: { surah: result.first.surah, ayah: result.first.ayah },
    last: { surah: result.last.surah, ayah: result.last.ayah },
    segments: result.segments.map((s) => ({ surah: s.surah, firstAyah: s.firstAyah, lastAyah: s.lastAyah })),
    ayahCount: result.totals.ayahs,
  };
}

/**
 * 0.93.0: one range made of several already-calculated parts (see `RevisionRange.parts`). One part is returned as it is (no MULTI_PART wrapper). The caller has checked the
 * parts do not overlap (`overlappingParts`).
 */
export function combineRevisionRanges(parts: readonly RevisionRange[]): RevisionRange {
  if (parts.length === 0) throw new Error('a revision range needs at least one part');
  if (parts.length === 1) return parts[0]!;
  const singles = parts.map((p) => p.input).filter((i): i is SingleRevisionRangeInput => i.form !== 'MULTI_PART');
  if (singles.length !== parts.length) throw new Error('a revision range part cannot itself have parts');
  return {
    input: { form: 'MULTI_PART', parts: singles },
    request: parts[0]!.request,
    first: parts[0]!.first,
    last: parts[parts.length - 1]!.last,
    segments: parts.flatMap((p) => p.segments),
    ayahCount: parts.reduce((sum, p) => sum + p.ayahCount, 0),
    parts,
  };
}

/** 0.93.0: the indexes (0-based) of two parts that cover a common ayah, or undefined when no two parts overlap. */
export function overlappingParts(parts: readonly RevisionRange[]): readonly [number, number] | undefined {
  for (let i = 0; i < parts.length; i += 1) {
    for (let j = i + 1; j < parts.length; j += 1) {
      for (const a of parts[i]!.segments) {
        for (const b of parts[j]!.segments) if (a.surah === b.surah && a.firstAyah <= b.lastAyah && b.firstAyah <= a.lastAyah) return [i, j];
      }
    }
  }
  return undefined;
}

/** The ayahs a range covers, per surah, as sorted, merged intervals (`surah:first-last`): the same ayahs always give the same keys, whatever parts or forms produced them. */
function coverageKeys(range: RevisionRange): string[] {
  const bySurah = new Map<number, Array<[number, number]>>();
  for (const s of range.segments) {
    const list = bySurah.get(s.surah) ?? [];
    list.push([s.firstAyah, s.lastAyah]);
    bySurah.set(s.surah, list);
  }
  const keys: string[] = [];
  for (const surah of [...bySurah.keys()].sort((x, y) => x - y)) {
    const merged: Array<[number, number]> = [];
    for (const [first, last] of bySurah.get(surah)!.sort((x, y) => x[0] - y[0])) {
      const top = merged[merged.length - 1];
      if (top && first <= top[1] + 1) top[1] = Math.max(top[1], last);
      else merged.push([first, last]);
    }
    for (const [first, last] of merged) keys.push(`${surah}:${first}-${last}`);
  }
  return keys;
}

/** Two ranges are the SAME when they cover exactly the same ayahs (whatever form, unit, direction or parts produced them). */
export function sameQuranRange(a: RevisionRange, b: RevisionRange): boolean {
  // 0.89.0: compared as SETS of per-surah parts (a BACKWARD range lists its surahs in reading order). 0.93.0: adjacent parts of one surah are merged first, so a range
  // entered in several parts equals the same ayahs entered in one.
  const left = coverageKeys(a);
  const right = coverageKeys(b);
  return left.length === right.length && left.every((k, i) => k === right[i]);
}

/** 0.93.0: where an assignment comes from. MANUAL: the Teacher defined it. SYLLABUS: the system took the next portion of the revision syllabus. SYLLABUS_REPEAT: the Teacher marked a repeat, so the system gave the same assignment again. */
export const ASSIGNMENT_ORIGINS = ['MANUAL', 'SYLLABUS', 'SYLLABUS_REPEAT'] as const;
export type AssignmentOrigin = (typeof ASSIGNMENT_ORIGINS)[number];

export const ASSIGNMENT_STATUSES = ['ACTIVE', 'CANCELLED'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
export const ASSIGNMENT_ACTIONS = ['DEFINED', 'MODIFIED', 'CANCELLED'] as const;
export type AssignmentAction = (typeof ASSIGNMENT_ACTIONS)[number];

export const MAX_BATCH_RECORDS = 200;
export const MAX_REASON_LENGTH = 500;
/** Key of the shared (group-wide) assignment of a GROUP-mode group; an INDIVIDUAL assignment uses the student id. */
export const GROUP_SUBJECT_KEY = 'GROUP';
