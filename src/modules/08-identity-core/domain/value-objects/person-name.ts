import { identityError } from '../errors/identity-errors';

export const PERSON_NAME_PARTS = 3;
export const PERSON_NAME_MAX_LENGTH = 200;

export type PersonNameFailure = 'NOT_TEXT' | 'EMPTY' | 'CONTROL_CHARACTERS' | 'TOO_LONG' | 'WRONG_PART_COUNT';

/**
 * 0.87.0 (owner decision of 2026-12-14): COMPOUND names count as ONE part. A part is one word, or:
 *  - a PREFIX word followed by the next word: عبد / أبو / ابو / أبي / ابي / أبا / ابا (عبد الله, عبد الرحمن, أبو بكر);
 *  - a word followed by one or more SUFFIX words: الدين / الله / الإسلام / الاسلام / الحق / الرب (صلاح الدين, فتح الله, سيف الإسلام, جاد الحق, جاد الرب).
 * So "صلاح الدين محمد علي" and "محمد عبد الله علي" are three-part names. The words keep exactly what was typed (the stored name never changes); the prefix and suffix
 * words are recognized whatever their hamza (أبو / ابو) and Latin case. Used by the three-part rule below and by the Student-to-Parent name match (Module 19).
 */
const COMPOUND_PREFIXES = new Set(['عبد', 'ابو', 'ابي', 'ابا']);
const COMPOUND_SUFFIXES = new Set(['الدين', 'الله', 'الاسلام', 'الحق', 'الرب']);
const compoundKey = (word: string): string => word.replace(/[أإآ]/gu, 'ا').toLowerCase();

/** The parts of an ALREADY normalized name (single spaces), compound names joined (see above). */
export function personNameParts(normalizedName: string): string[] {
  const words = normalizedName.split(' ').filter((w) => w !== '');
  const parts: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    let part = words[i]!;
    if (COMPOUND_PREFIXES.has(compoundKey(part)) && i + 1 < words.length) part = `${part} ${words[++i]!}`;
    while (i + 1 < words.length && COMPOUND_SUFFIXES.has(compoundKey(words[i + 1]!))) part = `${part} ${words[++i]!}`;
    parts.push(part);
  }
  return parts;
}

/**
 * The single rule for a person's name wherever one is collected or compared in the system (organization creator, school applicant /
 * School Manager, Parent): EXACTLY three non-empty parts separated by whitespace (approved decision; 0.87.0: a compound name is ONE part, see `personNameParts`). Unicode NFC, every run of
 * whitespace collapsed to one space, trimmed, no control characters, at most 200 characters. No other rule is invented (no digit or
 * script restriction) and no Arabic letter folding is applied: أحمد and احمد are different names.
 * A whitespace-only or missing part cannot exist: after collapsing, "a  b" is two parts, not three with an empty one.
 * Returns the failure reason instead of throwing so each caller can raise its own, already documented, error code.
 */
export function checkPersonName(input: unknown): { ok: true; name: string } | { ok: false; reason: PersonNameFailure } {
  if (typeof input !== 'string') return { ok: false, reason: 'NOT_TEXT' };
  const name = input.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (name === '') return { ok: false, reason: 'EMPTY' };
  if (/\p{Cc}/u.test(name)) return { ok: false, reason: 'CONTROL_CHARACTERS' };
  if ([...name].length > PERSON_NAME_MAX_LENGTH) return { ok: false, reason: 'TOO_LONG' };
  if (personNameParts(name).length !== PERSON_NAME_PARTS) return { ok: false, reason: 'WRONG_PART_COUNT' };
  return { ok: true, name };
}

/** Normalizes a person name or throws INVALID_PERSON_NAME (VALIDATION). */
export function normalizePersonName(input: unknown): string {
  const checked = checkPersonName(input);
  if (!checked.ok) throw identityError('INVALID_PERSON_NAME');
  return checked.name;
}

/** Comparison key of an ALREADY normalized name: exact text, Latin letter case ignored, Arabic letters never folded. */
export function personNameKey(normalizedName: string): string {
  return normalizedName.toLowerCase();
}

/** True when both values are valid person names and the same name for identity matching. Anything invalid never matches. */
export function isSamePersonName(a: unknown, b: unknown): boolean {
  const x = checkPersonName(a);
  const y = checkPersonName(b);
  return x.ok && y.ok && personNameKey(x.name) === personNameKey(y.name);
}
