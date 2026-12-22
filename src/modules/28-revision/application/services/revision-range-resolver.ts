import { rangeError, type QuranRangeEngine, type QuranRangeRequest, type QuranRangeSource, type RangeDirection } from '../../../22-quran-range-engine/public';
import { revisionError } from '../../domain/errors/revision-errors';
import {
  MAX_RANGE_PARTS, REVISION_UNITS, combineRevisionRanges, overlappingParts, toRevisionRange, type RangeSegment, type RevisionRange, type RevisionUnit, type SingleRevisionRangeInput,
} from '../../domain/value-objects/revision-range';

export interface RevisionRangeResolverDeps {
  /** Module 22: the ONLY place a range is validated and calculated (unchanged). */
  readonly engine: Pick<QuranRangeEngine, 'calculate'>;
  /** Module 21's read-only lookup, exactly the subset Module 22 itself reads: used only to find the ayah a page or a quarter starts at. */
  readonly quran: Pick<QuranRangeSource, 'listSurahs' | 'getAyah' | 'getAyahByGlobalPosition' | 'listQuarters' | 'getPage'>;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
const isDirection = (v: unknown): v is RangeDirection => v === 'FORWARD' || v === 'BACKWARD';
const asObject = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
/** The fields of forms A and B: a range of several parts carries none of them itself. */
const FORM_KEYS = ['unit', 'start', 'amount', 'direction', 'surah', 'fromSurah', 'toSurah'] as const;

/**
 * Turns what a Teacher entered for a REVISION range into a Module 22 request and calculates it there (Module 22 is not changed). Two forms (approved Module 28 decisions):
 *  A. START_UNIT_AMOUNT `{ unit, surah?, start, amount, direction }`: the meaning of `start` depends on the unit.
 *       AYAHS    `start` = the ayah number inside `surah` (surah is required)        -> anchor { surah, ayah: start }
 *       SURAHS   `start` = the surah number in Mushaf order (no surah field)          -> anchor { surah: start }   (the engine counts whole surahs)
 *       PAGES    `start` = the Mushaf page number (no surah field)                     -> anchor = the first ayah that BEGINS on that page
 *       QUARTERS `start` = the quarter number 1..240 (no surah field)                  -> anchor = the first ayah of that quarter
 *     (0.89.0: the same anchor in both directions, because every surah is read forward; BACKWARD only changes the ORDER of the surahs, Module 22.)
 *     0.89.0: the direction is the GROUP's progression, passed by the service; a `direction` in the input is then ignored.
 *  B. FROM_SURAH_TO_SURAH `{ fromSurah, toSurah }`: complete surahs, both ends included -> unit SURAHS, start = fromSurah, amount = |to - from| + 1, FORWARD when from <= to, else BACKWARD.
 * 0.93.0 (owner decision of 2026-12-20): C. SEVERAL PARTS `{ parts: [ <A or B>, ... ] }`: 1..MAX_RANGE_PARTS parts, each of form A or B (no nested parts), never two parts covering a
 * common ayah. Each part is calculated by Module 22 exactly as on its own; one part gives that part's range (no MULTI_PART wrapper).
 * The anchor of a page or quarter is chosen so that Module 22's rule "the unit that contains the anchor is the first one counted" counts exactly the page/quarter that was asked
 * for (an ayah that starts on the previous page and runs into the requested one is therefore not the anchor; the official edition never lets an ayah cross a page).
 */
export class RevisionRangeResolver {
  constructor(private readonly deps: RevisionRangeResolverDeps) {}

  /** `direction`: the group's progression (0.89.0); it replaces whatever direction the input carries (the FROM_SURAH_TO_SURAH form keeps its own). */
  async resolve(input: unknown, direction?: RangeDirection): Promise<RevisionRange> {
    const r = asObject(input);
    if (r !== undefined && r.parts !== undefined) return this.resolveParts(r, direction);
    return this.resolveSingle(input, direction);
  }

  /**
   * 0.93.0: the range covering exactly these per-surah segments, in this order (used for the revision syllabus portions). Each segment becomes one AYAHS part
   * `{ surah, start: firstAyah, amount }` read FORWARD inside its surah and is calculated by Module 22 like any other range; the parts never overlap (the caller's segments do not).
   */
  async resolveSegments(segments: readonly RangeSegment[]): Promise<RevisionRange> {
    const parts: RevisionRange[] = [];
    for (const seg of segments) {
      parts.push(await this.resolveSingle({ unit: 'AYAHS', surah: seg.surah, start: seg.firstAyah, amount: seg.lastAyah - seg.firstAyah + 1, direction: 'FORWARD' }));
    }
    return combineRevisionRanges(parts);
  }

  private async resolveParts(r: Record<string, unknown>, direction?: RangeDirection): Promise<RevisionRange> {
    if (FORM_KEYS.some((key) => r[key] !== undefined)) throw revisionError('REVISION_RANGE_FORM_INVALID');
    const raw = r.parts;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RANGE_PARTS) throw revisionError('REVISION_RANGE_PARTS_INVALID', { max: MAX_RANGE_PARTS }, { max: MAX_RANGE_PARTS });
    const parts: RevisionRange[] = [];
    for (const part of raw) {
      if (asObject(part)?.parts !== undefined) throw revisionError('REVISION_RANGE_PARTS_INVALID', { max: MAX_RANGE_PARTS }, { max: MAX_RANGE_PARTS });
      parts.push(await this.resolveSingle(part, direction));
    }
    const overlap = overlappingParts(parts);
    if (overlap) throw revisionError('REVISION_RANGE_PARTS_OVERLAP', { parts: [overlap[0] + 1, overlap[1] + 1] });
    return combineRevisionRanges(parts);
  }

