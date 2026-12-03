import type { TransactionContext } from '../../../00-shared-kernel/public';

/**
 * How many children (students) Parents have in ONE school (0.78.0, `childrenCount` of `GET /parents/schools/{schoolId}`). Students belong to Module 19, which depends on this
 * module, so the answer comes through this port, wired by the composition root (`src/config/parent-children-counter.ts`) to Module 19's public read.
 */
export interface ParentChildrenCounter {
  /** Per Parent, the number of their students in `schoolId` (every status); ONE grouped read. A Parent without students maps to 0 or is absent. */
  countChildrenInSchool(parentIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<ReadonlyMap<string, number>>;
}
