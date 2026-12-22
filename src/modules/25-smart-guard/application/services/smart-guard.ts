import { AppError, SystemClock, type Clock } from '../../../00-shared-kernel/public';
import type { Logger } from '../../../05-logging-request-context/public';
import { GPS_MAX_ACCURACY_METERS, SCHOOL_GEOFENCE_RADIUS_METERS, isWithinSchoolGeofence, type SchoolService } from '../../../16-schools/public';
import { SESSION_LEAD_MINUTES, actingTeacherOf, type ClassSessionService } from '../../../24-sessions/public';
import { smartGuardError } from '../../domain/errors/smart-guard-errors';
import { POST_SESSION_WINDOW_MINUTES, isInsideProtectedWindow, protectedWindowOf } from '../../domain/services/protected-window';
import { readGpsReading } from '../../domain/value-objects/gps-reading';

export interface SmartGuardDeps {
  /** Module 24's public read of a session (scheduled times, school, group, Teacher, status). */
  readonly sessions: Pick<ClassSessionService, 'getSession'>;
  /** Module 16's public read of a school (official GPS, status). */
  readonly schools: Pick<SchoolService, 'findById'>;
  readonly clock?: Clock;
  /** Optional. Only the rejection code and technical identifiers are ever logged: never a GPS coordinate. */
  readonly logger?: Logger;
}

/**
 * How long a protected Teacher action (attendance, memorization, revision, evaluations) stays possible after the scheduled end of the session: 30 minutes, both ends inclusive
 * (owner decision of 2026-12-06, amending Master Specification section 50; it replaces the earlier 15-minute exception that only Module 29 had). It applies to EVERY caller of
 * `check` and cannot be changed per call. The exam entry point (`checkProtectedAction`) is not a session occurrence and supplies its own window.
 */
export { POST_SESSION_WINDOW_MINUTES } from '../../domain/services/protected-window';

export interface SmartGuardCheckInput {
  /** The caller's Teacher record id, resolved by the protected module from the verified token (never from the request). */
  readonly teacherId: string;
  readonly sessionId: string;
  /** The GPS reading sent with the action: `{ latitude, longitude, accuracyMeters }`. Anything else is refused. Ignored when `requireGps` is false. */
  readonly gps?: unknown;
  /**
   * 0.94.0 (owner decision of 2026-12-21: "only the Teacher's own attendance needs GPS"): false = the GPS steps (reading, distance, accuracy) are SKIPPED and any reading sent is
   * ignored; ownership, the time window, the cancelled session and the ACTIVE school are still checked. Default true (the Teacher's check-in).
   */
  readonly requireGps?: boolean;
}

export interface SmartGuardProtectedActionInput {
  /** The caller's Teacher record id. The protected module has ALREADY verified that this Teacher owns the action (for exams: is a currently assigned examiner of the exam). */
  readonly teacherId: string;
  /** The school whose official GPS the action is measured against (loaded by the protected module from its own server-side data, never from the request). */
  readonly schoolId: string;
  readonly gps?: unknown;
  /** 0.94.0: false = no GPS step (exam results); the window and the ACTIVE school are still checked. Default true. */
  readonly requireGps?: boolean;
  /** The action's time window, supplied by the protected module (both ends inclusive). `closesAt: null` means the window has no upper bound. */
  readonly window: { readonly opensAt: Date; readonly closesAt: Date | null };
}

/** What an ALLOWED check tells the protected module. It carries no coordinates. */
export interface SmartGuardAllowance {
  readonly sessionId: string;
  readonly schoolId: string;
  readonly groupId: string;
  readonly teacherId: string;
}

/**
 * Smart Guard (Master Specification §50, §101): reusable infrastructure that a protected Teacher action calls AFTER its own authentication, permission, scope and
 * ownership checks. It is stateless (it stores nothing), has no HTTP endpoint, and owns no attendance, memorization, revision or evaluation logic.
 *
 * `check` validates, in the order of §50, and throws an `AppError` with a `SMART_GUARD_*` code at the first failure (it returns only when the action is ALLOWED):
 *   ownership       the caller is the session's Teacher                         SMART_GUARD_NOT_SESSION_TEACHER
 *   correct time    session start - 15 min <= now <= session end + 30 min        SMART_GUARD_OUTSIDE_SESSION_WINDOW
 *                   (inclusive,
 *                   by the SCHEDULED times, not by the session status). Since 0.79.0 the window closes 30 minutes AFTER the scheduled end for every protected action.
 *   GPS reading     present and a valid fix                                     SMART_GUARD_GPS_REQUIRED / SMART_GUARD_GPS_INVALID
 *   distance        <= 50 m from the school's official GPS                      SMART_GUARD_OUTSIDE_SCHOOL_GEOFENCE
 *   GPS accuracy    <= 20 m                                                     SMART_GUARD_GPS_ACCURACY_TOO_LOW
 *   business rules  the session is not cancelled; the school is ACTIVE          SMART_GUARD_SESSION_CANCELLED / SMART_GUARD_SCHOOL_NOT_ACTIVE
 * 0.94.0 (owner decision of 2026-12-21): the GPS steps run ONLY for the Teacher's own check-in (Module 26); every other protected action passes `requireGps: false` and keeps
 * ownership, the time window and the business rules.
 * No IP, manual-location or postal fallback exists. Not a protection against GPS spoofing: it checks what the phone reports against the specified limits.
 * An unknown session is the NOT_FOUND of Module 24. Session CANCELLATION is NOT a protected action and never calls this (approved decision).
 */
export class SmartGuard {
  private readonly sessions: SmartGuardDeps['sessions'];
  private readonly schools: SmartGuardDeps['schools'];
  private readonly clock: Clock;
  private readonly logger: Logger | undefined;

