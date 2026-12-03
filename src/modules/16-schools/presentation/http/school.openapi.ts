import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type OperationDoc } from '../../../04-validation-api/public';
import { SCHOOL_MANAGER_SOURCES } from '../../domain/entities/school-manager-assignment';
import { SCHOOL_STATUSES } from '../../domain/value-objects/school-status';
import { SchoolPermissions } from '../../application/services/school-authorization';
import { SCHOOL_LIST_SPEC } from './school-routes';

const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const ORG_ID = '7c1d5e93-2b8a-4f60-a1d4-9e3b6c0f8a21';
const UNIT_ID = '5d3a9e07-c812-4f46-b0a7-1e6c8d2f9a53';
const COUNTRY_ID = 'b2f0a8d1-5c34-4e7a-8d19-6a3c7e1f0b52';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const MANAGER_ID = 'e0c8a5d2-1f47-4b93-a6d8-5b2e7f1c9a30';

const REFERENCE = 'docs/AUTHORIZATION-MATRIX.md (Schools 16); docs/SCHOOLS.md';
const ENFORCEMENT =
  "Enforced by the Authorization Engine (deny by default): the caller must hold the ORGANIZATION_MANAGER role AND have an active manager link to the school's organization (the scope target is loaded server-side). MAIN_ADMIN has no school permission.";

/** An operation of the ORGANIZATION_MANAGER guarded by a registered permission. */
const orgManager = (permissionId: string, scope: string): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['ORGANIZATION_MANAGER'],
  scope,
  enforcement: ENFORCEMENT,
  permissionId,
  decision: 'APPROVED',
  reference: REFERENCE,
});

const NOT_ALLOWED: ErrorDoc = { status: 403, codes: ['ACCESS_DENIED'], description: 'The caller lacks the permission or the scope over this school (no reason is given).' };
const concurrent: ErrorDoc = { status: 409, codes: ['SCHOOL_CONCURRENT_MODIFICATION'], description: 'A concurrent update could not be resolved; retry.' };
const notFound: ErrorDoc = { status: 404, codes: ['SCHOOL_NOT_FOUND'], description: 'The school does not exist.' };
const gpsErrors: ErrorDoc = {
  status: 400,
  codes: ['INVALID_GPS_COORDINATES', 'GPS_ACCURACY_EXCEEDS_LIMIT'],
  description: 'Latitude/longitude out of range, or the GPS accuracy is worse than 20 meters.',
};
const unitErrors: ErrorDoc[] = [
  { status: 400, codes: ['ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH', 'ADMINISTRATIVE_UNIT_INACTIVE', 'ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE'], description: "The administrative unit is not of the organization's country, is inactive, or belongs to a scheme that is not the country's active one." },
  { status: 404, codes: ['ADMINISTRATIVE_UNIT_NOT_FOUND'], description: 'The administrative unit does not exist.' },
];
const addressErrors: ErrorDoc[] = [
  {
    status: 400,
    codes: ['INVALID_SCHOOL_NAME', 'INVALID_GPS_COORDINATES', 'GPS_ACCURACY_EXCEEDS_LIMIT', 'SCHOOL_COUNTRY_MISMATCH', 'SCHOOL_ADMINISTRATIVE_UNIT_REQUIRED', 'INVALID_PARENT_ADDRESS'],
    description: "A business validation failed (name, GPS, country, the required administrative unit or the locality text).",
  },
  ...unitErrors,
];

const gpsSchema = s.object(
  {
    latitude: s.number({ description: 'Degrees, -90 to 90 (range enforced by the service: `INVALID_GPS_COORDINATES`).', example: 30.0444 }),
    longitude: s.number({ description: 'Degrees, -180 to 180 (range enforced by the service).', example: 31.2357 }),
    accuracyMeters: s.number({ description: 'Reported GPS accuracy; must be 20 meters or better (`GPS_ACCURACY_EXCEEDS_LIMIT` otherwise).', example: 8 }),
  },
  ['latitude', 'longitude', 'accuracyMeters'],
);
const gpsExample = { latitude: 30.0444, longitude: 31.2357, accuracyMeters: 8 };

const schoolExample = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: SCHOOL_ID,
  code: 'SC-000001',
  name: 'Al-Huda Quran School',
  status: 'ACTIVE',
  organizationId: ORG_ID,
  countryId: COUNTRY_ID,
  villageName: null,
  gps: gpsExample,
  administrativeUnitId: UNIT_ID,
  administrativeUnit: null,
  createdBy: USER_ID,
  applicantUserId: null,
  applicantName: null,
  decidedBy: null,
  decidedAt: null,
  rejectionReason: null,
  createdAt: '2026-10-15T09:30:00.000Z',
  updatedAt: '2026-10-15T09:30:00.000Z',
  ...overrides,
});

