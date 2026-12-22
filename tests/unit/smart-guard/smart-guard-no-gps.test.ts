import { describe, expect, it } from 'vitest';
import { END, OUTSIDE, createGuardFakes } from '../../helpers/smart-guard-fakes';

/** 0.94.0 (owner decision of 2026-12-21): only the Teacher's own check-in needs GPS; every other protected action calls Smart Guard with `requireGps: false`. */
const at = (iso: string) => new Date(iso);
const refused = async (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });

describe('Smart Guard without GPS (`requireGps: false`)', () => {
  it('no reading, a far one or an invalid one is ignored; ownership and the time window are still checked', async () => {
    const t = createGuardFakes();
    const check = (over: Record<string, unknown> = {}) => t.guard.check({ teacherId: 'teacher-1', sessionId: 'session-1', requireGps: false, ...over } as never);
    expect((await check()).sessionId).toBe('session-1');
    expect((await check({ gps: OUTSIDE })).sessionId).toBe('session-1');
    expect((await check({ gps: 'nonsense' })).sessionId).toBe('session-1');
    await refused(check({ teacherId: 'teacher-2' }), 'SMART_GUARD_NOT_SESSION_TEACHER');
    t.clock.set(at('2026-11-02T17:30:00.001Z'));
    await refused(check(), 'SMART_GUARD_OUTSIDE_SESSION_WINDOW');
  });

  it('the default still requires GPS (the Teacher\'s check-in)', async () => {
    const t = createGuardFakes();
    await refused(t.guard.check({ teacherId: 'teacher-1', sessionId: 'session-1' }), 'SMART_GUARD_GPS_REQUIRED');
    await refused(t.guard.check({ teacherId: 'teacher-1', sessionId: 'session-1', gps: OUTSIDE }), 'SMART_GUARD_OUTSIDE_SCHOOL_GEOFENCE');
  });

  it('the exam entry point: no GPS step, the window is still checked', async () => {
    const t = createGuardFakes();
    const window = { opensAt: at('2026-11-02T15:45:00.000Z'), closesAt: END };
    t.clock.set(at('2026-11-02T16:00:00.000Z'));
    await expect(t.guard.checkProtectedAction({ teacherId: 'teacher-1', schoolId: 'school-1', requireGps: false, window })).resolves.toBeUndefined();
    await expect(t.guard.checkProtectedAction({ teacherId: 'teacher-1', schoolId: 'school-1', gps: OUTSIDE, requireGps: false, window })).resolves.toBeUndefined();
    t.clock.set(at('2026-11-02T17:00:00.001Z'));
    await refused(t.guard.checkProtectedAction({ teacherId: 'teacher-1', schoolId: 'school-1', requireGps: false, window }), 'SMART_GUARD_OUTSIDE_SESSION_WINDOW');
  });
});
