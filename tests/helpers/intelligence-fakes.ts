import { AppError, type TransactionContext, type UnitOfWork } from '../../src/modules/00-shared-kernel/public';
import { InMemoryOutboxStore, OutboxService } from '../../src/modules/06-domain-events-outbox/public';
import {
  AlertSettingsService,
  AnalyticsService,
  InMemoryAlertSettingsRepository,
  InsightService,
  type IntelligenceDirectory,
  type IntelligenceReports,
  type IntelligenceRequester,
  type IntelligenceScope,
  type IntelligenceScopes,
  type ReportFilter,
} from '../../src/modules/43-intelligence/public';

/**
 * A faithful stand-in for what Module 43 reads (Module 38 facts authorized by Module 37): raw dated records are filtered by the RESOLVED period, by the caller's scope and by the
 * requested ids (an id outside the scope is 403 REPORT_SCOPE_FORBIDDEN, like Module 38), then grouped per subject, group and school with exact integer sums. Today is 2026-12-23.
 */
export const TODAY = '2026-12-23';

export interface EvalRecord {
  date: string;
  studentId: string;
  groupId: string;
  scores: Partial<Record<'MEMORIZATION' | 'REVISION' | 'PERFORMANCE' | 'TAJWEED', number>>;
}
export interface AttendanceRecord {
  date: string;
  subjectType: 'STUDENT' | 'TEACHER';
  subjectId: string;
  groupId: string;
  status: 'PRESENT' | 'ABSENT';
}

export interface World {
  organizations: Record<string, { schools: string[] }>;
  schools: Record<string, { name: string; organizationId: string; active?: boolean }>;
  groups: Record<string, { name: string; schoolId: string; teacherUserId?: string; students: string[] }>;
  students: Record<string, { name: string }>;
  teachers: Record<string, { name: string; schools: string[] }>;
  /** userId -> who the user can be. */
  users: Record<string, { orgAdminOf?: string[]; managerOf?: string[]; teacherGroups?: string[] }>;
  evaluations: EvalRecord[];
  attendance: AttendanceRecord[];
}

const forbidden = () => new AppError('REPORT_SCOPE_FORBIDDEN', 'FORBIDDEN');
const notAllowed = () => new AppError('REPORT_NOT_ALLOWED', 'FORBIDDEN');

function resolvePeriod(p: ReportFilter['period']): { kind: string; startDate: string | null; endDate: string | null } {
  if (p.kind === 'THIS_MONTH') return { kind: p.kind, startDate: '2026-12-01', endDate: TODAY };
  if (p.kind === 'LAST_MONTH') return { kind: p.kind, startDate: '2026-11-01', endDate: '2026-11-30' };
  if (p.kind === 'ACROSS_TIME') return { kind: p.kind, startDate: null, endDate: null };
  if (p.kind === 'CUSTOM' && p.startDate && p.endDate) return { kind: p.kind, startDate: p.startDate, endDate: p.endDate };
  throw new AppError('INVALID_REPORT_PERIOD', 'VALIDATION');
}

export function scopeOfWorld(w: World, r: IntelligenceRequester): IntelligenceScope {
  const u = w.users[r.userId];
  const e = r.activeEntityId;
  if (!u || typeof e !== 'string') throw notAllowed();
  if (r.activeRole === 'ORGANIZATION_MANAGER' && u.orgAdminOf?.includes(e)) return { level: 'ORGANIZATION', organizationId: e };
  if (r.activeRole === 'SCHOOL_MANAGER' && u.managerOf?.includes(e)) return { level: 'SCHOOL', organizationId: w.schools[e]!.organizationId, schoolId: e };
  if (r.activeRole === 'TEACHER') {
    const groupIds = (u.teacherGroups ?? []).filter((g) => w.groups[g]!.schoolId === e);
    if (groupIds.length === 0) throw notAllowed();
    return { level: 'GROUPS', organizationId: w.schools[e]!.organizationId, schoolId: e, groupIds };
  }
  throw notAllowed();
}