const managerExample = {
  id: MANAGER_ID,
  schoolId: SCHOOL_ID,
  userId: USER_ID,
  source: 'APPROVAL',
  assignedAt: '2026-10-15T10:00:00.000Z',
  assignedBy: USER_ID,
  revokedAt: null,
  revokedBy: null,
  isActive: true,
};

const schoolIdParam = { id: { description: 'The school id.', example: SCHOOL_ID, schema: s.uuid() } };

const schoolForm = (extra: Readonly<Record<string, ReturnType<typeof s.string>>>) =>
  s.object(
    {
      name: s.string({ maxLength: 200, example: 'Al-Huda Quran School' }),
      countryId: s.uuid({ nullable: true, description: "Optional; when sent it must equal the organization's country (`SCHOOL_COUNTRY_MISMATCH`)." }),
      administrativeUnitId: s.uuid({ example: UNIT_ID, description: "REQUIRED: the LAST FORMAL administrative unit chosen from Module 41 (the one whose `nextStep` is `ENTER_LOCALITY`), of the organization's country; validated server-side (`ADMINISTRATIVE_UNIT_*`). The locality the user types afterwards (village, ezba, nagaa, neighborhood, any local name) is NOT a unit: send it as `villageName`. The old governorate/center fields no longer exist." }),
      villageName: s.string({ nullable: true, maxLength: 200, description: 'Optional free text: the locality typed after the last formal level.' }),
      gps: ref('Gps'),
      ...extra,
    },
    ['name', 'administrativeUnitId', 'gps'],
  );

const statusChange = (
  action: 'deactivate' | 'reactivate',
  permissionId: string,
  summary: string,
  description: string,
  resultStatus: string,
): OperationDoc => ({
  method: 'post',
  path: `/:id/${action}`,
  operationId: `${action}School`,
  summary,
  description,
  authorization: orgManager(permissionId, "The school's organization."),
  pathParams: schoolIdParam,
  success: { status: 200, description: `The school, now ${resultStatus}.`, data: ref('School'), example: schoolExample({ status: resultStatus }) },
  errors: [
    NOT_ALLOWED,
    notFound,
    concurrent,
    { status: 422, codes: ['SCHOOL_INVALID_STATUS_TRANSITION', 'SCHOOL_ORGANIZATION_INACTIVE'], description: 'The school is not in a status this change applies to, or its organization is inactive.' },
  ],
});

const managerSchema = s.object(
  {
    id: s.uuid(),
    schoolId: s.uuid(),
    userId: s.uuid(),
    source: s.string({ enum: SCHOOL_MANAGER_SOURCES }),
    assignedAt: s.dateTime(),
    assignedBy: s.uuid(),
    revokedAt: s.dateTime({ nullable: true }),
    revokedBy: s.uuid({ nullable: true }),
    isActive: s.boolean(),
  },
  ['id', 'schoolId', 'userId', 'source', 'assignedAt', 'assignedBy', 'revokedAt', 'revokedBy', 'isActive'],
);

/** 0.72.0: an assignment with the manager's account as stored by Module 08 (never a password, token or other account detail). */
const managerUserSchema = s.object(
  {
    id: s.uuid(),
    fullName: s.string({ nullable: true, description: 'The account\'s current three-part name, or null when it has none.' }),
    phone: s.string({ description: 'E.164.' }),
    isActive: s.boolean({ description: 'The account\'s own state.' }),
  },
  ['id', 'fullName', 'phone', 'isActive'],
);
const managerViewSchema = s.object(
  {
    id: s.uuid(),
    schoolId: s.uuid(),
    userId: s.uuid(),
    source: s.string({ enum: SCHOOL_MANAGER_SOURCES }),
    assignedAt: s.dateTime(),
    assignedBy: s.uuid(),
    revokedAt: s.dateTime({ nullable: true }),
    revokedBy: s.uuid({ nullable: true }),
    isActive: s.boolean({ description: 'true for the current assignment; false for an ended one.' }),
    user: { ...managerUserSchema, nullable: true, description: 'The manager\'s account, or null when it no longer exists.' },
  },
  ['id', 'schoolId', 'userId', 'source', 'assignedAt', 'assignedBy', 'revokedAt', 'revokedBy', 'isActive', 'user'],
);
const managerUserExample = { id: USER_ID, fullName: 'محمد أحمد علي', phone: '+201001234567', isActive: true };

