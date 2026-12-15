import { AppError, type ErrorKind } from '../../../00-shared-kernel/public';

export const StudentErrorCodes = {
  /** The Student's name must have at least three parts (Master Specification §37). */
  INVALID_STUDENT_NAME: 'INVALID_STUDENT_NAME',
  /** 0.88.0: the name typed at registration must be EXACTLY four parts (the Student's name, then the Parent's three-part name). */
  STUDENT_NAME_NOT_FOUR_PARTS: 'STUDENT_NAME_NOT_FOUR_PARTS',
  /** 0.88.0: the Parent already has a child (any school, any status) with the same first name. */
  STUDENT_DUPLICATE_CHILD_NAME: 'STUDENT_DUPLICATE_CHILD_NAME',
  /** The second and third parts of the Student's name must be the Parent's first and second names (§37). */
  STUDENT_NAME_PARENT_MISMATCH: 'STUDENT_NAME_PARENT_MISMATCH',
  /** The National ID must be exactly 14 digits (§38). */
  INVALID_STUDENT_NATIONAL_ID: 'INVALID_STUDENT_NATIONAL_ID',
  INVALID_STUDENT_JOIN_DATE: 'INVALID_STUDENT_JOIN_DATE',
  /** The gender is required for a new Student and must be MALE or FEMALE (0.80.0). */
  INVALID_STUDENT_GENDER: 'INVALID_STUDENT_GENDER',
  INVALID_STUDENT_REASON: 'INVALID_STUDENT_REASON',
  /** A student update must change something (the name, the gender, the join date and/or the National ID). */
  STUDENT_UPDATE_EMPTY: 'STUDENT_UPDATE_EMPTY',
  /** 0.81.0: correcting the National ID needs a non-empty reason (kept in the history). */
  STUDENT_NATIONAL_ID_REASON_REQUIRED: 'STUDENT_NATIONAL_ID_REASON_REQUIRED',
  STUDENT_NOT_FOUND: 'STUDENT_NOT_FOUND',
  /** Students are registered only in an existing ACTIVE school (and reactivated only while their school is ACTIVE). */
  STUDENT_SCHOOL_NOT_ACTIVE: 'STUDENT_SCHOOL_NOT_ACTIVE',
  /** The Parent does not exist, belongs to another organization, or is not actively linked to the school. One code, so nothing is revealed about other organizations. */
  STUDENT_PARENT_NOT_LINKED_TO_SCHOOL: 'STUDENT_PARENT_NOT_LINKED_TO_SCHOOL',
  /** The National ID is unique across the whole system (every organization, school and status). The error never says who holds it. */
  STUDENT_NATIONAL_ID_CONFLICT: 'STUDENT_NATIONAL_ID_CONFLICT',
  STUDENT_INVALID_STATUS_TRANSITION: 'STUDENT_INVALID_STATUS_TRANSITION',
  /** An ARCHIVED student is read-only (V1: archiving is final). */
  STUDENT_ARCHIVED: 'STUDENT_ARCHIVED',
  STUDENT_CONCURRENT_MODIFICATION: 'STUDENT_CONCURRENT_MODIFICATION',
} as const;
export type StudentErrorCode = (typeof StudentErrorCodes)[keyof typeof StudentErrorCodes];

const KIND: Record<StudentErrorCode, ErrorKind> = {
  INVALID_STUDENT_NAME: 'VALIDATION',
  STUDENT_NAME_PARENT_MISMATCH: 'BUSINESS_RULE',
  STUDENT_NAME_NOT_FOUR_PARTS: 'VALIDATION',
  STUDENT_DUPLICATE_CHILD_NAME: 'CONFLICT',
  INVALID_STUDENT_NATIONAL_ID: 'VALIDATION',
  INVALID_STUDENT_JOIN_DATE: 'VALIDATION',
  INVALID_STUDENT_GENDER: 'VALIDATION',
  INVALID_STUDENT_REASON: 'VALIDATION',
  STUDENT_UPDATE_EMPTY: 'VALIDATION',
  STUDENT_NATIONAL_ID_REASON_REQUIRED: 'VALIDATION',
  STUDENT_NOT_FOUND: 'NOT_FOUND',
  STUDENT_SCHOOL_NOT_ACTIVE: 'BUSINESS_RULE',
  STUDENT_PARENT_NOT_LINKED_TO_SCHOOL: 'BUSINESS_RULE',
  STUDENT_NATIONAL_ID_CONFLICT: 'CONFLICT',
  STUDENT_INVALID_STATUS_TRANSITION: 'BUSINESS_RULE',
  STUDENT_ARCHIVED: 'BUSINESS_RULE',
  STUDENT_CONCURRENT_MODIFICATION: 'CONFLICT',
};

export function studentError(code: StudentErrorCode): AppError {
  return new AppError(code, KIND[code]);
}
