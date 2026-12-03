import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ClassSessionSnapshot } from '../../src/modules/24-sessions/public';
import { GROUPS, createGroupsApi } from '../helpers/groups-api-harness';

/**
 * 0.77.0: `sessionState` on the group READ endpoints (`GET /groups/{id}`, `/schools/{schoolId}`, `/teacher/{id}`, `/mine`): OPEN while the group has a class session whose status
 * is OPEN or IN_PROGRESS, CLOSED otherwise. Real routers, login and Authorization Engine; sessions are rows of Module 24's in-memory repository.
 */
const session = (id: string, schoolId: string, groupId: string, teacherId: string, status: ClassSessionSnapshot['status']): ClassSessionSnapshot => {
  const start = new Date('2026-10-14T12:00:00Z');
  const done = status === 'COMPLETED';
  const cancelled = status === 'CANCELLED';
  return {
    id, schoolId, groupId, teacherId, slotId: `slot-${id}`, occurrenceDate: '2026-10-14', scheduledStart: start, scheduledEnd: new Date('2026-10-14T13:00:00Z'), status,
    createdAt: new Date('2026-10-14T11:45:00Z'), startedAt: status === 'IN_PROGRESS' || done ? start : null, completedAt: done ? new Date('2026-10-14T13:00:00Z') : null,
    cancelledAt: cancelled ? start : null, cancelledBy: cancelled ? 'u' : null, cancelSource: cancelled ? 'TEACHER' : null, cancelReason: cancelled ? 'x' : null, slotRetireReason: null,
  };
};

async function setup() {
  const api = await createGroupsApi();
  const { t } = api;
  const school = await t.newSchool('مدرسة أ');
  const manager = await t.newSchoolManager(school.id);
  const teacher = await t.newTeacher(school.id, manager.id);
  const auth = await api.login(manager);
  const create = async (name: string) =>
    (await request(api.app).post(GROUPS).set(auth).send({ schoolId: school.id, name, learningMode: 'GROUP', progression: 'FORWARD', startingSurah: 78, teacherId: teacher.id })).body.data.id as string;
  const [open, inProgress, completed, cancelled, none] = [await create('مفتوحة'), await create('جارية'), await create('منتهية'), await create('ملغاة'), await create('بلا حصة')];
  const seed = (id: string, groupId: string, status: ClassSessionSnapshot['status']) => api.classSessionRepo.rows.set(id, session(id, school.id, groupId, teacher.id, status));
  seed('s-open', open, 'OPEN');
  seed('s-progress', inProgress, 'IN_PROGRESS');
  seed('s-completed', completed, 'COMPLETED');
  seed('s-cancelled', cancelled, 'CANCELLED');
  return { ...api, school, manager, teacher, auth, open, inProgress, completed, cancelled, none };
}

describe('sessionState on the group read endpoints (0.77.0)', () => {
  it('GET /groups/schools/{schoolId}: OPEN for an OPEN or IN_PROGRESS session, CLOSED for COMPLETED, CANCELLED or no session', async () => {
    const s = await setup();
    const res = await request(s.app).get(`${GROUPS}/schools/${s.school.id}`).set(s.auth);
    expect(res.status).toBe(200);
    const state = Object.fromEntries(res.body.data.map((g: { id: string; sessionState: string }) => [g.id, g.sessionState]));
    expect(state).toEqual({ [s.open]: 'OPEN', [s.inProgress]: 'OPEN', [s.completed]: 'CLOSED', [s.cancelled]: 'CLOSED', [s.none]: 'CLOSED' });
  });

  it('GET /groups/{id} and /groups/teacher/{id} carry it too; it follows the session status', async () => {
    const s = await setup();
    expect((await request(s.app).get(`${GROUPS}/${s.inProgress}`).set(s.auth)).body.data.sessionState).toBe('OPEN');
    expect((await request(s.app).get(`${GROUPS}/${s.none}`).set(s.auth)).body.data.sessionState).toBe('CLOSED');
    const byTeacher = await request(s.app).get(`${GROUPS}/teacher/${s.teacher.id}`).set(s.auth);
    expect(byTeacher.body.data.filter((g: { sessionState: string }) => g.sessionState === 'OPEN')).toHaveLength(2);
    // the session completes -> the group becomes CLOSED
    s.classSessionRepo.rows.set('s-progress', session('s-progress', s.school.id, s.inProgress, s.teacher.id, 'COMPLETED'));
    expect((await request(s.app).get(`${GROUPS}/${s.inProgress}`).set(s.auth)).body.data.sessionState).toBe('CLOSED');
  });

  it('GET /groups/mine (Teacher) carries it; the Parent\'s minimal view does not', async () => {
    const s = await setup();
    const tAuth = await s.loginInitial((await s.t.h.identity.findById(s.teacher.userId))!.phone);
    const mine = await request(s.app).get(`${GROUPS}/mine`).set(tAuth);
    expect(mine.status).toBe(200);
    expect(mine.body.data.filter((g: { sessionState: string }) => g.sessionState === 'OPEN').map((g: { id: string }) => g.id).sort()).toEqual([s.open, s.inProgress].sort());
    const parent = await s.t.newParent(s.school.id, s.manager.id);
    const student = await s.t.registerStudent(s.school.id, parent.id, s.manager.id);
    await request(s.app).post(`${GROUPS}/${s.open}/students`).set(s.auth).send({ studentId: student.id });
    const pAuth = await s.loginInitial((await s.t.h.identity.findById(parent.userId))!.phone);
    expect(Object.keys((await request(s.app).get(`${GROUPS}/${s.open}`).set(pAuth)).body.data).sort()).toEqual(['id', 'name', 'schoolId', 'teacherName']);
  });

  it('create / update responses are unchanged (no sessionState)', async () => {
    const s = await setup();
    const res = await request(s.app).patch(`${GROUPS}/${s.open}`).set(s.auth).send({ name: 'اسم جديد' });
    expect(res.status).toBe(200);
    expect(res.body.data.sessionState).toBeUndefined();
  });
});
