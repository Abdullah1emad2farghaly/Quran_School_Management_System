import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import type { ReportScope } from '../../../src/modules/37-reports-core/public';
import { ReportSelectorService, type ReportSelectorSources } from '../../../src/modules/38-report-modules/public';

const ORG_A = 'org-a';
const ORG_B = 'org-b';
const page = { page: 1, pageSize: 20 };
const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

/** Fake sources that record every call, so the tests can prove WHAT is asked for (school + active organization) and that nothing is read before authorization. */
function fixture(scope: ReportScope = { kind: 'ORGANIZATIONS', organizationIds: [ORG_A] }) {
  const calls: Array<[string, unknown]> = [];
  const schools: Record<string, string> = { 'school-a': ORG_A, 'school-a2': ORG_A, 'school-b': ORG_B };
  const groups: Record<string, string> = { 'group-a': 'school-a', 'group-a2': 'school-a2', 'group-b': 'school-b' };
  const sources: ReportSelectorSources = {
    schoolOf: async (id) => (calls.push(['schoolOf', id]), schools[id] ? { id, organizationId: schools[id]! } : undefined),
    groupOf: async (id) => (calls.push(['groupOf', id]), groups[id] ? { id, schoolId: groups[id]! } : undefined),
    groupsOfSchool: async (schoolId, query) => (
      calls.push(['groupsOfSchool', { schoolId, ...query }]),
      { items: [{ id: 'group-a', schoolId, organizationId: query.organizationId, name: 'حلقة', status: 'ACTIVE', teacher: { id: 't-1', name: 'معلم' }, studentsCount: 2 }], page: 1, pageSize: 20, total: 1, totalPages: 1 }
    ),
    currentStudentIdsOfGroup: async (id) => (calls.push(['currentStudentIdsOfGroup', id]), ['s-1']),
    studentsOfSchool: async (schoolId, query) => (
      calls.push(['studentsOfSchool', { schoolId, ...query }]),
      { items: [{ id: 's-1', schoolId, organizationId: query.organizationId, fullName: 'عمر أحمد محمد', status: 'ACTIVE', joinDate: '2026-09-01' }, { id: 's-2', schoolId, organizationId: query.organizationId, fullName: 'علي أحمد محمد', status: 'ARCHIVED', joinDate: '2026-09-02' }], page: 1, pageSize: 20, total: 2, totalPages: 1 }
    ),
    currentGroupsOfStudents: async (ids, schoolId) => (calls.push(['currentGroupsOfStudents', { ids, schoolId }]), new Map([['s-1', { groupId: 'group-a', groupName: 'حلقة' }]])),
  };
  const resolved: unknown[] = [];
  const service = new ReportSelectorService({ scopes: { resolve: async (requester) => (resolved.push(requester), scope) }, sources });
  return { service, calls, resolved };
}

const om = (activeEntityId: string | null | undefined) => ({ userId: 'u-1', activeRole: 'ORGANIZATION_MANAGER', ...(activeEntityId !== undefined ? { activeEntityId } : {}) });
const groupsInput = { sort: 'name' as const, direction: 'asc' as const, page };
const studentsInput = { sort: 'fullName' as const, direction: 'asc' as const, page };

