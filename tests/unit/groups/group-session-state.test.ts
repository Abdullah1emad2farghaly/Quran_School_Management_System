import { describe, expect, it } from 'vitest';
import { InMemoryClassSessionRepository, type ClassSessionSnapshot } from '../../../src/modules/24-sessions/public';
import { createGroupHandlers } from '../../../src/modules/20-groups/presentation/http/group-handlers';

/** 0.77.0: `sessionState` added by the group read handlers (one lookup per page), and Module 24's two new reads on its in-memory repository. */
const group = (id: string) => ({
  id, schoolId: 'school-1', organizationId: 'org-1', name: `g-${id}`, teacher: null, learningMode: 'GROUP', progression: 'FORWARD', startingSurah: 78, status: 'ACTIVE',
  studentsCount: 0, createdAt: new Date('2026-10-14T10:00:00Z'), updatedAt: new Date('2026-10-14T10:00:00Z'),
});
const page = (ids: string[]) => ({ items: ids.map(group), total: ids.length, page: 1, pageSize: 20, totalPages: 1 });
const service = {
  getGroup: async (id: string) => group(id),
  listGroupsOfSchool: async () => page(['a', 'b', 'c']),
  listGroupsOfTeacher: async () => page(['a', 'c']),
  listOwnGroups: async () => page([]),
} as never;
const req = { sort: { key: 'createdAt', direction: 'desc' as const }, status: undefined, page: { page: 1, pageSize: 20 } };

describe('group read handlers: sessionState', () => {
  it('OPEN for the groups the lookup returns, CLOSED otherwise; ONE lookup per page with the page ids', async () => {
    const calls: string[][] = [];
    const h = createGroupHandlers(() => service, () => ({ listGroupIdsWithOpenSession: async (ids) => (calls.push([...ids]), ids.filter((id) => id === 'b')) }));
    const list = await h.listGroupsOfSchool('school-1', req);
    expect(list.items.map((g) => [g.id, g.sessionState])).toEqual([['a', 'CLOSED'], ['b', 'OPEN'], ['c', 'CLOSED']]);
    expect(calls).toEqual([['a', 'b', 'c']]);
    expect(((await h.getGroup('b', 'SCHOOL_MANAGER')) as { sessionState: string }).sessionState).toBe('OPEN');
    expect((await h.listGroupsOfTeacher('t', { userId: 'u', role: 'SCHOOL_MANAGER' }, req)).items.map((g) => g.sessionState)).toEqual(['CLOSED', 'CLOSED']);
    calls.length = 0;
    expect((await h.listOwnGroups('u', { sort: req.sort, page: req.page })).items).toEqual([]);
    expect(calls).toEqual([]); // an empty page asks nothing
  });

  it('the Parent view is unchanged and no lookup is made for it; without a lookup every group is CLOSED', async () => {
    let asked = 0;
    const h = createGroupHandlers(() => service, () => ({ listGroupIdsWithOpenSession: async () => (asked++, ['a']) }));
    expect(Object.keys(await h.getGroup('a', 'PARENT')).sort()).toEqual(['id', 'name', 'schoolId', 'teacherName']);
    expect(asked).toBe(0);
    const bare = createGroupHandlers(() => service);
    expect((await bare.listGroupsOfSchool('school-1', req)).items.map((g) => g.sessionState)).toEqual(['CLOSED', 'CLOSED', 'CLOSED']);
  });
});

