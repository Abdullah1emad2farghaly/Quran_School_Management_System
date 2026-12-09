import { studentError } from '../errors/student-errors';

export const STUDENT_GENDERS = ['MALE', 'FEMALE'] as const;
export type StudentGender = (typeof STUDENT_GENDERS)[number];

export const isStudentGender = (value: unknown): value is StudentGender => typeof value === 'string' && (STUDENT_GENDERS as readonly string[]).includes(value);

/**
 * The Student's gender (0.80.0): required for every new Student, exactly `MALE` or `FEMALE` (surrounding whitespace and letter case are ignored). Anything else, including a
 * missing value, is INVALID_STUDENT_GENDER.
 */
export function normalizeStudentGender(input: unknown): StudentGender {
  if (typeof input !== 'string') throw studentError('INVALID_STUDENT_GENDER');
  const value = input.trim().toUpperCase();
  if (!isStudentGender(value)) throw studentError('INVALID_STUDENT_GENDER');
  return value;
}
