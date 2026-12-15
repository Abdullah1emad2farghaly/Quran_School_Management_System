import type { AyahDto, AyahRefDto, LineDto, PageDto, SurahDto } from '../../../21-quran-structure/public';
import { rangeError } from '../../domain/errors/range-errors';
import { parseRangeRequest, type ParsedRangeRequest, type QuranRangeRequest } from '../../domain/value-objects/range-request';
import type { QuranRangeResult, QuranRangeSegment, QuranRangeTotals } from '../dto/range-dto';
import type { QuranRangeSource } from '../ports/quran-range-source';

/** The first and last ayah (global position, 1..6236 in the canonical order) of a range, in Quran order. */
interface Span {
  readonly first: number;
  readonly last: number;
}

/**
 * THE Quran Range Engine (Master Specification §47): Start Position + Unit + Amount + Direction -> End Position + Generated Range.
 *
 * A calculation over the read-only Module 21 data. It stores nothing, keeps no state between calls, and is deterministic: the same request over
 * the same imported Quran always gives the same answer. Ranges are always WHOLE AYAHS, may cross surahs, and are reported as per-surah segments in
 * Quran order whatever the direction.
 *
 * Approved rules (docs/QURAN-RANGE-ENGINE.md):
 *  - Start. `{ surah, ayah }` anchors at that ayah. `{ surah }` (no ayah) anchors at the surah's FIRST ayah (0.89.0: in BOTH directions).
 *  - FORWARD begins at the anchor ayah and moves toward the end of the Quran (the rules below).
 *  - BACKWARD (0.89.0, owner decision of 2026-12-15): the direction is the ORDER OF THE SURAHS, never of the ayahs. The range begins at the anchor ayah and
 *    reads its surah FORWARD to the surah's end; what is left of the amount continues from the FIRST ayah of the PREVIOUS surah (and so on). Every unit is
 *    counted inside each surah: the part of a page / quarter that belongs to the surah counts as one page / quarter, lines are the surah's text lines.
 *    The segments are listed in READING order (e.g. البقرة 280-286 then الفاتحة 1-3); `first` / `last` are the first and last ayah READ. Past الفاتحة:
 *    QURAN_RANGE_EXCEEDS_QURAN. Totals add up per segment (a page shared by two surahs counts in each).
 *  - AYAHS: the amount of ayahs, the anchor included.
 *  - SURAHS: complete surahs. The surah containing the anchor is the first one counted, in full (never a partial range from the start ayah).
 *  - QUARTERS / PAGES: the unit that contains the anchor is the first one counted (FORWARD: the quarter/page of the anchor's first line/ayah start;
 *    BACKWARD: its last). The range finishes at the end of the final counted unit in the direction of travel. A boundary that falls inside an ayah is
 *    rounded OUT to the whole ayah (an ayah that continues onto the next page is included).
 *  - LINES: only TEXT lines are counted (surah banners and basmala lines never are). FORWARD counts from the FIRST line of the anchor ayah, BACKWARD from its
 *    LAST line. The boundary is rounded out to the whole ayah touched by the last counted line (a line shared by two ayahs includes both).
 *  - Past the first or last position of the Quran the request is rejected with QURAN_RANGE_EXCEEDS_QURAN: no wrap-around and no clamping.
 */
export class QuranRangeEngine {
  constructor(private readonly source: QuranRangeSource) {}

  async calculate(input: QuranRangeRequest): Promise<QuranRangeResult> {
    const request = parseRangeRequest(input);
    const run = new Calculation(this.source, request);
    return run.execute();
  }
}

class Calculation {
  private readonly pages = new Map<number, PageDto | undefined>();
  private readonly ayahs = new Map<number, AyahDto>();
  private surahs: readonly SurahDto[] = [];

  constructor(
    private readonly source: QuranRangeSource,
    private readonly request: ParsedRangeRequest,
  ) {}

  async execute(): Promise<QuranRangeResult> {
    const { request } = this;
    this.surahs = [...(await this.source.listSurahs())].sort((a, b) => a.number - b.number);
    const anchor = await this.resolveAnchor();
    if (request.direction === 'BACKWARD') return this.executeBySurahs(anchor);
    const span = await this.spanOf(anchor);
    const first = this.refOf(span.first);
    const last = this.refOf(span.last);
    return {
      request: { unit: request.unit, direction: request.direction, amount: request.amount, start: { surah: request.surah, ayah: request.ayah } },
      start: this.refOf(anchor.globalPosition),
      end: request.direction === 'FORWARD' ? last : first,
      first,
      last,
      segments: this.segmentsOf(span),
      totals: await this.totalsOf(span),
    };
  }

  // ---- start position -------------------------------------------------------------------------------------------------------------------------------

