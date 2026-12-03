import type { TransactionContext } from '../../../00-shared-kernel/public';

/**
 * Whether a group has a session running right now (0.77.0). The sessions belong to Module 24, which depends on this module, so the answer comes through this port, wired by the
 * composition root (`src/config/groups.ts`) to Module 24's public read; this module never reads `class_sessions`.
 */
export interface GroupSessionStateLookup {
  /** Those of `groupIds` that have a session whose status is OPEN or IN_PROGRESS now. */
  listGroupIdsWithOpenSession(groupIds: readonly string[], tx?: TransactionContext): Promise<readonly string[]>;
}

/** `OPEN`: the group has a session whose status is OPEN or IN_PROGRESS now. `CLOSED`: it has none. */
export type GroupSessionState = 'OPEN' | 'CLOSED';
export const GROUP_SESSION_STATES: readonly GroupSessionState[] = ['OPEN', 'CLOSED'];
