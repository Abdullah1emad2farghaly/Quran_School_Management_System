import { ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type OperationDoc } from '../../../04-validation-api/public';
import { MemorizationPermissions } from '../../../27-memorization/public';
import { RevisionPermissions } from '../../../28-revision/public';

const SESSION_ID = '5d2a8c41-7b36-4e09-9f15-a3c6e1d08b72';
const GROUP_ID = '4c9e1b72-3a58-4d06-9b17-e2f8a0d5c613';
const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const STUDENT_ID = '2b8d4f16-9c57-4a30-8e62-d1f7a3c05b98';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const WHEN = '2026-11-02T16:05:00.000Z';
const REFERENCE = 'docs/SESSION-RECITATION.md; docs/AUTHORIZATION-MATRIX.md (Memorization 27, Revision 28, Session Recitation 42); Master Specification sections 48, 49 and 63';

const memorizationRange = { start: { surah: 2, ayah: 1 }, unit: 'AYAHS', amount: 5 };
const revisionRange = { unit: 'AYAHS', surah: 2, start: 1, amount: 5 };
const GPS = { latitude: 30.0444, longitude: 31.2357, accuracyMeters: 8 };
const rangeResult = { request: { ...memorizationRange, direction: 'FORWARD' }, first: { surah: 2, ayah: 1 }, last: { surah: 2, ayah: 5 }, segments: [{ surah: 2, firstAyah: 1, lastAyah: 5 }], ayahCount: 5 };
const assignment = (id: string) => ({
  id, schoolId: SCHOOL_ID, groupId: GROUP_ID, studentId: null, definedInSessionId: SESSION_ID, definedByUserId: USER_ID, range: rangeResult, status: 'ACTIVE', createdAt: WHEN, updatedAt: WHEN,
});
const record = (id: string) => ({
  id, sessionId: SESSION_ID, schoolId: SCHOOL_ID, groupId: GROUP_ID, studentId: STUDENT_ID, assignmentId: null, range: rangeResult, matchesAssignment: null, recordedBy: USER_ID,
  recordedAt: WHEN, updatedBy: USER_ID, updatedAt: WHEN,
});

const GPS_DOC = s.object(
  { latitude: s.number({ example: 30.0444 }), longitude: s.number({ example: 31.2357 }), accuracyMeters: s.number({ example: 8 }) },
  [],
  { description: 'ONE GPS reading for the whole request, REQUIRED by Smart Guard for each part exactly as before (400 SMART_GUARD_GPS_REQUIRED / SMART_GUARD_GPS_INVALID; within 50 m of the school, accuracy 20 m or better).' },
);
const freeRange = s.object({}, [], { description: 'The range, EXACTLY as the owning module accepts it: Module 27 `{ start: { surah, ayah? }, unit, amount }` for memorization; Module 28 `{ unit, surah?, start, amount }` or `{ fromSurah, toSurah }` for revision. 0.89.0: NO direction is needed: the group\'s progression is used (a sent `direction` is ignored); BACKWARD = the order of the surahs, each surah read forward (e.g. البقرة 280 + 10 ayahs = البقرة 280-286 then الفاتحة 1-3). Validated by Modules 22 / 27 / 28.' });
const recordItem = s.object({ studentId: s.uuid({ example: STUDENT_ID }), range: freeRange }, ['studentId', 'range']);
const assignmentItem = s.object({ studentId: s.uuid({ nullable: true, example: STUDENT_ID, description: 'Required for an INDIVIDUAL group; absent for a GROUP-mode group (one shared assignment).' }), range: freeRange }, ['range']);

const sessionParam = { id: { description: 'The session id.', example: SESSION_ID, schema: s.uuid() } };
const auth = (permissions: string, roles: string[], scope: string, extra = ''): AuthorizationDoc => ({
  authentication: 'required',
  roles,
  scope,
  enforcement: `BOTH Authorization Engine permissions with the MANAGEMENT/GROUP scope resolver (Module 20; the group is loaded server-side), then Modules 27 and 28 apply their own checks unchanged.${extra}`,
  permissionId: permissions,
  decision: 'APPROVED',
  reference: REFERENCE,
});

