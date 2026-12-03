import type { GroupSessionStateLookup } from '../modules/20-groups/public';
import { getClassSessionService } from './class-sessions';

/**
 * 0.77.0: Module 20's `GroupSessionStateLookup` answered by Module 24's public read (`ClassSessionService.listGroupIdsWithOpenSession`): a group is OPEN while it has a session
 * whose status is OPEN or IN_PROGRESS. Kept in its own file so the groups and sessions composition files do not import each other.
 */
export function getGroupSessionStateLookup(): GroupSessionStateLookup {
  return { listGroupIdsWithOpenSession: (groupIds, tx) => getClassSessionService().listGroupIdsWithOpenSession(groupIds, tx) };
}
