import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { RECITATION, createRecitationApi } from '../../helpers/recitation-api-harness';
import { ApiConformance } from '../support/conformance';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const THRESHOLD = new Date('2026-11-02T15:45:00Z'); // the 18:00 Cairo (UTC+2) slot runs 16:00Z-17:00Z
const IN_WINDOW = new Date('2026-11-02T16:10:00Z');
const AFTER_END = new Date('2026-11-02T17:30:00Z');
const GPS = { latitude: 30.0444 + 0.0004, longitude: 31.2357, accuracyMeters: 10 };
const M_RANGE = { start: { surah: 2, ayah: 1 }, unit: 'AYAHS', amount: 3, direction: 'FORWARD' }; // Module 27 form; the mini Quran: surah 2 has 6 ayahs
const R_RANGE = { unit: 'AYAHS', surah: 2, start: 1, amount: 3, direction: 'FORWARD' }; // Module 28 form A
const FROM_TO = { fromSurah: 2, toSurah: 3 }; // Module 28 form B

describe('Module 42 endpoints conform to their OpenAPI documentation (real responses, 0.85.0)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('one endpoint for memorization AND revision: read, assignments and records, with their error responses', async () => {
    const { app, t, login, loginInitial } = await createRecitationApi();
    const school = await t.newSchool('مدرسة أ');
    const school2 = await t.newSchool('مدرسة ب');
    const manager = await t.newSchoolManager(school.id);
    const manager2 = await t.newSchoolManager(school2.id);
    const mAuth = await login(manager);
    const m2Auth = await login(manager2);
    const teacher = await t.newTeacher(school.id, manager.id);
    const teacher2 = await t.newTeacher(school.id, manager.id);
    const parent = await t.newParent(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const s1 = await t.registerStudent(school.id, parent.id, manager.id);
    const outsider = await t.registerStudent(school.id, parent.id, manager.id);
    await t.groups.assignStudent(group.id, s1.id, manager.id);
    await t.schedules.addSlot(group.id, { dayOfWeek: 'MONDAY', startTime: '18:00', endTime: '19:00' }, manager.id);
    const phoneOf = async (userId: string) => (await t.h.identity.findById(userId))!.phone;
    const tAuth = await loginInitial(await phoneOf(teacher.userId));
    const t2Auth = await loginInitial(await phoneOf(teacher2.userId));
    const pAuth = await loginInitial(await phoneOf(parent.userId));
    t.sessionClock.set(THRESHOLD);
    await t.classSessions.generateDueSessions();
    const sessionId = [...t.sessionRepo.rows.keys()][0]!;
    t.sessionClock.set(IN_WINDOW);
    await t.classSessions.advanceDueSessions(); // IN_PROGRESS
    const base = `${RECITATION}/sessions/${sessionId}`;

    // read (empty)
    const empty = api.conforms(await request(app).get(base).set(tAuth));
    expect(empty.status).toBe(200);
    expect(empty.body.data).toMatchObject({ sessionId, memorization: { records: [], defined: [] }, revision: { records: [], defined: [] } });

    // assignments: both in one request
    api.conforms(await request(app).post(`${base}/assignments`).set(tAuth).send({})); // 400 RECITATION_NOTHING_TO_SAVE
    api.conforms(await request(app).post(`${base}/assignments`).set(tAuth).send({ memorization: 'x' })); // 400 not a list
    api.conforms(await request(app).post(`${base}/assignments`).set(t2Auth).send({ memorization: [{ range: M_RANGE }] })); // 403 not the session's teacher
    api.conforms(await request(app).post(`${base}/assignments`).set(mAuth).send({ memorization: [{ range: M_RANGE }] })); // 403 a manager does not define
    api.conforms(await request(app).post(`${base}/assignments`).send({ memorization: [{ range: M_RANGE }] })); // 401
    api.conforms(await request(app).post(`${RECITATION}/sessions/${UNKNOWN}/assignments`).set(tAuth).send({ memorization: [{ range: M_RANGE }] })); // 404
    const defined = api.conforms(await request(app).post(`${base}/assignments`).set(tAuth).send({ memorization: [{ range: M_RANGE }], revision: [{ range: R_RANGE }] }));
    expect(defined.status).toBe(201);
    expect(defined.body.data.memorization).toHaveLength(1);
    expect(defined.body.data.revision).toHaveLength(1);
    // the revision assignment of this session already exists -> Module 28's own 409, unchanged
    const again = api.conforms(await request(app).post(`${base}/assignments`).set(tAuth).send({ revision: [{ range: R_RANGE }] }));
    expect(again.body.error.code).toBe('REVISION_ASSIGNMENT_ALREADY_DEFINED');

    // records: both in one request (0.94.0: no GPS needed)
    api.conforms(await request(app).post(`${base}/records`).set(tAuth).send({ gps: GPS })); // 400 nothing to save
    api.conforms(await request(app).post(`${base}/records`).set(t2Auth).send({ gps: GPS, memorization: [{ studentId: s1.id, range: M_RANGE }] })); // 403
    api.conforms(await request(app).post(`${base}/records`).set(mAuth).send({ gps: GPS, memorization: [{ studentId: s1.id, range: M_RANGE }] })); // 403
    api.conforms(await request(app).post(`${base}/records`).send({ gps: GPS, memorization: [{ studentId: s1.id, range: M_RANGE }] })); // 401
    api.conforms(await request(app).post(`${RECITATION}/sessions/not-a-uuid/records`).set(tAuth).send({ gps: GPS })); // 400
    const refused = api.conforms(await request(app).post(`${base}/records`).set(tAuth).send({ gps: GPS, memorization: [{ studentId: s1.id, range: M_RANGE }], revision: [{ studentId: outsider.id, range: R_RANGE }] }));
    expect(refused.body.error.code).toBe('REVISION_STUDENT_NOT_IN_GROUP'); // 422; with a database nothing of this request is saved (one transaction)
    const recorded = api.conforms(await request(app).post(`${base}/records`).set(tAuth).send({ memorization: [{ studentId: s1.id, range: M_RANGE }], revision: [{ studentId: s1.id, range: FROM_TO }] }));
    expect(recorded.status).toBe(200);
    expect(recorded.body.data.memorization.results[0].outcome).toBe('RECORDED');
    expect(recorded.body.data.revision.results[0].outcome).toBe('RECORDED');
    const revisionOnly = api.conforms(await request(app).post(`${base}/records`).set(tAuth).send({ gps: GPS, revision: [{ studentId: s1.id, range: R_RANGE }] }));
    expect(revisionOnly.body.data.memorization).toBeNull();

    // reads
    const read = api.conforms(await request(app).get(base).set(mAuth));
    expect(read.body.data.revision.records.length).toBeGreaterThanOrEqual(2);
    api.conforms(await request(app).get(base).set(pAuth)); // 403 a Parent does not read a session
    api.conforms(await request(app).get(base).set(m2Auth)); // 403 another school
    api.conforms(await request(app).get(`${RECITATION}/sessions/${UNKNOWN}`).set(mAuth)); // 404
    api.conforms(await request(app).get(base)); // 401

    // after the session: Smart Guard and the windows refuse, exactly as before
    t.sessionClock.set(AFTER_END);
    api.conforms(await request(app).post(`${base}/records`).set(tAuth).send({ gps: GPS, memorization: [{ studentId: s1.id, range: M_RANGE }] })); // 422
    api.conforms(await request(app).post(`${base}/assignments`).set(tAuth).send({ memorization: [{ range: M_RANGE }] })); // 422 window closed or 409
  });

  it('the revision repeat marks (0.93.0): mark and withdraw, with their error responses', async () => {
    const { app, t, login, loginInitial } = await createRecitationApi();
    const school = await t.newSchool('مدرسة أ');
    const manager = await t.newSchoolManager(school.id);
    const mAuth = await login(manager);
    const teacher = await t.newTeacher(school.id, manager.id);
    const teacher2 = await t.newTeacher(school.id, manager.id);
    const parent = await t.newParent(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const s1 = await t.registerStudent(school.id, parent.id, manager.id);
    await t.groups.assignStudent(group.id, s1.id, manager.id);
    await t.schedules.addSlot(group.id, { dayOfWeek: 'MONDAY', startTime: '18:00', endTime: '19:00' }, manager.id);
    const phoneOf = async (userId: string) => (await t.h.identity.findById(userId))!.phone;
    const tAuth = await loginInitial(await phoneOf(teacher.userId));
    const t2Auth = await loginInitial(await phoneOf(teacher2.userId));
    t.sessionClock.set(THRESHOLD);
    await t.classSessions.generateDueSessions();
    const first = [...t.sessionRepo.rows.keys()][0]!;
    t.sessionClock.set(IN_WINDOW);
    await t.classSessions.advanceDueSessions(); // IN_PROGRESS
    const firstBase = `${RECITATION}/sessions/${first}`;

    const noSyllabus = api.conforms(await request(app).post(`${firstBase}/revision-repeats`).set(tAuth).send({}));
    expect(noSyllabus.body.error.code).toBe('REVISION_REPEAT_NO_SYLLABUS');
    await t.revision.setSyllabus(group.id, manager.id, { range: { fromSurah: 2, toSurah: 3 }, unit: 'AYAHS', amount: 4 });
    const nothing = api.conforms(await request(app).post(`${firstBase}/revision-repeats`).set(tAuth).send({}));
    expect(nothing.body.error.code).toBe('REVISION_REPEAT_NOTHING_SCHEDULED'); // nothing was assigned for the first session
    // a manual revision assignment is refused while the syllabus is active
    const manual = api.conforms(await request(app).post(`${firstBase}/assignments`).set(tAuth).send({ revision: [{ range: R_RANGE }] }));
    expect(manual.body.error.code).toBe('REVISION_SYLLABUS_ACTIVE');
    // 0.94.0: nothing of memorization to repeat yet; then the Teacher defines this session's memorization (the next session repeats it)
    const noMemorization = api.conforms(await request(app).post(`${firstBase}/memorization-repeats`).set(tAuth).send({}));
    expect(noMemorization.body.error.code).toBe('MEMORIZATION_REPEAT_NOTHING_SCHEDULED');
    api.conforms(await request(app).post(`${firstBase}/assignments`).set(tAuth).send({ memorization: [{ range: M_RANGE }] }));

    // the first session ends: the syllabus gives the next session's assignment
    t.sessionClock.set(AFTER_END);
    await t.classSessions.advanceDueSessions();
    expect(await t.revision.applySyllabiAfterSession(first)).toHaveLength(1);
    t.sessionClock.set(new Date('2026-11-09T15:45:00Z'));
    await t.classSessions.generateDueSessions();
    const second = [...t.sessionRepo.rows.keys()].find((id) => id !== first)!;
    t.sessionClock.set(new Date('2026-11-09T16:10:00Z'));
    await t.classSessions.advanceDueSessions();
    const base = `${RECITATION}/sessions/${second}`;
    const view = api.conforms(await request(app).get(base).set(tAuth));
    expect(view.body.data.revision.scheduled[0].origin).toBe('SYLLABUS');
    expect(view.body.data.revision.syllabi).toHaveLength(1);

    api.conforms(await request(app).post(`${base}/revision-repeats`).set(tAuth).send({ studentIds: 'x' })); // 400 REVISION_STUDENT_IDS_INVALID
    api.conforms(await request(app).post(`${base}/revision-repeats`).set(tAuth).send({ studentIds: [s1.id] })); // 422 a collective group takes no students
    api.conforms(await request(app).post(`${base}/revision-repeats`).set(t2Auth).send({})); // 403 not the session's teacher
    api.conforms(await request(app).post(`${base}/revision-repeats`).set(mAuth).send({})); // 403 a manager does not mark
    api.conforms(await request(app).post(`${base}/revision-repeats`).send({})); // 401
    api.conforms(await request(app).post(`${RECITATION}/sessions/${UNKNOWN}/revision-repeats`).set(tAuth).send({})); // 404
    api.conforms(await request(app).post(`${RECITATION}/sessions/not-a-uuid/revision-repeats`).set(tAuth).send({})); // 400
    // 0.94.0: the memorization «إعادة»
    api.conforms(await request(app).post(`${base}/memorization-repeats`).set(tAuth).send({ studentIds: 'x' })); // 400
    api.conforms(await request(app).post(`${base}/memorization-repeats`).set(t2Auth).send({})); // 403
    api.conforms(await request(app).post(`${base}/memorization-repeats`).set(mAuth).send({})); // 403
    api.conforms(await request(app).post(`${base}/memorization-repeats`).send({})); // 401
    api.conforms(await request(app).post(`${RECITATION}/sessions/${UNKNOWN}/memorization-repeats`).set(tAuth).send({})); // 404
    const repeated = api.conforms(await request(app).post(`${base}/memorization-repeats`).set(tAuth).send({}));
    expect(repeated.status).toBe(200);
    expect(repeated.body.data.assignments).toMatchObject([{ origin: 'REPEAT', studentId: null, definedInSessionId: second }]);
    expect(repeated.body.data.assignments[0].range.segments).toEqual(view.body.data.memorization.scheduled[0].range.segments);
    const twice = api.conforms(await request(app).post(`${base}/memorization-repeats`).set(tAuth).send({}));
    expect(twice.body.error.code).toBe('MEMORIZATION_ASSIGNMENT_ALREADY_DEFINED');
    const marked = api.conforms(await request(app).post(`${base}/revision-repeats`).set(tAuth).send({}));
    expect(marked.status).toBe(200);
    expect(marked.body.data).toMatchObject({ sessionId: second, repeats: [{ studentId: null }] });
    api.conforms(await request(app).post(`${base}/revision-repeats/cancel`).send({})); // 401
    api.conforms(await request(app).post(`${base}/revision-repeats/cancel`).set(t2Auth).send({})); // 403
    const withdrawn = api.conforms(await request(app).post(`${base}/revision-repeats/cancel`).set(tAuth).send({}));
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data.repeats).toEqual([]);
    t.sessionClock.set(new Date('2026-11-09T17:30:00Z'));
    api.conforms(await request(app).post(`${base}/memorization-repeats`).set(tAuth).send({})); // 422 window closed
    const late = api.conforms(await request(app).post(`${base}/revision-repeats`).set(tAuth).send({}));
    expect(late.body.error.code).toBe('REVISION_ASSIGNMENT_WINDOW_CLOSED');
    api.conforms(await request(app).post(`${base}/revision-repeats/cancel`).set(tAuth).send({})); // 422
  });

  it('exercised every documented operation of Module 42', () => {
    expect(api.operationCount('42')).toBe(6); // 0.93.0: + the two revision repeat operations; 0.94.0: + the memorization repeat
    api.assertAllExercised('42');
  });
});