/** The union of the errors of the two former endpoints: each part answers exactly as before. */
const NOT_ALLOWED: ErrorDoc = {
  status: 403,
  codes: ['ACCESS_DENIED', 'PASSWORD_CHANGE_REQUIRED', 'SMART_GUARD_NOT_SESSION_TEACHER', 'MEMORIZATION_NOT_SESSION_TEACHER', 'REVISION_NOT_SESSION_TEACHER', 'MEMORIZATION_READ_NOT_ALLOWED', 'REVISION_READ_NOT_ALLOWED'],
  description: 'The caller lacks one of the two permissions or the scope, or is not the Teacher assigned to the session (the session\'s Teacher or the School Manager read), or must first change the initial password.',
};
const notFound: ErrorDoc = { status: 404, codes: ['CLASS_SESSION_NOT_FOUND'], description: 'The session does not exist.' };
const RANGE_400 = ['QURAN_RANGE_UNIT_INVALID', 'QURAN_RANGE_DIRECTION_INVALID', 'QURAN_RANGE_AMOUNT_INVALID', 'QURAN_RANGE_START_INVALID'];
const MEMORIZATION_400 = ['MEMORIZATION_RANGE_REQUIRED', 'MEMORIZATION_STUDENT_REQUIRED'];
const REVISION_400 = ['REVISION_RANGE_REQUIRED', 'REVISION_RANGE_FORM_INVALID', 'REVISION_UNIT_NOT_SUPPORTED', 'REVISION_SURAH_REQUIRED', 'REVISION_SURAH_NOT_ALLOWED', 'REVISION_STUDENT_REQUIRED'];

const op = (o: OperationDoc): OperationDoc => o;

