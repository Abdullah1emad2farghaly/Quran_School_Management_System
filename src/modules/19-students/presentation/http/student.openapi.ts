import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type OperationDoc } from '../../../04-validation-api/public';
import { StudentPermissions } from '../../application/services/student-authorization';
import { STUDENT_GENDERS } from '../../domain/value-objects/student-gender';
import { STUDENT_STATUSES } from '../../domain/value-objects/student-status';
import { STUDENT_LIST_SPEC } from './student-routes';

const STUDENT_ID = '2b7f9a40-5c18-4d63-8e02-6a1d3c9f7b85';
const PARENT_ID = '5d8e2a14-7b36-4c09-9f21-a8c4e6b0d173';
const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const ORG_ID = '7c1d5e93-2b8a-4f60-a1d4-9e3b6c0f8a21';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const UNIT_ID = '1e9d4c7b-0a62-4b8f-9c35-d7f1a2b6e840';
const HISTORY_ID = 'e4c2a8b1-93d7-4f06-a5b8-1d70c6e39f42';

const REFERENCE = 'docs/AUTHORIZATION-MATRIX.md (Students 19); docs/STUDENTS.md';
const MANAGER_ENFORCEMENT =
  'Enforced by the Authorization Engine (deny by default): the caller must hold the SCHOOL_MANAGER role AND an active manager link to the student\'s school (loaded server-side, never from the request). ORGANIZATION_MANAGER and MAIN_ADMIN have no Student permission.';

const schoolManager = (permissionId: string, scope: string): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['SCHOOL_MANAGER'],
  scope,
  enforcement: MANAGER_ENFORCEMENT,
  permissionId,
  decision: 'APPROVED',
  reference: REFERENCE,
});

const NOT_ALLOWED: ErrorDoc = { status: 403, codes: ['ACCESS_DENIED', 'PASSWORD_CHANGE_REQUIRED'], description: 'The caller lacks the permission or the scope (no reason is given), or the account must first change its initial password.' };
const notFound: ErrorDoc = { status: 404, codes: ['STUDENT_NOT_FOUND'], description: 'The Student does not exist.' };

const addressSchema = s.object(
  {
    administrativeUnitId: s.uuid({ nullable: true, example: UNIT_ID, description: 'The administrative unit (Module 41) of the Parent\'s address, which follows the school the Parent was registered through.' }),
    villageName: s.string({ nullable: true, description: 'Free text: the village / locality typed for the Parent.', example: 'برمشا' }),
    since: s.dateTime({ description: 'When this address became the Parent\'s current one.' }),
  },
  ['administrativeUnitId', 'villageName', 'since'],
);

const studentSchema = s.object(
  {
    id: s.uuid(),
    schoolId: s.uuid({ description: 'The Student\'s ONE school. Never changes in V1 (no transfer).' }),
    organizationId: s.uuid({ description: 'The organization of the school.' }),
    parentId: s.uuid({ description: 'The Student\'s ONE Parent (Module 17). Never changes in V1.' }),
    fullName: s.string({ description: 'At least three parts; the second and third parts are the Parent\'s first and second names.', example: 'عمر أحمد محمد' }),
    nationalId: s.string({ description: 'The Egyptian National ID: exactly 14 digits, unique across the whole system. Never changes in V1.', example: '30001010123456' }),
    gender: { type: 'string', nullable: true, enum: [...STUDENT_GENDERS, null], description: 'MALE or FEMALE. Required for every student registered since 0.80.0; null only for a student registered before that whose gender was never set (set it with `PATCH /students/{id}`).', example: 'MALE' },
    joinDate: s.string({ format: 'date', description: 'The join date (business date, Africa/Cairo).', example: '2026-10-18' }),
    status: s.string({ enum: STUDENT_STATUSES, description: 'ACTIVE, INACTIVE or ARCHIVED (final).' }),
    address: ref('StudentAddress'),
    createdAt: s.dateTime(),
    updatedAt: s.dateTime(),
  },
  ['id', 'schoolId', 'organizationId', 'parentId', 'fullName', 'nationalId', 'gender', 'joinDate', 'status', 'address', 'createdAt', 'updatedAt'],
);

