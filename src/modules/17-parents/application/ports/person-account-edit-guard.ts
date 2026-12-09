import type { TransactionContext } from '../../../00-shared-kernel/public';

/** 0.81.0: the verified session that asks to change a person's account (from `req.auth`, never from the request body). */
export interface AccountEditRequester {
  readonly userId: string;
  /** The session's ACTIVE role. */
  readonly role: string | null;
  /** The session's ACTIVE entity (a school for a School Manager, an assignment for a Region Manager); `undefined` only without entity wiring. */
  readonly activeEntityId?: string | null;
}

/** 0.81.0: what decides whether a manager may change the shared login account of a Parent / Teacher. */
export interface PersonAccountAssessment {
  /** The account holds an ACTIVE role other than PARENT and TEACHER (a manager, a collector, the Main Admin...): its password, name and phone are never changed by a School Manager. */
  readonly privileged: boolean;
  /**
   * Every ACTIVE school link of the account (as a Parent AND as a Teacher) is a school the requester manages in the entity they act in, and there is at least one. Only then
   * may the name and the phone (shared by every role and school of the account) be changed.
   */
  readonly onlyRequesterSchools: boolean;
}

/**
 * 0.81.0 (owner decision of 2026-12-09): the name and the phone of a Parent or Teacher live on the shared login ACCOUNT (Module 08), which can also be a Parent / Teacher in other
 * schools or hold a manager role. Modules 17 and 18 cannot see each other's links and roles directly (Module 18 depends on 17, never the reverse), so the composition root supplies
 * this assessment from the public contracts of Modules 09 (roles), 16 (school management access), 17 and 18. Read-only.
 */
export interface PersonAccountEditGuard {
  assess(accountUserId: string, requester: AccountEditRequester, tx?: TransactionContext): Promise<PersonAccountAssessment>;
}

/** Without a guard nothing about an account may be changed (fail closed). */
export const NO_ACCOUNT_EDITS: PersonAccountEditGuard = {
  assess: async () => ({ privileged: true, onlyRequesterSchools: false }),
};
