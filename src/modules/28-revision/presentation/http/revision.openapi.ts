import { QURAN_READ_ROLES, QuranPermissions } from '../../../21-quran-structure/public';
import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type OperationDoc } from '../../../04-validation-api/public';
import { RevisionPermissions } from '../../application/services/revision-authorization';
import { ASSIGNMENT_ORIGINS, ASSIGNMENT_STATUSES, MAX_BATCH_RECORDS, MAX_RANGE_PARTS, MAX_REASON_LENGTH, REVISION_UNITS } from '../../domain/value-objects/revision-range';
import { MAX_SYLLABUS_AMOUNT, SYLLABUS_STATUSES } from '../../domain/entities/revision-syllabus';
import { REVISION_AYAHS_SPEC, REVISION_LIST_SPEC } from './revision-routes';

const SESSION_ID = '5d2a8c41-7b36-4e09-9f15-a3c6e1d08b72';
const GROUP_ID = '4c9e1b72-3a58-4d06-9b17-e2f8a0d5c613';
const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const STUDENT_ID = '2b8d4f16-9c57-4a30-8e62-d1f7a3c05b98';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const RECORD_ID = 'c8e2a7d4-1f95-4b36-a0c3-7d5e9b2f4a61';
const ASSIGNMENT_ID = 'e1a4b7c2-5d38-4f90-8a16-3c9d0b2e7f55';
const WHEN = '2026-11-02T16:05:00.000Z';
const SYLLABUS_ID = 'a7c3e915-2b48-4d6f-9e01-5c8b2d7f3a46';

const REFERENCE = 'docs/AUTHORIZATION-MATRIX.md (Revision 28); docs/REVISION.md; Master Specification sections 49 and 63';

const inputExample = { form: 'START_UNIT_AMOUNT', unit: 'AYAHS', surah: 2, start: 1, amount: 5, direction: 'FORWARD' };
const rangeExample = { input: inputExample, request: { start: { surah: 2, ayah: 1 }, unit: 'AYAHS', amount: 5, direction: 'FORWARD' }, first: { surah: 2, ayah: 1 }, last: { surah: 2, ayah: 5 }, segments: [{ surah: 2, firstAyah: 1, lastAyah: 5 }], ayahCount: 5 };
/** Form A: the meaning of `start` depends on the unit. */
const requestExample = { unit: 'AYAHS', surah: 2, start: 1, amount: 5 };
/** Form B: complete surahs, both ends included. */

const ayahRef = s.object({ surah: s.integer({ example: 2 }), ayah: s.integer({ example: 1 }) }, ['surah', 'ayah']);
const singleInputFields = {
  form: s.string({ enum: ['START_UNIT_AMOUNT', 'FROM_SURAH_TO_SURAH'], description: 'Which of the two input forms was used.' }),
  unit: s.string({ enum: ['AYAHS', 'PAGES', 'QUARTERS', 'SURAHS'] }),
  surah: s.integer({ nullable: true }),
  start: s.integer(),
  amount: s.integer(),
  direction: s.string({ enum: ['FORWARD', 'BACKWARD'] }),
  fromSurah: s.integer(),
  toSurah: s.integer(),
};
const inputSchema = s.object(
  {
    form: s.string({ enum: ['START_UNIT_AMOUNT', 'FROM_SURAH_TO_SURAH', 'MULTI_PART'], description: 'Which input form was used. 0.93.0: MULTI_PART = several parts (see `parts`).' }),
    parts: s.array(s.object(singleInputFields, ['form']), { description: '0.93.0, MULTI_PART only: each part as entered, in order.' }),
    unit: s.string({ enum: ['AYAHS', 'PAGES', 'QUARTERS', 'SURAHS'] }),
    surah: s.integer({ nullable: true, description: 'AYAHS only: the surah the start ayah belongs to.' }),
    start: s.integer({ description: 'AYAHS: the ayah number inside `surah`. PAGES: the Mushaf page. QUARTERS: the quarter (1-240). SURAHS: the surah number.' }),
    amount: s.integer(),
    direction: s.string({ enum: ['FORWARD', 'BACKWARD'] }),
    fromSurah: s.integer({ description: 'FROM_SURAH_TO_SURAH only.' }),
    toSurah: s.integer({ description: 'FROM_SURAH_TO_SURAH only: complete surahs, both ends included (FORWARD when fromSurah <= toSurah, BACKWARD otherwise).' }),
  },
  ['form'],
  { description: 'The range exactly as the Teacher entered it (kept as history).' },
);
const rangeSchema = s.object(
  {
    input: inputSchema,
    request: s.object(
      { start: s.object({ surah: s.integer(), ayah: s.integer({ nullable: true }) }, ['surah', 'ayah']), unit: s.string({ enum: ['SURAHS', 'AYAHS', 'QUARTERS', 'PAGES', 'LINES'] }), amount: s.integer(), direction: s.string({ enum: ['FORWARD', 'BACKWARD'] }) },
      ['start', 'unit', 'amount', 'direction'],
      { description: 'The Module 22 request the input was translated to (an ayah anchor + unit + amount + direction).' },
    ),
    first: ayahRef,
    last: ayahRef,
    segments: s.array(s.object({ surah: s.integer(), firstAyah: s.integer(), lastAyah: s.integer() }, ['surah', 'firstAyah', 'lastAyah']), { description: 'The ayahs covered, per surah, in reading order (0.93.0: for several parts, the parts one after the other).' }),
    ayahCount: s.integer(),
    parts: s.array(
      s.object(
        {
          input: s.object(singleInputFields, ['form']),
          request: s.object({ start: s.object({ surah: s.integer(), ayah: s.integer({ nullable: true }) }, ['surah', 'ayah']), unit: s.string(), amount: s.integer(), direction: s.string() }, ['start', 'unit', 'amount', 'direction']),
          first: ayahRef,
          last: ayahRef,
          segments: s.array(s.object({ surah: s.integer(), firstAyah: s.integer(), lastAyah: s.integer() }, ['surah', 'firstAyah', 'lastAyah'])),
          ayahCount: s.integer(),
        },
        ['input', 'request', 'first', 'last', 'segments', 'ayahCount'],
      ),
      { description: `0.93.0: present ONLY for a range of several parts (at most ${MAX_RANGE_PARTS}): each part as Module 22 calculated it, in order. \`first\` is then the first ayah of the first part, \`last\` the last ayah of the last part (NOT one stretch), \`ayahCount\` the sum, \`request\` the first part's.` },
    ),
  },
  ['input', 'request', 'first', 'last', 'segments', 'ayahCount'],
  { description: 'The range exactly as Module 22 (Quran Range Engine) calculated it. Two ranges are the same when they cover the same ayahs (0.93.0: whatever parts they were entered in).' },
);