const teacherStudentSchema = s.object(
  {
    id: s.uuid(),
    schoolId: s.uuid(),
    fullName: s.string({ example: 'عمر أحمد محمد' }),
    joinDate: s.string({ format: 'date', example: '2026-10-18' }),
    status: s.string({ enum: STUDENT_STATUSES }),
  },
  ['id', 'schoolId', 'fullName', 'joinDate', 'status'],
  { description: 'What a TEACHER receives: no National ID, no Parent reference, no address.' },
);

const historySchema = s.object(
  {
    id: s.uuid(),
    studentId: s.uuid(),
    action: s.string({ enum: ['REGISTERED', 'DETAILS_UPDATED', 'STATUS_CHANGED'] }),
    actorId: s.uuid(),
    occurredAt: s.dateTime(),
    reason: s.string({ nullable: true }),
    // Not an `enum`: in OpenAPI 3.0 a nullable enum must list `null` itself, which the schema helper cannot express; the values are documented instead.
    previousStatus: s.string({ nullable: true, description: 'ACTIVE, INACTIVE or ARCHIVED; null when no status applies (registration, corrections).' }),
    newStatus: s.string({ nullable: true, description: 'ACTIVE, INACTIVE or ARCHIVED; null for a correction of the name or join date.' }),
    previousFullName: s.string({ nullable: true }),
    newFullName: s.string({ nullable: true }),
    previousGender: { type: 'string', nullable: true, enum: [...STUDENT_GENDERS, null] },
    newGender: { type: 'string', nullable: true, enum: [...STUDENT_GENDERS, null] },
    previousJoinDate: s.string({ nullable: true, format: 'date' }),
    newJoinDate: s.string({ nullable: true, format: 'date' }),
    previousNationalId: s.string({ nullable: true, description: '0.81.0: the National ID before a correction; null when it did not change.' }),
    newNationalId: s.string({ nullable: true, description: '0.81.0: the corrected National ID; null when it did not change.' }),
  },
  ['id', 'studentId', 'action', 'actorId', 'occurredAt', 'reason', 'previousStatus', 'newStatus', 'previousFullName', 'newFullName', 'previousGender', 'newGender', 'previousJoinDate', 'newJoinDate', 'previousNationalId', 'newNationalId'],
);

const addressExample = { administrativeUnitId: UNIT_ID, villageName: 'برمشا', since: '2026-10-18T09:30:00.000Z' };
/** 0.78.0: the FULL view of the read endpoints: the Student plus their current group. */
const studentWithGroupSchema = s.object(
  {
    ...(studentSchema.properties ?? {}),
    groupId: s.uuid({ nullable: true, description: 'The group the student is currently in (open assignment period, this school); null when in no group.' }),
    groupName: s.string({ nullable: true, description: 'The name of that group; null when the student is in no group.', example: 'حلقة الفجر' }),
  },
  [...(studentSchema.required ?? []), 'groupId', 'groupName'],
  { description: 'A Student with their current group.' },
);
const studentReadExample = (overrides: Record<string, unknown> = {}): Record<string, unknown> => studentExample({ groupId: '33333333-3333-4333-8333-333333333333', groupName: 'حلقة الفجر', ...overrides });
const studentExample = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: STUDENT_ID,
  schoolId: SCHOOL_ID,
  organizationId: ORG_ID,
  parentId: PARENT_ID,
  fullName: 'عمر أحمد محمد',
  nationalId: '30001010123456',
  gender: 'MALE',
  joinDate: '2026-10-18',
  status: 'ACTIVE',
  address: addressExample,
  createdAt: '2026-10-18T09:30:00.000Z',
  updatedAt: '2026-10-18T09:30:00.000Z',
  ...overrides,
});