  private async resolveAnchor(): Promise<AyahDto> {
    const { surah: surahNumber, ayah } = this.request;
    const surah = this.surahs.find((s) => s.number === surahNumber);
    if (!surah) throw rangeError('QURAN_RANGE_START_INVALID');
    const anchor =
      ayah !== null
        ? await this.source.getAyah(surahNumber, ayah)
        : await this.source.getAyahByGlobalPosition(surah.firstGlobalPosition);
    if (!anchor) throw rangeError('QURAN_RANGE_START_INVALID');
    this.ayahs.set(anchor.globalPosition, anchor);
    return anchor;
  }

  // ---- BACKWARD (0.89.0): surahs in descending order, each surah read forward ---------------------------------------------------------------------------

  private async executeBySurahs(anchor: AyahDto): Promise<QuranRangeResult> {
    const { request } = this;
    const spans: Span[] = [];
    let remaining = request.amount;
    let surahNumber = anchor.surah;
    // SURAHS always counts the anchor's surah in full (as FORWARD does); the other units start at the anchor ayah.
    let from = request.unit === 'SURAHS' ? await this.ayah(this.surahOf(surahNumber).firstGlobalPosition) : anchor;
    for (;;) {
      const surah = this.surahOf(surahNumber);
      const surahLast = surah.firstGlobalPosition + surah.ayahCount - 1;
      const step = await this.advanceInSurah(from, surahLast, remaining);
      if (step.end !== undefined) {
        spans.push({ first: from.globalPosition, last: step.end });
        break;
      }
      spans.push({ first: from.globalPosition, last: surahLast });
      remaining -= step.used;
      const previous = this.surahs.find((s) => s.number === surahNumber - 1);
      if (!previous) throw this.exceeds('BEGINNING_OF_QURAN');
      surahNumber = previous.number;
      from = await this.ayah(previous.firstGlobalPosition);
    }
    const segments = spans.flatMap((span) => this.segmentsOf(span));
    const totals = await Promise.all(spans.map((span) => this.totalsOf(span)));
    const first = this.refOf(spans[0]!.first);
    const last = this.refOf(spans[spans.length - 1]!.last);
    return {
      request: { unit: request.unit, direction: request.direction, amount: request.amount, start: { surah: request.surah, ayah: request.ayah } },
      start: this.refOf(anchor.globalPosition),
      end: last,
      first,
      last,
      segments,
      totals: {
        ayahs: totals.reduce((n, t) => n + t.ayahs, 0),
        surahs: segments.length,
        pages: totals.reduce((n, t) => n + t.pages, 0),
        textLines: totals.reduce((n, t) => n + t.textLines, 0),
      },
    };
  }

  /**
   * Counts `remaining` units inside ONE surah, from the ayah `from` to the surah's last ayah. Returns the last ayah of the range when the amount ends in this
   * surah, otherwise how many units the rest of the surah used (the count then continues in the previous surah).
   */
  private async advanceInSurah(from: AyahDto, surahLast: number, remaining: number): Promise<{ end?: number; used: number }> {
    switch (this.request.unit) {
      case 'SURAHS':
        return remaining <= 1 ? { end: surahLast, used: 1 } : { used: 1 };
      case 'AYAHS': {
        const available = surahLast - from.globalPosition + 1;
        return remaining <= available ? { end: from.globalPosition + remaining - 1, used: remaining } : { used: available };
      }
      case 'PAGES': {
        const lastAyah = await this.ayah(surahLast);
        const available = lastAyah.lastPage - from.firstPage + 1;
        if (remaining > available) return { used: available };
        const page = await this.page(from.firstPage + remaining - 1);
        if (!page) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
        return { end: Math.max(from.globalPosition, Math.min(page.lastAyah.globalPosition, surahLast)), used: remaining };
      }
      case 'QUARTERS': {
        const starts = await this.quarterStarts();
        const lastAyah = await this.ayah(surahLast);
        if (!starts.has(from.quarter) || !starts.has(lastAyah.quarter)) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
        const available = lastAyah.quarter - from.quarter + 1;
        if (remaining > available) return { used: available };
        const next = starts.get(from.quarter + remaining);
        return { end: Math.max(from.globalPosition, Math.min(next === undefined ? this.lastGlobal() : next - 1, surahLast)), used: remaining };
      }
      case 'LINES':
        return this.linesInSurah(from, surahLast, remaining);
    }
  }