describe('ReportSelectorService: deny by default before anything is read', () => {
  it('refuses every role but ORGANIZATION_MANAGER (REPORT_NOT_ALLOWED) without reading a school', async () => {
    for (const role of ['SCHOOL_MANAGER', 'REGION_MANAGER', 'TEACHER', 'PARENT', 'SUBSCRIPTION_COLLECTOR', 'MAIN_ADMIN', 'STUDENT', '']) {
      const { service, calls } = fixture();
      expect(await codeOf(service.listSchoolGroups({ userId: 'u-1', activeRole: role, activeEntityId: ORG_A }, 'school-a', groupsInput)), role).toBe('REPORT_NOT_ALLOWED');
      expect(await codeOf(service.listSchoolStudents({ userId: 'u-1', activeRole: role, activeEntityId: ORG_A }, 'school-a', studentsInput)), role).toBe('REPORT_NOT_ALLOWED');
      expect(calls).toEqual([]);
    }
  });

  it('a missing active entity (null), an ABSENT one (undefined) or an empty one never falls back to the account\'s organizations', async () => {
    for (const entity of [null, undefined, '']) {
      const { service, calls, resolved } = fixture();
      expect(await codeOf(service.listSchoolGroups(om(entity), 'school-a', groupsInput))).toBe('REPORT_NOT_ALLOWED');
      expect(await codeOf(service.listSchoolStudents(om(entity), 'school-a', studentsInput))).toBe('REPORT_NOT_ALLOWED');
      expect(calls).toEqual([]);
      expect(resolved).toEqual([]);
    }
  });

  it('an entity that Module 37 does not grant (no longer administered, or no scope) is refused', async () => {
    for (const scope of [{ kind: 'NONE', reason: 'NO_CURRENT_ASSIGNMENT' }, { kind: 'ORGANIZATIONS', organizationIds: [ORG_B] }, { kind: 'SCHOOLS', schoolIds: ['school-a'] }] as ReportScope[]) {
      const { service, calls } = fixture(scope);
      expect(await codeOf(service.listSchoolGroups(om(ORG_A), 'school-a', groupsInput))).toBe('REPORT_NOT_ALLOWED');
      expect(calls).toEqual([]);
    }
  });

  it('the scope is computed for the session\'s entity only', async () => {
    const { service, resolved } = fixture();
    await service.listSchoolGroups(om(ORG_A), 'school-a', groupsInput);
    expect(resolved).toEqual([{ userId: 'u-1', activeRole: 'ORGANIZATION_MANAGER', activeEntityId: ORG_A }]);
  });

  it('a school of another organization and an unknown school get the same REPORT_SCOPE_FORBIDDEN, and no list is read', async () => {
    for (const schoolId of ['school-b', 'unknown']) {
      const { service, calls } = fixture();
      expect(await codeOf(service.listSchoolGroups(om(ORG_A), schoolId, groupsInput))).toBe('REPORT_SCOPE_FORBIDDEN');
      expect(await codeOf(service.listSchoolStudents(om(ORG_A), schoolId, studentsInput))).toBe('REPORT_SCOPE_FORBIDDEN');
      expect(calls.map(([name]) => name)).toEqual(['schoolOf', 'schoolOf']);
    }
  });
});

describe('ReportSelectorService: every list is asked for the school AND the active organization', () => {
  it('groups: the organization, filters, search, sort and page go to the query; the item is reshaped (teacher id and name, current count)', async () => {
    const { service, calls } = fixture();
    const result = await service.listSchoolGroups(om(ORG_A), 'school-a', { sort: 'createdAt', direction: 'desc', status: ['ARCHIVED'], search: 'حلقة', page: { page: 2, pageSize: 5 } });
    expect(calls[1]).toEqual(['groupsOfSchool', { schoolId: 'school-a', organizationId: ORG_A, status: ['ARCHIVED'], search: 'حلقة', sort: 'createdAt', direction: 'desc', page: { page: 2, pageSize: 5 } }]);
    expect(result.items).toEqual([{ id: 'group-a', schoolId: 'school-a', name: 'حلقة', status: 'ACTIVE', teacherId: 't-1', teacherName: 'معلم', studentsCount: 2 }]);
    expect(result).toMatchObject({ total: 1, totalPages: 1 });
  });

  it('students: every status by default, the organization in the query, the current group read for the SAME school only', async () => {
    const { service, calls } = fixture();
    const result = await service.listSchoolStudents(om(ORG_A), 'school-a', studentsInput);
    expect(calls[1]).toEqual(['studentsOfSchool', { schoolId: 'school-a', organizationId: ORG_A, sort: 'fullName', direction: 'asc', page }]);
    expect(calls[2]).toEqual(['currentGroupsOfStudents', { ids: ['s-1', 's-2'], schoolId: 'school-a' }]);
    expect(result.items).toEqual([
      { id: 's-1', schoolId: 'school-a', fullName: 'عمر أحمد محمد', status: 'ACTIVE', joinDate: '2026-09-01', currentGroupId: 'group-a', currentGroupName: 'حلقة' },
      { id: 's-2', schoolId: 'school-a', fullName: 'علي أحمد محمد', status: 'ARCHIVED', joinDate: '2026-09-02', currentGroupId: null, currentGroupName: null },
    ]);
  });

  it('students with filter[groupId]: the group must be of the requested school; then only its current students are asked for', async () => {
    const { service, calls } = fixture();
    await service.listSchoolStudents(om(ORG_A), 'school-a', { ...studentsInput, groupId: 'group-a' });
    expect(calls.map(([name]) => name)).toEqual(['schoolOf', 'groupOf', 'currentStudentIdsOfGroup', 'studentsOfSchool', 'currentGroupsOfStudents']);
    expect(calls[3]![1]).toMatchObject({ organizationId: ORG_A, ids: ['s-1'] });
    for (const groupId of ['group-a2', 'group-b', 'unknown']) {
      const f = fixture();
      expect(await codeOf(f.service.listSchoolStudents(om(ORG_A), 'school-a', { ...studentsInput, groupId })), groupId).toBe('REPORT_SCOPE_FORBIDDEN');
      expect(f.calls.map(([name]) => name)).toEqual(['schoolOf', 'groupOf']);
    }
  });
});
