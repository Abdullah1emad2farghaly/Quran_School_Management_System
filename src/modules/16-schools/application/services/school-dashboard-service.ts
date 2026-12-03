import { BUSINESS_TIMEZONE, SystemClock, businessDateOf, type Clock, type TransactionContext } from '../../../00-shared-kernel/public';
import { authorizationError } from '../../../12-authorization-engine/public';
import { schoolError } from '../../domain/errors/school-errors';
import type { SchoolStatus } from '../../domain/value-objects/school-status';
import type { SchoolDto } from '../dto/school-dto';
import type { ActingContext } from './school-management-access';

/** The status of a PERSISTED attendance record (Module 26 stores exactly these two; a subject without a record is unmarked). */
export type DashboardAttendanceStatus = 'PRESENT' | 'ABSENT';

/** A class session of the school today whose scheduled start has arrived (Module 24), with its status (CANCELLED included, see the class comment). */
export interface DashboardSession {
  readonly id: string;
  readonly groupId: string;
  readonly teacherId: string;
  readonly scheduledStart: Date;
  readonly status: string;
}

/** One persisted attendance record of a session (Module 26). */
export interface DashboardAttendanceRecord {
  readonly sessionId: string;
  readonly subjectType: 'STUDENT' | 'TEACHER';
  readonly subjectId: string;
  readonly status: DashboardAttendanceStatus;
}

/**
 * The reads owned by OTHER modules, answered through their public contracts and wired by the composition root (`src/config/school-dashboard.ts`); this module never reads
 * their tables. Every read is scoped to ONE school (and, for attendance, to the sessions of that school on ONE business date).
 */
export interface SchoolDashboardSources {
  /** Module 19: `COUNT(*)` of the ACTIVE students of the school. */
  countActiveStudents(organizationId: string, schoolId: string, tx?: TransactionContext): Promise<number>;
  /** Module 20: `COUNT(*)` of the ACTIVE groups of the school. */
  countActiveGroups(organizationId: string, schoolId: string, tx?: TransactionContext): Promise<number>;
  /** Module 18: `COUNT(*)` of the Teachers with an ACTIVE link to the school. */
  countActiveTeachers(schoolId: string, tx?: TransactionContext): Promise<number>;
  /** Module 24 (0.77.2): how many groups of the school have a session whose status is IN_PROGRESS now (each group once; OPEN is not counted). */
  countGroupsWithSessionInProgress(schoolId: string, tx?: TransactionContext): Promise<number>;
  /** Module 24: the sessions of the school on `occurrenceDate` whose scheduled start is at or before `now`, every status (CANCELLED included). */
  listStartedSessions(schoolId: string, occurrenceDate: string, now: Date, tx?: TransactionContext): Promise<readonly DashboardSession[]>;
  /** Module 26: the persisted records (Teacher and students) of these sessions. */
  listAttendanceRecords(sessionIds: readonly string[], tx?: TransactionContext): Promise<readonly DashboardAttendanceRecord[]>;
  /** Module 20: for each (group, instant), the students who were in the group at that instant (authoritative assignment history). */
  listStudentsInGroupsAt(points: ReadonlyArray<{ readonly groupId: string; readonly at: Date }>, tx?: TransactionContext): Promise<ReadonlyArray<{ readonly groupId: string; readonly at: Date; readonly studentId: string }>>;
  /** Module 19: those of `studentIds` that belong to the school and are ACTIVE now. */
  listActiveStudentIds(schoolId: string, studentIds: readonly string[], tx?: TransactionContext): Promise<readonly string[]>;
}

export interface SchoolDashboardDeps {
  readonly schools: { findById(id: string, tx?: TransactionContext): Promise<SchoolDto | undefined> };
  readonly sources: SchoolDashboardSources;
  readonly clock?: Clock;
}

/** Today's attendance progress of one kind of subject. `total = present + absent + pending`; the percentages are of `total`, rounded to 2 decimals (0 when `total` is 0). */
export interface DashboardAttendanceDto {
  readonly present: number;
  readonly absent: number;
  readonly pending: number;
  readonly total: number;
  readonly presentPercentage: number;
  readonly absentPercentage: number;
}

/** `GET /schools/{id}/dashboard` (0.76.0). */
export interface SchoolDashboardDto {
  readonly schoolId: string;
  readonly school: { readonly id: string; readonly code: string; readonly name: string; readonly status: SchoolStatus };
  /** The business date the attendance figures are for (`YYYY-MM-DD`), in `timeZone`. */
  readonly date: string;
  /** The business timezone used for `date` and for "has the session started" (the system-wide convention; schools have no timezone of their own). */
  readonly timeZone: string;
  /** The instant the figures were computed (UTC). Sessions whose scheduled start is later than this are not counted. */
  readonly generatedAt: Date;
  readonly statistics: {
    /** Students of the school whose status is ACTIVE (INACTIVE and ARCHIVED are not counted). */
    readonly activeStudents: number;
    /** Teachers with an ACTIVE link to the school (ended links are not counted). */
    readonly activeTeachers: number;
    /** Groups of the school whose status is ACTIVE (ARCHIVED groups are not counted). */
    readonly activeGroups: number;
    /** Groups of the school that have a session whose status is IN_PROGRESS right now (each group once). Since 0.77.2 OPEN is not counted. */
    readonly groupsWithOpenSession: number;
  };
  /** One occurrence per started session of today (a Teacher with three sessions counts three times); a cancelled session counts only through a persisted Teacher ABSENT. */
  readonly teacherAttendance: DashboardAttendanceDto;
  /** Each expected student once per day. */
  readonly studentAttendance: DashboardAttendanceDto;
}

