import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import {
  PublicReportScopeSources,
  REPORT_AVAILABILITY,
  REPORT_TYPES,
  ReportScopeResolver,
  authorizeRequestedIds,
  isReportAvailableTo,
  restrictToScope,
  type ReportRegionSources,
  type ReportScopeSources,
} from '../../../src/modules/37-reports-core/public';

const U = 'u1';
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
    return 'NO_ERROR';
  } catch (e) {
    return e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`;
  }
};
const codeOfAsync = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

function sources(over: Partial<ReportScopeSources> = {}): ReportScopeSources {
  return {
    organizationIdsOfAdmin: async () => ['org1'],
    schoolIdsOfManager: async () => ['s1', 's2'],
    schoolIdsOfCollector: async () => ['s1'],
    groupIdsOfTeacher: async () => ['g1', 'g2'],
    studentIdsOfParent: async () => ['st1', 'st2'],
    groupIdsOfTeacherInSchool: async () => ['g1'],
    schoolIdsOfRegionAssignment: async () => ['s1', 's3'],
    ...over,
  };
}

describe('ReportScopeResolver: every role reports only inside its own scope (deny by default)', () => {
  it('maps each approved role to its own scope (the entity-bound roles to their ACTIVE entity only)', async () => {
    const r = new ReportScopeResolver(sources());
    expect(await r.resolve({ userId: U, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: 'org1' })).toEqual({ kind: 'ORGANIZATIONS', organizationIds: ['org1'] });
    expect(await r.resolve({ userId: U, activeRole: 'SCHOOL_MANAGER', activeEntityId: 's1' })).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1'] });
    expect(await r.resolve({ userId: U, activeRole: 'SUBSCRIPTION_COLLECTOR' })).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1'] });
    expect(await r.resolve({ userId: U, activeRole: 'TEACHER', activeEntityId: 's1' })).toEqual({ kind: 'GROUPS', groupIds: ['g1'] });
    expect(await r.resolve({ userId: U, activeRole: 'PARENT' })).toEqual({ kind: 'STUDENTS', studentIds: ['st1', 'st2'] });
  });

  it('0.71.1: an ABSENT, null or empty active entity is NO scope for every entity-bound role (no fallback to all organizations, schools or groups of the account)', async () => {
    const asked: string[] = [];
    const r = new ReportScopeResolver(sources({
      organizationIdsOfAdmin: async () => (asked.push('organizations'), ['org1', 'org2']),
      schoolIdsOfManager: async () => (asked.push('schools'), ['s1', 's2']),
      groupIdsOfTeacher: async () => (asked.push('teacher-groups'), ['g1', 'g2']),
      groupIdsOfTeacherInSchool: async () => (asked.push('teacher-groups-in-school'), ['g1']),
      schoolIdsOfRegionAssignment: async () => (asked.push('region'), ['s1']),
    }));
    for (const role of ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER', 'REGION_MANAGER']) {
      for (const requester of [{ userId: U, activeRole: role }, { userId: U, activeRole: role, activeEntityId: null }, { userId: U, activeRole: role, activeEntityId: '' }]) {
        expect(await r.resolve(requester), JSON.stringify(requester)).toEqual({ kind: 'NONE', reason: 'NO_ACTIVE_ENTITY' });
        for (const type of REPORT_TYPES) expect(await codeOfAsync(r.authorize(requester, type)), `${role} ${type}`).toBe('REPORT_NOT_ALLOWED');
      }
    }
    expect(asked).toEqual([]); // nothing is even looked up
  });

  it('0.71.1: an active entity the user does not hold (invalid, another organization, a revoked one) is NO scope', async () => {
    const r = new ReportScopeResolver(sources({ organizationIdsOfAdmin: async () => ['org1', 'org2'], schoolIdsOfManager: async () => ['s1'], groupIdsOfTeacherInSchool: async () => [] }));
    for (const entity of ['org3', 'not-a-uuid', 's1']) {
      expect(await r.resolve({ userId: U, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: entity }), entity).toEqual({ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' });
      for (const type of REPORT_TYPES) expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: entity }, type))).toBe('REPORT_NOT_ALLOWED');
    }
    expect(await r.resolve({ userId: U, activeRole: 'SCHOOL_MANAGER', activeEntityId: 's9' })).toEqual({ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' });
    expect(await r.resolve({ userId: U, activeRole: 'TEACHER', activeEntityId: 's9' })).toEqual({ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' });
  });

  it('MAIN_ADMIN has NO reporting access and is never treated as an Organization Manager (even when it administers an organization)', async () => {
    let asked = 0;
    const r = new ReportScopeResolver(sources({ organizationIdsOfAdmin: async () => { asked += 1; return ['org1']; } }));
    expect(await r.resolve({ userId: U, activeRole: 'MAIN_ADMIN' })).toEqual({ kind: 'NONE', reason: 'ROLE_HAS_NO_REPORT_ACCESS' });
    expect(asked).toBe(0); // the organization source is not even consulted for it
    for (const type of REPORT_TYPES) expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'MAIN_ADMIN' }, type))).toBe('REPORT_NOT_ALLOWED');
  });

  it('STUDENT and unknown roles have no reporting access', async () => {
    const r = new ReportScopeResolver(sources());
    for (const role of ['STUDENT', 'NOBODY', '', 'main_admin', 'organization_manager']) {
      expect(await r.resolve({ userId: U, activeRole: role })).toEqual({ kind: 'NONE', reason: 'ROLE_HAS_NO_REPORT_ACCESS' });
      expect(await codeOfAsync(r.authorize({ userId: U, activeRole: role }, 'STUDENT'))).toBe('REPORT_NOT_ALLOWED');
    }
  });

  it('retired administrative roles (Governorate, Center, Village manager) have NO report access: only REGION_MANAGER exists', async () => {
    const r = new ReportScopeResolver(sources());
    for (const role of ['GOVERNORATE_MANAGER', 'CENTER_MANAGER', 'VILLAGE_MANAGER']) {
      expect(await r.resolve({ userId: U, activeRole: role })).toEqual({ kind: 'NONE', reason: 'ROLE_HAS_NO_REPORT_ACCESS' });
      for (const type of REPORT_TYPES) expect(await codeOfAsync(r.authorize({ userId: U, activeRole: role }, type))).toBe('REPORT_NOT_ALLOWED');
    }
  });

  it('a REGION_MANAGER reports ONLY on the schools of the ACTIVE assignment (organization INTERSECT area), de-duplicated, never merged across assignments', async () => {
    const asked: string[] = [];
    const r = new ReportScopeResolver(sources({ schoolIdsOfRegionAssignment: async (_u, assignmentId) => { asked.push(assignmentId); return ['s1', 's1', 's3']; } }));
    expect(await r.resolve({ userId: U, activeRole: 'REGION_MANAGER', activeEntityId: 'assignment-1' })).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1', 's3'] });
    expect(asked).toEqual(['assignment-1']);
    for (const type of REPORT_TYPES) expect(await r.authorize({ userId: U, activeRole: 'REGION_MANAGER', activeEntityId: 'assignment-1' }, type)).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1', 's3'] });
  });

  it('a REGION_MANAGER without an active entity, or whose assignment resolves to nothing, has NO scope (never everything)', async () => {
    const r = new ReportScopeResolver(sources());
    expect(await r.resolve({ userId: U, activeRole: 'REGION_MANAGER', activeEntityId: null })).toEqual({ kind: 'NONE', reason: 'NO_ACTIVE_ENTITY' });
    expect(await r.resolve({ userId: U, activeRole: 'REGION_MANAGER' })).toEqual({ kind: 'NONE', reason: 'NO_ACTIVE_ENTITY' });
    const revoked = new ReportScopeResolver(sources({ schoolIdsOfRegionAssignment: async () => [] }));
    expect(await revoked.resolve({ userId: U, activeRole: 'REGION_MANAGER', activeEntityId: 'gone' })).toEqual({ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' });
  });

  it('the active ENTITY narrows every entity-bound role: one organization, one school, one school of a teacher; no entity means no scope', async () => {
    const r = new ReportScopeResolver(sources({ organizationIdsOfAdmin: async () => ['org1', 'org2'], schoolIdsOfManager: async () => ['s1', 's2'], groupIdsOfTeacherInSchool: async (_u, schoolId) => [`g-of-${schoolId}`] }));
    expect(await r.resolve({ userId: U, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: 'org2' })).toEqual({ kind: 'ORGANIZATIONS', organizationIds: ['org2'] });
    expect(await r.resolve({ userId: U, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: 'org-not-mine' })).toEqual({ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' });
    expect(await r.resolve({ userId: U, activeRole: 'SCHOOL_MANAGER', activeEntityId: 's2' })).toEqual({ kind: 'SCHOOLS', schoolIds: ['s2'] });
    expect(await r.resolve({ userId: U, activeRole: 'TEACHER', activeEntityId: 's2' })).toEqual({ kind: 'GROUPS', groupIds: ['g-of-s2'] });
    for (const role of ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER', 'REGION_MANAGER']) {
      expect(await r.resolve({ userId: U, activeRole: role, activeEntityId: null })).toEqual({ kind: 'NONE', reason: 'NO_ACTIVE_ENTITY' });
    }
  });

  it('a role with no current assignment gets NO scope (never "everything")', async () => {
    // groupIdsOfTeacherInSchool (the source a Teacher's scope uses) is empty too.
    const none = new ReportScopeResolver(sources({
      organizationIdsOfAdmin: async () => [], schoolIdsOfManager: async () => [], schoolIdsOfCollector: async () => [], groupIdsOfTeacher: async () => [], studentIdsOfParent: async () => [], groupIdsOfTeacherInSchool: async () => [],
    }));
    const entityOf: Record<string, string | undefined> = { ORGANIZATION_MANAGER: 'org1', SCHOOL_MANAGER: 's1', TEACHER: 's1' };
    for (const role of ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'SUBSCRIPTION_COLLECTOR', 'TEACHER', 'PARENT']) {
      const requester = { userId: U, activeRole: role, ...(entityOf[role] ? { activeEntityId: entityOf[role] } : {}) };
      expect(await none.resolve(requester)).toEqual({ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' });
      expect(await codeOfAsync(none.authorize(requester, isReportAvailableTo(role, 'PAYMENT') ? 'PAYMENT' : 'STUDENT'))).toBe('REPORT_NOT_ALLOWED');
    }
  });

  it('uses the ACTIVE role only: a user who is a School Manager and a Teacher gets the scope of the role being used, never the union', async () => {
    const r = new ReportScopeResolver(sources());
    expect((await r.resolve({ userId: U, activeRole: 'TEACHER', activeEntityId: 's1' })).kind).toBe('GROUPS');
    expect((await r.resolve({ userId: U, activeRole: 'SCHOOL_MANAGER', activeEntityId: 's1' })).kind).toBe('SCHOOLS');
  });

  it('authorize needs BOTH the report type for the role AND a non-empty scope', async () => {
    const r = new ReportScopeResolver(sources());
    expect(await r.authorize({ userId: U, activeRole: 'SUBSCRIPTION_COLLECTOR' }, 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1'] });
    expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'SUBSCRIPTION_COLLECTOR' }, 'ATTENDANCE'))).toBe('REPORT_NOT_ALLOWED');
    expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'TEACHER', activeEntityId: 's1' }, 'PAYMENT'))).toBe('REPORT_NOT_ALLOWED');
    expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'PARENT' }, 'GROUP'))).toBe('REPORT_NOT_ALLOWED');
    expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'SCHOOL_MANAGER', activeEntityId: 's1' }, 'GEOGRAPHIC'))).toBe('REPORT_NOT_ALLOWED');
  });
});

describe('the report availability matrix', () => {
  it('lists exactly the approved roles and report types (deny by default for everything else)', () => {
    expect(Object.keys(REPORT_AVAILABILITY).sort()).toEqual(['ORGANIZATION_MANAGER', 'PARENT', 'REGION_MANAGER', 'SCHOOL_MANAGER', 'SUBSCRIPTION_COLLECTOR', 'TEACHER']);
    expect(REPORT_TYPES).toHaveLength(12);
    expect(REPORT_AVAILABILITY.SUBSCRIPTION_COLLECTOR).toEqual(['PAYMENT']);
    expect(REPORT_AVAILABILITY.TEACHER).not.toContain('PAYMENT');
    expect(REPORT_AVAILABILITY.PARENT).not.toContain('PAYMENT');
    expect(isReportAvailableTo('MAIN_ADMIN', 'SCHOOL')).toBe(false);
    expect(isReportAvailableTo('STUDENT', 'STUDENT')).toBe(false);
    expect(isReportAvailableTo('ORGANIZATION_MANAGER', 'GEOGRAPHIC')).toBe(true);
  });
});

describe('requested ids are checked against the scope, never trusted', () => {
  it('authorizeRequestedIds: no request means exactly the scope; a subset is allowed; one foreign id forbids the whole request without revealing existence', () => {
    expect(authorizeRequestedIds(undefined, ['a', 'b'])).toEqual(['a', 'b']);
    expect(authorizeRequestedIds([], ['a', 'b', 'a'])).toEqual(['a', 'b']);
    expect(authorizeRequestedIds(['b'], ['a', 'b'])).toEqual(['b']);
    expect(codeOf(() => authorizeRequestedIds(['a', 'zzz'], ['a', 'b']))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(codeOf(() => authorizeRequestedIds(['anything'], []))).toBe('REPORT_SCOPE_FORBIDDEN');
  });

  it('restrictToScope: same dimension must be a subset; a BROADER dimension is forbidden; a FINER one must still be proven by the report', () => {
    const school = { kind: 'SCHOOLS', schoolIds: ['s1', 's2'] } as const;
    expect(restrictToScope(school).allowedIds).toEqual(['s1', 's2']);
    expect(restrictToScope(school, { schoolIds: ['s2'] }).allowedIds).toEqual(['s2']);
    expect(codeOf(() => restrictToScope(school, { schoolIds: ['s9'] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(codeOf(() => restrictToScope(school, { organizationIds: ['org1'] }))).toBe('REPORT_SCOPE_FORBIDDEN'); // broader than a school
    const finer = restrictToScope(school, { groupIds: ['g9'], studentIds: ['x'] });
    expect(finer.allowedIds).toEqual(['s1', 's2']); // a finer request never widens the scope
    expect(finer.mustBeContained).toEqual({ groupIds: ['g9'], studentIds: ['x'] });

    const teacher = { kind: 'GROUPS', groupIds: ['g1'] } as const;
    expect(codeOf(() => restrictToScope(teacher, { schoolIds: ['s1'] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(codeOf(() => restrictToScope(teacher, { groupIds: ['g2'] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(restrictToScope(teacher, { studentIds: ['st1'] }).mustBeContained).toEqual({ studentIds: ['st1'] });

    const parent = { kind: 'STUDENTS', studentIds: ['c1'] } as const;
    expect(codeOf(() => restrictToScope(parent, { groupIds: ['g1'] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(codeOf(() => restrictToScope(parent, { studentIds: ['c1', 'other'] }))).toBe('REPORT_SCOPE_FORBIDDEN'); // another parent's child
    expect(restrictToScope(parent, { studentIds: ['c1'] }).allowedIds).toEqual(['c1']);

    const org = { kind: 'ORGANIZATIONS', organizationIds: ['org1'] } as const;
    expect(codeOf(() => restrictToScope(org, { organizationIds: ['org2'] }))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(restrictToScope(org, { schoolIds: ['s5'] }).mustBeContained).toEqual({ schoolIds: ['s5'] });
  });

  it('a NONE scope is refused again as a safety net', () => {
    expect(codeOf(() => restrictToScope({ kind: 'NONE', reason: 'ROLE_HAS_NO_REPORT_ACCESS' }))).toBe('REPORT_NOT_ALLOWED');
  });
});

describe('PublicReportScopeSources reads through the owning modules only', () => {
  it('pages through a Parent\'s children and returns the ids; the Collector scope uses active assignments only', async () => {
    const calls: number[] = [];
    const sourcesFromPublic = new PublicReportScopeSources({
      organizations: { listAdministeredOrganizationIds: async () => ['o'] },
      schools: { listManagedSchoolIds: async () => ['s'] },
      collectors: { listActiveSchoolIds: async (u: string) => (u === 'collector' ? ['active-school'] : []) },
      groups: { listCurrentGroupIdsOfTeacherUser: async () => ['g'], findScopeById: async () => undefined } as never,
      regions: { listSchoolIdsInScope: async (_u: string, a: string) => (a === 'live' ? ['s9'] : []) },
      students: {
        listChildrenOfParentUser: async (_u: string, input: { page: { page: number } }) => {
          calls.push(input.page.page);
          return input.page.page === 1 ? { items: [{ id: 'c1' }, { id: 'c2' }], total: 3 } : { items: [{ id: 'c3' }], total: 3 };
        },
      } as never,
    });
    expect(await sourcesFromPublic.studentIdsOfParent('p')).toEqual(['c1', 'c2', 'c3']);
    expect(calls).toEqual([1, 2]);
    expect(await sourcesFromPublic.schoolIdsOfCollector('collector')).toEqual(['active-school']);
    expect(await sourcesFromPublic.schoolIdsOfCollector('ended-link-user')).toEqual([]);
    expect(await sourcesFromPublic.schoolIdsOfRegionAssignment('x', 'live')).toEqual(['s9']);
    expect(await sourcesFromPublic.schoolIdsOfRegionAssignment('x', 'revoked')).toEqual([]);
  });
});

describe('0.73.0: the administrativeUnitId filter only NARROWS the session\'s scope', () => {
  // Units: P1 > D1 > V1, and X1 in another country. Schools of org1: s1 (D1), s2 (V1), s4 (P2); org2: s9 (D1). Region assignment a1 = org1 / P1 (schools s1, s2).
  const UNIT_COUNTRY: Record<string, string> = { P1: 'EG', D1: 'EG', V1: 'EG', P2: 'EG', X1: 'FR' };
  const SUBTREE: Record<string, string[]> = { P1: ['P1', 'D1', 'V1'], D1: ['D1', 'V1'], V1: ['V1'], P2: ['P2'], X1: ['X1'] };
  const SCHOOL_UNIT: Record<string, [string, string]> = { s1: ['org1', 'D1'], s2: ['org1', 'V1'], s4: ['org1', 'P2'], s9: ['org2', 'D1'] };
  const calls: string[] = [];
  const regions: ReportRegionSources = {
    countryOfAdministrativeUnit: async (u) => UNIT_COUNTRY[u],
    countryOfOrganization: async (o) => (o === 'org1' || o === 'org2' ? 'EG' : undefined),
    isUnitInRegionAssignment: async (_u, a, unit) => a === 'a1' && SUBTREE.P1!.includes(unit),
    organizationOfRegionAssignment: async (_u, a) => (a === 'a1' ? 'org1' : undefined),
    schoolIdsOfOrganizationInAdministrativeUnit: async (o, u) => (calls.push(`${o}:${u}`), Object.entries(SCHOOL_UNIT).filter(([, [org, unit]]) => org === o && (SUBTREE[u] ?? []).includes(unit)).map(([id]) => id)),
  };
  const resolver = () =>
    new ReportScopeResolver(sources({ organizationIdsOfAdmin: async () => ['org1', 'org2'], schoolIdsOfRegionAssignment: async (_u, a) => (a === 'a1' ? ['s1', 's2'] : []) }), regions);
  const om = (unit?: string, entity = 'org1') => ({ userId: U, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: entity, ...(unit !== undefined ? { administrativeUnitId: unit } : {}) });

  it('Organization Manager: active organization INTERSECT the unit subtree; never another organization\'s school in the same unit', async () => {
    const r = resolver();
    expect(await r.authorize(om(), 'PAYMENT')).toEqual({ kind: 'ORGANIZATIONS', organizationIds: ['org1'] });
    expect(await r.authorize(om('P1'), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1', 's2'] });
    expect(await r.authorize(om('D1'), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1', 's2'] });
    expect(await r.authorize(om('V1'), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s2'] });
    expect(await r.authorize(om('D1', 'org2'), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s9'] });
    for (const type of REPORT_TYPES) expect((await r.authorize(om('D1'), type)).kind, type).toBe('SCHOOLS'); // every report type gets the same narrowed scope
  });

  it('an unknown unit, a unit of another country, an empty value or a role without a geographic scope: REPORT_SCOPE_FORBIDDEN; nothing is listed', async () => {
    const r = resolver();
    calls.length = 0;
    for (const unit of ['nope', 'X1', '']) expect(await codeOfAsync(r.authorize(om(unit), 'PAYMENT')), unit).toBe('REPORT_SCOPE_FORBIDDEN');
    for (const [requester, type] of [
      [{ userId: U, activeRole: 'SCHOOL_MANAGER', activeEntityId: 's1', administrativeUnitId: 'D1' }, 'ATTENDANCE'],
      [{ userId: U, activeRole: 'SUBSCRIPTION_COLLECTOR', administrativeUnitId: 'D1' }, 'PAYMENT'],
      [{ userId: U, activeRole: 'TEACHER', activeEntityId: 's1', administrativeUnitId: 'D1' }, 'ATTENDANCE'],
      [{ userId: U, activeRole: 'PARENT', administrativeUnitId: 'D1' }, 'ATTENDANCE'],
    ] as const) expect(await codeOfAsync(r.authorize(requester, type)), requester.activeRole).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(calls).toEqual([]);
    // without an active entity the filter changes nothing: still REPORT_NOT_ALLOWED
    expect(await codeOfAsync(r.authorize({ userId: U, activeRole: 'ORGANIZATION_MANAGER', administrativeUnitId: 'D1' }, 'PAYMENT'))).toBe('REPORT_NOT_ALLOWED');
  });

  it('a unit of the organization with no school narrows to an EMPTY school scope (not a denial, never "everything")', async () => {
    expect(await resolver().authorize(om('P2', 'org2'), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: [] });
  });

  it('Region Manager: only inside the ACTIVE assignment; a unit outside it is refused; the result never exceeds the assignment\'s schools', async () => {
    const r = resolver();
    const rm = (unit?: string, entity = 'a1') => ({ userId: U, activeRole: 'REGION_MANAGER', activeEntityId: entity, ...(unit !== undefined ? { administrativeUnitId: unit } : {}) });
    expect(await r.authorize(rm(), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s1', 's2'] });
    expect(await r.authorize(rm('V1'), 'PAYMENT')).toEqual({ kind: 'SCHOOLS', schoolIds: ['s2'] });
    expect(await codeOfAsync(r.authorize(rm('P2'), 'PAYMENT'))).toBe('REPORT_SCOPE_FORBIDDEN');
    expect(await codeOfAsync(r.authorize(rm('V1', 'a2'), 'PAYMENT'))).toBe('REPORT_NOT_ALLOWED'); // not an assignment of the user: no scope at all
  });

  it('the filter without the region sources wired is a configuration error, never an unfiltered answer', async () => {
    const r = new ReportScopeResolver(sources());
    await expect(r.authorize(om('D1'), 'PAYMENT')).rejects.toThrow('REPORT_REGION_SOURCES_NOT_CONFIGURED');
  });
});