const studentIdParam = { id: { description: 'The Student id.', example: STUDENT_ID, schema: s.uuid() } };
const parentIdParam = { parentId: { description: 'The Parent id (the Parent record id, not the user id).', example: '2d6e1c35-7b0a-4f19-8e43-5a9c3b7d1f20', schema: s.uuid() } };
const schoolIdParam = { schoolId: { description: 'The school id.', example: SCHOOL_ID, schema: s.uuid() } };

const validationErrors: ErrorDoc = {
  status: 400,
  codes: ['INVALID_STUDENT_NAME', 'INVALID_STUDENT_NATIONAL_ID', 'INVALID_STUDENT_JOIN_DATE', 'INVALID_STUDENT_GENDER', 'INVALID_STUDENT_REASON', 'STUDENT_UPDATE_EMPTY', 'STUDENT_NATIONAL_ID_REASON_REQUIRED'],
  description:
    'The name has fewer than three parts or is longer than 200 characters, the National ID is not exactly 14 digits, the join date is not a real YYYY-MM-DD date, the reason is too long, an update carries nothing to change, or a National ID correction has no reason.',
};
const concurrent: ErrorDoc = { status: 409, codes: ['STUDENT_CONCURRENT_MODIFICATION'], description: 'A concurrent update could not be resolved; retry.' };
const archivedErrors: ErrorDoc = { status: 422, codes: ['STUDENT_ARCHIVED', 'STUDENT_INVALID_STATUS_TRANSITION'], description: 'The action is not allowed in the Student\'s current status (an ARCHIVED student is read-only and final).' };

const reasonRequest = (summary: string) => ({
  description: 'An optional free-text reason (at most 500 characters), kept in the Student history.',
  schema: s.object({ reason: s.string({ maxLength: 500, nullable: true, example: 'انتقل الطالب إلى خارج المنطقة' }) }, []),
  examples: { withReason: { summary, value: { reason: 'انتقل الطالب إلى خارج المنطقة' } } },
});

const lifecycleOperation = (name: 'deactivate' | 'reactivate' | 'archive', permission: string, from: string, to: string, extra: string, errors: ErrorDoc[]): OperationDoc => ({
  method: 'post',
  path: `/:id/${name}`,
  operationId: `${name}Student`,
  summary: `${name[0]!.toUpperCase()}${name.slice(1)} a Student (${from} → ${to})`,
  description: `${extra} The change, its reason, the actor and the time are kept in the Student history, and a StudentStatusChanged event is published. Students are never deleted.`,
  authorization: schoolManager(permission, 'The Student\'s school (the caller must be its active manager; loaded server-side).'),
  pathParams: studentIdParam,
  request: reasonRequest(`${name} with a reason`),
  success: { status: 200, description: `The Student after the change.`, data: ref('Student'), example: studentExample({ status: to }) },
  errors: [NOT_ALLOWED, notFound, validationErrors, ...errors],
});

