import { describe, expect, it } from 'vitest';
import { createTeacherHandlers } from '../../../src/modules/18-teachers/presentation/http/teacher-handlers';

/** 0.78.1: `schoolIds` narrowed to the SCHOOL_MANAGER's ACTIVE school in `getTeacher` / `listTeachersOfSchool`; other roles and calls without a viewer unchanged. */
const NOW = new Date('2026-12-02T10:00:00Z');
const teacher = { id: 't1', userId: 'u1', organizationId: 'org', name: 'خالد أحمد حسن', phone: '+201001234568', schoolIds: ['A', 'B', 'C'], createdAt: NOW, updatedAt: NOW };
const service = {
  getTeacher: async () => teacher,
  listTeachersOfSchool: async () => ({ items: [{ ...teacher, groupsCount: 2 }], total: 1, page: 1, pageSize: 20, totalPages: 1 }),
} as never;
const h = createTeacherHandlers(() => service);
const list = (viewer?: { role: string | undefined; activeEntityId?: string | null }) =>
  h.listTeachersOfSchool({ schoolId: 'A', sort: { key: 'createdAt', direction: 'desc' }, page: { page: 1, pageSize: 20 }, ...(viewer ? { viewer } : {}) });

describe('schoolIds for the reading session', () => {
  it('SCHOOL_MANAGER: only the ACTIVE school', async () => {
    expect((await h.getTeacher('t1', { role: 'SCHOOL_MANAGER', activeEntityId: 'B' })).schoolIds).toEqual(['B']);
    expect((await list({ role: 'SCHOOL_MANAGER', activeEntityId: 'A' })).items[0]).toMatchObject({ schoolIds: ['A'], groupsCount: 2 });
  });

  it('SCHOOL_MANAGER without an active school (or another one): nothing revealed', async () => {
    expect((await h.getTeacher('t1', { role: 'SCHOOL_MANAGER', activeEntityId: null })).schoolIds).toEqual([]);
    expect((await h.getTeacher('t1', { role: 'SCHOOL_MANAGER', activeEntityId: 'Z' })).schoolIds).toEqual([]);
  });

  it('the school list always narrows to the school of the path (proven by the guard), even without entity wiring', async () => {
    expect((await list({ role: 'SCHOOL_MANAGER' })).items[0]!.schoolIds).toEqual(['A']);
    expect((await list({ role: 'SCHOOL_MANAGER', activeEntityId: 'A' })).items[0]!.schoolIds).toEqual(['A']);
  });

  it('GET /teachers/{id} without any entity wiring (never in production) keeps the previous behaviour', async () => {
    expect((await h.getTeacher('t1', { role: 'SCHOOL_MANAGER' })).schoolIds).toEqual(['A', 'B', 'C']);
  });

  it('other roles and calls without a viewer: all the Teacher\'s schools (unchanged)', async () => {
    expect((await h.getTeacher('t1', { role: 'REGION_MANAGER', activeEntityId: 'assignment-1' })).schoolIds).toEqual(['A', 'B', 'C']);
    expect((await h.getTeacher('t1')).schoolIds).toEqual(['A', 'B', 'C']);
    expect((await list()).items[0]!.schoolIds).toEqual(['A', 'B', 'C']);
  });
});
