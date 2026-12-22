/**
 * Session model (Master Specification §25, approved amendments): an account may have ANY number of concurrent active sessions, for every
 * role (owner decision of 2026-12-22, 0.95.0, which removed the earlier limit of three). Each active session still occupies its own slot
 * (1, 2, 3, ...); a revoked session gives its slot back. The slot is no longer a limit: it only keeps two simultaneous logins of the same
 * account from colliding (unique index `(user_id, slot)` in the database), and "My devices" stays ordered.
 */

/** The largest slot number the database column holds (INT UNSIGNED, migration 20261222100000). Never a practical limit. */
export const MAX_SESSION_SLOT = 4_294_967_295;

export function isValidSessionSlot(slot: unknown): slot is number {
  return typeof slot === 'number' && Number.isInteger(slot) && slot >= 1 && slot <= MAX_SESSION_SLOT;
}

/** The lowest slot (1, 2, 3, ...) not used by the given active sessions. There is always one: the number of sessions is not limited. */
export function firstFreeSlot(usedSlots: readonly number[]): number {
  const used = new Set(usedSlots);
  let slot = 1;
  while (used.has(slot)) slot += 1;
  return slot;
}
