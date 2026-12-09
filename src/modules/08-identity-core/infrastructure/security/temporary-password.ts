import { randomInt } from 'node:crypto';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../domain/value-objects/password-policy';

/** 0.81.0: length of a temporary password issued by a manager-initiated reset (inside the §23 policy of 4-12 characters). */
export const TEMPORARY_PASSWORD_LENGTH = 8;

/**
 * 0.81.0: a temporary password for a manager-initiated reset: `TEMPORARY_PASSWORD_LENGTH` digits from a cryptographically secure source (digits only, so it is easy to read out
 * and type on a phone). It is shown ONCE to the manager and never stored in plain text; the account must change it at the next sign-in.
 */
export function generateTemporaryPassword(length: number = TEMPORARY_PASSWORD_LENGTH): string {
  if (!Number.isInteger(length) || length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) throw new Error(`Temporary password length must be ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH}`);
  let out = '';
  for (let i = 0; i < length; i += 1) out += String(randomInt(0, 10));
  return out;
}
