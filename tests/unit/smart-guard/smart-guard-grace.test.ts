import { describe, expect, it } from 'vitest';
import { POST_SESSION_WINDOW_MINUTES, isInsideProtectedWindow, protectedWindowOf } from '../../../src/modules/25-smart-guard/public';
import { GRACE_MINUTES } from '../../../src/modules/29-evaluations/public';
import { END, INSIDE, createGuardFakes } from '../../helpers/smart-guard-fakes';

const at = (iso: string) => new Date(iso);
const check = (t: ReturnType<typeof createGuardFakes>, extra: Record<string, unknown> = {}) => t.guard.check({ teacherId: 'teacher-1', sessionId: 'session-1', gps: INSIDE, ...extra } as never);
const refused = async (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });

describe('the post-end window (0.79.0): EVERY protected Teacher action stays possible for 30 minutes after the scheduled end', () => {
  it('the constant is 30 minutes and Module 29 uses the same number for its own phases', () => {
    expect(POST_SESSION_WINDOW_MINUTES).toBe(30);
    expect(GRACE_MINUTES).toBe(POST_SESSION_WINDOW_MINUTES);
  });

  it('the window closes exactly 30 minutes after the scheduled end (inclusive), and the refusal reports that closing time', async () => {
    const t = createGuardFakes();
    t.clock.set(at('2026-11-02T17:00:00.001Z'));
    expect((await check(t)).sessionId).toBe('session-1');
    t.clock.set(at('2026-11-02T17:30:00.000Z'));
    expect((await check(t)).sessionId).toBe('session-1');
    t.clock.set(at('2026-11-02T17:30:00.001Z'));
    await expect(check(t)).rejects.toMatchObject({ code: 'SMART_GUARD_OUTSIDE_SESSION_WINDOW', details: { opensAt: '2026-11-02T15:45:00.000Z', closesAt: '2026-11-02T17:30:00.000Z' } });
  });

  it('the opening of the window (15 minutes before the start) is unchanged', async () => {
    const t = createGuardFakes();
    t.clock.set(at('2026-11-02T15:44:59.999Z'));
    await refused(check(t), 'SMART_GUARD_OUTSIDE_SESSION_WINDOW');
    t.clock.set(at('2026-11-02T15:45:00.000Z'));
    expect((await check(t)).sessionId).toBe('session-1');
  });

  it('GPS, geofence, accuracy, ownership and cancellation are ALL still enforced during the extra 30 minutes', async () => {
    const t = createGuardFakes();
    t.clock.set(at('2026-11-02T17:20:00Z'));
    await refused(check(t, { gps: undefined }), 'SMART_GUARD_GPS_REQUIRED');
    await refused(check(t, { gps: { ...INSIDE, latitude: INSIDE.latitude + 0.0001 } }), 'SMART_GUARD_OUTSIDE_SCHOOL_GEOFENCE');
    await refused(check(t, { gps: { ...INSIDE, accuracyMeters: 25 } }), 'SMART_GUARD_GPS_ACCURACY_TOO_LOW');
    await refused(check(t, { teacherId: 'teacher-2' }), 'SMART_GUARD_NOT_SESSION_TEACHER');
    t.state.session = { ...t.state.session, status: 'CANCELLED' };
    await refused(check(t), 'SMART_GUARD_SESSION_CANCELLED');
  });

  it('a caller can no longer shorten or lengthen the window per call (the old `allowAfterEndMinutes` option is ignored: the window is the same for everybody)', async () => {
    const t = createGuardFakes();
    t.clock.set(at('2026-11-02T17:20:00Z'));
    expect((await check(t, { allowAfterEndMinutes: 0 })).sessionId).toBe('session-1');
    t.clock.set(at('2026-11-02T17:31:00Z'));
    await refused(check(t, { allowAfterEndMinutes: 60 }), 'SMART_GUARD_OUTSIDE_SESSION_WINDOW');
  });

  it('the window helper still defaults to the bare scheduled window when no extra minutes are given', () => {
    const start = at('2026-11-02T16:00:00Z');
    expect(protectedWindowOf(start, END, 15).closesAt).toEqual(END);
    expect(isInsideProtectedWindow(at('2026-11-02T17:00:00.001Z'), protectedWindowOf(start, END, 15))).toBe(false);
    expect(protectedWindowOf(start, END, 15, POST_SESSION_WINDOW_MINUTES).closesAt.toISOString()).toBe('2026-11-02T17:30:00.000Z');
  });
});
