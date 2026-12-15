/**
 * 0.86.0 (owner decision of 2026-12-14): the search of the Parent, Teacher (name or phone) and Student (name) lists. Pure helpers; the repositories turn them into SQL.
 *
 * NAME: every word typed must appear somewhere in the name (any order, part of a word is enough: "محمد" finds "أحمد محمد علي"). For the SEARCH only (names are never
 * changed, and identity matching keeps its exact rule), these Arabic letters are treated as equal: ا أ إ آ / ه ة / ي ى. Tatweel and the short-vowel marks typed in the
 * search are ignored. Latin letters: case ignored (the database collation).
 * PHONE: part of the number, at least 3 digits, in any typing: Arabic-Indic or Latin digits, spaces / dashes, a leading +, 00 or the local 0 (010... finds +2010...).
 */
export const SEARCH_MIN_PHONE_DIGITS = 3;

const FOLD_CLASSES: ReadonlyArray<readonly [RegExp, string]> = [
  [/[اأإآ]/u, '[اأإآ]'],
  [/[هة]/u, '[هة]'],
  [/[يى]/u, '[يى]'],
];
const IGNORED = /[ـً-ٰٟ]/gu; // tatweel, harakat, superscript alef

const escapeRegex = (char: string): string => char.replace(/[\\^$.*+?()[\]{}|]/g, (c) => `\\${c}`);

/** The words of a name search, cleaned (NFC, ignored marks removed); empty when there is nothing to search. */
export function nameSearchWords(search: string): string[] {
  return search.normalize('NFC').replace(IGNORED, '').split(/\s+/u).map((w) => w.trim()).filter((w) => w !== '');
}

/** One regular expression per word (MariaDB REGEXP / JavaScript RegExp source), with the Arabic folding above. Every one must match. */
export function nameSearchPatterns(search: string): string[] {
  return nameSearchWords(search).map((word) =>
    [...word].map((char) => FOLD_CLASSES.find(([re]) => re.test(char))?.[1] ?? escapeRegex(char)).join(''),
  );
}

/** True when the (already loaded) name matches the search, with the same rule as the SQL. For in-memory repositories. */
export function nameMatchesSearch(name: string | null | undefined, search: string): boolean {
  if (!name) return false;
  const text = name.normalize('NFC').replace(IGNORED, '');
  return nameSearchPatterns(search).every((source) => new RegExp(source, 'iu').test(text));
}

const toLatinDigits = (text: string): string =>
  text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/**
 * The digit fragments a stored E.164 phone (`+201012345678`) must contain, or [] when the search is not a phone (it has letters, or fewer than 3 digits).
 * Several fragments are alternatives (any one matching is enough): the digits as typed and, for a local number, without its leading 0.
 */
export function phoneSearchFragments(search: string): string[] {
  const cleaned = toLatinDigits(search.normalize('NFKC')).replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(cleaned)) return [];
  let digits = cleaned.replace(/^\+/, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length < SEARCH_MIN_PHONE_DIGITS) return [];
  const fragments = [digits];
  const local = digits.replace(/^0+/, '');
  if (local !== digits && local.length >= SEARCH_MIN_PHONE_DIGITS) fragments.push(local);
  return fragments;
}

/** True when the (already loaded) E.164 phone matches the search. For in-memory repositories. */
export function phoneMatchesSearch(phone: string | null | undefined, search: string): boolean {
  if (!phone) return false;
  return phoneSearchFragments(search).some((f) => phone.includes(f));
}

/** A LIKE pattern for a digit fragment (digits only, nothing to escape). */
export const likeContains = (fragment: string): string => `%${fragment}%`;

/** A person found by name OR phone (Parents, Teachers): the name rule above, or the phone rule when the search is a number. */
export function personMatchesSearch(person: { readonly fullName?: string | null; readonly phone?: string | null }, search: string): boolean {
  return nameMatchesSearch(person.fullName, search) || phoneMatchesSearch(person.phone, search);
}
