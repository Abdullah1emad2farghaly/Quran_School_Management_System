import { describe, expect, it } from 'vitest';
import { createGroupHandlers } from '../../../src/modules/20-groups/presentation/http/group-handlers';
import { S1, S2, TEACHER, createMemorizationFakes, range } from '../../helpers/memorization-fakes';

/** 0.94.0 (owner decision of 2026-12-21): `currentSurah` on the group read endpoints: the surah where the newest ACTIVE memorization assignment of a GROUP-mode group ends. */
const group = (id: string, learningMode = 'GROUP') => ({
  id, schoolId: 'school-1', organizationId: 'org-1', name: `g-${id}`, teacher: null, learningMode, progression: 'FORWARD', startingSurah: 78, status: 'ACTIVE',
  studentsCount: 0, createdAt: new Date('2026-10-14T10:00:00Z'), updatedAt: new Date('2026-10-14T10:00:00Z'),
});
const page = (items: ReturnType<typeof group>[]) => ({ items, total: items.length, page: 1, pageSize: 20, totalPages: 1 });
const service = {
  getGroup: async (id: string) => group(id),
  listGroupsOfSchool: async () => page([group('a'), group('b'), group('c', 'INDIVIDUAL')]),
  listOwnGroups: async () => page([]),
} as never;
const req = { sort: { key: 'createdAt', direction: 'desc' as const }, status: undefined, page: { page: 1, pageSize: 20 } };

describe('group read handlers: currentSurah', () => {
  it('ONE lookup for the GROUP-mode groups of the page; null for an INDIVIDUAL group, a group without an assignment, or without a lookup; not in the Parent view', async () => {
    const calls: string[][] = [];
    const h = createGroupHandlers(() => service, undefined, () => ({ currentSurahOfGroups: async (ids) => (calls.push([...ids]), new Map([['a', { number: 67, name: 'الملك' }]])) }));
    const list = await h.listGroupsOfSchool('school-1', req);
    expect(list.items.map((g) => [g.id, g.currentSurah])).toEqual([['a', { number: 67, name: 'الملك' }], ['b', null], ['c', null]]);
    expect(calls).toEqual([['a', 'b']]);
    expect(((await h.getGroup('a', 'SCHOOL_MANAGER')) as { currentSurah: unknown }).currentSurah).toEqual({ number: 67, name: 'الملك' });
    expect(Object.keys(await h.getGroup('a', 'PARENT'))).not.toContain('currentSurah');
    calls.length = 0;
    expect((await h.listOwnGroups('u', { sort: req.sort, page: req.page })).items).toEqual([]);
    expect(calls).toEqual([]);
    expect((await createGroupHandlers(() => service).listGroupsOfSchool('school-1', req)).items.map((g) => g.currentSurah)).toEqual([null, null, null]);
  });
});

describe('MemorizationService.currentSurahOfGroups', () => {
  it('the surah of the last ayah of the newest ACTIVE shared assignment; a cancelled one does not count', async () => {
    const f = createMemorizationFakes();
    expect(await f.service.currentSurahOfGroups(['group-1'])).toEqual(new Map());
    await f.service.defineAssignment(S1, TEACHER.userId, { range: range(3, 1, 2) });
    expect(await f.service.currentSurahOfGroups(['group-1', 'group-x'])).toEqual(new Map([['group-1', 3]]));
    f.endFirstSession();
    f.startSecond();
    f.clock.set(new Date(f.clock.now().getTime() + 1000));
    const next = await f.service.defineAssignment(S2, TEACHER.userId, { range: range(1, 1, 2) });
    expect(await f.service.currentSurahOfGroups(['group-1'])).toEqual(new Map([['group-1', 1]]));
    await f.service.cancelAssignment(next.id, TEACHER.userId);
    expect(await f.service.currentSurahOfGroups(['group-1'])).toEqual(new Map([['group-1', 3]]));
  });
});