/** OpenAPI contract of `/students` (`student-routes.ts`). Module 19: students. */
export const studentApiDoc: ModuleApiDoc = {
  moduleId: '19',
  mountPath: '/students',
  tag: {
    name: 'Students',
    description:
      'Student registration by the School Manager (0.88.0: with the Parent\'s phone and a four-part name; the Parent is found, linked or created), globally unique National ID, reads by the School Manager, the Student\'s own Parent and a Teacher of the Student\'s group, corrections, and the ACTIVE / INACTIVE / ARCHIVED lifecycle with history.',
  },
  operations: [
    {
      method: 'post',
      path: '/',
      operationId: 'registerStudent',
      summary: 'Register a Student with the Parent\'s phone (finds, links or creates the Parent)',
      description:
        '0.88.0 (owner decision of 2026-12-14): there is no Parent registration endpoint; the School Manager registers a Student of THEIR school with the Student\'s FOUR-part name, the National ID, the gender and the Parent\'s phone, all or nothing. ' +
        '**Name:** exactly four parts; a compound name such as «عبد الله» or «صلاح الدين» is ONE part. Parts 2-4 are the Parent\'s three-part name. ' +
        '**Parent:** found by the phone. An existing account must carry that same three-part name (`PARENT_IDENTITY_CONFLICT` otherwise), be active (`PARENT_ACCOUNT_INACTIVE`) and belong to this school\'s organization (`PARENT_ORGANIZATION_CONFLICT`); a Parent of the organization not linked to the school yet is linked to it. ' +
        'No account with that phone: a new login account is created (initial password derived from the phone, mandatory change at the first sign-in), with the PARENT role, the Parent (address = the school\'s administrative unit + the optional `villageName`) and the school link. `villageName` is used ONLY for a new Parent. ' +
        '**Same child twice:** the Parent must not already have a child with the same first name (any school, any status): `STUDENT_DUPLICATE_CHILD_NAME`. ' +
        '**National ID:** exactly 14 digits, unique across the WHOLE system (every organization, school and status); the error never says who holds it. ' +
        '**Gender:** REQUIRED, `MALE` or `FEMALE`. **Join date:** optional, defaults to today (Africa/Cairo). The response is the Student plus `parentAccountCreated` and `parentLinkedToSchool`. ' +
        'The caller must hold both `students.student.create` and `parents.parent.create` on the school.',
      authorization: schoolManager(StudentPermissions.CREATE, 'The school named in the body (the caller must be its active manager). `parents.parent.create` on the same school is checked too.'),
      request: {
        description: 'The school, the Student\'s four-part name, National ID and gender, the Parent\'s phone, and optionally the join date and the village (new Parent only).',
        schema: s.object(
          {
            schoolId: s.uuid({ example: SCHOOL_ID }),
            fullName: s.string({ maxLength: 1000, description: 'EXACTLY four parts (a compound name is one part); parts 2-4 are the Parent\'s three-part name.', example: 'عمر أحمد محمد علي' }),
            nationalId: s.string({ maxLength: 40, description: 'Exactly 14 digits (Arabic-Indic digits are accepted and converted).', example: '30001010123456' }),
            gender: s.string({ enum: STUDENT_GENDERS, maxLength: 20, description: 'REQUIRED: `MALE` or `FEMALE` (case-insensitive).', example: 'MALE' }),
            joinDate: s.string({ maxLength: 40, nullable: true, description: 'YYYY-MM-DD. Optional.', example: '2026-10-18' }),
            parentPhone: s.string({ maxLength: 40, description: 'The Parent\'s phone, any accepted format (normalized to E.164).', example: '01001234567' }),
            villageName: s.string({ maxLength: 200, nullable: true, description: 'Optional free text: the village / locality of a NEW Parent (ignored for an existing Parent).', example: 'برمشا' }),
          },
          ['schoolId', 'fullName', 'nationalId', 'gender', 'parentPhone'],
        ),
        examples: {
          minimal: { summary: 'Without a join date or village', value: { schoolId: SCHOOL_ID, fullName: 'عمر أحمد محمد علي', nationalId: '30001010123456', gender: 'MALE', parentPhone: '01001234567' } },
          compoundName: { summary: 'A compound first name, with the village', value: { schoolId: SCHOOL_ID, fullName: 'عبد الله صلاح الدين محمد علي', nationalId: '30001010123456', gender: 'MALE', parentPhone: '01001234567', villageName: 'برمشا', joinDate: '2026-10-18' } },
        },
      },
      success: {
        status: 201,
        description: 'The Student was registered (ACTIVE) under the Parent found, linked or created.',
        data: ref('StudentRegistration'),
        example: studentExample({ fullName: 'عمر أحمد محمد علي', parentAccountCreated: true, parentLinkedToSchool: true }),
      },
      errors: [
        {
          status: 400,
          codes: [...validationErrors.codes, 'STUDENT_NAME_NOT_FOUR_PARTS', 'INVALID_PARENT_NAME', 'INVALID_PHONE_NUMBER', 'INVALID_PARENT_ADDRESS'],
          description: `${validationErrors.description} 0.88.0: the name is not exactly four parts (or its Parent part is not a valid three-part name), the Parent's phone is malformed, or the village is invalid.`,
        },
        NOT_ALLOWED,
        {
          status: 409,
          codes: ['STUDENT_NATIONAL_ID_CONFLICT', 'STUDENT_DUPLICATE_CHILD_NAME', 'PARENT_IDENTITY_CONFLICT', 'PARENT_ORGANIZATION_CONFLICT', 'PARENT_CONCURRENT_MODIFICATION', 'USER_PHONE_ALREADY_EXISTS', 'PARENT_SCHOOL_ADDRESS_MISSING'],
          description: 'The National ID is already registered; the Parent already has a child with this first name; the phone belongs to an account with another name or in another organization; the school has no administrative unit; or a concurrent registration could not be resolved (retry).',
        },
        { status: 422, codes: ['STUDENT_SCHOOL_NOT_ACTIVE', 'STUDENT_PARENT_NOT_LINKED_TO_SCHOOL', 'PARENT_ACCOUNT_INACTIVE'], description: 'The school does not exist or is not ACTIVE, the Parent\'s account is deactivated, or the Parent\'s link to the school ended concurrently.' },
      ],
    },
    {
      method: 'get',
      path: '/mine',
      operationId: 'listOwnChildren',
      summary: 'The caller\'s own children',
      description: 'A Parent lists the Students linked to THEIR Parent record (any status; filter with `filter[status]`). No id is accepted: the Parent is the one of the verified token. A Parent cannot change anything about a Student. **Search (0.86.0):** `search` finds by name (every word typed must appear, part of a word is enough; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal); the total counts the matches only.',
      authorization: {
        authentication: 'required',
        roles: ['PARENT'],
        scope: 'The caller\'s own Parent record (derived from the access token).',
        enforcement: 'Authorization Engine permission (unscoped); the Parent record is looked up by the verified user id, never by a client-supplied id.',
        permissionId: StudentPermissions.LIST_OWN_CHILDREN,
        decision: 'APPROVED',
        reference: REFERENCE,
      },
      query: listQueryParameters(STUDENT_LIST_SPEC),
      success: { status: 200, description: 'A page of the caller\'s children, each with `groupId` / `groupName` (current group, null when none).', paginated: true, data: ref('StudentWithGroup'), example: studentReadExample() },
      errors: [NOT_ALLOWED],
    },
    {
      method: 'get',
      path: '/schools/:schoolId',
      operationId: 'listSchoolStudents',
      summary: 'List the Students of a school',
      description: 'A paginated list of the Students of the school in any status (filter with `filter[status]`, e.g. `ACTIVE,INACTIVE`), newest first by default (`sort=createdAt`, `joinDate` or `fullName`, `-` for descending). **Search (0.86.0):** `search` finds by name (every word typed must appear, part of a word is enough; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal); the total counts the matches only.',
      authorization: schoolManager(StudentPermissions.LIST, 'The school in the path (the caller must be its active manager).'),
      pathParams: schoolIdParam,
      query: listQueryParameters(STUDENT_LIST_SPEC),
      success: { status: 200, description: 'A page of Students, each with `groupId` / `groupName`: the group the student is currently in (null when in no group).', paginated: true, data: ref('StudentWithGroup'), example: studentReadExample() },
      errors: [NOT_ALLOWED],
    },
    {
      method: 'get',
      path: '/parents/:parentId',
      operationId: 'listParentStudents',
      summary: 'List the Students of one Parent',
      description: 'A School Manager lists the Students of a Parent (any status; filter with `filter[status]`), but ONLY those in the schools the caller actively manages: a Parent linked to several schools never exposes the children of a school the caller does not manage. The Parent must be linked to at least one school the caller manages, otherwise the request is denied. Newest first by default (`sort=createdAt`, `joinDate` or `fullName`, `-` for descending). **Search (0.86.0):** `search` finds by name (every word typed must appear, part of a word is enough; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal); the total counts the matches only.',
      authorization: schoolManager(StudentPermissions.LIST_BY_PARENT, 'A Parent linked to a school the caller actively manages (proven by the Module 17 MANAGEMENT/PARENT scope resolver from server data).'),
      pathParams: parentIdParam,
      query: listQueryParameters(STUDENT_LIST_SPEC),
      success: { status: 200, description: 'A page of the Parent\'s Students in the caller\'s schools, each with `groupId` / `groupName`.', paginated: true, data: ref('StudentWithGroup'), example: studentReadExample() },
      errors: [NOT_ALLOWED],
    },
    {
      method: 'get',
      path: '/:id',
      operationId: 'getStudent',
      summary: 'Get one Student',
      description:
        'Read access is granted by role and relationship, all proven from server data: the **School Manager** of the Student\'s school; the **Parent** of the Student (own children only); a **Teacher** actively linked to the Student\'s school whose group the Student is in (the Teacher receives the minimal view: no National ID, no Parent reference, no address). Anyone else is `403 ACCESS_DENIED`, including a Student that does not exist for a non-manager.',
      authorization: {
        authentication: 'required',
        roles: ['SCHOOL_MANAGER', 'PARENT', 'TEACHER'],
        scope: 'SCHOOL_MANAGER: the Student\'s school. PARENT: the Student\'s own Parent. TEACHER: a group assigned to them that contains the Student (supplied by Module 20; denied for every Teacher until it exists).',
        enforcement: 'Authorization Engine permission with a role-aware MANAGEMENT/STUDENT scope resolver that answers true only on positive proof for the role being checked. No other role has any Student permission.',
        permissionId: StudentPermissions.READ,
        decision: 'APPROVED',
        reference: REFERENCE,
      },
      pathParams: studentIdParam,
      // The body is the full student (School Manager, Parent) or the minimal view (Teacher): documented as `anyOf` both.
      success: { status: 200, description: 'The Student: the full view with `groupId` / `groupName` (School Manager, the Student\'s Parent) or the minimal Teacher view (unchanged).', data: { anyOf: [ref('StudentWithGroup'), ref('StudentTeacherView')] }, example: studentReadExample() },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'get',
      path: '/:id/history',
      operationId: 'getStudentHistory',
      summary: 'The Student\'s change history',
      description: 'Registration, corrections and lifecycle changes, oldest first: who did it, when, what changed, the previous value and the reason. Rows are never updated or deleted.',
      authorization: schoolManager(StudentPermissions.READ_HISTORY, 'The Student\'s school (the caller must be its active manager).'),
      pathParams: studentIdParam,
      success: {
        status: 200,
        description: 'The history entries.',
        data: s.array(ref('StudentHistoryEntry')),
        example: [{ id: HISTORY_ID, studentId: STUDENT_ID, action: 'REGISTERED', actorId: USER_ID, occurredAt: '2026-10-18T09:30:00.000Z', reason: null, previousStatus: null, newStatus: 'ACTIVE', previousFullName: null, newFullName: 'عمر أحمد محمد', previousGender: null, newGender: 'MALE', previousJoinDate: null, newJoinDate: '2026-10-18', previousNationalId: null, newNationalId: null }],
      },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'patch',
      path: '/:id',
      operationId: 'updateStudent',
      summary: 'Correct a Student\'s name, gender, join date and/or National ID',
      description:
        'Corrects the name, the gender, the join date and/or (0.81.0) the National ID of an ACTIVE or INACTIVE Student; the previous values stay in the history. A new name must keep the Parent\'s first and second names as its second and third parts. A corrected National ID must still be 14 digits and unique in the whole system (`STUDENT_NATIONAL_ID_CONFLICT`, the other student is never revealed) and needs a `reason` (`STUDENT_NATIONAL_ID_REASON_REQUIRED`), kept in the history. The **Parent and the school never change** (no transfer and no automatic move to another Parent in V1; they are ignored if sent). A value equal to the current one changes nothing. An ARCHIVED Student is read-only.',
      authorization: schoolManager(StudentPermissions.UPDATE, 'The Student\'s school (the caller must be its active manager).'),
      pathParams: studentIdParam,
      request: {
        description: 'The corrected name, gender, join date and/or National ID (at least one). Sending the gender also sets it for a student registered before 0.80.0 that has none.',
        schema: s.object(
          {
            fullName: s.string({ maxLength: 1000, example: 'عمر أحمد محمد' }),
            gender: s.string({ enum: STUDENT_GENDERS, maxLength: 20, example: 'FEMALE' }),
            joinDate: s.string({ maxLength: 40, example: '2026-10-20' }),
            nationalId: s.string({ maxLength: 40, description: '0.81.0: the corrected National ID (14 digits; Arabic-Indic digits accepted). Requires `reason`.', example: '30001010123457' }),
            reason: s.string({ nullable: true, maxLength: 500, description: '0.81.0: why the details are corrected; REQUIRED when the National ID changes. Kept in the history.', example: 'خطأ في كتابة الرقم القومي' }),
          },
          [],
        ),
        examples: {
          correctJoinDate: { summary: 'Correct the join date', value: { joinDate: '2026-10-20' } },
          correctNationalId: { summary: 'Correct the National ID (with a reason)', value: { nationalId: '30001010123457', reason: 'خطأ في كتابة الرقم القومي' } },
        },
      },
      success: { status: 200, description: 'The Student after the change.', data: ref('Student'), example: studentExample({ joinDate: '2026-10-20' }) },
      errors: [
        validationErrors,
        NOT_ALLOWED,
        notFound,
        { status: 409, codes: ['STUDENT_CONCURRENT_MODIFICATION', 'STUDENT_NATIONAL_ID_CONFLICT'], description: 'A concurrent update could not be resolved (retry), or the corrected National ID already belongs to another student.' },
        { status: 422, codes: ['STUDENT_NAME_PARENT_MISMATCH', 'STUDENT_ARCHIVED'], description: 'The new name does not carry the Parent\'s first and second names as its second and third parts, or the Student is ARCHIVED.' },
      ],
    },
    lifecycleOperation('deactivate', StudentPermissions.DEACTIVATE, 'ACTIVE', 'INACTIVE', 'Moves an ACTIVE Student to INACTIVE (for example a temporary stop).', [concurrent, archivedErrors]),
    lifecycleOperation('reactivate', StudentPermissions.REACTIVATE, 'INACTIVE', 'ACTIVE', 'Moves an INACTIVE Student back to ACTIVE, only while the school is ACTIVE and the Parent is still linked to it. An ARCHIVED Student can never be reactivated.', [
      concurrent,
      { status: 422, codes: ['STUDENT_SCHOOL_NOT_ACTIVE', 'STUDENT_PARENT_NOT_LINKED_TO_SCHOOL', 'STUDENT_ARCHIVED', 'STUDENT_INVALID_STATUS_TRANSITION'], description: 'The school is not ACTIVE, the Parent relationship is no longer valid, or the Student is not INACTIVE.' },
    ]),
    lifecycleOperation('archive', StudentPermissions.ARCHIVE, 'ACTIVE or INACTIVE', 'ARCHIVED', 'Archives the Student: the record, its National ID and its history are kept forever, and the Student becomes read-only. Archiving is final in V1.', [concurrent, archivedErrors]),
  ],
  schemas: {
    StudentAddress: addressSchema,
    Student: studentSchema,
    StudentWithGroup: studentWithGroupSchema,
    StudentRegistration: s.object(
      {
        ...(studentSchema.properties ?? {}),
        parentAccountCreated: s.boolean({ description: 'True when a NEW login account was created for the Parent (initial password derived from the phone; must be changed at the first sign-in).' }),
        parentLinkedToSchool: s.boolean({ description: 'True when the Parent was linked to this school by this registration (a new Parent, or a Parent of the organization not linked to the school yet).' }),
      },
      [...(studentSchema.required ?? []), 'parentAccountCreated', 'parentLinkedToSchool'],
      { description: '0.88.0: the registered Student and what happened to the Parent.' },
    ),
    StudentTeacherView: teacherStudentSchema,
    StudentHistoryEntry: historySchema,
  },
};