  /** The surah's TEXT lines from the first line of `from`; the boundary is the whole ayah touched by the last counted line (inside the surah). */
  private async linesInSurah(from: AyahDto, surahLast: number, remaining: number): Promise<{ end?: number; used: number }> {
    const lastAyah = await this.ayah(surahLast);
    let counted = 0;
    for (let number = from.firstPage; number <= lastAyah.lastPage; number += 1) {
      const page = await this.page(number);
      if (!page) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
      const lines = [...page.lines]
        .sort((a, b) => a.line - b.line)
        .filter((l) => l.kind === 'TEXT' && l.firstAyah !== null && l.lastAyah !== null)
        .filter((l) => l.lastAyah!.globalPosition >= from.globalPosition && l.firstAyah!.globalPosition <= surahLast)
        .filter((l) => number !== from.firstPage || l.line >= from.firstLine);
      for (const line of lines) {
        counted += 1;
        if (counted === remaining) return { end: Math.max(from.globalPosition, Math.min(line.lastAyah!.globalPosition, surahLast)), used: counted };
      }
    }
    if (counted === 0) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    return { used: counted };
  }

  private quarterStartsCache?: Map<number, number>;
  private async quarterStarts(): Promise<Map<number, number>> {
    if (!this.quarterStartsCache) this.quarterStartsCache = new Map((await this.source.listQuarters()).map((q) => [q.quarter, q.start.globalPosition] as const));
    return this.quarterStartsCache;
  }

  private surahOf(number: number): SurahDto {
    const surah = this.surahs.find((s) => s.number === number);
    if (!surah) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    return surah;
  }

  // ---- the five units -------------------------------------------------------------------------------------------------------------------------------

  /** FORWARD only since 0.89.0 (BACKWARD goes through `executeBySurahs`); the BACKWARD branches of the unit methods below are no longer reached. */
  private spanOf(anchor: AyahDto): Promise<Span> | Span {
    switch (this.request.unit) {
      case 'AYAHS':
        return this.ayahSpan(anchor);
      case 'SURAHS':
        return this.surahSpan();
      case 'QUARTERS':
        return this.quarterSpan(anchor);
      case 'PAGES':
        return this.pageSpan(anchor);
      case 'LINES':
        return this.lineSpan(anchor);
    }
  }

  private ayahSpan(anchor: AyahDto): Span {
    const { amount, direction } = this.request;
    if (direction === 'FORWARD') {
      const last = anchor.globalPosition + amount - 1;
      if (last > this.lastGlobal()) throw this.exceeds('END_OF_QURAN');
      return { first: anchor.globalPosition, last };
    }
    const first = anchor.globalPosition - amount + 1;
    if (first < this.firstGlobal()) throw this.exceeds('BEGINNING_OF_QURAN');
    return { first, last: anchor.globalPosition };
  }

  private surahSpan(): Span {
    const { amount, direction, surah } = this.request;
    const edge = (number: number): SurahDto | undefined => this.surahs.find((s) => s.number === number);
    if (direction === 'FORWARD') {
      const final = edge(surah + amount - 1);
      if (!final) throw this.exceeds('END_OF_QURAN');
      return { first: edge(surah)!.firstGlobalPosition, last: final.firstGlobalPosition + final.ayahCount - 1 };
    }
    const begin = edge(surah - amount + 1);
    if (!begin) throw this.exceeds('BEGINNING_OF_QURAN');
    const own = edge(surah)!;
    return { first: begin.firstGlobalPosition, last: own.firstGlobalPosition + own.ayahCount - 1 };
  }

  private async quarterSpan(anchor: AyahDto): Promise<Span> {
    const { amount, direction } = this.request;
    const starts = new Map((await this.source.listQuarters()).map((q) => [q.quarter, q.start.globalPosition] as const));
    const numbers = [...starts.keys()];
    const lowest = Math.min(...numbers);
    const highest = Math.max(...numbers);
    if (!starts.has(anchor.quarter)) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    if (direction === 'FORWARD') {
      const finalQuarter = anchor.quarter + amount - 1;
      if (finalQuarter > highest) throw this.exceeds('END_OF_QURAN');
      // a quarter ends where the next one starts; the last quarter ends with the Quran
      const next = starts.get(finalQuarter + 1);
      return { first: anchor.globalPosition, last: next === undefined ? this.lastGlobal() : next - 1 };
    }
    const firstQuarter = anchor.quarter - amount + 1;
    if (firstQuarter < lowest) throw this.exceeds('BEGINNING_OF_QURAN');
    return { first: starts.get(firstQuarter)!, last: anchor.globalPosition };
  }

  private async pageSpan(anchor: AyahDto): Promise<Span> {
    const { amount, direction } = this.request;
    if (direction === 'FORWARD') {
      // the page where the anchor ayah begins is the first one counted; the range ends with the ayah on the last line of the final page
      const page = await this.page(anchor.firstPage + amount - 1);
      if (!page) throw this.exceeds('END_OF_QURAN');
      return { first: anchor.globalPosition, last: page.lastAyah.globalPosition };
    }
    const number = anchor.lastPage - amount + 1;
    if (number < 1) throw this.exceeds('BEGINNING_OF_QURAN');
    const page = await this.page(number);
    if (!page) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    return { first: page.firstAyah.globalPosition, last: anchor.globalPosition };
  }