const schoolsOfScope = (w: World, s: IntelligenceScope): Set<string> =>
  s.level === 'ORGANIZATION' ? new Set(w.organizations[s.organizationId]!.schools) : s.level === 'SCHOOL' ? new Set([s.schoolId]) : new Set(s.groupIds.map((g) => w.groups[g]!.schoolId));

export class FakeReports implements IntelligenceReports {
  calls = 0;
  constructor(private readonly w: World) {}

  private select<T extends { date: string; groupId: string }>(r: IntelligenceRequester, f: ReportFilter, records: readonly T[], studentOf: (x: T) => string | null) {
    this.calls += 1;
    const scope = scopeOfWorld(this.w, r);
    const period = resolvePeriod(f.period);
    const schools = schoolsOfScope(this.w, scope);
    const groupAllowed = (g: string) => (scope.level === 'GROUPS' ? scope.groupIds.includes(g) : schools.has(this.w.groups[g]!.schoolId));
    if (f.schoolId !== undefined && !schools.has(f.schoolId)) throw forbidden();
    if (f.groupId !== undefined && (!this.w.groups[f.groupId] || !groupAllowed(f.groupId))) throw forbidden();
    if (f.studentId !== undefined && !Object.values(this.w.groups).some((g, i) => g.students.includes(f.studentId!) && groupAllowed(Object.keys(this.w.groups)[i]!))) throw forbidden();
    const rows = records.filter(
      (x) =>
        groupAllowed(x.groupId) &&
        (period.startDate === null || (x.date >= period.startDate && x.date <= period.endDate!)) &&
        (f.schoolId === undefined || this.w.groups[x.groupId]!.schoolId === f.schoolId) &&
        (f.groupId === undefined || x.groupId === f.groupId) &&
        (f.studentId === undefined || studentOf(x) === f.studentId),
    );
    return { period, rows };
  }

  async evaluationFacts(r: IntelligenceRequester, f: ReportFilter) {
    const { period, rows } = this.select(r, f, this.w.evaluations, (x) => x.studentId);
    const grouped = new Map<string, { studentId: string; groupId: string; evaluations: number; cats: Map<string, { count: number; sumHundredths: number }> }>();
    for (const e of rows) {
      const k = `${e.studentId}|${e.groupId}`;
      const g = grouped.get(k) ?? { studentId: e.studentId, groupId: e.groupId, evaluations: 0, cats: new Map() };
      g.evaluations += 1;
      for (const [cat, v] of Object.entries(e.scores)) {
        const c = g.cats.get(cat) ?? { count: 0, sumHundredths: 0 };
        c.count += 1;
        c.sumHundredths += Math.round(v! * 100);
        g.cats.set(cat, c);
      }
      grouped.set(k, g);
    }
    return {
      period,
      rows: [...grouped.values()].map((g) => {
        const schoolId = this.w.groups[g.groupId]!.schoolId;
        return {
          studentId: g.studentId,
          studentName: this.w.students[g.studentId]?.name ?? null,
          schoolId,
          schoolName: this.w.schools[schoolId]!.name,
          groupId: g.groupId,
          groupName: this.w.groups[g.groupId]!.name,
          evaluations: g.evaluations,
          categories: ['MEMORIZATION', 'REVISION', 'PERFORMANCE', 'TAJWEED'].filter((c) => g.cats.has(c)).map((c) => ({ category: c, ...g.cats.get(c)! })),
        };
      }),
    };
  }

