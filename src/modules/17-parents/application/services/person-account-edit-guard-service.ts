import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { RoleCode } from '../../../09-roles-permissions/public';
import type { AccountEditRequester, PersonAccountAssessment, PersonAccountEditGuard } from '../ports/person-account-edit-guard';

/** Roles a School Manager may still change the account of (0.81.0). Any other ACTIVE role makes the account privileged. */
export const MANAGER_EDITABLE_ACCOUNT_ROLES: readonly RoleCode[] = ['PARENT', 'TEACHER'];

export interface PersonAccountEditGuardDeps {
  /** Module 09: the account's ACTIVE roles. */
  readonly roles: { listActiveRoles(userId: string, tx?: TransactionContext): Promise<readonly string[]> };
  /**
   * Every source of the account's ACTIVE school links, as school ids: the Parent links (Module 17) and the Teacher links (Module 18, supplied by the composition root, because
   * Module 17 never depends on Module 18). An account without a record in a source answers an empty list.
   */
  readonly schoolLinkSources: ReadonlyArray<(userId: string, tx?: TransactionContext) => Promise<readonly string[]>>;
  /** Module 16 `SchoolManagementAccess`: the same Role + Entity + Scope answer the route guards use. */
  readonly access: { canManage(query: { userId: string; role: RoleCode; schoolId: string; activeEntityId?: string | null }, tx?: TransactionContext): Promise<boolean> };
}

/**
 * 0.81.0: the `PersonAccountEditGuard` used by Modules 17 and 18 (read-only, public contracts only):
 *  - privileged = the account holds an ACTIVE role other than PARENT / TEACHER;
 *  - onlyRequesterSchools = the account's ACTIVE school links (all sources together) are not empty and EVERY one of them is a school the requester manages in the entity they
 *    act in. A requester without an active role never qualifies.
 */
export function createPersonAccountEditGuard(deps: PersonAccountEditGuardDeps): PersonAccountEditGuard {
  const editable = new Set<string>(MANAGER_EDITABLE_ACCOUNT_ROLES);
  return {
    async assess(accountUserId: string, requester: AccountEditRequester, tx?: TransactionContext): Promise<PersonAccountAssessment> {
      const roles = await deps.roles.listActiveRoles(accountUserId, tx);
      const privileged = roles.some((role) => !editable.has(role));
      const schoolIds = new Set<string>();
      for (const source of deps.schoolLinkSources) for (const id of await source(accountUserId, tx)) schoolIds.add(id);
      let onlyRequesterSchools = schoolIds.size > 0 && requester.role !== null;
      for (const schoolId of schoolIds) {
        if (!onlyRequesterSchools) break;
        onlyRequesterSchools = await deps.access.canManage(
          { userId: requester.userId, role: requester.role as RoleCode, schoolId, ...(requester.activeEntityId !== undefined ? { activeEntityId: requester.activeEntityId } : {}) },
          tx,
        );
      }
      return { privileged, onlyRequesterSchools };
    },
  };
}