const assignmentSchema = s.object(
  {
    id: s.uuid(),
    schoolId: s.uuid(),
    groupId: s.uuid(),
    studentId: s.uuid({ nullable: true, description: 'null = the ONE shared assignment of a GROUP-mode (collective) group. An INDIVIDUAL group has one independent assignment per student.' }),
    definedInSessionId: s.uuid({ description: 'The session during which the Teacher defined it, for the group\'s NEXT actual session.' }),
    definedByUserId: s.uuid(),
    range: rangeSchema,
    status: s.string({ enum: ASSIGNMENT_STATUSES, description: 'CANCELLED assignments are kept; nothing is deleted.' }),
    origin: s.string({ enum: ASSIGNMENT_ORIGINS, description: '0.93.0: MANUAL = defined by the Teacher. SYLLABUS = the next portion of the revision syllabus, given by the system when the defining session was COMPLETED (`definedByUserId` is then the School Manager who last set the syllabus). SYLLABUS_REPEAT = the same assignment again because the Teacher marked a repeat (shown as «إعادة»).' }),
    syllabusId: s.uuid({ nullable: true, description: '0.93.0: the syllabus a SYLLABUS / SYLLABUS_REPEAT assignment came from; null for MANUAL.' }),
    createdAt: s.dateTime(),
    updatedAt: s.dateTime(),
  },
  ['id', 'schoolId', 'groupId', 'studentId', 'definedInSessionId', 'definedByUserId', 'range', 'status', 'origin', 'syllabusId', 'createdAt', 'updatedAt'],
);

