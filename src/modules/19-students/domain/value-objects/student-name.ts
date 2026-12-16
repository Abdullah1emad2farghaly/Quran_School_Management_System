import { PERSON_NAME_MAX_LENGTH, personNameKey, personNameParts } from '../../../08-identity-core/public';
import { studentError } from '../errors/student-errors';

export const STUDENT_NAME_MIN_PARTS = 3;
export const STUDENT_NAME_MAX_LENGTH = PERSON_NAME_MAX_LENGTH;

/**
 * The Student's full name (Master Specification §37): AT LEAST three parts (0.87.0: a compound name such as عبد الله or صلاح الدين is ONE part, Module 08 `personNameParts`). Normalized like every person name in the system: Unicode NFC,
 * every run of whitespace collapsed to one space, trimmed, no control characters, at most 200 characters. No Arabic letter folding.
 */
export function normalizeStudentName(input: unknown): string {
  if (typeof input !== 'string') throw studentError('INVALID_STUDENT_NAME');
  const name = input.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (name === '' || /\p{Cc}/u.test(name) || [...name].length > STUDENT_NAME_MAX_LENGTH) throw studentError('INVALID_STUDENT_NAME');
  if (personNameParts(name).length < STUDENT_NAME_MIN_PARTS) throw studentError('INVALID_STUDENT_NAME');
  return name;
}

/**
 * §37: the Student's SECOND name is the Parent's FIRST name and the THIRD name is the Parent's SECOND name. `parentName` is the Parent's
 * canonical three-part account name. Same comparison as identity matching (exact text, Latin case ignored, Arabic letters never folded).
 * 0.87.0: compared PART by part, a compound name being one part (عبد الله أحمد محمد / أحمد محمد علي; عمر صلاح الدين محمد / صلاح الدين محمد علي).
 */
export function studentNameMatchesParent(studentName: string, parentName: string): boolean {
  const student = personNameParts(studentName);
  const parent = personNameParts(parentName);
  if (student.length < STUDENT_NAME_MIN_PARTS || parent.length < 2) return false;
  return personNameKey(student[1]!) === personNameKey(parent[0]!) && personNameKey(student[2]!) === personNameKey(parent[1]!);
}

/**
 * 0.92.0 (owner decision of 2026-12-16): the Student's name after the Parent's name was corrected. The Student keeps their own first name (part 1); the parts that carried the
 * Parent's name (parts 2.., as many as the Parent's name has, at most the Student's own count minus one) are replaced by the new Parent name's parts; any part after them is kept.
 * So «أحمد محمد علي حسن» with the Parent corrected to «محمود علي حسن» becomes «أحمد محمود علي حسن» (an older three-part name keeps three parts). Compound names are one part.
 */
export function studentNameWithParent(studentName: string, newParentName: string): string {
  const student = personNameParts(studentName);
  const parent = personNameParts(newParentName);
  const carried = Math.min(parent.length, student.length - 1);
  return normalizeStudentName([student[0]!, ...parent.slice(0, carried), ...student.slice(1 + carried)].join(' '));
}

/** 0.88.0: the Student's name typed at registration is EXACTLY four parts (a compound name such as عبد الله is one part). */
export const STUDENT_REGISTRATION_NAME_PARTS = 4;

export interface StudentRegistrationName {
  /** The Student's full name exactly as typed (normalized like every person name). */
  readonly fullName: string;
  /** The Student's own first name (part 1), used to refuse a second child of the same Parent with the same name. */
  readonly firstName: string;
  /** Parts 2, 3 and 4: the Parent's three-part name (used to find, check or create the Parent's account). */
  readonly parentName: string;
}

/**
 * 0.88.0 (owner decision of 2026-12-14): `POST /students` takes the Student's FOUR-part name and the Parent's phone; the Parent's three-part name is the last three parts.
 * Two, three or five parts are `STUDENT_NAME_NOT_FOUR_PARTS`; an empty, too long or non-text name is `INVALID_STUDENT_NAME` (as before).
 */
export function parseStudentRegistrationName(input: unknown): StudentRegistrationName {
  const fullName = normalizeStudentName(input);
  const parts = personNameParts(fullName);
  if (parts.length !== STUDENT_REGISTRATION_NAME_PARTS) throw studentError('STUDENT_NAME_NOT_FOUR_PARTS');
  return { fullName, firstName: parts[0]!, parentName: parts.slice(1).join(' ') };
}

/** Same first name (the Student's own name, part 1), compared like every person name (exact text, Latin case ignored). Works for older three-part names too. */
export function sameStudentFirstName(fullName: string, firstName: string): boolean {
  const first = personNameParts(fullName)[0];
  return first !== undefined && personNameKey(first) === personNameKey(firstName);
}

/** Free-text reason of a lifecycle change (optional, at most 500 characters, no control characters). */
export const STUDENT_REASON_MAX_LENGTH = 500;
export function normalizeReason(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') throw studentError('INVALID_STUDENT_REASON');
  const reason = input.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (reason === '') return null;
  if (/\p{Cc}/u.test(reason) || [...reason].length > STUDENT_REASON_MAX_LENGTH) throw studentError('INVALID_STUDENT_REASON');
  return reason;
}