  private async resolveSingle(input: unknown, direction?: RangeDirection): Promise<RevisionRange> {
    const r = asObject(input);
    // Only the START_UNIT_AMOUNT form takes the group's direction; an empty or FROM_SURAH_TO_SURAH input is left as it is (its own errors stay the same).
    const startForm = r !== undefined && r.fromSurah === undefined && r.toSurah === undefined && (r.unit !== undefined || r.start !== undefined || r.amount !== undefined || r.surah !== undefined);
    const raw = direction !== undefined && startForm ? { ...r, direction } : input;
    const parsed = this.parse(raw);
    const request = await this.toEngineRequest(parsed);
    return toRevisionRange(parsed, await this.deps.engine.calculate(request));
  }

  private parse(input: unknown): SingleRevisionRangeInput {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) throw revisionError('REVISION_RANGE_REQUIRED');
    const r = input as Record<string, unknown>;
    const hasFromTo = r.fromSurah !== undefined || r.toSurah !== undefined;
    const hasStartForm = r.unit !== undefined || r.start !== undefined || r.amount !== undefined || r.direction !== undefined || r.surah !== undefined;
    if (hasFromTo === hasStartForm) throw revisionError('REVISION_RANGE_FORM_INVALID');
    if (hasFromTo) {
      if (!isInt(r.fromSurah) || !isInt(r.toSurah)) throw rangeError('QURAN_RANGE_START_INVALID');
      return { form: 'FROM_SURAH_TO_SURAH', fromSurah: r.fromSurah, toSurah: r.toSurah };
    }
    if (typeof r.unit !== 'string' || !(REVISION_UNITS as readonly string[]).includes(r.unit)) {
      throw typeof r.unit === 'string' && ['LINES'].includes(r.unit) ? revisionError('REVISION_UNIT_NOT_SUPPORTED', { allowed: REVISION_UNITS }) : rangeError('QURAN_RANGE_UNIT_INVALID', { allowed: REVISION_UNITS });
    }
    if (!isDirection(r.direction)) throw rangeError('QURAN_RANGE_DIRECTION_INVALID', { allowed: ['FORWARD', 'BACKWARD'] });
    if (!isInt(r.amount)) throw rangeError('QURAN_RANGE_AMOUNT_INVALID');
    if (!isInt(r.start)) throw rangeError('QURAN_RANGE_START_INVALID');
    const unit = r.unit as RevisionUnit;
    if (unit === 'AYAHS') {
      if (!isInt(r.surah)) throw revisionError('REVISION_SURAH_REQUIRED');
    } else if (r.surah !== undefined && r.surah !== null) {
      throw revisionError('REVISION_SURAH_NOT_ALLOWED');
    }
    return { form: 'START_UNIT_AMOUNT', unit, surah: unit === 'AYAHS' ? (r.surah as number) : null, start: r.start, amount: r.amount, direction: r.direction };
  }

  private async toEngineRequest(input: SingleRevisionRangeInput): Promise<QuranRangeRequest> {
    const { quran } = this.deps;
    if (input.form === 'FROM_SURAH_TO_SURAH') {
      const surahs = await quran.listSurahs();
      if (input.fromSurah > surahs.length || input.toSurah > surahs.length) throw rangeError('QURAN_RANGE_START_INVALID');
      return { start: { surah: input.fromSurah }, unit: 'SURAHS', amount: Math.abs(input.toSurah - input.fromSurah) + 1, direction: input.fromSurah <= input.toSurah ? 'FORWARD' : 'BACKWARD' };
    }
    const common = { unit: input.unit, amount: input.amount, direction: input.direction } as const;
    if (input.unit === 'AYAHS') return { ...common, start: { surah: input.surah as number, ayah: input.start } };
    if (input.unit === 'SURAHS') return { ...common, start: { surah: input.start } };
    if (input.unit === 'PAGES') return { ...common, start: await this.pageAnchor(input.start) };
    return { ...common, start: await this.quarterAnchor(input.start) };
  }

  /** The first ayah that BEGINS on the page (0.89.0: both directions). */
  private async pageAnchor(page: number): Promise<{ surah: number; ayah: number }> {
    const { quran } = this.deps;
    const found = await quran.getPage(page);
    if (!found) throw rangeError('QURAN_RANGE_START_INVALID');
    const ayah = await quran.getAyah(found.firstAyah.surah, found.firstAyah.ayah);
    if (!ayah) throw rangeError('QURAN_RANGE_START_INVALID');
    if (ayah.firstPage >= page) return { surah: ayah.surah, ayah: ayah.ayah };
    // The first ayah runs across the page boundary: the anchor is the next ayah, which really begins on the requested page.
    const neighbour = await quran.getAyahByGlobalPosition(ayah.globalPosition + 1);
    if (!neighbour || neighbour.firstPage !== page) throw rangeError('QURAN_RANGE_START_INVALID');
    return { surah: neighbour.surah, ayah: neighbour.ayah };
  }

  /** The first ayah of the quarter (0.89.0: both directions). */
  private async quarterAnchor(quarter: number): Promise<{ surah: number; ayah: number }> {
    const found = (await this.deps.quran.listQuarters()).find((q) => q.quarter === quarter);
    if (!found) throw rangeError('QURAN_RANGE_START_INVALID');
    return { surah: found.start.surah, ayah: found.start.ayah };
  }
}