/** OpenAPI contract of `/schools` (`school-routes.ts`). Module 16: schools (no Main/Sub distinction; every school starts PENDING). */
export const schoolApiDoc: ModuleApiDoc = {
  moduleId: '16',
  mountPath: '/schools',
  tag: { name: 'Schools', description: 'School creation and public submission, the approval workflow, GPS correction and manager assignment.' },
  operations: [
    {
      method: 'post',
      path: '/',
      operationId: 'createSchool',
      summary: 'Create a school',
      description:
        "Creates a PENDING school in the given organization with a gap-free code (`SC-000001`...). It grants the creator nothing; the organization's manager approves it later (`POST /schools/{id}/approve`). The name is unique within the organization. The school takes its organization's country.",
      authorization: orgManager(SchoolPermissions.CREATE, 'The organization named in the body.'),
      request: {
        description: 'The organization and the school with its address and GPS.',
        schema: s.object({ organizationId: s.uuid({ example: ORG_ID }), school: schoolForm({}) }, ['organizationId', 'school']),
        examples: {
          school: {
            summary: 'A school',
            value: { organizationId: ORG_ID, school: { name: 'Al-Huda Quran School', administrativeUnitId: UNIT_ID, gps: gpsExample } },
          },
        },
      },
      success: { status: 201, description: 'The school was created (PENDING).', data: ref('School'), example: schoolExample({ status: 'PENDING' }) },
      errors: [
        ...addressErrors,
        NOT_ALLOWED,
        { status: 409, codes: ['SCHOOL_NAME_ALREADY_EXISTS', 'SCHOOL_CONCURRENT_MODIFICATION'], description: 'The name is already used in the organization, or a concurrent update could not be resolved.' },
        { status: 422, codes: ['SCHOOL_ORGANIZATION_INACTIVE'], description: 'The organization is inactive.' },
      ],
    },
    {
      method: 'post',
      path: '/submissions',
      operationId: 'submitSchool',
      summary: 'Submit a school request (public)',
      description:
        "Public form for a new school of an ACTIVE organization. The school is created PENDING and grants nothing until the organization's manager approves it. Login is optional: without a token a new account is created for the applicant with the password the applicant typed in the form (`applicant.password`, required in that case; the phone is not verified at this point); with a token the applicant is the logged-in user. A per-IP abuse limit applies. A token that is sent must be valid.",
      authorization: {
        authentication: 'optional',
        roles: [],
        scope: 'None. The applicant gets no role until the request is approved.',
        enforcement: 'Public endpoint with an optional Bearer token and a per-client-IP abuse limit (10 requests per hour).',
        permissionId: null,
        decision: 'PROVISIONAL',
        reference: REFERENCE,
      },
      request: {
        description: 'The applicant, the organization and the school with its address and GPS.',
        schema: s.object(
          {
            applicant: s.object(
              {
                name: s.string({ maxLength: 200, example: 'Mona Hassan' }),
                phone: s.string({ maxLength: 40, example: '+201002345678' }),
                password: s.string({
                  minLength: 4,
                  maxLength: 12,
                  description:
                    'The password of the NEW account (4-12 characters, Master Specification §23). Required when the caller is not logged in; ignored when a valid access token is sent (the account already exists). Never returned or logged.',
                  example: 'Pass1234',
                }),
              },
              ['name', 'phone'],
            ),
            organizationId: s.uuid({ example: ORG_ID }),
            school: schoolForm({}),
          },
          ['applicant', 'organizationId', 'school'],
        ),
        examples: {
          submission: {
            summary: 'A school request',
            value: {
              applicant: { name: 'Mona Hassan', phone: '+201002345678', password: 'Pass1234' },
              organizationId: ORG_ID,
              school: { name: 'Al-Huda Branch', administrativeUnitId: UNIT_ID, gps: gpsExample },
            },
          },
        },
      },
      success: {
        status: 201,
        description: 'The request was created (PENDING).',
        data: ref('SchoolSubmission'),
        example: {
          school: schoolExample({ code: 'SC-000002', name: 'Al-Huda Branch', status: 'PENDING', applicantUserId: USER_ID, applicantName: 'Mona Hassan' }),
          applicant: { userId: USER_ID, accountCreated: true },
        },
      },
      errors: [
        {
          status: 400,
          codes: ['INVALID_APPLICANT_NAME', 'INVALID_PHONE_NUMBER', 'INVALID_PASSWORD', 'INVALID_SCHOOL_NAME', 'INVALID_GPS_COORDINATES', 'GPS_ACCURACY_EXCEEDS_LIMIT', 'SCHOOL_COUNTRY_MISMATCH', 'PARENT_ADDRESS_COUNTRY_MISMATCH', 'INVALID_GEOGRAPHY_HIERARCHY', 'GEOGRAPHY_NODE_INACTIVE'],
          description: 'A business validation failed.',
        },
        { status: 404, codes: ['GEOGRAPHY_NODE_NOT_FOUND', 'ORGANIZATION_NOT_FOUND'], description: 'The governorate or the organization does not exist.' },
        {
          status: 409,
          codes: ['SCHOOL_NAME_ALREADY_EXISTS', 'USER_PHONE_ALREADY_EXISTS', 'SCHOOL_APPLICANT_IDENTITY_MISMATCH', 'SCHOOL_CONCURRENT_MODIFICATION'],
          description: 'The name is taken, or the phone belongs to an existing account and the applicant is not logged in as that account.',
        },
        { status: 422, codes: ['SCHOOL_ORGANIZATION_INACTIVE', 'SCHOOL_MANAGER_NOT_ELIGIBLE'], description: 'The organization is inactive, or the logged-in applicant is not eligible.' },
      ],
      rateLimited: true,
    },
    {
      method: 'get',
      path: '/',
      operationId: 'listSchools',
      summary: 'List the schools the caller may see',
      description:
        "A paginated list limited to the session's ACTIVE ENTITY, read server-side from the verified session and re-validated on every request: an Organization Manager receives ONLY the schools of the organization the session acts in (never those of another organization the account also administers); a School Manager only the selected school; a Region Manager only the schools of the active assignment's area. No request parameter can change that scope. The scope is applied in the database query, before filters, `search`, counting and paging, so `meta.total` counts only those schools. Only the FIRST sort field is applied. Filters (they only narrow inside that scope): `filter[status]` (comma-separated list allowed), `filter[countryId]`, `filter[administrativeUnitId]` and `filter[includeDescendants]=true` (also returns schools classified under any descendant unit; requires `filter[administrativeUnitId]`, otherwise 400). `search`: a substring of the school name OR of its code (case-insensitive).",
      authorization: {
        authentication: 'required',
        roles: ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER'],
        scope: "The caller's own organizations or school (derived from the caller's manager links, never from the request).",
        enforcement: 'Authorization Engine permission (unscoped); the list itself is limited to the caller\'s own links by the application service.',
        permissionId: SchoolPermissions.LIST,
        decision: 'APPROVED',
        reference: REFERENCE,
      },
      query: listQueryParameters(SCHOOL_LIST_SPEC),
      success: { status: 200, description: 'A page of schools.', paginated: true, data: ref('School'), example: schoolExample() },
      errors: [NOT_ALLOWED],
    },
    {
      method: 'get',
      path: '/:id',
      operationId: 'getSchool',
      summary: 'Get one school',
      description: "Returns the school to the manager of its organization or to its own school manager. Anyone else gets 403.",
      authorization: {
        authentication: 'required',
        roles: ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER'],
        scope: "The manager of the school's organization, or the active manager of that exact school.",
        enforcement: ENFORCEMENT.replace('MAIN_ADMIN has no school permission.', 'A SCHOOL_MANAGER is covered only for their own school.'),
        permissionId: SchoolPermissions.READ,
        decision: 'APPROVED',
        reference: REFERENCE,
      },
      pathParams: schoolIdParam,
      success: { status: 200, description: 'The school.', data: ref('School'), example: schoolExample() },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'get',
      path: '/:id/dashboard',
      operationId: 'getSchoolDashboard',
      summary: "School Manager dashboard: general counts and today's attendance",
      description: [
        "0.76.0. One school's general counts and TODAY's attendance progress, computed only from data the system has persisted (no estimate, no mock). Not paginated; nothing is written.",
        '',
        '**Date and time.** Schools have no timezone of their own: the system-wide business timezone `Africa/Cairo` is used. `date` is the Cairo business date of `generatedAt` (the server clock, never the browser). A session is counted when its `occurrenceDate` is `date` and its SCHEDULED start is at or before `generatedAt`.',
        '',
        "**General statistics** (database `COUNT(*)`, this school only): `activeStudents` = students whose status is ACTIVE (INACTIVE and ARCHIVED are not counted); `activeTeachers` = Teachers with an ACTIVE link to the school (ended links are not counted); `activeGroups` = groups whose status is ACTIVE (ARCHIVED groups are not counted); `groupsWithOpenSession` = groups that have a class session whose status is IN_PROGRESS right now, each group once (0.77.2: OPEN, the 15 minutes before the start, is NOT counted; COMPLETED and CANCELLED are not counted).",
        '',
        "**Which sessions count.** This school's class sessions of `date` whose scheduled start is at or before `generatedAt`. A session whose start is still in the future is left out COMPLETELY: its Teacher and its students are neither present, absent nor pending and are not in any total. Occurrences that have no session row (a group without a Teacher, a session the system has not created) are not invented. CANCELLED sessions: see each block.",
        '',
        "**Present / absent / pending.** Only a persisted attendance record decides: `PRESENT` -> present, `ABSENT` -> absent, no record -> pending. A missing record is NEVER an absence, whether the session has started or ended, and the dashboard never creates a record. The only absences the system writes by itself are the existing Module 26 rules for the Teacher (a session COMPLETED without a check-in; a session the Teacher cancels); they are counted once persisted. Students are never marked absent automatically. Attendance has no other status.",
        '',
        "**teacherAttendance** counts teacher-SESSION occurrences: one per started, non-cancelled session (the Teacher assigned to that session), so a Teacher with three sessions today counts three times; no record -> pending. A CANCELLED session counts ONLY when an `ABSENT` record of its Teacher is persisted (the cancellation workflow records it when the Teacher cancels), as an absence; without one it is left out (no absence is inferred, no pending). The denominator is the number of these occurrences, never the number of registered Teachers.",
        '',
        "**studentAttendance** counts each student ONCE per day; CANCELLED sessions are left out. A session concerns exactly the students whose assignment period in its group covers its scheduled start (assigned at or before it and not unassigned at or before it, from the group assignment history; a move ends the old period and starts the new one at the moment it is made). A student moved before the start counts in the new group's session, not the old one; moved after the start, in the old one. A record of a student who was not in the group at that instant is ignored (a record never decides membership). A member who is not ACTIVE now and has no record is not expected. If the history puts a student in two of today's sessions (moved between them), the student is still counted once: with the status of the latest of those sessions that has a record, pending when none has one.",
        '',
        '**Totals and percentages.** `total = present + absent + pending`. `presentPercentage = present / total * 100` and `absentPercentage = absent / total * 100`, rounded half-up to 2 decimals; both are 0 when `total` is 0 (an empty day: no session yet, or none scheduled). Pending is never added to absent.',
        '',
        "**Access.** The School Manager for their ACTIVE school and the Organization Manager for a school of their ACTIVE organization. The Region Manager is NOT served by this endpoint (0.77.2, postponed); MAIN_ADMIN has no school permission. Any other school id, a session without a selected entity and any other role get 403 before anything is read.",
      ].join('\n'),
      authorization: {
        authentication: 'required',
        roles: ['SCHOOL_MANAGER', 'ORGANIZATION_MANAGER'],
        scope: "The school in the path: the School Manager's active school; a school of the Organization Manager's active organization.",
        enforcement:
          "Enforced by the Authorization Engine (deny by default) with the school scope resolver, which loads the school server-side and compares it with the session's ACTIVE role and ENTITY (never a client claim); the dashboard service then serves only SCHOOL_MANAGER and ORGANIZATION_MANAGER and re-checks the entity before reading (the Region Manager, whom `schools.school.read` admits elsewhere, is refused here). MAIN_ADMIN has no school permission.",
        permissionId: SchoolPermissions.READ,
        decision: 'APPROVED',
        reference: REFERENCE,
      },
      pathParams: schoolIdParam,
      success: {
        status: 200,
        description: "The counts and today's attendance progress.",
        data: ref('SchoolDashboard'),
        example: {
          schoolId: SCHOOL_ID,
          school: { id: SCHOOL_ID, code: 'SC-000001', name: 'Al-Huda Quran School', status: 'ACTIVE' },
          date: '2026-12-01',
          timeZone: 'Africa/Cairo',
          generatedAt: '2026-12-01T08:00:00.000Z',
          statistics: { activeStudents: 200, activeTeachers: 9, activeGroups: 12, groupsWithOpenSession: 3 },
          teacherAttendance: { present: 8, absent: 2, pending: 1, total: 11, presentPercentage: 72.73, absentPercentage: 18.18 },
          studentAttendance: { present: 15, absent: 3, pending: 2, total: 20, presentPercentage: 75, absentPercentage: 15 },
        },
      },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'post',
      path: '/:id/approve',
      operationId: 'approveSchool',
      summary: 'Approve a PENDING school',
      description:
        'In ONE transaction: the school becomes ACTIVE, the requester (when there is one) becomes its manager, the SCHOOL_MANAGER role is assigned when not already held, history is written and the events are published. Nothing changes if any part fails.',
      authorization: orgManager(SchoolPermissions.APPROVE, "The school's organization."),
      pathParams: schoolIdParam,
      success: {
        status: 200,
        description: 'The school is ACTIVE; `manager` is the requester\'s link, or null when the school was created by an organization manager.',
        data: ref('SchoolApproval'),
        example: { school: schoolExample({ decidedBy: USER_ID, decidedAt: '2026-10-15T10:00:00.000Z' }), manager: managerExample },
      },
      errors: [
        NOT_ALLOWED,
        notFound,
        concurrent,
        {
          status: 422,
          codes: ['SCHOOL_INVALID_STATUS_TRANSITION', 'SCHOOL_ORGANIZATION_INACTIVE', 'SCHOOL_MANAGER_NOT_ELIGIBLE'],
          description: "The school is not PENDING, its organization is inactive, or the requester's account is no longer eligible.",
        },
      ],
    },
    {
      method: 'post',
      path: '/:id/reject',
      operationId: 'rejectSchool',
      summary: 'Reject a PENDING school',
      description:
        'Rejects the request with a mandatory reason. REJECTED is terminal; the account and roles of the requester are untouched and the name is released. The `SchoolRejected` event is published for the notification (delivered by the notification modules).',
      authorization: orgManager(SchoolPermissions.REJECT, "The school's organization."),
      pathParams: schoolIdParam,
      request: {
        description: 'The reason for the rejection.',
        schema: s.object({ reason: s.string({ maxLength: 500, example: 'The GPS location does not match the stated address.' }) }, ['reason']),
        examples: { reject: { summary: 'Reject with a reason', value: { reason: 'The GPS location does not match the stated address.' } } },
      },
      success: {
        status: 200,
        description: 'The school is REJECTED.',
        data: ref('School'),
        example: schoolExample({ status: 'REJECTED', decidedBy: USER_ID, decidedAt: '2026-10-15T10:00:00.000Z', rejectionReason: 'The GPS location does not match the stated address.' }),
      },
      errors: [
        { status: 400, codes: ['INVALID_REJECTION_REASON'], description: 'The reason is empty after trimming or too long.' },
        NOT_ALLOWED,
        notFound,
        concurrent,
        { status: 422, codes: ['SCHOOL_INVALID_STATUS_TRANSITION', 'SCHOOL_ORGANIZATION_INACTIVE'], description: 'The school is not PENDING, or its organization is inactive.' },
      ],
    },
    statusChange('deactivate', SchoolPermissions.DEACTIVATE, 'Deactivate a school', 'Moves an ACTIVE school to INACTIVE (history and audit are kept).', 'INACTIVE'),
    statusChange('reactivate', SchoolPermissions.REACTIVATE, 'Reactivate a school', 'Moves an INACTIVE school back to ACTIVE.', 'ACTIVE'),
    {
      method: 'patch',
      path: '/:id/gps',
      operationId: 'correctSchoolGps',
      summary: 'Correct the GPS of a PENDING school',
      description: 'Only while the school is PENDING (the correction is audited). After approval the GPS is immutable (`SCHOOL_GPS_LOCKED`).',
      authorization: orgManager(SchoolPermissions.CORRECT_GPS, "The school's organization."),
      pathParams: schoolIdParam,
      request: {
        description: 'The corrected GPS reading.',
        schema: s.object({ gps: ref('Gps') }, ['gps']),
        examples: { gps: { summary: 'Corrected GPS', value: { gps: gpsExample } } },
      },
      success: { status: 200, description: 'The school with the corrected GPS.', data: ref('School'), example: schoolExample({ status: 'PENDING' }) },
      errors: [gpsErrors, NOT_ALLOWED, notFound, concurrent, { status: 422, codes: ['SCHOOL_GPS_LOCKED', 'SCHOOL_ORGANIZATION_INACTIVE'], description: 'The school is no longer PENDING, or its organization is inactive.' }],
    },
    {
      method: 'put',
      path: '/:id/administrative-unit',
      operationId: 'setSchoolAdministrativeUnit',
      summary: 'Change the administrative unit of a school',
      description: 'Changes the administrative unit (the address) of the school; a unit is always required. The unit must belong to the organization\'s country. Not allowed for REJECTED schools.',
      authorization: orgManager(SchoolPermissions.SET_ADMINISTRATIVE_UNIT, "The school's organization."),
      pathParams: schoolIdParam,
      request: {
        description: 'The new administrative unit (required).',
        schema: s.object({ administrativeUnitId: s.uuid({ example: UNIT_ID }) }, ['administrativeUnitId']),
        examples: { set: { summary: 'Set the unit', value: { administrativeUnitId: UNIT_ID } } },
      },
      success: { status: 200, description: 'The school with its administrative unit.', data: ref('School'), example: schoolExample({ administrativeUnitId: UNIT_ID }) },
      errors: [
        ...unitErrors,
        NOT_ALLOWED,
        notFound,
        concurrent,
        { status: 422, codes: ['SCHOOL_INVALID_STATUS_TRANSITION', 'SCHOOL_ORGANIZATION_INACTIVE'], description: 'The school is REJECTED, or its organization is inactive.' },
      ],
    },
    {
      method: 'get',
      path: '/:id/manager',
      operationId: 'getSchoolManager',
      summary: 'The current manager of the school',
      description:
        'The school\'s ACTIVE manager assignment with the manager\'s account (`user`: id, current name, phone, account state; null only if the account no longer exists), or `manager: null` when the school has no active manager. An ended assignment is never returned as current (see `/manager/history`). Only for a school of the session\'s ACTIVE organization (or of a Region Manager\'s ACTIVE assignment): another organization\'s school is 403. 0.72.0.',
      authorization: orgManager(SchoolPermissions.READ_MANAGER, "The school's organization (the session's active one)."),
      pathParams: schoolIdParam,
      success: {
        status: 200,
        description: 'The current manager, or null.',
        data: ref('CurrentSchoolManager'),
        example: { schoolId: SCHOOL_ID, manager: { ...managerExample, user: managerUserExample } },
      },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'get',
      path: '/:id/manager/history',
      operationId: 'getSchoolManagerHistory',
      summary: 'The manager assignment history of the school',
      description:
        'Every manager assignment of the school, ACTIVE and ended, oldest first (`isActive`, `assignedAt` / `assignedBy`, `revokedAt` / `revokedBy`), each with the manager\'s account (null only if it no longer exists). Not paginated (a school has few assignments). Same scope as `GET /schools/{id}/manager`. 0.72.0.',
      authorization: orgManager(SchoolPermissions.READ_MANAGER, "The school's organization (the session's active one)."),
      pathParams: schoolIdParam,
      success: {
        status: 200,
        description: 'The assignments, oldest first (empty when the school never had a manager).',
        data: s.array(ref('SchoolManagerView')),
        example: [
          { ...managerExample, isActive: false, revokedAt: '2026-10-16T08:00:00.000Z', revokedBy: USER_ID, user: managerUserExample },
          { ...managerExample, source: 'ASSIGNMENT', user: managerUserExample },
        ],
      },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'put',
      path: '/:id/manager',
      operationId: 'assignSchoolManager',
      summary: 'Assign the school manager',
      description:
        'Links an eligible user as the manager of the ACTIVE school and assigns the SCHOOL_MANAGER role when not already held. A school has at most one active manager; the history is kept.',
      authorization: orgManager(SchoolPermissions.ASSIGN_MANAGER, "The school's organization."),
      pathParams: schoolIdParam,
      request: {
        description: 'The user to assign.',
        schema: s.object({ userId: s.uuid({ example: USER_ID }) }, ['userId']),
        examples: { assign: { summary: 'Assign a manager', value: { userId: USER_ID } } },
      },
      success: { status: 200, description: 'The active manager link.', data: ref('SchoolManagerAssignment'), example: { ...managerExample, source: 'ASSIGNMENT' } },
      errors: [
        NOT_ALLOWED,
        notFound,
        { status: 409, codes: ['SCHOOL_ALREADY_HAS_MANAGER', 'SCHOOL_CONCURRENT_MODIFICATION'], description: 'The school already has an active manager, or a concurrent update could not be resolved.' },
        { status: 422, codes: ['SCHOOL_NOT_ACTIVE', 'SCHOOL_MANAGER_NOT_ELIGIBLE', 'SCHOOL_ORGANIZATION_INACTIVE'], description: 'The school is not ACTIVE, the user is not eligible, or the organization is inactive.' },
      ],
    },
    {
      method: 'delete',
      path: '/:id/manager',
      operationId: 'revokeSchoolManager',
      summary: 'End the active manager link',
      description: "Ends the school's active manager link (history is kept). The SCHOOL_MANAGER role is removed only when the user manages no other school.",
      authorization: orgManager(SchoolPermissions.REVOKE_MANAGER, "The school's organization."),
      pathParams: schoolIdParam,
      success: { status: 200, description: 'The ended manager link.', data: ref('SchoolManagerAssignment'), example: { ...managerExample, isActive: false, revokedAt: '2026-10-16T08:00:00.000Z', revokedBy: USER_ID } },
      errors: [
        NOT_ALLOWED,
        { status: 404, codes: ['SCHOOL_NOT_FOUND', 'SCHOOL_MANAGER_ASSIGNMENT_NOT_FOUND'], description: 'The school does not exist or has no active manager.' },
        concurrent,
      ],
    },
  ],
  schemas: {
    Gps: gpsSchema,
    School: s.object(
      {
        id: s.uuid(),
        code: s.string({ description: 'Gap-free code such as `SC-000001`.', example: 'SC-000001' }),
        name: s.string(),
        status: s.string({ enum: SCHOOL_STATUSES }),
        organizationId: s.uuid(),
        countryId: s.uuid({ description: "Always the organization's country." }),
        villageName: s.string({ nullable: true, description: 'Free text: the locality typed after the last formal level.' }),
        gps: ref('Gps'),
        administrativeUnitId: s.uuid({ nullable: true, description: 'The Module 41 administrative unit (the address). Always set for a new school; null only for a row stored before the unit became required.' }),
        administrativeUnit: ref('SchoolAdministrativeUnit'),
        createdBy: s.uuid({ description: 'The user who created the school or submitted the request.' }),
        applicantUserId: s.uuid({ nullable: true, description: 'The applicant of a public submission; null when an organization manager created the school.' }),
        applicantName: s.string({ nullable: true, description: "The applicant's name as submitted." }),
        decidedBy: s.uuid({ nullable: true }),
        decidedAt: s.dateTime({ nullable: true }),
        rejectionReason: s.string({ nullable: true }),
        createdAt: s.dateTime(),
        updatedAt: s.dateTime(),
      },
      ['id', 'code', 'name', 'status', 'organizationId', 'countryId', 'villageName', 'gps', 'administrativeUnitId', 'createdBy', 'applicantUserId', 'applicantName', 'decidedBy', 'decidedAt', 'rejectionReason', 'createdAt', 'updatedAt'],
    ),
    SchoolDivisionTypeRef: s.object(
      { id: s.uuid(), code: s.string(), name: s.string({ description: 'Localized real name (never a "Level N" label).' }), pluralName: s.string({ nullable: true }) },
      ['id', 'code', 'name', 'pluralName'],
    ),
    SchoolAdministrativeUnit: {
      ...s.object(
        {
          id: s.uuid(),
          name: s.string({ description: 'Localized name.' }),
          divisionType: ref('SchoolDivisionTypeRef'),
          country: s.object({ id: s.uuid(), iso2: s.string(), name: s.string() }, ['id', 'iso2', 'name']),
          path: s.array(s.object({ id: s.uuid(), name: s.string(), divisionType: ref('SchoolDivisionTypeRef') }, ['id', 'name', 'divisionType']), { description: 'Ancestors from the root down to the unit.' }),
        },
        ['id', 'name', 'divisionType', 'country', 'path'],
      ),
      nullable: true,
      description: 'The described administrative unit, or null when not classified. Present on reads and on the unit endpoint; absent in the immediate response of a submission (use `administrativeUnitId`).',
    },
    SchoolManagerAssignment: managerSchema,
    SchoolManagerView: managerViewSchema,
    CurrentSchoolManager: s.object(
      { schoolId: s.uuid(), manager: { ...managerViewSchema, nullable: true, description: 'The ACTIVE assignment with the manager\'s account, or null when the school has no active manager.' } },
      ['schoolId', 'manager'],
    ),
    SchoolManagerOrNone: { ...managerSchema, nullable: true, description: 'The manager link, or null when the school has no requester to promote.' },
    SchoolSubmission: s.object(
      { school: ref('School'), applicant: s.object({ userId: s.uuid(), accountCreated: s.boolean({ description: 'true when a new account was created for the applicant; never a password or token.' }) }, ['userId', 'accountCreated']) },
      ['school', 'applicant'],
    ),
    DashboardAttendance: s.object(
      {
        present: s.integer({ minimum: 0, description: 'Persisted PRESENT records.' }),
        absent: s.integer({ minimum: 0, description: 'Persisted ABSENT records (never inferred from a missing record).' }),
        pending: s.integer({ minimum: 0, description: 'Eligible occurrences without a record yet.' }),
        total: s.integer({ minimum: 0, description: 'present + absent + pending.' }),
        presentPercentage: s.number({ minimum: 0, maximum: 100, description: 'present / total * 100, rounded half-up to 2 decimals; 0 when total is 0.' }),
        absentPercentage: s.number({ minimum: 0, maximum: 100, description: 'absent / total * 100, rounded half-up to 2 decimals; 0 when total is 0.' }),
      },
      ['present', 'absent', 'pending', 'total', 'presentPercentage', 'absentPercentage'],
      { description: "Today's attendance progress up to `generatedAt` (future and cancelled sessions excluded)." },
    ),
    SchoolDashboard: s.object(
      {
        schoolId: s.uuid({ description: 'The school (the one in the path).' }),
        school: s.object(
          { id: s.uuid(), code: s.string({ example: 'SC-000001' }), name: s.string(), status: s.string({ enum: SCHOOL_STATUSES }) },
          ['id', 'code', 'name', 'status'],
        ),
        date: s.string({ format: 'date', description: 'The business date (Africa/Cairo) the attendance figures are for.' }),
        timeZone: s.string({ description: 'The business timezone used (system-wide; schools have none of their own).', example: 'Africa/Cairo' }),
        generatedAt: s.dateTime({ description: 'When the figures were computed (UTC). Sessions starting later are not counted.' }),
        statistics: s.object(
          {
            activeStudents: s.integer({ minimum: 0, description: 'Students of the school whose status is ACTIVE.' }),
            activeTeachers: s.integer({ minimum: 0, description: 'Teachers with an ACTIVE link to the school.' }),
            activeGroups: s.integer({ minimum: 0, description: 'Groups of the school whose status is ACTIVE.' }),
            groupsWithOpenSession: s.integer({
              minimum: 0,
              description: 'Groups of the school that have a class session whose status is IN_PROGRESS right now, each group once (how many sessions have actually started and are running). OPEN (the 15 minutes before the scheduled start), COMPLETED and CANCELLED are not counted (0.77.2).',
            }),
          },
          ['activeStudents', 'activeTeachers', 'activeGroups', 'groupsWithOpenSession'],
        ),
        teacherAttendance: ref('DashboardAttendance'),
        studentAttendance: ref('DashboardAttendance'),
      },
      ['schoolId', 'school', 'date', 'timeZone', 'generatedAt', 'statistics', 'teacherAttendance', 'studentAttendance'],
      { description: 'teacherAttendance counts one occurrence per eligible session; studentAttendance counts each expected student once.' },
    ),
    SchoolApproval: s.object({ school: ref('School'), manager: ref('SchoolManagerOrNone') }, ['school', 'manager']),
  },
};
