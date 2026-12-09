/**
 * Public event contracts of Module 08. Payloads NEVER contain passwords, hashes or phone
 * numbers; consumers that need more load the user through the public IdentityService.
 *  - UserDeactivated: Module 10 revokes the user's active sessions when it receives this.
 *  - UserPasswordReset (0.81.0): a manager issued a new temporary password (the account must change it); Module 10 revokes every session (PASSWORD_RESET).
 *  - UserPhoneChanged (0.81.0): the login phone was corrected by a manager; Module 10 revokes every session (PHONE_CHANGED). The payload never carries the phone.
 *  - UserFullNameCorrected (0.81.0): the canonical personal name was corrected by a manager (audited; sessions are not affected).
 */
export const IdentityEventTypes = {
  USER_CREATED: 'UserCreated',
  USER_DEACTIVATED: 'UserDeactivated',
  USER_ACTIVATED: 'UserActivated',
  USER_PASSWORD_CHANGED: 'UserPasswordChanged',
  USER_PASSWORD_RESET: 'UserPasswordReset',
  USER_PHONE_CHANGED: 'UserPhoneChanged',
  USER_FULL_NAME_CORRECTED: 'UserFullNameCorrected',
} as const;
export type IdentityEventType = (typeof IdentityEventTypes)[keyof typeof IdentityEventTypes];

export const USER_AGGREGATE_TYPE = 'User';

export interface UserEventPayload {
  readonly userId: string;
}
