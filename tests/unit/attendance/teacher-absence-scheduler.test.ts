import { describe, expect, it } from 'vitest';
import { TeacherAbsenceScheduler } from '../../../src/modules/26-attendance/public';

type Result = { processed: number; recorded: number; failed: number; cursor: { scheduledEnd: Date; id: string }; more: boolean };
const logger = () => {
  const entries: string[] = [];
  return { entries, warn: (m: string) => void entries.push(`warn:${m}`), error: (m: string) => void entries.push(`error:${m}`) };
};
const result = (over: Partial<Result> = {}): Result => ({ processed: 0, recorded: 0, failed: 0, cursor: { scheduledEnd: new Date('2026-11-02T17:00:00Z'), id: 'a' }, more: false, ...over });

describe('TeacherAbsenceScheduler (0.79.0): the delayed Teacher ABSENT job', () => {
  it('the first tick starts from the lookback (7 days) and later ticks continue from the returned cursor', async () => {
    const calls: Array<{ scheduledEnd: Date; id: string }> = [];
    const service = { markTeacherAbsentForSessionsPastWindow: async (after: { scheduledEnd: Date; id: string }) => { calls.push(after); return result(); } };
    const job = new TeacherAbsenceScheduler(service as never, logger(), { now: () => new Date('2026-11-10T00:00:00Z') });
    await job.runOnce();
    await job.runOnce();
    expect(calls[0]).toEqual({ scheduledEnd: new Date('2026-11-03T00:00:00Z'), id: '' });
    expect(calls[1]).toEqual({ scheduledEnd: new Date('2026-11-02T17:00:00Z'), id: 'a' });
  });

  it('keeps asking while `more` is true, up to the per-tick limit', async () => {
    let n = 0;
    const service = { markTeacherAbsentForSessionsPastWindow: async () => { n += 1; return result({ more: true }); } };
    await new TeacherAbsenceScheduler(service as never, logger(), { maxBatchesPerTick: 3 }).runOnce();
    expect(n).toBe(3);
  });

  it('stops the tick at a failure (warns, keeps the cursor) and never throws; a thrown error is logged', async () => {
    const log = logger();
    const failing = { markTeacherAbsentForSessionsPastWindow: async () => result({ failed: 1, more: true }) };
    await new TeacherAbsenceScheduler(failing as never, log).runOnce();
    expect(log.entries).toEqual(['warn:teacher absence cycle stopped at a failure (retried at the next cycle)']);
    const log2 = logger();
    const throwing = { markTeacherAbsentForSessionsPastWindow: async () => { throw new Error('db down'); } };
    await expect(new TeacherAbsenceScheduler(throwing as never, log2).runOnce()).resolves.toBeUndefined();
    expect(log2.entries).toEqual(['error:teacher absence cycle failed']);
  });

  it('ticks never overlap', async () => {
    let running = 0;
    let max = 0;
    const service = { markTeacherAbsentForSessionsPastWindow: async () => { running += 1; max = Math.max(max, running); await new Promise((r) => setTimeout(r, 5)); running -= 1; return result(); } };
    const job = new TeacherAbsenceScheduler(service as never, logger());
    await Promise.all([job.runOnce(), job.runOnce(), job.runOnce()]);
    expect(max).toBe(1);
  });
});