describe('Module 24 reads: groups with an OPEN / IN_PROGRESS session', () => {
  const row = (id: string, schoolId: string, groupId: string, status: ClassSessionSnapshot['status']): ClassSessionSnapshot => ({
    id, schoolId, groupId, teacherId: 't', slotId: `slot-${id}`, occurrenceDate: '2026-12-01', scheduledStart: new Date('2026-12-01T07:00:00Z'), scheduledEnd: new Date('2026-12-01T08:00:00Z'),
    status, createdAt: new Date('2026-12-01T06:45:00Z'), startedAt: null, completedAt: null, cancelledAt: null, cancelledBy: null, cancelSource: null, cancelReason: null, slotRetireReason: null,
  });
  const repo = new InMemoryClassSessionRepository();
  for (const r of [
    row('1', 'school-1', 'g-open', 'OPEN'),
    row('2', 'school-1', 'g-progress', 'IN_PROGRESS'),
    row('3', 'school-1', 'g-done', 'COMPLETED'),
    row('4', 'school-1', 'g-cancelled', 'CANCELLED'),
    row('5', 'school-1', 'g-progress', 'OPEN'), // the same group twice: counted once
    row('6', 'school-2', 'g-other', 'IN_PROGRESS'),
  ]) repo.rows.set(r.id, r);

  it('listGroupIdsWithOpenSession: only OPEN / IN_PROGRESS, only the asked groups, each once; nothing for an empty list', async () => {
    expect((await repo.listGroupIdsWithOpenSession(['g-open', 'g-progress', 'g-done', 'g-cancelled', 'g-none'])).sort()).toEqual(['g-open', 'g-progress']);
    expect(await repo.listGroupIdsWithOpenSession([])).toEqual([]);
  });

  it('countGroupsWithSessionInProgressOfSchool (0.77.2): distinct groups of THIS school with an IN_PROGRESS session only', async () => {
    // from the rows above: g-progress has IN_PROGRESS (and an OPEN) -> counted once; g-open OPEN only, g-done COMPLETED, g-cancelled CANCELLED -> not counted
    expect(await repo.countGroupsWithSessionInProgressOfSchool('school-1')).toBe(1);
    expect(await repo.countGroupsWithSessionInProgressOfSchool('school-2')).toBe(1);
    expect(await repo.countGroupsWithSessionInProgressOfSchool('school-3')).toBe(0);
  });
});

describe('dashboard counter groupsWithOpenSession: IN_PROGRESS only (0.77.2), the seven cases', () => {
  const row = (id: string, groupId: string, status: ClassSessionSnapshot['status']): ClassSessionSnapshot => ({
    id, schoolId: 'S', groupId, teacherId: 't', slotId: `slot-${id}`, occurrenceDate: '2026-12-01', scheduledStart: new Date('2026-12-01T07:00:00Z'), scheduledEnd: new Date('2026-12-01T08:00:00Z'),
    status, createdAt: new Date('2026-12-01T06:45:00Z'), startedAt: null, completedAt: null, cancelledAt: null, cancelledBy: null, cancelSource: null, cancelReason: null, slotRetireReason: null,
  });
  const countOf = async (rows: ClassSessionSnapshot[]) => {
    const repo = new InMemoryClassSessionRepository();
    for (const r of rows) repo.rows.set(r.id, r);
    return repo.countGroupsWithSessionInProgressOfSchool('S');
  };

  it('1. a group with an IN_PROGRESS session is counted', async () => expect(await countOf([row('1', 'g1', 'IN_PROGRESS')])).toBe(1));
  it('2. a group with only an OPEN session is NOT counted', async () => expect(await countOf([row('1', 'g1', 'OPEN')])).toBe(0));
  it('3. a group with only a COMPLETED session is NOT counted', async () => expect(await countOf([row('1', 'g1', 'COMPLETED')])).toBe(0));
  it('4. a group with only a CANCELLED session is NOT counted', async () => expect(await countOf([row('1', 'g1', 'CANCELLED')])).toBe(0));
  it('5. a group with two IN_PROGRESS sessions is counted once', async () => expect(await countOf([row('1', 'g1', 'IN_PROGRESS'), row('2', 'g1', 'IN_PROGRESS')])).toBe(1));
  it('6. a group with an OPEN and an IN_PROGRESS session is counted once', async () => expect(await countOf([row('1', 'g1', 'OPEN'), row('2', 'g1', 'IN_PROGRESS')])).toBe(1));
  it('7. a group without any running session is NOT counted (and the others still are)', async () => {
    expect(await countOf([])).toBe(0);
    expect(await countOf([row('1', 'g1', 'IN_PROGRESS'), row('2', 'g2', 'COMPLETED'), row('3', 'g3', 'OPEN'), row('4', 'g4', 'IN_PROGRESS')])).toBe(2);
  });
});