const syllabusSchema = s.object(
  {
    id: s.uuid(),
    schoolId: s.uuid(),
    groupId: s.uuid(),
    studentId: s.uuid({ nullable: true, description: 'null = the ONE syllabus of a GROUP-mode (collective) group; otherwise the student of an INDIVIDUAL group (one syllabus per student).' }),
    range: ref('RevisionRange'),
    unit: s.string({ enum: REVISION_UNITS, description: 'The unit of each session\'s portion.' }),
    amount: s.integer({ minimum: 1, maximum: MAX_SYLLABUS_AMOUNT, description: 'How many units each session is given.' }),
    position: s.integer({ minimum: 0, description: 'How many ayahs of the syllabus (in its order) were already given; the next portion starts there.' }),
    totalAyahs: s.integer({ minimum: 1 }),
    cycle: s.integer({ minimum: 0, description: 'How many times the whole syllabus was finished (it then starts again from its beginning).' }),
    status: s.string({ enum: SYLLABUS_STATUSES, description: 'STOPPED syllabi are kept; nothing is deleted. Only ACTIVE ones are listed.' }),
    createdBy: s.uuid(),
    createdAt: s.dateTime(),
    updatedBy: s.uuid({ description: 'The School Manager who last defined, changed or stopped it.' }),
    updatedAt: s.dateTime({ description: 'Also moves when the system gives a portion.' }),
  },
  ['id', 'schoolId', 'groupId', 'studentId', 'range', 'unit', 'amount', 'position', 'totalAyahs', 'cycle', 'status', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'],
);
const repeatSchema = s.object(
  { studentId: s.uuid({ nullable: true, description: 'null = the whole GROUP-mode group.' }), markedBy: s.uuid(), markedAt: s.dateTime() },
  ['studentId', 'markedBy', 'markedAt'],
);
const setSyllabusResultSchema = s.object(
  { outcome: s.string({ enum: ['CREATED', 'CHANGED', 'UNCHANGED'], description: 'CREATED: there was no active syllabus. CHANGED: it changes from the next portion on. UNCHANGED: the same range, unit and amount were sent again.' }), syllabus: ref('RevisionSyllabus') },
  ['outcome', 'syllabus'],
);
const sessionRepeatsSchema = s.object({ sessionId: s.uuid(), repeats: s.array(ref('RevisionRepeat'), { description: 'The repeats marked in the session after the change.' }) }, ['sessionId', 'repeats']);

const recordSchema = s.object(
  {
    id: s.uuid(),
    sessionId: s.uuid(),
    schoolId: s.uuid(),
    groupId: s.uuid(),
    studentId: s.uuid(),
    assignmentId: s.uuid({ nullable: true, description: 'The scheduled assignment the record was evaluated against; null when nothing was scheduled for the student.' }),
    range: rangeSchema,
    matchesAssignment: s.boolean({ nullable: true, description: 'Computed by the system: true only when the range is EXACTLY the assigned range (fulfilment); false = a different range, NOT fulfilment; null = no scheduled assignment. Never sent by a client.' }),
    recordedBy: s.uuid(),
    recordedAt: s.dateTime(),
    updatedBy: s.uuid({ description: 'The same as recordedBy until a correction.' }),
    updatedAt: s.dateTime(),
  },
  ['id', 'sessionId', 'schoolId', 'groupId', 'studentId', 'assignmentId', 'range', 'matchesAssignment', 'recordedBy', 'recordedAt', 'updatedBy', 'updatedAt'],
);

const sessionSchema = s.object(
  {
    sessionId: s.uuid(),
    scheduled: s.array(ref('RevisionAssignment'), { description: 'The assignments SCHEDULED for this session (explicitly defined before it started). Empty = nothing is scheduled: no session is assumed to include revision.' }),
    defined: s.array(ref('RevisionAssignment'), { description: 'The assignments defined DURING this session for the next one (including cancelled ones).' }),
    records: s.array(ref('RevisionRecord')),
    syllabi: s.array(ref('RevisionSyllabus'), { description: '0.93.0: the ACTIVE revision syllabi that drive this group (the shared one of a GROUP-mode group, the students\' own in an INDIVIDUAL group). Where one exists the Teacher does NOT define the revision assignment (422 REVISION_SYLLABUS_ACTIVE); the Teacher may mark a repeat instead (`POST /recitation/sessions/{id}/revision-repeats`).' }),
    repeats: s.array(ref('RevisionRepeat'), { description: '0.93.0: the repeats the Teacher marked in this session.' }),
  },
  ['sessionId', 'scheduled', 'defined', 'records', 'syllabi', 'repeats'],
);
const batchSchema = s.object(
  { sessionId: s.uuid(), results: s.array(s.object({ studentId: s.uuid(), outcome: s.string({ enum: ['RECORDED'] }), record: ref('RevisionRecord') }, ['studentId', 'outcome', 'record'])) },
  ['sessionId', 'results'],
);
const correctionSchema = s.object(
  { outcome: s.string({ enum: ['CORRECTED', 'UNCHANGED'], description: 'CORRECTED: the range changed (the original is kept in the append-only history). UNCHANGED: the same ayahs were sent again; nothing changed.' }), record: ref('RevisionRecord') },
  ['outcome', 'record'],
);

const assignmentExample = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: ASSIGNMENT_ID, schoolId: SCHOOL_ID, groupId: GROUP_ID, studentId: null, definedInSessionId: SESSION_ID, definedByUserId: USER_ID, range: rangeExample, status: 'ACTIVE', origin: 'MANUAL', syllabusId: null,
  createdAt: WHEN, updatedAt: WHEN, ...over,
});
/** سورة فاطر + من الجمعة إلى التحريم (the real surah numbers: 35, 62-66). */
const syllabusRangeExample = {
  input: { form: 'MULTI_PART', parts: [{ form: 'FROM_SURAH_TO_SURAH', fromSurah: 35, toSurah: 35 }, { form: 'FROM_SURAH_TO_SURAH', fromSurah: 62, toSurah: 66 }] },
  request: { start: { surah: 35, ayah: null }, unit: 'SURAHS', amount: 1, direction: 'FORWARD' },
  first: { surah: 35, ayah: 1 },
  last: { surah: 66, ayah: 12 },
  segments: [{ surah: 35, firstAyah: 1, lastAyah: 45 }, { surah: 62, firstAyah: 1, lastAyah: 11 }, { surah: 63, firstAyah: 1, lastAyah: 11 }, { surah: 64, firstAyah: 1, lastAyah: 18 }, { surah: 65, firstAyah: 1, lastAyah: 12 }, { surah: 66, firstAyah: 1, lastAyah: 12 }],
  ayahCount: 109,
  parts: [
    { input: { form: 'FROM_SURAH_TO_SURAH', fromSurah: 35, toSurah: 35 }, request: { start: { surah: 35, ayah: null }, unit: 'SURAHS', amount: 1, direction: 'FORWARD' }, first: { surah: 35, ayah: 1 }, last: { surah: 35, ayah: 45 }, segments: [{ surah: 35, firstAyah: 1, lastAyah: 45 }], ayahCount: 45 },
    {
      input: { form: 'FROM_SURAH_TO_SURAH', fromSurah: 62, toSurah: 66 }, request: { start: { surah: 62, ayah: null }, unit: 'SURAHS', amount: 5, direction: 'FORWARD' }, first: { surah: 62, ayah: 1 }, last: { surah: 66, ayah: 12 },
      segments: [{ surah: 62, firstAyah: 1, lastAyah: 11 }, { surah: 63, firstAyah: 1, lastAyah: 11 }, { surah: 64, firstAyah: 1, lastAyah: 18 }, { surah: 65, firstAyah: 1, lastAyah: 12 }, { surah: 66, firstAyah: 1, lastAyah: 12 }], ayahCount: 64,
    },
  ],
};
const syllabusExample = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: SYLLABUS_ID, schoolId: SCHOOL_ID, groupId: GROUP_ID, studentId: null, range: syllabusRangeExample, unit: 'PAGES', amount: 2, position: 0, totalAyahs: 109, cycle: 0, status: 'ACTIVE',
  createdBy: USER_ID, createdAt: WHEN, updatedBy: USER_ID, updatedAt: WHEN, ...over,
});
const syllabusRequestExample = { range: { parts: [{ fromSurah: 35, toSurah: 35 }, { fromSurah: 62, toSurah: 66 }] }, unit: 'PAGES', amount: 2 };
const recordExample = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: RECORD_ID, sessionId: SESSION_ID, schoolId: SCHOOL_ID, groupId: GROUP_ID, studentId: STUDENT_ID, assignmentId: ASSIGNMENT_ID, range: rangeExample, matchesAssignment: true, recordedBy: USER_ID,
  recordedAt: WHEN, updatedBy: USER_ID, updatedAt: WHEN, ...over,
});

