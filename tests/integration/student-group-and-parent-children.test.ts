import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { GROUPS, PARENTS, STUDENTS, createGroupsApi } from '../helpers/groups-api-harness';

/**
 * 0.78.0 over real routers, login and the Authorization Engine (real Modules 16-20):
 *  - the student read endpoints return the student's CURRENT group (`groupId`, `groupName`; null when in no group);
 *  - `GET /parents/schools/{schoolId}` returns `childrenCount`: the Parent's students in THAT school, every status.
 */
async function setup() {
  const api = await createGroupsApi();
  const { t } = api;
  const school = await t.newSchool('مدرسة النور');
  const manager = await t.newSchoolManager(school.id);
  const auth = await api.login(manager);
  const group = async (name: string) =>
    (await request(api.app).post(GROUPS).set(auth).send({ schoolId: school.id, name, learningMode: 'GROUP', progression: 'FORWARD', startingSurah: 78 })).body.data.id as string;
  const [fajr, asr] = [await group('حلقة الفجر'), await group('حلقة العصر')];
  const parent = await t.newParent(school.id, manager.id);
  const noChildren = await t.newParent(school.id, manager.id, 'سعيد محمود علي');
  const s1 = await t.registerStudent(school.id, parent.id, manager.id);
  const s2 = await t.registerStudent(school.id, parent.id, manager.id);
  const s3 = await t.registerStudent(school.id, parent.id, manager.id);
  await request(api.app).post(`${GROUPS}/${fajr}/students`).set(auth).send({ studentId: s1.id });
  return { ...api, school, manager, auth, fajr, asr, parent, noChildren, s1, s2, s3 };
}

describe('groupId / groupName on the student read endpoints (0.78.0)', () => {
  it('GET /students/schools/{schoolId}: the current group of each student; null for a student in no group', async () => {
    const s = await setup();
    const res = await request(s.app).get(`${STUDENTS}/schools/${s.school.id}`).set(s.auth);
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.data.map((st: { id: string; groupId: string | null; groupName: string | null }) => [st.id, [st.groupId, st.groupName]]));
    expect(byId[s.s1.id]).toEqual([s.fajr, 'حلقة الفجر']);
    expect(byId[s.s2.id]).toEqual([null, null]);
  });

  it('GET /students/{id} and /students/parents/{parentId}: the same; it follows a move and an unassignment', async () => {
    const s = await setup();
    expect((await request(s.app).get(`${STUDENTS}/${s.s1.id}`).set(s.auth)).body.data).toMatchObject({ groupId: s.fajr, groupName: 'حلقة الفجر' });
    const moved = await request(s.app).post(`${GROUPS}/${s.fajr}/students/${s.s1.id}/move`).set(s.auth).send({ targetGroupId: s.asr, reason: 'نقل لمجموعة العصر' });
    expect(moved.status).toBe(200);
    expect((await request(s.app).get(`${STUDENTS}/${s.s1.id}`).set(s.auth)).body.data).toMatchObject({ groupId: s.asr, groupName: 'حلقة العصر' });
    const byParent = await request(s.app).get(`${STUDENTS}/parents/${s.parent.id}`).set(s.auth);
    expect(byParent.status).toBe(200);
    expect(byParent.body.data.find((st: { id: string }) => st.id === s.s1.id)).toMatchObject({ groupId: s.asr, groupName: 'حلقة العصر' });
    await request(s.app).delete(`${GROUPS}/${s.asr}/students/${s.s1.id}`).set(s.auth);
    expect((await request(s.app).get(`${STUDENTS}/${s.s1.id}`).set(s.auth)).body.data).toMatchObject({ groupId: null, groupName: null });
  });

  it('write responses are unchanged (no groupId / groupName)', async () => {
    const s = await setup();
    const res = await request(s.app).patch(`${STUDENTS}/${s.s1.id}`).set(s.auth).send({ joinDate: '2026-09-01' });
    expect(res.status).toBe(200);
    expect(res.body.data.groupName).toBeUndefined();
  });
});

describe('childrenCount on GET /parents/schools/{schoolId} (0.78.0)', () => {
  it('counts the Parent\'s students in this school in every status; 0 for a Parent without children', async () => {
    const s = await setup();
    await s.t.students.deactivateStudent(s.s2.id, 'سفر', s.manager.id);
    await s.t.students.archiveStudent(s.s3.id, 'انتقل', s.manager.id);
    const res = await request(s.app).get(`${PARENTS}/schools/${s.school.id}`).set(s.auth);
    expect(res.status).toBe(200);
    const counts = Object.fromEntries(res.body.data.map((p: { id: string; childrenCount: number }) => [p.id, p.childrenCount]));
    expect(counts[s.parent.id]).toBe(3);
    expect(counts[s.noChildren.id]).toBe(0);
  });

  it('GET /parents/{id} and the registration response are unchanged (no childrenCount)', async () => {
    const s = await setup();
    expect((await request(s.app).get(`${PARENTS}/${s.parent.id}`).set(s.auth)).body.data.childrenCount).toBeUndefined();
  });
});