  /** TEXT lines only. The boundary is the whole ayah touched by the last counted line. */
  private async lineSpan(anchor: AyahDto): Promise<Span> {
    const { amount, direction } = this.request;
    const forward = direction === 'FORWARD';
    let pageNumber = forward ? anchor.firstPage : anchor.lastPage;
    const anchorLine = forward ? anchor.firstLine : anchor.lastLine;
    let counted = 0;
    let onAnchorPage = true;
    while (pageNumber >= 1) {
      const page = await this.page(pageNumber);
      if (!page) break;
      let lines = [...page.lines].sort((a, b) => a.line - b.line);
      if (onAnchorPage) {
        const own = lines.find((l) => l.line === anchorLine);
        if (!own || own.kind !== 'TEXT') throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
        lines = lines.filter((l) => (forward ? l.line >= anchorLine : l.line <= anchorLine));
        onAnchorPage = false;
      }
      if (!forward) lines.reverse();
      for (const line of lines) {
        if (line.kind !== 'TEXT') continue;
        counted += 1;
        if (counted === amount) return this.boundaryOfLine(line, anchor);
      }
      pageNumber += forward ? 1 : -1;
    }
    throw this.exceeds(forward ? 'END_OF_QURAN' : 'BEGINNING_OF_QURAN');
  }

  private boundaryOfLine(line: LineDto, anchor: AyahDto): Span {
    const edge = this.request.direction === 'FORWARD' ? line.lastAyah : line.firstAyah;
    if (!edge) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    const reaches = this.request.direction === 'FORWARD' ? edge.globalPosition >= anchor.globalPosition : edge.globalPosition <= anchor.globalPosition;
    if (!reaches) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    return this.request.direction === 'FORWARD' ? { first: anchor.globalPosition, last: edge.globalPosition } : { first: edge.globalPosition, last: anchor.globalPosition };
  }

  // ---- the result -----------------------------------------------------------------------------------------------------------------------------------

  private segmentsOf(span: Span): QuranRangeSegment[] {
    const segments: QuranRangeSegment[] = [];
    for (const surah of this.surahs) {
      const surahFirst = surah.firstGlobalPosition;
      const surahLast = surahFirst + surah.ayahCount - 1;
      if (surahLast < span.first || surahFirst > span.last) continue;
      const from = Math.max(span.first, surahFirst);
      const to = Math.min(span.last, surahLast);
      segments.push({ surah: surah.number, firstAyah: from - surahFirst + 1, lastAyah: to - surahFirst + 1, ayahCount: to - from + 1, complete: from === surahFirst && to === surahLast });
    }
    return segments;
  }

  private async totalsOf(span: Span): Promise<QuranRangeTotals> {
    const first = await this.ayah(span.first);
    const last = await this.ayah(span.last);
    let textLines = 0;
    for (let number = first.firstPage; number <= last.lastPage; number += 1) {
      const page = await this.page(number);
      if (!page) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
      textLines += page.lines.filter((l) => l.kind === 'TEXT' && l.firstAyah !== null && l.lastAyah !== null && l.firstAyah.globalPosition <= span.last && l.lastAyah.globalPosition >= span.first).length;
    }
    return { ayahs: span.last - span.first + 1, surahs: this.segmentsOf(span).length, pages: last.lastPage - first.firstPage + 1, textLines };
  }

  // ---- helpers --------------------------------------------------------------------------------------------------------------------------------------

  private firstGlobal(): number {
    return this.surahs[0]!.firstGlobalPosition;
  }

  private lastGlobal(): number {
    const last = this.surahs[this.surahs.length - 1]!;
    return last.firstGlobalPosition + last.ayahCount - 1;
  }

  private refOf(global: number): AyahRefDto {
    const surah = this.surahs.find((s) => s.firstGlobalPosition <= global && global < s.firstGlobalPosition + s.ayahCount);
    if (!surah) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    return { surah: surah.number, ayah: global - surah.firstGlobalPosition + 1, globalPosition: global };
  }

  private async ayah(global: number): Promise<AyahDto> {
    const known = this.ayahs.get(global);
    if (known) return known;
    const found = await this.source.getAyahByGlobalPosition(global);
    if (!found) throw rangeError('QURAN_RANGE_LAYOUT_INCONSISTENT');
    this.ayahs.set(global, found);
    return found;
  }

  private async page(number: number): Promise<PageDto | undefined> {
    if (!this.pages.has(number)) this.pages.set(number, await this.source.getPage(number));
    return this.pages.get(number);
  }

  private exceeds(boundary: 'END_OF_QURAN' | 'BEGINNING_OF_QURAN') {
    const { unit, direction, amount } = this.request;
    return rangeError('QURAN_RANGE_EXCEEDS_QURAN', { unit, direction, amount, boundary });
  }
}