const GPS_DOC = s.object(
  { latitude: s.number({ example: 30.0444 }), longitude: s.number({ example: 31.2357 }), accuracyMeters: s.number({ example: 8 }) },
  [],
  { description: '0.94.0 (owner decision of 2026-12-21): OPTIONAL and IGNORED. No GPS is needed: only the Teacher\'s own check-in (attendance) needs GPS. Smart Guard still checks the Teacher of the session and the time window.' },
);
const rangeField = s.object(
  {
    unit: s.string({ enum: ['AYAHS', 'PAGES', 'QUARTERS', 'SURAHS'], example: 'AYAHS', description: 'Form A. LINES is not supported for revision.' }),
    surah: s.integer({ example: 2, description: 'Form A, AYAHS only (required then): the surah the start ayah belongs to. Not allowed with the other units.' }),
    start: s.integer({ example: 1, description: 'Form A. AYAHS: the ayah number inside `surah`. PAGES: the Mushaf page number. QUARTERS: the quarter number (1-240). SURAHS: the surah number in Mushaf order.' }),
    amount: s.integer({ minimum: 1, example: 5, description: 'Form A: how many units.' }),
    direction: s.string({ enum: ['FORWARD', 'BACKWARD'], example: 'FORWARD', description: 'Form A. 0.89.0: OPTIONAL and IGNORED: the GROUP\'s progression is used (BACKWARD = the order of the surahs: the start surah is read to its end, then the previous surah from its first ayah). PAGES / QUARTERS start at the first ayah of the page / quarter in both directions.' }),
    fromSurah: s.integer({ example: 2, description: 'Form B: the first surah.' }),
    toSurah: s.integer({ example: 4, description: 'Form B: the last surah; complete surahs, both ends included (FORWARD when fromSurah <= toSurah, BACKWARD otherwise).' }),
    parts: s.array(s.object({}, [], { description: 'One part: form A or form B (no nested parts).' }), {
      description: `0.93.0, form C: SEVERAL parts, e.g. \`[{ fromSurah: 35, toSurah: 35 }, { fromSurah: 62, toSurah: 66 }]\` (سورة فاطر + من الجمعة إلى التحريم). 1 to ${MAX_RANGE_PARTS} parts, each of form A or B; no other field beside \`parts\`; two parts may not share an ayah (400 REVISION_RANGE_PARTS_OVERLAP). A record fulfils such an assignment when it covers exactly the same ayahs (in one part or several).`,
    }),
  },
  [],
  { description: 'EXACTLY ONE of three forms (0.93.0: C = several parts). A: `{ unit, start, amount }` (+ `surah` for AYAHS; 0.89.0: the direction is the group\'s progression). B: `{ fromSurah, toSurah }`. The parts and values are validated by this module and by Module 22 (Quran Range Engine): REVISION_RANGE_FORM_INVALID, REVISION_UNIT_NOT_SUPPORTED, REVISION_SURAH_REQUIRED, REVISION_SURAH_NOT_ALLOWED and QURAN_RANGE_* errors are returned for an invalid range.' },
);