  async attendance(r: IntelligenceRequester, f: ReportFilter) {
    const { period, rows } = this.select(r, f, this.w.attendance, (x) => (x.subjectType === 'STUDENT' ? x.subjectId : null));
    const grouped = new Map<string, { subjectType: 'STUDENT' | 'TEACHER'; subjectId: string; groupId: string; present: number; absent: number }>();
    for (const a of rows) {
      const k = `${a.subjectType}|${a.subjectId}|${a.groupId}`;
      const g = grouped.get(k) ?? { subjectType: a.subjectType, subjectId: a.subjectId, groupId: a.groupId, present: 0, absent: 0 };
      if (a.status === 'PRESENT') g.present += 1;
      else g.absent += 1;
      grouped.set(k, g);
    }
    return {
      period,
      rows: [...grouped.values()].map((g) => {
        const schoolId = this.w.groups[g.groupId]!.schoolId;
        return {
          ...g,
          subjectName: g.subjectType === 'STUDENT' ? (this.w.students[g.subjectId]?.name ?? null) : (this.w.teachers[g.subjectId]?.name ?? null),
          schoolId,
          schoolName: this.w.schools[schoolId]!.name,
          groupName: this.w.groups[g.groupId]!.name,
          total: g.present + g.absent,
        };
      }),
    };
  }
}

export class FakeDirectory implements IntelligenceDirectory {
  constructor(private readonly w: World) {}
  async organizationOfSchool(id: string) {
    return this.w.schools[id]?.organizationId;
  }
  async schoolOfGroup(id: string) {
    return this.w.groups[id]?.schoolId;
  }
  async activeSchoolIdsOfOrganization(org: string) {
    return (this.w.organizations[org]?.schools ?? []).filter((s) => this.w.schools[s]!.active !== false);
  }
  async schoolNames(ids: readonly string[]) {
    return new Map(ids.filter((i) => this.w.schools[i]).map((i) => [i, this.w.schools[i]!.name]));
  }
  async countActiveStudents(_org: string, schoolIds: readonly string[]) {
    return new Set(Object.values(this.w.groups).filter((g) => schoolIds.includes(g.schoolId)).flatMap((g) => g.students)).size;
  }
  async countActiveGroups(_org: string, schoolIds: readonly string[]) {
    return Object.values(this.w.groups).filter((g) => schoolIds.includes(g.schoolId)).length;
  }
  async countTeachersOfOrganization(org: string, requester: IntelligenceRequester) {
    if (requester.activeRole !== 'ORGANIZATION_MANAGER' || requester.activeEntityId !== org) throw new AppError('ACCESS_DENIED', 'FORBIDDEN');
    const schools = this.w.organizations[org]!.schools;
    return Object.values(this.w.teachers).filter((t) => t.schools.some((s) => schools.includes(s))).length;
  }
  async countTeachersOfSchool(id: string) {
    return Object.values(this.w.teachers).filter((t) => t.schools.includes(id)).length;
  }
  async currentStudentIdsOfGroup(id: string) {
    return [...(this.w.groups[id]?.students ?? [])];
  }
  async activeSchoolIdsOfTeacher(id: string) {
    return [...(this.w.teachers[id]?.schools ?? [])];
  }
}

export function buildIntelligence(w: World) {
  const scopes: IntelligenceScopes = { scopeOf: async (r) => scopeOfWorld(w, r) };
  const reports = new FakeReports(w);
  const directory = new FakeDirectory(w);
  const repository = new InMemoryAlertSettingsRepository();
  const store = new InMemoryOutboxStore();
  const unitOfWork: UnitOfWork = { run: (work) => work({} as TransactionContext) };
  const clock = { now: () => new Date('2026-12-23T10:00:00Z') };
  const settings = new AlertSettingsService({ scopes, directory, repository, unitOfWork, outbox: new OutboxService(store, clock), clock });
  return {
    reports,
    repository,
    store,
    settings,
    analytics: new AnalyticsService({ scopes, reports, directory, clock }),
    insights: new InsightService({ scopes, reports, directory, settings, clock }),
  };
}

export const requester = (userId: string, activeRole: string, activeEntityId: string | null): IntelligenceRequester => ({ userId, activeRole, activeEntityId });

export async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'NO_ERROR';
  } catch (e) {
    return (e as AppError).code ?? String(e);
  }
}

