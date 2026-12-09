import type { EndedSessionCursor } from '../../../24-sessions/public';
import type { AttendanceService } from '../../application/services/attendance-service';

/** The two logging calls the job makes (the application logger satisfies it); declared here so the module takes no dependency on the logging module. */
export interface TeacherAbsenceSchedulerLogger {
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export interface TeacherAbsenceSchedulerOptions {
  readonly intervalMs?: number;
  /** How far back the first scan after a start looks (default 7 days): sessions that ended during a longer outage are not recovered automatically. */
  readonly lookbackMs?: number;
  readonly batchSize?: number;
  /** Batches per tick (default 25), so a restart after an outage drains the backlog without monopolizing the process. */
  readonly maxBatchesPerTick?: number;
  readonly now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Applies the approved Teacher-absence rule AFTER the 30-minute post-end window (0.79.0): polls on an interval, asks `AttendanceService.markTeacherAbsentForSessionsPastWindow`
 * for COMPLETED sessions that ended at least 30 minutes ago and records the Teacher ABSENT where no record exists. The database is the source of truth and the rule is
 * idempotent; the cursor (scheduled end, id) is only an in-memory optimization, rebuilt from the lookback after a restart. Ticks never overlap; `stop()` waits for the one in flight.
 */
export class TeacherAbsenceScheduler {
  private timer: NodeJS.Timeout | undefined;
  private current: Promise<void> | undefined;
  private stopped = true;
  private cursor: EndedSessionCursor | undefined;
  private lastError: { message: string; at: number } | undefined;
  private readonly intervalMs: number;
  private readonly lookbackMs: number;
  private readonly batchSize: number;
  private readonly maxBatchesPerTick: number;
  private readonly now: () => Date;

  constructor(
    private readonly service: Pick<AttendanceService, 'markTeacherAbsentForSessionsPastWindow'>,
    private readonly logger: TeacherAbsenceSchedulerLogger,
    options: TeacherAbsenceSchedulerOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 30_000;
    this.lookbackMs = options.lookbackMs ?? 7 * DAY_MS;
    this.batchSize = options.batchSize ?? 200;
    this.maxBatchesPerTick = options.maxBatchesPerTick ?? 25;
    this.now = options.now ?? (() => new Date());
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.current;
  }

  /** Runs one tick now. Returns immediately if a tick is already running. */
  async runOnce(): Promise<void> {
    if (this.current) return this.current;
    this.current = this.tick().finally(() => {
      this.current = undefined;
    });
    return this.current;
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.runOnce().finally(() => this.schedule());
    }, this.intervalMs);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    try {
      if (!this.cursor) this.cursor = { scheduledEnd: new Date(this.now().getTime() - this.lookbackMs), id: '' };
      for (let batch = 0; batch < this.maxBatchesPerTick; batch += 1) {
        const result = await this.service.markTeacherAbsentForSessionsPastWindow(this.cursor, this.batchSize);
        this.cursor = result.cursor;
        if (result.failed > 0) {
          this.logger.warn('teacher absence cycle stopped at a failure (retried at the next cycle)', { failed: result.failed });
          break;
        }
        if (!result.more) break;
      }
      this.lastError = undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const now = Date.now();
      if (!this.lastError || this.lastError.message !== message || now - this.lastError.at >= 60_000) {
        this.logger.error('teacher absence cycle failed', { err: error });
        this.lastError = { message, at: now };
      }
    }
  }
}