  constructor(deps: SmartGuardDeps) {
    this.sessions = deps.sessions;
    this.schools = deps.schools;
    this.clock = deps.clock ?? new SystemClock();
    this.logger = deps.logger;
  }

  async check(input: SmartGuardCheckInput): Promise<SmartGuardAllowance> {
    try {
      return await this.evaluate(input);
    } catch (error) {
      if (error instanceof AppError && error.code.startsWith('SMART_GUARD_')) {
        // Operational trace: the rejection code and technical identifiers only. NEVER the GPS reading, the distance or the school's location.
        this.logger?.info('smart guard rejected a protected action', { code: error.code, sessionId: input.sessionId });
      }
      throw error;
    }
  }

  /**
   * The exam-compatible entry point (approved with Module 30; ADDITIVE, `check` is unchanged for every other module): the same §50 chain for a protected action that is NOT a
   * class session. The protected module verifies ownership and supplies the time window; Smart Guard validates the time window, the GPS reading, the distance (<= 50 m), the
   * accuracy (<= 20 m) and that the school is ACTIVE, with the same `SMART_GUARD_*` codes. It returns nothing: it either allows the action or throws.
   */
  async checkProtectedAction(input: SmartGuardProtectedActionInput): Promise<void> {
    try {
      const now = this.clock.now().getTime();
      const { opensAt, closesAt } = input.window;
      if (now < opensAt.getTime() || (closesAt !== null && now > closesAt.getTime())) {
        throw smartGuardError('SMART_GUARD_OUTSIDE_SESSION_WINDOW', { opensAt: opensAt.toISOString(), closesAt: closesAt === null ? null : closesAt.toISOString() });
      }
      const requireGps = input.requireGps !== false;
      const gps = requireGps ? readGpsReading(input.gps) : undefined;
      const school = await this.schools.findById(input.schoolId);
      if (!school) throw smartGuardError('SMART_GUARD_SCHOOL_NOT_ACTIVE');
      if (gps) {
        if (!isWithinSchoolGeofence({ latitude: school.latitude, longitude: school.longitude }, gps)) {
          throw smartGuardError('SMART_GUARD_OUTSIDE_SCHOOL_GEOFENCE', { maxMeters: SCHOOL_GEOFENCE_RADIUS_METERS }, { maxMeters: SCHOOL_GEOFENCE_RADIUS_METERS });
        }
        if (gps.accuracyMeters > GPS_MAX_ACCURACY_METERS) {
          throw smartGuardError('SMART_GUARD_GPS_ACCURACY_TOO_LOW', { maxMeters: GPS_MAX_ACCURACY_METERS }, { maxMeters: GPS_MAX_ACCURACY_METERS });
        }
      }
      if (school.status !== 'ACTIVE') throw smartGuardError('SMART_GUARD_SCHOOL_NOT_ACTIVE');
    } catch (error) {
      if (error instanceof AppError && error.code.startsWith('SMART_GUARD_')) this.logger?.info('smart guard rejected a protected action', { code: error.code, teacherId: input.teacherId });
      throw error;
    }
  }

  private async evaluate(input: SmartGuardCheckInput): Promise<SmartGuardAllowance> {
    const session = await this.sessions.getSession(input.sessionId);

    // Ownership: the session's ACTING Teacher (0.82.0: its substitute while a School Manager has assigned one, otherwise the group's own Teacher).
    const actingTeacherId = actingTeacherOf(session);
    if (actingTeacherId !== input.teacherId) throw smartGuardError('SMART_GUARD_NOT_SESSION_TEACHER');

    // Correct time: by the scheduled times, both ends inclusive; the window closes POST_SESSION_WINDOW_MINUTES after the scheduled end (0.79.0).
    const window = protectedWindowOf(session.scheduledStart, session.scheduledEnd, SESSION_LEAD_MINUTES, POST_SESSION_WINDOW_MINUTES);
    if (!isInsideProtectedWindow(this.clock.now(), window)) {
      throw smartGuardError('SMART_GUARD_OUTSIDE_SESSION_WINDOW', { opensAt: window.opensAt.toISOString(), closesAt: window.closesAt.toISOString() });
    }

    // GPS reading (shape only), then distance, then accuracy. 0.94.0: only when the caller requires GPS (the Teacher's check-in); otherwise skipped and any reading ignored.
    const gps = input.requireGps === false ? undefined : readGpsReading(input.gps);
    const school = await this.schools.findById(session.schoolId);
    if (!school) throw smartGuardError('SMART_GUARD_SCHOOL_NOT_ACTIVE');
    if (gps) {
      if (!isWithinSchoolGeofence({ latitude: school.latitude, longitude: school.longitude }, gps)) {
        throw smartGuardError('SMART_GUARD_OUTSIDE_SCHOOL_GEOFENCE', { maxMeters: SCHOOL_GEOFENCE_RADIUS_METERS }, { maxMeters: SCHOOL_GEOFENCE_RADIUS_METERS });
      }
      if (gps.accuracyMeters > GPS_MAX_ACCURACY_METERS) {
        throw smartGuardError('SMART_GUARD_GPS_ACCURACY_TOO_LOW', { maxMeters: GPS_MAX_ACCURACY_METERS }, { maxMeters: GPS_MAX_ACCURACY_METERS });
      }
    }

    // Business rules owned by Smart Guard: nothing else (the protected module owns its own).
    if (session.status === 'CANCELLED') throw smartGuardError('SMART_GUARD_SESSION_CANCELLED');
    if (school.status !== 'ACTIVE') throw smartGuardError('SMART_GUARD_SCHOOL_NOT_ACTIVE');

    return { sessionId: session.id, schoolId: session.schoolId, groupId: session.groupId, teacherId: actingTeacherId };
  }
}
