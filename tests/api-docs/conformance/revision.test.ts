import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { REVISION, createRevisionApi } from '../../helpers/revision-api-harness';
import { ApiConformance } from '../support/conformance';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const THRESHOLD = new Date('2026-11-02T15:45:00Z'); // the 18:00 Cairo (UTC+2) slot runs 16:00Z-17:00Z
const IN_WINDOW = new Date('2026-11-02T16:10:00Z');
const AFTER_END = new Date('2026-11-02T17:30:00Z');
const GPS = { latitude: 30.0444 + 0.0004, longitude: 31.2357, accuracyMeters: 10 };
const RANGE = { unit: 'AYAHS', surah: 2, start: 1, amount: 3, direction: 'FORWARD' }; // Form A. The mini Quran: surah 2 has 6 ayahs
const OTHER_RANGE = { unit: 'AYAHS', surah: 2, start: 4, amount: 2, direction: 'FORWARD' };
const FROM_TO = { fromSurah: 2, toSurah: 3 }; // Form B: complete surahs, both ends included

describe('Module 28 endpoints conform to their OpenAPI documentation (real responses)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('revision: assignments, records, corrections, reads, with their error responses', async () => {
    const { app, t, login, loginInitial } = await createRevisionApi();
    const school = await t.newSchool('مدرسة أ');
    const school2 = await t.newSchool('مدرسة ب');
    const manager = await t.newSchoolManager(school.id);
    const manager2 = await t.newSchoolManager(school2.id);
    const mAuth = await login(manager);
    const m2Auth = await login(manager2);
    const teacher = await t.newTeacher(school.id, manager.id);
    const teacher2 = await t.newTeacher(school.id, manager.id);
    const parent = await t.newParent(school.id, manager.id);
    const parent2 = await t.newParent(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const s1 = await t.registerStudent(school.id, parent.id, manager.id);
    const s2 = await t.registerStudent(school.id, parent.id, manager.id);
    await t.groups.assignStudent(group.id, s1.id, manager.id);
    await t.groups.assignStudent(group.id, s2.id, manager.id);
    await t.schedules.addSlot(group.id, { dayOfWeek: 'MONDAY', startTime: '18:00', endTime: '19:00' }, manager.id);
    const phoneOf = async (userId: string) => (await t.h.identity.findById(userId))!.phone;
    const tAuth = await loginInitial(await phoneOf(teacher.userId));
    const t2Auth = await loginInitial(await phoneOf(teacher2.userId));
    const pAuth = await loginInitial(await phoneOf(parent.userId));
    const p2Auth = await loginInitial(await phoneOf(parent2.userId));
    t.sessionClock.set(THRESHOLD);
    await t.classSessions.generateDueSessions();
    const sessionId = [...t.sessionRepo.rows.keys()][0]!;
    t.sessionClock.set(IN_WINDOW);
    await t.classSessions.advanceDueSessions(); // the session is now IN_PROGRESS
    // 0.85.0: reading the session, defining the next assignment and recording moved to Module 42 (`/recitation`, its own conformance test); here they are set up
    // through Module 28's service (the logic Module 42 calls unchanged), and only Module 28's remaining endpoints are exercised.
    const teacherUser = teacher.userId;
    const defined = { body: { data: await t.revision.defineAssignment(sessionId, teacherUser, { range: RANGE }) } };
    expect(defined.body.data).toMatchObject({ studentId: null, definedInSessionId: sessionId, status: 'ACTIVE' });

    // modify and cancel it (only while the session is in progress)
    const assignmentUrl = `${REVISION}/assignments/${defined.body.data.id}`;
    api.conforms(await request(app).put(assignmentUrl).set(tAuth).send({})); // 400
    api.conforms(await request(app).put(assignmentUrl).send({ range: OTHER_RANGE })); // 401
    api.conforms(await request(app).put(assignmentUrl).set(mAuth).send({ range: OTHER_RANGE })); // 403
    api.conforms(await request(app).put(assignmentUrl).set(t2Auth).send({ range: OTHER_RANGE })); // 403
    api.conforms(await request(app).put(`${REVISION}/assignments/${UNKNOWN}`).set(tAuth).send({ range: OTHER_RANGE })); // 404
    api.conforms(await request(app).put(`${REVISION}/assignments/not-a-uuid`).set(tAuth).send({ range: OTHER_RANGE })); // 400
    const modified = api.conforms(await request(app).put(assignmentUrl).set(tAuth).send({ range: OTHER_RANGE }));
    expect(modified.status).toBe(200);
    expect(modified.body.data.range.first).toEqual({ surah: 2, ayah: 4 });
    const complete = api.conforms(await request(app).put(assignmentUrl).set(tAuth).send({ range: FROM_TO })); // Form B over HTTP
    expect(complete.body.data.range).toMatchObject({ input: { form: 'FROM_SURAH_TO_SURAH', fromSurah: 2, toSurah: 3 }, request: { unit: 'SURAHS', amount: 2, direction: 'FORWARD' }, ayahCount: 10 });
    api.conforms(await request(app).put(assignmentUrl).set(tAuth).send({ range: { ...RANGE, toSurah: 3 } })); // 400 REVISION_RANGE_FORM_INVALID
    api.conforms(await request(app).put(assignmentUrl).set(tAuth).send({ range: OTHER_RANGE }));
    api.conforms(await request(app).post(`${assignmentUrl}/cancel`).set(mAuth)); // 403
    api.conforms(await request(app).post(`${assignmentUrl}/cancel`)); // 401
    api.conforms(await request(app).post(`${REVISION}/assignments/${UNKNOWN}/cancel`).set(tAuth)); // 404
    const cancelled = api.conforms(await request(app).post(`${assignmentUrl}/cancel`).set(tAuth));
    expect(cancelled.body.data.status).toBe('CANCELLED');
    const twice = await request(app).post(`${assignmentUrl}/cancel`).set(tAuth);
    expect(twice.body.error.code).toBe('REVISION_ASSIGNMENT_CANCELLED');
    api.conforms(twice);
    const redefined = { body: { data: await t.revision.defineAssignment(sessionId, teacherUser, { range: RANGE }) } }; // the slot is free after a cancellation

    // record students' revision (set up through the service; the HTTP endpoint is Module 42's)
    const recorded = { body: { data: await t.revision.recordRevision(sessionId, teacherUser, { gps: GPS, records: [{ studentId: s1.id, range: RANGE }, { studentId: s2.id, range: OTHER_RANGE }, { studentId: s2.id, range: RANGE }] }) } };
    expect(recorded.body.data.results.map((r: { outcome: string }) => r.outcome)).toEqual(['RECORDED', 'RECORDED', 'RECORDED']);

    // correct a record (only during the same session; the original stays in the history)
    const recordUrl = `${REVISION}/records/${recorded.body.data.results[0].record.id}`;
    api.conforms(await request(app).put(recordUrl).set(tAuth).send({ gps: GPS })); // 400 range missing
    api.conforms(await request(app).put(recordUrl).set(tAuth).send({ gps: GPS, range: OTHER_RANGE, reason: 'a'.repeat(501) })); // 400
    api.conforms(await request(app).put(recordUrl).send({ gps: GPS, range: OTHER_RANGE })); // 401
    api.conforms(await request(app).put(recordUrl).set(mAuth).send({ gps: GPS, range: OTHER_RANGE })); // 403 a School Manager cannot correct
    api.conforms(await request(app).put(recordUrl).set(t2Auth).send({ gps: GPS, range: OTHER_RANGE })); // 403
    api.conforms(await request(app).put(`${REVISION}/records/${UNKNOWN}`).set(tAuth).send({ gps: GPS, range: OTHER_RANGE })); // 404
    api.conforms(await request(app).put(`${REVISION}/records/not-a-uuid`).set(tAuth).send({ gps: GPS, range: OTHER_RANGE })); // 400
    const fixed = api.conforms(await request(app).put(recordUrl).set(tAuth).send({ range: OTHER_RANGE, reason: 'سبق لسان' })); // 0.94.0: no GPS
    expect(fixed.status).toBe(200);
    expect(fixed.body.data.outcome).toBe('CORRECTED');
    expect(fixed.body.data.record.range.first).toEqual({ surah: 2, ayah: 4 });
    expect((await request(app).put(recordUrl).set(tAuth).send({ gps: GPS, range: OTHER_RANGE })).body.data.outcome).toBe('UNCHANGED');
    expect(await t.revision.listCorrectionsOfSession(sessionId)).toHaveLength(1);
    expect((await t.revision.listCorrectionsOfSession(sessionId))[0]!.previousRange.first).toEqual({ surah: 2, ayah: 1 }); // the original is kept

    // reads
    const own = api.conforms(await request(app).get(`${REVISION}/students/${s1.id}/records`).set(pAuth));
    expect(own.status).toBe(200);
    expect(own.body.data).toHaveLength(1);
    expect(api.conforms(await request(app).get(`${REVISION}/students/${s2.id}/records?sort=scheduledStart`).set(mAuth)).body.data).toHaveLength(2);
    api.conforms(await request(app).get(`${REVISION}/students/${s1.id}/records`).set(p2Auth)); // 403 another Parent's child
    api.conforms(await request(app).get(`${REVISION}/students/${s1.id}/records`).set(tAuth)); // 403 a Teacher reads through the session
    api.conforms(await request(app).get(`${REVISION}/students/${s1.id}/records`).set(m2Auth)); // 403 another school
    api.conforms(await request(app).get(`${REVISION}/students/${UNKNOWN}/records`).set(mAuth)); // 403 unknown student
    api.conforms(await request(app).get(`${REVISION}/students/${s1.id}/records`)); // 401
    api.conforms(await request(app).get(`${REVISION}/students/not-a-uuid/records`).set(mAuth)); // 400

    // the session ends: the assignment is final, the record is immutable
    t.sessionClock.set(AFTER_END);
    await t.classSessions.advanceDueSessions();
    const lateModify = await request(app).put(`${REVISION}/assignments/${redefined.body.data.id}`).set(tAuth).send({ range: OTHER_RANGE });
    expect(lateModify.body.error.code).toBe('REVISION_ASSIGNMENT_WINDOW_CLOSED');
    api.conforms(lateModify);
    const lateCancel = await request(app).post(`${REVISION}/assignments/${redefined.body.data.id}/cancel`).set(tAuth);
    expect(lateCancel.body.error.code).toBe('REVISION_ASSIGNMENT_WINDOW_CLOSED');
    api.conforms(lateCancel);
    t.sessionClock.set(new Date('2026-11-02T17:31:00Z')); // 0.79.0: the correction window closes 30 minutes after the end (17:00Z), inclusive
    const lateFix = await request(app).put(recordUrl).set(tAuth).send({ gps: GPS, range: RANGE });
    expect(lateFix.status).toBe(422);
    api.conforms(lateFix);
    expect((await t.revisionRepo.findAssignment(redefined.body.data.id))!.snapshot.range.first).toEqual({ surah: 2, ayah: 1 }); // untouched
    expect((await t.revisionRepo.findRecord(recorded.body.data.results[0].record.id))!.snapshot.range.first).toEqual({ surah: 2, ayah: 4 });
  });

  it('the Quran ayahs for the selection UI: every documented response, from Module 21 data', async () => {
    const { app, t, login } = await createRevisionApi();
    const school = await t.newSchool('School');
    const auth = await login(await t.newSchoolManager(school.id));
    const page = api.conforms(await request(app).get(`${REVISION}/ayahs?page=1&pageSize=5`).set(auth));
    expect(page.status).toBe(200);
    expect(page.body.data).toHaveLength(5);
    expect(api.conforms(await request(app).get(`${REVISION}/ayahs?sort=-globalPosition&pageSize=2`).set(auth)).status).toBe(200);
    expect(api.conforms(await request(app).get(`${REVISION}/ayahs?sort=surah`).set(auth)).status).toBe(400);
    expect(api.conforms(await request(app).get(`${REVISION}/ayahs`)).status).toBe(401);
    await t.h.identity.createUser({ phone: '01090000001', password: 'secret1' }); // truly role-less: the harness createUser() always grants PARENT
    expect(api.conforms(await request(app).get(`${REVISION}/ayahs`).set(await login({ phone: '01090000001', password: 'secret1' }))).status).toBe(403);
  });

  it('the revision syllabus (0.93.0): set, list and stop (School Manager), with their error responses', async () => {
    const { app, t, login, loginInitial } = await createRevisionApi();
    const school = await t.newSchool('مدرسة أ');
    const school2 = await t.newSchool('مدرسة ب');
    const manager = await t.newSchoolManager(school.id);
    const mAuth = await login(manager);
    const m2Auth = await login(await t.newSchoolManager(school2.id));
    const teacher = await t.newTeacher(school.id, manager.id);
    const group = await t.newGroup(school.id, manager.id, { teacherId: teacher.id });
    const tAuth = await loginInitial((await t.h.identity.findById(teacher.userId))!.phone);
    const url = `${REVISION}/groups/${group.id}`;
    const SYLLABUS = { range: { parts: [{ fromSurah: 2, toSurah: 2 }, { fromSurah: 3, toSurah: 3 }] }, unit: 'AYAHS', amount: 4 };

    const none = api.conforms(await request(app).get(`${url}/syllabi`).set(mAuth));
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual([]);
    api.conforms(await request(app).get(`${url}/syllabi`)); // 401
    api.conforms(await request(app).get(`${url}/syllabi`).set(m2Auth)); // 403 another school
    api.conforms(await request(app).get(`${REVISION}/groups/not-a-uuid/syllabi`).set(mAuth)); // 400

    api.conforms(await request(app).put(`${url}/syllabus`).set(mAuth).send({ unit: 'AYAHS', amount: 4 })); // 400 range required
    const badUnit = api.conforms(await request(app).put(`${url}/syllabus`).set(mAuth).send({ ...SYLLABUS, unit: 'LINES' }));
    expect(badUnit.body.error.code).toBe('REVISION_SYLLABUS_UNIT_INVALID');
    const overlap = api.conforms(await request(app).put(`${url}/syllabus`).set(mAuth).send({ ...SYLLABUS, range: { parts: [{ fromSurah: 2, toSurah: 2 }, { fromSurah: 2, toSurah: 3 }] } }));
    expect(overlap.body.error.code).toBe('REVISION_RANGE_PARTS_OVERLAP');
    const perStudent = api.conforms(await request(app).put(`${url}/syllabus`).set(mAuth).send({ ...SYLLABUS, studentId: UNKNOWN }));
    expect(perStudent.status).toBe(422); // a collective group has one syllabus
    api.conforms(await request(app).put(`${url}/syllabus`).set(tAuth).send(SYLLABUS)); // 403 a Teacher does not set it
    api.conforms(await request(app).put(`${url}/syllabus`).set(m2Auth).send(SYLLABUS)); // 403 another school
    api.conforms(await request(app).put(`${url}/syllabus`).send(SYLLABUS)); // 401
    const created = api.conforms(await request(app).put(`${url}/syllabus`).set(mAuth).send(SYLLABUS));
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({ outcome: 'CREATED', syllabus: { groupId: group.id, studentId: null, unit: 'AYAHS', amount: 4, position: 0, totalAyahs: 10, status: 'ACTIVE' } });
    expect(created.body.data.syllabus.range.parts).toHaveLength(2);
    expect(api.conforms(await request(app).put(`${url}/syllabus`).set(mAuth).send({ ...SYLLABUS, amount: 2 })).body.data.outcome).toBe('CHANGED');
    const listed = api.conforms(await request(app).get(`${url}/syllabi`).set(tAuth)); // the group's Teacher reads it
    expect(listed.body.data).toHaveLength(1);

    api.conforms(await request(app).post(`${url}/syllabus/stop`).set(tAuth).send({})); // 403
    api.conforms(await request(app).post(`${url}/syllabus/stop`).send({})); // 401
    const stopped = api.conforms(await request(app).post(`${url}/syllabus/stop`).set(mAuth).send({}));
    expect(stopped.status).toBe(200);
    expect(stopped.body.data.status).toBe('STOPPED');
    const again = api.conforms(await request(app).post(`${url}/syllabus/stop`).set(mAuth).send({}));
    expect(again.body.error.code).toBe('REVISION_SYLLABUS_NOT_FOUND');
  });

  it('exercised every documented operation of Module 28', () => {
    expect(api.operationCount('28')).toBe(8); // 0.85.0: 8 - the three session operations moved to Module 42 (/recitation); 0.93.0: + the three syllabus operations
    api.assertAllExercised('28');
  });
});
