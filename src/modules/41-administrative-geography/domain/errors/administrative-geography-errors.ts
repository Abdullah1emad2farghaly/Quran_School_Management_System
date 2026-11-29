import { AppError, type ErrorKind } from '../../../00-shared-kernel/public';

export const AdministrativeGeographyErrorCodes = {
  ADMINISTRATIVE_COUNTRY_NOT_FOUND: 'ADMINISTRATIVE_COUNTRY_NOT_FOUND',
  ADMINISTRATIVE_COUNTRY_INACTIVE: 'ADMINISTRATIVE_COUNTRY_INACTIVE',
  /** The country has no ACTIVE default scheme that is valid today. */
  ADMINISTRATIVE_SCHEME_NOT_FOUND: 'ADMINISTRATIVE_SCHEME_NOT_FOUND',
  ADMINISTRATIVE_UNIT_NOT_FOUND: 'ADMINISTRATIVE_UNIT_NOT_FOUND',
  ADMINISTRATIVE_UNIT_INACTIVE: 'ADMINISTRATIVE_UNIT_INACTIVE',
  /** The unit's division type is terminal (for example a locality): only non-terminal units can be management entities. */
  ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE: 'ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE',
  /** The unit belongs to another country than the one the caller requires. */
  ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH: 'ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH',
  /** The unit is not part of its country's default active scheme. */
  ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE: 'ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE',
  /** Parent/child integrity (type rule, terminal parent, scheme/country mismatch, cycle, root type). */
  ADMINISTRATIVE_HIERARCHY_INVALID: 'ADMINISTRATIVE_HIERARCHY_INVALID',
  /** A country seed module is malformed (refuses to run; nothing is written). */
  ADMINISTRATIVE_SEED_INVALID: 'ADMINISTRATIVE_SEED_INVALID',
} as const;
export type AdministrativeGeographyErrorCode = (typeof AdministrativeGeographyErrorCodes)[keyof typeof AdministrativeGeographyErrorCodes];

const KIND: Record<AdministrativeGeographyErrorCode, ErrorKind> = {
  ADMINISTRATIVE_COUNTRY_NOT_FOUND: 'NOT_FOUND',
  ADMINISTRATIVE_COUNTRY_INACTIVE: 'VALIDATION',
  ADMINISTRATIVE_SCHEME_NOT_FOUND: 'NOT_FOUND',
  ADMINISTRATIVE_UNIT_NOT_FOUND: 'NOT_FOUND',
  ADMINISTRATIVE_UNIT_INACTIVE: 'VALIDATION',
  ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE: 'VALIDATION',
  ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH: 'VALIDATION',
  ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE: 'VALIDATION',
  ADMINISTRATIVE_HIERARCHY_INVALID: 'VALIDATION',
  ADMINISTRATIVE_SEED_INVALID: 'VALIDATION',
};

export function administrativeGeographyError(code: AdministrativeGeographyErrorCode): AppError {
  return new AppError(code, KIND[code]);
}