/**
 * The roles served by the dashboard. The route guard (`schools.school.read`) also lets a Region Manager through for a school in their area; the dashboard itself is NOT open to
 * the Region Manager (owner decision 2026-12-01, postponed to a later phase), so this list is the dashboard's own restriction. Every other role is refused here.
 */
const DASHBOARD_ROLES: ReadonlySet<string> = new Set(['SCHOOL_MANAGER', 'ORGANIZATION_MANAGER']);

/**
 * The School Manager dashboard of ONE school: general counts plus TODAY's Teacher and student attendance progress, computed only from data the system has persisted. It never
 * writes, never creates an attendance record and never infers an absence.
 *
 * Today = the business date of `clock.now()` in Africa/Cairo (the system-wide convention). A session whose SCHEDULED start is still in the future is left out entirely (not
 * present, absent, pending or in a total). For a session of the school today whose start has arrived:
 *  - Teachers: a non-cancelled session is one occurrence; the session Teacher's persisted record decides (PRESENT -> present, ABSENT -> absent, including the ABSENT the system
 *    records when a session is completed without a check-in, once persisted), no record -> pending. A CANCELLED session counts ONLY when a Teacher ABSENT record is persisted
 *    for it (the existing cancellation workflow records it when the Teacher cancels); without one it is left out, never invented. (0.77.2)
 *  - Students: CANCELLED sessions are left out. A session concerns exactly the students whose assignment period in its group COVERS its scheduled start (assigned at or before
 *    it, not unassigned at or before it: Module 20's `assigned_at` / `unassigned_at`, which a move sets at the moment it is made). A record of a student who was not in the group
 *    at that instant is ignored: a record never decides membership (0.77.2). A member who is not ACTIVE now and has no record is not expected. Each student is counted ONCE per
 *    day: when the history puts a student in two of today's sessions (moved between them), the status of the latest of those sessions that has a record is used, pending when
 *    none has one. A missing record is never an absence.
 *
 * Authorization: the route is guarded by `schools.school.read` (server-side scope resolver); the service then serves only the School Manager of THIS school and the Organization
 * Manager of its organization (0.77.2: the Region Manager is refused here), checking the role and entity before reading anything.
 */
export class SchoolDashboardService {
  private readonly clock: Clock;

  constructor(private readonly deps: SchoolDashboardDeps) {
    this.clock = deps.clock ?? new SystemClock();
  }

  async dashboardOf(schoolId: string, actor: ActingContext | undefined, tx?: TransactionContext): Promise<SchoolDashboardDto> {
    requireDashboardActor(schoolId, actor);
    const school = await this.deps.schools.findById(schoolId, tx);
    if (!school) throw schoolError('SCHOOL_NOT_FOUND');
    // An Organization Manager acts in ONE organization: a school of another one is refused even if the route guard was bypassed.
    if (actor?.role === 'ORGANIZATION_MANAGER' && actor.activeEntityId !== school.organizationId) throw authorizationError('ACCESS_DENIED');

    const now = this.clock.now();
    const date = businessDateOf(now);
    const src = this.deps.sources;
    const [activeStudents, activeGroups, activeTeachers, groupsWithOpenSession, sessions] = await Promise.all([
      src.countActiveStudents(school.organizationId, school.id, tx),
      src.countActiveGroups(school.organizationId, school.id, tx),
      src.countActiveTeachers(school.id, tx),
      src.countGroupsWithSessionInProgress(school.id, tx),
      src.listStartedSessions(school.id, date, now, tx),
    ]);
    // Defensive: only today's started sessions of this school are ever counted, whatever a source returns.
    const eligible = sessions.filter((s) => s.scheduledStart.getTime() <= now.getTime());
    const { teacherAttendance, studentAttendance } = await this.attendanceOf(school.id, eligible, tx);

    return {
      schoolId: school.id,
      school: { id: school.id, code: school.code, name: school.name, status: school.status },
      date,
      timeZone: BUSINESS_TIMEZONE,
      generatedAt: now,
      statistics: { activeStudents, activeTeachers, activeGroups, groupsWithOpenSession },
      teacherAttendance,
      studentAttendance,
    };
  }