const assignmentParam = { id: { description: 'The assignment id.', example: ASSIGNMENT_ID, schema: s.uuid() } };
const recordParam = { id: { description: 'The record id.', example: RECORD_ID, schema: s.uuid() } };
const studentParam = { id: { description: 'The student id.', example: STUDENT_ID, schema: s.uuid() } };
const groupParam = { id: { description: 'The group id.', example: GROUP_ID, schema: s.uuid() } };

const NOT_ALLOWED: ErrorDoc = {
  status: 403,
  codes: ['ACCESS_DENIED', 'PASSWORD_CHANGE_REQUIRED', 'SMART_GUARD_NOT_SESSION_TEACHER', 'REVISION_NOT_SESSION_TEACHER', 'REVISION_READ_NOT_ALLOWED'],
  description: 'The caller lacks the permission or the scope (no reason is given; a group, session, assignment, record or student that does not exist is also 403 at the route guard), or must first change the initial password. REVISION_NOT_SESSION_TEACHER / SMART_GUARD_NOT_SESSION_TEACHER: the caller is not the Teacher assigned to the session. REVISION_READ_NOT_ALLOWED: only the session\'s Teacher or the School Manager of its school read a session\'s revision.',
};
const notFound = (codes: string[], description: string): ErrorDoc => ({ status: 404, codes, description });
const validation400 = (extra: string[] = []): ErrorDoc => ({
  status: 400,
  codes: ['REVISION_RANGE_REQUIRED', 'REVISION_RANGE_FORM_INVALID', 'REVISION_UNIT_NOT_SUPPORTED', 'REVISION_SURAH_REQUIRED', 'REVISION_SURAH_NOT_ALLOWED', 'REVISION_RECORDS_REQUIRED', 'REVISION_TOO_MANY_RECORDS', 'REVISION_INVALID_RECORD', 'REVISION_REASON_TOO_LONG', 'REVISION_STUDENT_REQUIRED', 'REVISION_RANGE_PARTS_INVALID', 'REVISION_RANGE_PARTS_OVERLAP', 'QURAN_RANGE_UNIT_INVALID', 'QURAN_RANGE_DIRECTION_INVALID', 'QURAN_RANGE_AMOUNT_INVALID', 'QURAN_RANGE_START_INVALID', ...extra],
  description: 'The request is invalid (including an invalid range, which Module 22 rejects).',
});
const business422 = (codes: string[], description: string): ErrorDoc => ({ status: 422, codes, description });

const teacherAuth = (permissionId: string, scope: string, extra = ''): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['TEACHER'],
  scope,
  enforcement: `Authorization Engine permission with the MANAGEMENT/GROUP scope resolver (Module 20; the group is loaded server-side), then the application requires the Teacher assigned to the session.${extra} A School Manager has NO permission to record, correct or define assignments.`,
  permissionId,
  decision: 'APPROVED',
  reference: REFERENCE,
});
const op = (o: OperationDoc): OperationDoc => o;

const AYAH_EXAMPLE = { globalPosition: 1, surah: 1, ayah: 1, text: 'Example official text ۝١', firstPage: 1, firstLine: 2, lastPage: 1, lastLine: 2, juz: 1, quarter: 1, hizb: 1, startsRubMarker: false };
/** The Quran selection answer: Module 21's own contract (the `QuranAyah` schema), the SAME in Memorization and Revision. */
const quranAyahsOperation: OperationDoc = {
  method: 'get',
  path: '/ayahs',
  operationId: 'getRevisionAyahs',
  summary: 'The Quran ayahs for the revision selection',
  description:
    'A paginated list of the ayahs of the approved Quran edition (Madinah Mushaf, Hafs from Asim) in canonical order (surah, then ayah; `sort=-globalPosition` reverses it), for the revision selection interface. The data is read through the public contract of Module 21 (the only source of Quran data): the same complete dataset, the same identifiers (`surah`, `ayah`, `globalPosition`, page, line, juz, quarter) and the exact official text as `GET /quran/surahs/{surah}/ayahs`. It is NOT filtered by any student progress and has no student-specific structure. The same data is returned by the Memorization and the Revision operation: Revision chooses its own range types (Module 28) but not a different Quran. Readable by every authenticated role through the existing `quran.structure.read` permission. Quran text is not localized; only error messages follow the request language.',
  authorization: {
    authentication: 'required',
    roles: [...QURAN_READ_ROLES],
    scope: 'None: global reference data (no organization, school or ownership).',
    enforcement: 'Authorization Engine permission `quran.structure.read` (unscoped, granted to every assignable role); no new permission. The data cannot be changed through this endpoint.',
    permissionId: QuranPermissions.READ,
    decision: 'APPROVED',
    reference: 'docs/AUTHORIZATION-MATRIX.md (Quran structure 21); docs/QURAN-STRUCTURE.md; docs/REVISION.md',
  },
  query: listQueryParameters(REVISION_AYAHS_SPEC),
  success: { status: 200, description: 'A page of ayahs.', paginated: true, data: ref('QuranAyah'), example: AYAH_EXAMPLE },
  errors: [
    { status: 403, codes: ['ACCESS_DENIED', 'PASSWORD_CHANGE_REQUIRED'], description: 'The caller has no role that may read the Quran structure, or the account must first change its initial password.' },
    { status: 404, codes: ['QURAN_DATASET_NOT_IMPORTED'], description: 'The Quran dataset has not been imported yet.' },
  ],
};