/**
 * A small world: organization O1 (schools S1, S2), organization O2 (school S3). S1: groups G1 (teacher user T1, students A, B) and G2 (students C, D). S2: group G3 (student E).
 * S3: group G4 (student F). Teachers TR1 (S1), TR2 (S1, S2), TR3 (S3).
 */
export function baseWorld(): World {
  return {
    organizations: { O1: { schools: ['S1', 'S2'] }, O2: { schools: ['S3'] } },
    schools: { S1: { name: 'مدرسة النور', organizationId: 'O1' }, S2: { name: 'مدرسة الهدى', organizationId: 'O1' }, S3: { name: 'مدرسة أخرى', organizationId: 'O2' } },
    groups: {
      G1: { name: 'حلقة الفجر', schoolId: 'S1', teacherUserId: 'T1', students: ['A', 'B'] },
      G2: { name: 'حلقة العصر', schoolId: 'S1', students: ['C', 'D'] },
      G3: { name: 'حلقة المغرب', schoolId: 'S2', students: ['E'] },
      G4: { name: 'حلقة بعيدة', schoolId: 'S3', students: ['F'] },
    },
    students: { A: { name: 'أحمد' }, B: { name: 'بلال' }, C: { name: 'خالد' }, D: { name: 'داود' }, E: { name: 'عمر' }, F: { name: 'فهد' } },
    teachers: { TR1: { name: 'معلم 1', schools: ['S1'] }, TR2: { name: 'معلم 2', schools: ['S1', 'S2'] }, TR3: { name: 'معلم 3', schools: ['S3'] } },
    users: { OM: { orgAdminOf: ['O1'] }, OM2: { orgAdminOf: ['O2'] }, OMBOTH: { orgAdminOf: ['O1', 'O2'] }, SM1: { managerOf: ['S1'] }, SM2: { managerOf: ['S2'] }, T1: { teacherGroups: ['G1'] } },
    evaluations: [],
    attendance: [],
  };
}

// ---------------------------------------------------------------- Phase 2 (0.97.0): conversations with a SCRIPTED AI runtime (no live model in automated tests)
import {
  AiRuntimeError,
  ConversationService,
  InMemoryConversationRepository,
  type AiChatRequest,
  type AiChatResponse,
  type AiRuntime,
  type ConversationServiceOptions,
} from '../../src/modules/43-intelligence/public';

/** A model stand-in: each call takes the next scripted reply (a JSON value, raw text, or an error reason) and records what the backend sent. */
export class ScriptedRuntime implements AiRuntime {
  readonly model = 'scripted-test-model';
  readonly requests: AiChatRequest[] = [];
  private readonly replies: Array<unknown> = [];
  healthy = true;

  reply(...values: unknown[]): this {
    this.replies.push(...values);
    return this;
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    this.requests.push(request);
    const next = this.replies.shift();
    if (next instanceof AiRuntimeError) throw next;
    if (next === undefined) throw new AiRuntimeError('UNAVAILABLE', 'no scripted reply');
    return { content: typeof next === 'string' ? next : JSON.stringify(next), promptTokens: 10, outputTokens: 5, durationMs: 1 };
  }

  async health() {
    return this.healthy ? { available: true, reason: null } : { available: false, reason: 'UNAVAILABLE' as const };
  }
}

export function buildConversations(w: World, runtime: AiRuntime, options: Partial<ConversationServiceOptions> = {}, now = new Date('2026-12-23T10:00:00Z')) {
  const built = buildIntelligence(w);
  const repository = new InMemoryConversationRepository();
  const clock = { current: now, now() { return this.current; } };
  const scopes = { scopeOf: async (r: IntelligenceRequester) => scopeOfWorld(w, r) };
  const conversations = new ConversationService({
    scopes,
    analytics: built.analytics,
    insights: built.insights,
    directory: new FakeDirectory(w),
    runtime,
    repository,
    unitOfWork: { run: (work) => work({} as TransactionContext) },
    options: { dailyMessagesPerUser: 30, retentionDays: 90, phrasing: true, ...options },
    clock,
  });
  return { ...built, conversations, repository, clock };
}
