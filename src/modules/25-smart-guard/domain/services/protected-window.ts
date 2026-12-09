/** Minutes a protected Teacher action stays possible after the scheduled end of the session (owner decision of 2026-12-06, amending Master Specification section 50). */
export const POST_SESSION_WINDOW_MINUTES = 30;

/**
 * The Teacher's protected-action window (Master Specification §45): from the scheduled start minus `leadMinutes` through the scheduled end, BOTH ENDS INCLUSIVE.
 * It is judged by the scheduled times, never by the session status, so a small delay of the background job that moves a session to COMPLETED changes nothing.
 *
 * `afterEndMinutes` (default 0) keeps the window open that many minutes after the scheduled end (still inclusive). `SmartGuard.check` always passes
 * `POST_SESSION_WINDOW_MINUTES` (30, owner decision of 2026-12-06); the default 0 only serves callers that want the bare scheduled window.
 */
export function protectedWindowOf(scheduledStart: Date, scheduledEnd: Date, leadMinutes: number, afterEndMinutes = 0): { opensAt: Date; closesAt: Date } {
  return { opensAt: new Date(scheduledStart.getTime() - leadMinutes * 60_000), closesAt: new Date(scheduledEnd.getTime() + afterEndMinutes * 60_000) };
}

export function isInsideProtectedWindow(now: Date, window: { opensAt: Date; closesAt: Date }): boolean {
  return now.getTime() >= window.opensAt.getTime() && now.getTime() <= window.closesAt.getTime();
}
