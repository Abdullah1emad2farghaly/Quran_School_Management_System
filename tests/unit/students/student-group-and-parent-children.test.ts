import { describe, expect, it } from 'vitest';
import { InMemoryStudentRepository } from '../../../src/modules/19-students/public';
import { createStudentHandlers } from '../../../src/modules/19-students/presentation/http/student-handlers';
import { createParentHandlers } from '../../../src/modules/17-parents/presentation/http/parent-handlers';

/** 0.78.0: `groupId` / `groupName` on the student read views; `childrenCount` on the school's Parent list; Module 19's grouped count. */
const NOW = new Date('2026-12-01T08:00:00Z');
const student = (id: string, schoolId = 'school-1') => ({ id, schoolId, organizationId: 'org', parentId: 'p1', fullName: `طالب ${id}`, nationalId: '29001010101010', joinDate: '2026-09-01', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW });
const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 20, totalPages: 1 });
const req = { sort: { key: 'createdAt', direction: 'desc' as const }, status: undefined, page: { page: 1, pageSize: 20 } };

describe('student read handlers: groupId / groupName', () => {
  const service = {
    getStudent: async (id: string) => student(id),
    listStudentsOfSchool: async () => page([student('a'), student('b'), student('c')]),
    listChildrenOfParentUser: async () => page([student('a', 'school-1'), student('x', 'school-2')]),
    listChildrenOfParentForManager: async () => page([student('b')]),
  } as never;

  it('the current group of each student (null when none); ONE lookup per school of the page', async () => {
    const calls: Array<[string[], string]> = [];
    const h = createStudentHandlers(() => service, () => ({
      listCurrentGroupsOfStudents: async (ids, schoolId) => {
        calls.push([[...ids], schoolId]);
        return ids.filter((id) => id === 'a' || id === 'x').map((id) => ({ studentId: id, groupId: `g-${id}`, groupName: `حلقة ${id}` }));
      },
    }));
    const list = await h.listStudentsOfSchool('school-1', req);
    expect(list.items.map((st) => [st.id, st.groupId, st.groupName])).toEqual([['a', 'g-a', 'حلقة a'], ['b', null, null], ['c', null, null]]);
    expect(calls).toEqual([[['a', 'b', 'c'], 'school-1']]);
    calls.length = 0;
    const own = await h.listOwnChildren('u', req); // children in two schools: one lookup per school, never across schools
    expect(own.items.map((st) => st.groupName)).toEqual(['حلقة a', 'حلقة x']);
    expect(calls).toEqual([[['a'], 'school-1'], [['x'], 'school-2']]);
    expect((await h.listParentStudents('m', 'p1', req)).items[0]).toMatchObject({ id: 'b', groupId: null, groupName: null });
    expect(await h.getStudent('a', 'SCHOOL_MANAGER')).toMatchObject({ id: 'a', groupId: 'g-a', groupName: 'حلقة a' });
  });

  it('the Teacher view is unchanged and asks nothing; without a lookup the fields are null', async () => {
    let asked = 0;
    const h = createStudentHandlers(() => service, () => ({ listCurrentGroupsOfStudents: async () => (asked++, []) }));
    expect(Object.keys(await h.getStudent('a', 'TEACHER')).sort()).toEqual(['fullName', 'id', 'joinDate', 'schoolId', 'status']);
    expect(asked).toBe(0);
    const bare = createStudentHandlers(() => service);
    expect((await bare.listStudentsOfSchool('school-1', req)).items.map((st) => st.groupName)).toEqual([null, null, null]);
  });
});

describe('parent list handler: childrenCount', () => {
  const parent = (id: string) => ({ id, userId: `u-${id}`, organizationId: 'org', name: `ولي ${id}`, phone: '+201000000000', address: null, schoolIds: ['school-1'], createdAt: NOW, updatedAt: NOW });
  const service = { listParentsOfSchool: async () => page([parent('p1'), parent('p2')]) } as never;

  it('ONE count for the page, of THIS school; a Parent without children is 0; without a counter every count is 0', async () => {
    const calls: Array<[string[], string]> = [];
    const h = createParentHandlers(() => service, () => ({ countChildrenInSchool: async (ids, schoolId) => (calls.push([[...ids], schoolId]), new Map([['p1', 3]])) }));
    const list = await h.listParentsOfSchool({ schoolId: 'school-1', sort: { key: 'createdAt', direction: 'desc' }, page: { page: 1, pageSize: 20 } });
    expect(list.items.map((p) => [p.id, p.childrenCount])).toEqual([['p1', 3], ['p2', 0]]);
    expect(calls).toEqual([[['p1', 'p2'], 'school-1']]);
    const bare = createParentHandlers(() => service);
    expect((await bare.listParentsOfSchool({ schoolId: 'school-1', sort: { key: 'createdAt', direction: 'desc' }, page: { page: 1, pageSize: 20 } })).items.map((p) => p.childrenCount)).toEqual([0, 0]);
  });
});

describe('Module 19 StudentRepository.countByParentsInSchool', () => {
  it('per Parent, the students in THAT school in every status; other schools and other Parents are not counted', async () => {
    const repo = new InMemoryStudentRepository();
    const row = (id: string, parentId: string, schoolId: string, status: string) => ({ id, parentId, schoolId, status, organizationId: 'o', fullName: 'x', nationalId: id, joinDate: '2026-01-01', createdAt: NOW, updatedAt: NOW, version: 1 });
    for (const r of [row('1', 'p1', 'A', 'ACTIVE'), row('2', 'p1', 'A', 'INACTIVE'), row('3', 'p1', 'A', 'ARCHIVED'), row('4', 'p1', 'B', 'ACTIVE'), row('5', 'p2', 'A', 'ACTIVE'), row('6', 'p3', 'A', 'ACTIVE')]) repo.rows.set(r.id, r as never);
    const out = await repo.countByParentsInSchool(['p1', 'p2', 'p4'], 'A');
    expect(Object.fromEntries(out.map((r) => [r.parentId, r.total]))).toEqual({ p1: 3, p2: 1 });
    expect(await repo.countByParentsInSchool([], 'A')).toEqual([]);
  });
});