  private async attendanceOf(schoolId: string, sessions: readonly DashboardSession[], tx?: TransactionContext): Promise<{ teacherAttendance: DashboardAttendanceDto; studentAttendance: DashboardAttendanceDto }> {
    if (sessions.length === 0) return { teacherAttendance: summarize(0, 0, 0), studentAttendance: summarize(0, 0, 0) };
    const src = this.deps.sources;
    const held = sessions.filter((s) => s.status !== 'CANCELLED');
    const cancelled = sessions.filter((s) => s.status === 'CANCELLED');
    const [records, roster] = await Promise.all([
      src.listAttendanceRecords(sessions.map((s) => s.id), tx),
      held.length > 0 ? src.listStudentsInGroupsAt(held.map((s) => ({ groupId: s.groupId, at: s.scheduledStart })), tx) : Promise.resolve([]),
    ]);
    const rosterIds = [...new Set(roster.map((r) => r.studentId))];
    const activeIds = new Set(rosterIds.length > 0 ? await src.listActiveStudentIds(schoolId, rosterIds, tx) : []);

    const sessionIds = new Set(sessions.map((s) => s.id));
    const teacherStatus = new Map<string, DashboardAttendanceStatus>();
    const studentStatus = new Map<string, Map<string, DashboardAttendanceStatus>>(); // session -> student -> status
    for (const r of records) {
      if (!sessionIds.has(r.sessionId)) continue;
      if (r.subjectType === 'TEACHER') teacherStatus.set(`${r.sessionId}|${r.subjectId}`, r.status);
      else {
        const perSession = studentStatus.get(r.sessionId) ?? new Map<string, DashboardAttendanceStatus>();
        perSession.set(r.subjectId, r.status);
        studentStatus.set(r.sessionId, perSession);
      }
    }

    // ---- Teachers: one occurrence per held session; a cancelled session only through a persisted ABSENT.
    let tPresent = 0;
    let tAbsent = 0;
    let tPending = 0;
    for (const s of held) {
      const status = teacherStatus.get(`${s.id}|${s.teacherId}`);
      if (status === 'PRESENT') tPresent += 1;
      else if (status === 'ABSENT') tAbsent += 1;
      else tPending += 1;
    }
    for (const s of cancelled) if (teacherStatus.get(`${s.id}|${s.teacherId}`) === 'ABSENT') tAbsent += 1;

    // ---- Students: members of the group at the session's scheduled start only; each student once.
    const membersBySession = new Map<string, Set<string>>();
    const sessionsByPoint = new Map<string, string[]>();
    for (const s of held) {
      const key = `${s.groupId}|${s.scheduledStart.getTime()}`;
      sessionsByPoint.set(key, [...(sessionsByPoint.get(key) ?? []), s.id]);
    }
    for (const r of roster) {
      for (const sessionId of sessionsByPoint.get(`${r.groupId}|${r.at.getTime()}`) ?? []) {
        const members = membersBySession.get(sessionId) ?? new Set<string>();
        members.add(r.studentId);
        membersBySession.set(sessionId, members);
      }
    }
    // Sessions visited oldest start first, so a later recorded status replaces an earlier one; pending only when no member session of the student has a record.
    const ordered = [...held].sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime() || a.id.localeCompare(b.id));
    const perStudent = new Map<string, DashboardAttendanceStatus | undefined>();
    for (const s of ordered) {
      const recorded = studentStatus.get(s.id);
      for (const studentId of membersBySession.get(s.id) ?? []) {
        const status = recorded?.get(studentId);
        if (status === undefined && !activeIds.has(studentId)) continue; // not ACTIVE now and nothing recorded: not expected
        if (status !== undefined) perStudent.set(studentId, status);
        else if (!perStudent.has(studentId)) perStudent.set(studentId, undefined);
      }
    }
    let sPresent = 0;
    let sAbsent = 0;
    let sPending = 0;
    for (const status of perStudent.values()) {
      if (status === 'PRESENT') sPresent += 1;
      else if (status === 'ABSENT') sAbsent += 1;
      else sPending += 1;
    }
    return { teacherAttendance: summarize(tPresent, tAbsent, tPending), studentAttendance: summarize(sPresent, sAbsent, sPending) };
  }
}

/** `total = present + absent + pending`; percentages of `total` rounded half-up to 2 decimals; 0 when `total` is 0. */
export function summarize(present: number, absent: number, pending: number): DashboardAttendanceDto {
  const total = present + absent + pending;
  return { present, absent, pending, total, presentPercentage: percentage(present, total), absentPercentage: percentage(absent, total) };
}

export function percentage(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part * 10000) / total) / 100;
}

/** The session acts as one of the dashboard roles WITH an entity; a School Manager's entity must be this very school. Anything else is 403 ACCESS_DENIED before any read. */
function requireDashboardActor(schoolId: string, actor: ActingContext | undefined): void {
  if (!actor || actor.role === null || !DASHBOARD_ROLES.has(actor.role) || typeof actor.activeEntityId !== 'string') throw authorizationError('ACCESS_DENIED');
  if (actor.role === 'SCHOOL_MANAGER' && actor.activeEntityId !== schoolId) throw authorizationError('ACCESS_DENIED');
}
