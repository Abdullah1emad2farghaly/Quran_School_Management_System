import { ALIAS_PATTERN } from './conversation-context';

/**
 * The check every model-written sentence must pass before a user sees it (owner decision: "phrase with conditions"):
 *  - every NUMBER in the text is one of the numbers of the facts the model was given (Arabic-Indic digits included);
 *  - every ALIAS is one the backend gave;
 *  - length and characters are bounded.
 * On any failure the backend uses the fixed template sentence instead: a model can never add a figure, a ranking or a name.
 */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const toAscii = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d))).replace(/٫/g, '.').replace(/٬/g, '');

export function numbersIn(text: string): number[] {
  const plain = toAscii(text).replace(/\b(ST|S|G|T)\d{1,4}\b/gi, ' ');
  return [...plain.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

/** Every number that appears anywhere in the facts (deep), plus the parts of the dates (year, month, day). */
export function numbersOfFacts(facts: unknown): Set<number> {
  const out = new Set<number>();
  const walk = (v: unknown): void => {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out.add(v);
      out.add(Math.round(v * 100) / 100);
    } else if (typeof v === 'string') {
      for (const n of numbersIn(v)) out.add(n);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

export type GuardResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string };

export function guardPhrasing(text: unknown, facts: unknown, knownAliases: ReadonlySet<string>): GuardResult {
  if (typeof text !== 'string') return { ok: false, reason: 'NOT_TEXT' };
  const t = text.trim();
  if (t.length < 1 || t.length > 700) return { ok: false, reason: 'LENGTH' };
  if (/[<>{}`]|https?:\/\//i.test(t)) return { ok: false, reason: 'MARKUP' };
  const allowed = numbersOfFacts(facts);
  for (const n of numbersIn(t)) if (!allowed.has(n)) return { ok: false, reason: `NUMBER_${n}` };
  for (const m of t.matchAll(/\b(ST|S|G|T)\d{1,4}\b/gi)) {
    if (!ALIAS_PATTERN.test(m[0]) || !knownAliases.has(m[0].toUpperCase())) return { ok: false, reason: `ALIAS_${m[0]}` };
  }
  return { ok: true, text: t };
}

/** Replaces each alias by the display name the backend resolved (the model never sees names). */
export function replaceAliases(text: string, names: ReadonlyMap<string, string>): string {
  return text.replace(/\b(ST|S|G|T)\d{1,4}\b/gi, (a) => names.get(a.toUpperCase()) ?? a);
}