/** OpenAPI contract of `/revision` (`revision-routes.ts`). Module 28: revision. */
export const revisionApiDoc: ModuleApiDoc = {
  moduleId: '28',
  mountPath: '/revision',
  tag: {
    name: 'Revision',
    description:
      `The next-session revision assignment and the students' revision records. The session's Teacher defines the assignment of the NEXT session during the current session and may modify or cancel it only while that session is IN_PROGRESS; afterwards it is final. A collective (GROUP-mode) group has ONE shared assignment; an INDIVIDUAL group has one per student. An assignment stays available for the next actual session: a cancelled, rescheduled or Teacher-absent session never discards it. Only the assigned Teacher records revision, through Smart Guard WITHOUT GPS since 0.94.0 (Teacher of the session and time window only; at most ${MAX_BATCH_RECORDS} records per request, atomic); a School Manager cannot record or correct. Overlapping ranges are valid and every record is independent. The Teacher may correct a record until 30 minutes after the session's scheduled end; the original is kept in an append-only history. Nothing is ever deleted. Reminders are NOT sent here (that is for Modules 31-34).`,
  },
  schemas: {
    RevisionRange: rangeSchema, RevisionAssignment: assignmentSchema, RevisionRecord: recordSchema, SessionRevision: sessionSchema, RevisionBatchResult: batchSchema, RevisionCorrectionResult: correctionSchema,
    RevisionSyllabus: syllabusSchema, RevisionRepeat: repeatSchema, RevisionSetSyllabusResult: setSyllabusResultSchema, RevisionSessionRepeats: sessionRepeatsSchema,
  },
  operations: [
    quranAyahsOperation,
    op({
      method: 'get', path: '/students/:id/records', operationId: 'listStudentRevisionRecords', summary: 'A student\'s revision records',
      description: 'A paginated list of the student\'s revision records, by the session\'s start, newest first by default. Read access: the **School Manager** of the student\'s school and the student\'s own **Parent** (linked children only). A Student has no direct read access in this module.',
      authorization: { authentication: 'required', roles: ['SCHOOL_MANAGER', 'PARENT'], scope: 'SCHOOL_MANAGER: the student\'s school. PARENT: only their own linked children.', enforcement: 'Authorization Engine permission with the role-aware MANAGEMENT/STUDENT scope resolver (Module 19).', permissionId: RevisionPermissions.READ_STUDENT, decision: 'APPROVED', reference: REFERENCE },
      pathParams: studentParam,
      query: listQueryParameters(REVISION_LIST_SPEC),
      success: { status: 200, description: 'A page of the student\'s records.', paginated: true, data: ref('RevisionRecord'), example: recordExample() },
      errors: [NOT_ALLOWED],
    }),
    op({
      method: 'put', path: '/assignments/:id', operationId: 'modifyRevisionAssignment', summary: 'Modify an assignment (assigned Teacher, during its defining session)',
      description: 'Changes the range of an assignment, only while the session in which it was defined is still IN_PROGRESS. After that session ends the assignment is final and immutable. The change is kept in an append-only history.',
      authorization: teacherAuth(RevisionPermissions.MANAGE_ASSIGNMENT, 'The ACTIVE group of the assignment (loaded server-side) the caller teaches.'),
      pathParams: assignmentParam,
      request: { description: 'The new range.', schema: s.object({ range: rangeField }, ['range']), examples: { change: { summary: 'Change the range', value: { range: requestExample } } } },
      success: { status: 200, description: 'The updated assignment.', data: ref('RevisionAssignment'), example: assignmentExample() },
      errors: [
        validation400(),
        NOT_ALLOWED,
        notFound(['REVISION_ASSIGNMENT_NOT_FOUND'], 'The assignment does not exist.'),
        business422(['REVISION_ASSIGNMENT_WINDOW_CLOSED', 'REVISION_ASSIGNMENT_CANCELLED', 'REVISION_REPEAT_REQUIRED', 'REVISION_SYLLABUS_ACTIVE', 'QURAN_RANGE_EXCEEDS_QURAN'], 'The defining session is no longer in progress (the assignment is final), the assignment is cancelled, the entire original assignment must be repeated, or (0.93.0) a revision syllabus is active for the group / student (the assignment then comes from the syllabus).'),
      ],
    }),
    op({
      method: 'post', path: '/assignments/:id/cancel', operationId: 'cancelRevisionAssignment', summary: 'Cancel an assignment (assigned Teacher, during its defining session)',
      description: 'Cancels an assignment, only while the session in which it was defined is still IN_PROGRESS. It is kept with status CANCELLED and its history; nothing is deleted. After that session ends the assignment is final.',
      authorization: teacherAuth(RevisionPermissions.MANAGE_ASSIGNMENT, 'The ACTIVE group of the assignment (loaded server-side) the caller teaches.'),
      pathParams: assignmentParam,
      success: { status: 200, description: 'The cancelled assignment.', data: ref('RevisionAssignment'), example: assignmentExample({ status: 'CANCELLED' }) },
      errors: [NOT_ALLOWED, notFound(['REVISION_ASSIGNMENT_NOT_FOUND'], 'The assignment does not exist.'), business422(['REVISION_ASSIGNMENT_WINDOW_CLOSED', 'REVISION_ASSIGNMENT_CANCELLED'], 'The defining session is no longer in progress, or the assignment is already cancelled.')],
    }),
    // ---------------------------------------------------------------------------------------------- 0.93.0: revision syllabus
    op({
      method: 'get', path: '/groups/:id/syllabi', operationId: 'listRevisionSyllabi', summary: 'The active revision syllabi of a group',
      description: 'The ACTIVE revision syllabi of the group, oldest first: the ONE syllabus of a GROUP-mode (collective) group (`studentId` null) and/or one per student of an INDIVIDUAL group. Empty = no syllabus: the Teacher defines the revision assignments. Read by the **School Manager** of the group\'s school and the group\'s **Teacher**.',
      authorization: { authentication: 'required', roles: ['SCHOOL_MANAGER', 'TEACHER'], scope: 'SCHOOL_MANAGER: a group of their school. TEACHER: a group they teach.', enforcement: 'Authorization Engine permission with the MANAGEMENT/GROUP scope resolver (Module 20).', permissionId: RevisionPermissions.READ_SESSION, decision: 'APPROVED', reference: REFERENCE },
      pathParams: groupParam,
      success: { status: 200, description: 'The active syllabi.', data: s.array(ref('RevisionSyllabus')), example: [syllabusExample()] },
      errors: [NOT_ALLOWED],
    }),
    op({
      method: 'put', path: '/groups/:id/syllabus', operationId: 'setRevisionSyllabus', summary: 'Define or change a revision syllabus (School Manager)',
      description: `Only the **School Manager** of the group's school sets the revision syllabus: of the whole group (GROUP mode: no \`studentId\`) or of one student (INDIVIDUAL group: \`studentId\` required, the student must be in the group). \`range\` is the whole syllabus in any revision range form, including several parts (form C), and takes the group's progression; \`unit\` + \`amount\` (1-${MAX_SYLLABUS_AMOUNT}) is the portion of each session. While a syllabus is ACTIVE the Teacher does not define revision assignments (422 REVISION_SYLLABUS_ACTIVE): when a session of the group is COMPLETED the system gives the next portion as the assignment of the next session (a SYLLABUS assignment; Modules 31-34 tell the Parents about it exactly as about any assignment), or the same assignment again when the Teacher marked a repeat in that session (SYLLABUS_REPEAT). Nothing moves after a session in which no revision at all was recorded for the subject: the assignment then stays for the next actual session. A portion may continue into the next part; the last one may be shorter; after the end the syllabus starts again from its beginning. PAGES count the ayahs that begin on a page; a position inside a page / quarter / surah counts the rest of it as the first unit. Changing a syllabus takes effect from the next portion: the position is kept when the range covers the same ayahs in the same order, otherwise it starts from the beginning. Every change is kept in an append-only history.`,
      authorization: { authentication: 'required', roles: ['SCHOOL_MANAGER'], scope: 'A group of the School Manager\'s school (loaded server-side).', enforcement: 'Authorization Engine permission with the MANAGEMENT/GROUP scope resolver (Module 20), then the application requires the School Manager of the group\'s school.', permissionId: RevisionPermissions.MANAGE_SYLLABUS, decision: 'APPROVED', reference: REFERENCE },
      pathParams: groupParam,
      request: {
        description: 'The syllabus.',
        schema: s.object(
          {
            studentId: s.uuid({ description: 'INDIVIDUAL group only (required there): the student.' }),
            range: rangeField,
            unit: s.string({ enum: REVISION_UNITS, example: 'PAGES', description: 'The unit of each session\'s portion (validated by the application: 400 REVISION_SYLLABUS_UNIT_INVALID).' }),
            amount: s.integer({ example: 2, description: `How many units each session (1-${MAX_SYLLABUS_AMOUNT}; validated by the application: 400 REVISION_SYLLABUS_AMOUNT_INVALID).` }),
          },
          ['range'],
        ),
        examples: { group: { summary: 'Collective group: فاطر + الجمعة → التحريم, two pages a session', value: syllabusRequestExample } },
      },
      success: { status: 200, description: 'The syllabus after the change.', data: ref('RevisionSetSyllabusResult'), example: { outcome: 'CREATED', syllabus: syllabusExample() } },
      errors: [
        validation400(['REVISION_SYLLABUS_UNIT_INVALID', 'REVISION_SYLLABUS_AMOUNT_INVALID']),
        { ...NOT_ALLOWED, codes: [...NOT_ALLOWED.codes, 'REVISION_SYLLABUS_NOT_ALLOWED'] },
        business422(['REVISION_GROUP_ASSIGNMENT_NO_STUDENT', 'REVISION_STUDENT_NOT_IN_GROUP', 'REVISION_SYLLABUS_GROUP_NOT_ACTIVE', 'QURAN_RANGE_EXCEEDS_QURAN'], 'A collective group has one syllabus (no student), the student is not in the group, the group is archived, or the range goes past the Quran.'),
        { status: 409, codes: ['REVISION_CONCURRENT_CHANGE'], description: 'The same syllabus was set at the same time; try again.' },
      ],
    }),
    op({
      method: 'post', path: '/groups/:id/syllabus/stop', operationId: 'stopRevisionSyllabus', summary: 'Stop a revision syllabus (School Manager)',
      description: 'The **School Manager** of the group\'s school stops the syllabus of the group (no `studentId`) or of one student (INDIVIDUAL group). From then on the Teacher defines the revision assignments again. The syllabus is kept (STOPPED) with its history; the assignments it gave stay as they are.',
      authorization: { authentication: 'required', roles: ['SCHOOL_MANAGER'], scope: 'A group of the School Manager\'s school (loaded server-side).', enforcement: 'Authorization Engine permission with the MANAGEMENT/GROUP scope resolver (Module 20), then the application requires the School Manager of the group\'s school.', permissionId: RevisionPermissions.MANAGE_SYLLABUS, decision: 'APPROVED', reference: REFERENCE },
      pathParams: groupParam,
      request: { description: 'Whose syllabus.', schema: s.object({ studentId: s.uuid({ description: 'INDIVIDUAL group only (required there).' }) }, []), examples: { group: { summary: 'Collective group', value: {} } } },
      success: { status: 200, description: 'The stopped syllabus.', data: ref('RevisionSyllabus'), example: syllabusExample({ status: 'STOPPED' }) },
      errors: [
        { status: 400, codes: ['REVISION_STUDENT_REQUIRED'], description: 'An INDIVIDUAL group needs the student.' },
        { ...NOT_ALLOWED, codes: [...NOT_ALLOWED.codes, 'REVISION_SYLLABUS_NOT_ALLOWED'] },
        notFound(['REVISION_SYLLABUS_NOT_FOUND'], 'There is no active syllabus for the group / student.'),
        business422(['REVISION_GROUP_ASSIGNMENT_NO_STUDENT'], 'A collective group has one syllabus (no student).'),
      ],
    }),
    op({
      method: 'put', path: '/records/:id', operationId: 'correctRevisionRecord', summary: 'Correct a record (assigned Teacher, during the same session)',
      description: 'The Teacher assigned to the session corrects the range of a record of that session until 30 minutes after its scheduled end (through Smart Guard, no GPS since 0.94.0; 422 *_CORRECTION_WINDOW_CLOSED after that). After that the record is immutable. The original value and every correction stay in an append-only history; nothing is overwritten silently or deleted. A School Manager cannot correct. The same ayahs again change nothing (outcome UNCHANGED).',
      authorization: teacherAuth(RevisionPermissions.CORRECT, 'The ACTIVE group of the record (loaded server-side) the caller teaches; plus Smart Guard.', ' Smart Guard (Module 25) checks ownership and the time window (0.94.0: no GPS).'),
      pathParams: recordParam,
      request: {
        description: 'The corrected range and an optional reason (a GPS reading may still be sent; it is ignored since 0.94.0).',
        schema: s.object({ gps: GPS_DOC, range: rangeField, reason: s.string({ maxLength: MAX_REASON_LENGTH, nullable: true, description: 'Optional (at most 500 characters).' }) }, ['range']),
        examples: { fix: { summary: 'Correct the range', value: { gps: { latitude: 30.0444, longitude: 31.2357, accuracyMeters: 8 }, range: requestExample } } },
      },
      success: { status: 200, description: 'The record after the correction.', data: ref('RevisionCorrectionResult'), example: { outcome: 'CORRECTED', record: recordExample({ matchesAssignment: false }) } },
      errors: [
        validation400(),
        NOT_ALLOWED,
        notFound(['REVISION_RECORD_NOT_FOUND'], 'The record does not exist.'),
        business422(['SMART_GUARD_OUTSIDE_SESSION_WINDOW', 'SMART_GUARD_SESSION_CANCELLED', 'SMART_GUARD_SCHOOL_NOT_ACTIVE', 'REVISION_CORRECTION_WINDOW_CLOSED', 'REVISION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT', 'QURAN_RANGE_EXCEEDS_QURAN'], 'Smart Guard refused the action, the session has ended (the record is final), or the correction would leave a different next assignment for a student who did not fulfil theirs.'),
      ],
    }),
  ],
};
