import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { TEACHERS, createReportSelectorsApi } from '../helpers/report-selectors-api-harness';

/**
 * 0.78.1: for a SCHOOL_MANAGER, `schoolIds` of `GET /teachers/{id}` and `GET /teachers/schools/{schoolId}` holds only the school the manager acts in (the session's ACTIVE
 * school); the Teacher's other schools are not revealed. The Teacher's own profile (`GET /teachers/me`) and the registration response are unchanged.
 * Runs on the harness whose sessions carry the ACTIVE ENTITY as in production (`createEntitySessions`): each School Manager's login selects their only school.
 */
async function setup() {
  const api = await createReportSelectorsApi();
  const schoolA = await api.t.newSchool('مدرسة النور');
  const schoolB = await api.t.newSchool('مدرسة الهدى');
  const managerA = await api.t.newSchoolManager(schoolA.id);
  const managerB = await api.t.newSchoolManager(schoolB.id);
  const authA = await api.login(managerA);
  const authB = await api.login(managerB);
  const teacherBody = (schoolId: string) => ({ schoolId, name: 'خالد أحمد حسن', phone: '01001234568' });
  const first = await request(api.app).post(TEACHERS).set(authA).send(teacherBody(schoolA.id));
  const second = await request(api.app).post(TEACHERS).set(authB).send(teacherBody(schoolB.id)); // the same person, now linked to both schools
  return { ...api, schoolA, schoolB, authA, authB, teacherId: first.body.data.teacher.id as string, second };
}

describe('schoolIds narrowed to the School Manager\'s ACTIVE school (0.78.1)', () => {
  it('the Teacher is linked to both schools; each School Manager sees only their own school in GET /teachers/{id}', async () => {
    const s = await setup();
    expect([...s.second.body.data.teacher.schoolIds].sort()).toEqual([s.schoolA.id, s.schoolB.id].sort()); // registration response unchanged
    const asA = await request(s.app).get(`${TEACHERS}/${s.teacherId}`).set(s.authA);
    expect(asA.status).toBe(200);
    expect(asA.body.data.schoolIds).toEqual([s.schoolA.id]);
    const asB = await request(s.app).get(`${TEACHERS}/${s.teacherId}`).set(s.authB);
    expect(asB.body.data.schoolIds).toEqual([s.schoolB.id]);
  });

  it('GET /teachers/schools/{schoolId}: every Teacher of the list shows only that school', async () => {
    const s = await setup();
    const list = await request(s.app).get(`${TEACHERS}/schools/${s.schoolA.id}`).set(s.authA);
    expect(list.status).toBe(200);
    const row = list.body.data.find((t: { id: string }) => t.id === s.teacherId);
    expect(row.schoolIds).toEqual([s.schoolA.id]);
    expect(JSON.stringify(list.body)).not.toContain(s.schoolB.id);
  });
});
