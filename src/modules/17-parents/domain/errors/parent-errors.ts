import { AppError, type ErrorKind } from '../../../00-shared-kernel/public';

export const ParentErrorCodes = {
  /** The Parent's personal name must be exactly three parts (shared Identity rule). */
  INVALID_PARENT_NAME: 'INVALID_PARENT_NAME',
  /** The school the Parent is registered through has no administrative unit (a school stored before the unit became mandatory): the Parent's address cannot be derived from it. */
  PARENT_SCHOOL_ADDRESS_MISSING: 'PARENT_SCHOOL_ADDRESS_MISSING',
  /** A parent update must carry something to change (the free-text locality, the name or the phone). */
  PARENT_UPDATE_EMPTY: 'PARENT_UPDATE_EMPTY',
  PARENT_NOT_FOUND: 'PARENT_NOT_FOUND',
  /** The phone already belongs to an account whose identity does not match, or cannot be established reliably. Never merged automatically. */
  PARENT_IDENTITY_CONFLICT: 'PARENT_IDENTITY_CONFLICT',
  /** The existing Parent account belongs to another organization: a Parent is never reused across organizations in V1. */
  PARENT_ORGANIZATION_CONFLICT: 'PARENT_ORGANIZATION_CONFLICT',
  PARENT_ALREADY_LINKED_TO_SCHOOL: 'PARENT_ALREADY_LINKED_TO_SCHOOL',
  PARENT_SCHOOL_LINK_NOT_FOUND: 'PARENT_SCHOOL_LINK_NOT_FOUND',
  /** Parents are registered only for an existing ACTIVE school. */
  PARENT_SCHOOL_NOT_ACTIVE: 'PARENT_SCHOOL_NOT_ACTIVE',
  /** The existing account is deactivated: it is never reused or re-linked while inactive. */
  PARENT_ACCOUNT_INACTIVE: 'PARENT_ACCOUNT_INACTIVE',
  PARENT_CONCURRENT_MODIFICATION: 'PARENT_CONCURRENT_MODIFICATION',
  /** The Parent still has students in the school: the relationship cannot be removed. */
  PARENT_HAS_STUDENTS_IN_SCHOOL: 'PARENT_HAS_STUDENTS_IN_SCHOOL',
  /** 0.81.0: the account holds a role other than PARENT / TEACHER: a School Manager never changes its password, name or phone. */
  PARENT_ACCOUNT_PRIVILEGED: 'PARENT_ACCOUNT_PRIVILEGED',
  /** 0.81.0: the account is also linked to schools the requester does not manage: its name and phone (shared by all of them) cannot be changed here. */
  PARENT_ACCOUNT_SHARED: 'PARENT_ACCOUNT_SHARED',
} as const;
export type ParentErrorCode = (typeof ParentErrorCodes)[keyof typeof ParentErrorCodes];

const KIND: Record<ParentErrorCode, ErrorKind> = {
  INVALID_PARENT_NAME: 'VALIDATION',
  PARENT_SCHOOL_ADDRESS_MISSING: 'CONFLICT',
  PARENT_UPDATE_EMPTY: 'VALIDATION',
  PARENT_NOT_FOUND: 'NOT_FOUND',
  PARENT_IDENTITY_CONFLICT: 'CONFLICT',
  PARENT_ORGANIZATION_CONFLICT: 'CONFLICT',
  PARENT_ALREADY_LINKED_TO_SCHOOL: 'CONFLICT',
  PARENT_SCHOOL_LINK_NOT_FOUND: 'NOT_FOUND',
  PARENT_SCHOOL_NOT_ACTIVE: 'BUSINESS_RULE',
  PARENT_ACCOUNT_INACTIVE: 'BUSINESS_RULE',
  PARENT_CONCURRENT_MODIFICATION: 'CONFLICT',
  PARENT_HAS_STUDENTS_IN_SCHOOL: 'BUSINESS_RULE',
  PARENT_ACCOUNT_PRIVILEGED: 'BUSINESS_RULE',
  PARENT_ACCOUNT_SHARED: 'BUSINESS_RULE',
};

export function parentError(code: ParentErrorCode): AppError {
  return new AppError(code, KIND[code]);
}