/** OpenAPI contract of `/recitation` (`recitation-routes.ts`). Module 42: Session Recitation. */
export const recitationApiDoc: ModuleApiDoc = {
  moduleId: '42',
  mountPath: '/recitation',
  tag: {
    name: 'Session Recitation',
    description:
      'ONE endpoint for the Teacher to read, record and assign the memorization AND the revision of a session (0.85.0, owner decision of 2026-12-14). It adds no rule: each part is done by Module 27 (Memorization) or Module 28 (Revision) exactly as their former separate endpoints did (same Smart Guard, windows, ranges, matching, events, audit and errors). Both POST operations save everything of the request or nothing (one transaction). Modifying or cancelling an assignment, correcting a record and the student reads stay on `/memorization` and `/revision`.',
  },
  schemas: {
    SessionRecitation: s.object({ sessionId: s.uuid(), memorization: ref('SessionMemorization'), revision: ref('SessionRevision') }, ['sessionId', 'memorization', 'revision']),
    RecitationBatchResult: s.object(
      {
        sessionId: s.uuid(),
        memorization: { ...s.nullableRef('MemorizationBatchResult'), description: 'null when the request had no memorization part.' },
        revision: { ...s.nullableRef('RevisionBatchResult'), description: 'null when the request had no revision part.' },
      },
      ['sessionId', 'memorization', 'revision'],
    ),
    RecitationAssignments: s.object(
      { sessionId: s.uuid(), memorization: s.array(ref('MemorizationAssignment')), revision: s.array(ref('RevisionAssignment')) },
      ['sessionId', 'memorization', 'revision'],
    ),
  },
  operations: [
    op({
      method: 'get', path: '/sessions/:id', operationId: 'getSessionRecitation', summary: 'The memorization and revision of a session',
      description: 'For each of memorization and revision: what is scheduled for the session, what its Teacher defined during it for the next session, and its records — each exactly as Modules 27 and 28 answer it. Read access: the **School Manager** of the school and the **Teacher assigned to the session**.',
      authorization: auth(`${MemorizationPermissions.READ_SESSION} + ${RevisionPermissions.READ_SESSION}`, ['SCHOOL_MANAGER', 'TEACHER'], 'SCHOOL_MANAGER: the school. TEACHER: the ACTIVE group they teach; the session must be assigned to them.'),
      pathParams: sessionParam,
      success: {
        status: 200, description: 'The session\'s memorization and revision.', data: ref('SessionRecitation'),
        example: {
          sessionId: SESSION_ID,
          memorization: { sessionId: SESSION_ID, scheduled: [], defined: [assignment('e1a4b7c2-5d38-4f90-8a16-3c9d0b2e7f55')], records: [record('c8e2a7d4-1f95-4b36-a0c3-7d5e9b2f4a61')] },
          revision: { sessionId: SESSION_ID, scheduled: [], defined: [], records: [] },
        },
      },
      errors: [NOT_ALLOWED, notFound],
    }),
    op({
      method: 'post', path: '/sessions/:id/assignments', operationId: 'defineRecitationAssignments', summary: 'Define the next session\'s memorization and revision assignments (assigned Teacher)',
      description: 'The session\'s Teacher defines, DURING this session (IN_PROGRESS), the next session\'s assignments: any number of memorization items and of revision items (at least one in total). Each item is exactly the body of the former separate request and follows the same rules (collective group: one shared assignment without `studentId`; individual group: one per student; at most one active per student or group; a student who did not fulfil the assignment repeats it entirely). Everything is saved or nothing.',
      authorization: auth(`${MemorizationPermissions.MANAGE_ASSIGNMENT} + ${RevisionPermissions.MANAGE_ASSIGNMENT}`, ['TEACHER'], 'The ACTIVE group of the session the caller teaches.'),
      pathParams: sessionParam,
      request: {
        description: 'The memorization items and/or the revision items.',
        schema: s.object({ memorization: s.array(assignmentItem, { description: 'Absent or empty: no memorization assignment.' }), revision: s.array(assignmentItem, { description: 'Absent or empty: no revision assignment.' }) }, []),
        examples: {
          both: { summary: 'Collective group: both shared assignments', value: { memorization: [{ range: memorizationRange }], revision: [{ range: revisionRange }] } },
          individual: { summary: 'Individual group: one student, memorization only', value: { memorization: [{ studentId: STUDENT_ID, range: memorizationRange }] } },
        },
      },
      success: { status: 201, description: 'The new assignments, in the order sent.', data: ref('RecitationAssignments'), example: { sessionId: SESSION_ID, memorization: [{ ...assignment('e1a4b7c2-5d38-4f90-8a16-3c9d0b2e7f55'), definedInSessionId: SESSION_ID }], revision: [] } },
      errors: [
        { status: 400, codes: ['RECITATION_NOTHING_TO_SAVE', ...MEMORIZATION_400, ...REVISION_400, ...RANGE_400], description: 'Nothing was sent, or a part is invalid (its own module\'s error).' },
        NOT_ALLOWED,
        notFound,
        { status: 409, codes: ['MEMORIZATION_ASSIGNMENT_ALREADY_DEFINED', 'REVISION_ASSIGNMENT_ALREADY_DEFINED'], description: 'An active assignment already exists from this session for the same student or group.' },
        {
          status: 422,
          codes: ['MEMORIZATION_ASSIGNMENT_WINDOW_CLOSED', 'MEMORIZATION_GROUP_ASSIGNMENT_NO_STUDENT', 'MEMORIZATION_STUDENT_NOT_IN_GROUP', 'MEMORIZATION_REPEAT_REQUIRED', 'REVISION_ASSIGNMENT_WINDOW_CLOSED', 'REVISION_GROUP_ASSIGNMENT_NO_STUDENT', 'REVISION_STUDENT_NOT_IN_GROUP', 'REVISION_REPEAT_REQUIRED', 'QURAN_RANGE_EXCEEDS_QURAN'],
          description: 'The session is not in progress, a collective group cannot have a per-student assignment, the student is not in the group, the entire original assignment must be repeated, or the range goes past the Quran.',
        },
      ],
    }),
    op({
      method: 'post', path: '/sessions/:id/records', operationId: 'recordRecitation', summary: 'Record students\' memorization and revision (assigned Teacher)',
      description: 'The Teacher assigned to the session records, with ONE GPS reading, the memorization and/or the revision of several students (at least one part). Each part is Module 27\'s / 28\'s own atomic batch with exactly the same rules (Smart Guard: ownership, from 15 minutes before the start through the scheduled end, within 50 m of the school, accuracy 20 m or better; `matchesAssignment` computed from the ranges; overlapping ranges allowed). The WHOLE request is saved or nothing: a refusal of either part rejects both.',
      authorization: auth(`${MemorizationPermissions.RECORD} + ${RevisionPermissions.RECORD}`, ['TEACHER'], 'The ACTIVE group of the session the caller teaches; plus Smart Guard.', ' Smart Guard (Module 25) checks ownership, the time window, GPS distance and accuracy. A School Manager has NO permission to record.'),
      pathParams: sessionParam,
      request: {
        description: 'The GPS reading, the memorization records and/or the revision records.',
        schema: s.object({ gps: GPS_DOC, memorization: s.array(recordItem, { description: 'Absent or empty: no memorization in this request.' }), revision: s.array(recordItem, { description: 'Absent or empty: no revision in this request.' }) }, []),
        examples: {
          both: { summary: 'One student, memorization and revision', value: { gps: GPS, memorization: [{ studentId: STUDENT_ID, range: memorizationRange }], revision: [{ studentId: STUDENT_ID, range: revisionRange }] } },
          revisionOnly: { summary: 'Revision only', value: { gps: GPS, revision: [{ studentId: STUDENT_ID, range: { fromSurah: 2, toSurah: 3 } }] } },
        },
      },
      success: {
        status: 200, description: 'Each part\'s results (one per submitted record, in the order submitted), or null for a part not sent.', data: ref('RecitationBatchResult'),
        example: { sessionId: SESSION_ID, memorization: { sessionId: SESSION_ID, results: [{ studentId: STUDENT_ID, outcome: 'RECORDED', record: record('c8e2a7d4-1f95-4b36-a0c3-7d5e9b2f4a61') }] }, revision: null },
      },
      errors: [
        {
          status: 400,
          codes: ['RECITATION_NOTHING_TO_SAVE', 'SMART_GUARD_GPS_REQUIRED', 'SMART_GUARD_GPS_INVALID', 'MEMORIZATION_RECORDS_REQUIRED', 'MEMORIZATION_TOO_MANY_RECORDS', 'MEMORIZATION_INVALID_RECORD', ...MEMORIZATION_400, 'REVISION_RECORDS_REQUIRED', 'REVISION_TOO_MANY_RECORDS', 'REVISION_INVALID_RECORD', ...REVISION_400, ...RANGE_400],
          description: 'Nothing was sent, the GPS reading is missing or invalid, or a part is invalid (its own module\'s error).',
        },
        NOT_ALLOWED,
        notFound,
        {
          status: 422,
          codes: ['SMART_GUARD_OUTSIDE_SESSION_WINDOW', 'SMART_GUARD_OUTSIDE_SCHOOL_GEOFENCE', 'SMART_GUARD_GPS_ACCURACY_TOO_LOW', 'SMART_GUARD_SESSION_CANCELLED', 'SMART_GUARD_SCHOOL_NOT_ACTIVE', 'MEMORIZATION_SESSION_CANCELLED', 'MEMORIZATION_STUDENT_NOT_IN_GROUP', 'MEMORIZATION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT', 'REVISION_SESSION_CANCELLED', 'REVISION_STUDENT_NOT_IN_GROUP', 'REVISION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT', 'QURAN_RANGE_EXCEEDS_QURAN'],
          description: 'Smart Guard refused the action, the session is cancelled, a student is not in the group, or a record would leave a different next assignment for a student who did not fulfil theirs.',
        },
      ],
    }),
  ],
};
