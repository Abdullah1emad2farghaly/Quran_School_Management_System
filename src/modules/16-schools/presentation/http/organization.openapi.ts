import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc } from '../../../04-validation-api/public';
import { ORGANIZATION_STATUSES, OrganizationPermissions } from '../../../13-organization-core/public';
import { SchoolPermissions } from '../../application/services/school-authorization';
import { ORGANIZATION_LIST_SPEC, ORGANIZATION_USERS_SPEC } from './organization-routes';

const ORG_ID = '7c1d5e93-2b8a-4f60-a1d4-9e3b6c0f8a21';
const COUNTRY_ID = 'b2f0a8d1-5c34-4e7a-8d19-6a3c7e1f0b52';
const UNIT_ID = '5d3a9e07-c812-4f46-b0a7-1e6c8d2f9a53';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const ASSIGNMENT_ID = '9a4e1c27-6b3d-4f58-a2e0-7c1b5d8f3a64';
const REGION_EXAMPLE = {
  id: ASSIGNMENT_ID,
  userId: USER_ID,
  organizationId: ORG_ID,
  administrativeUnitId: UNIT_ID,
  assignedAt: '2026-11-27T09:00:00.000Z',
  assignedBy: '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e11',
  revokedAt: null,
  revokedBy: null,
  active: true,
};
const regionAuthorization = (permissionId: string, scope: string): AuthorizationDoc => ({
  ...organizationManager(permissionId, scope),
  enforcement:
    'Enforced by the Authorization Engine (deny by default): the caller must hold the ORGANIZATION_MANAGER role, have an active manager link to exactly the organization in the path AND be acting in that organization (active entity). Nobody else, including a Region Manager, MAIN_ADMIN or the manager of another organization, may assign, revoke or list these assignments.',
  reference: 'docs/AUTHORIZATION-MATRIX.md, "Region Manager"; docs/REGION-MANAGER.md',
});
const ORGANIZATION_USER_EXAMPLE = { id: '8c2f5a17-3d4e-4b69-a1f0-7e9b2c4d6a38', fullName: 'محمد أحمد علي', phone: '+201001234567', linkedAs: ['TEACHER', 'PARENT'] };
const regionPathParams = { id: { description: 'The organization id.', example: ORG_ID, schema: s.uuid() } };

/** Who may do what with organizations: copied from docs/AUTHORIZATION-MATRIX.md ("Organization scope"), never invented. */
const organizationManager = (permissionId: string, scope: string): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['ORGANIZATION_MANAGER'],
  scope,
  enforcement:
    'Enforced by the Authorization Engine (deny by default): the caller must hold the ORGANIZATION_MANAGER role AND have an active manager link to exactly that organization. MAIN_ADMIN has no organization permission.',
  permissionId,
  decision: 'APPROVED',
  reference: 'docs/AUTHORIZATION-MATRIX.md, "Organization scope"; docs/ORGANIZATION.md',
});

/** Address and name validation answers shared by the registration endpoint. */
const registrationErrors: ErrorDoc[] = [
  {
    status: 400,
    codes: [
      'INVALID_APPLICANT_NAME',
      'INVALID_PHONE_NUMBER',
      'INVALID_PASSWORD',
      'INVALID_ORGANIZATION_NAME',
      'ORGANIZATION_COUNTRY_INVALID',
      'INVALID_ORGANIZATION_ADDRESS',
      'INVALID_PARENT_ADDRESS',
      'ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH',
      'ADMINISTRATIVE_UNIT_INACTIVE',
      'ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE',
    ],
    description: 'A business validation failed (name, phone, password policy, the required administrative unit or the locality text).',
  },
  { status: 404, codes: ['ADMINISTRATIVE_UNIT_NOT_FOUND'], description: 'The administrative unit does not exist.' },
  {
    status: 409,
    codes: ['ORGANIZATION_NAME_ALREADY_EXISTS', 'USER_PHONE_ALREADY_EXISTS', 'SCHOOL_APPLICANT_IDENTITY_MISMATCH'],
    description: 'The name is taken, or the phone belongs to an existing account and the applicant is not logged in as that account.',
  },
  { status: 422, codes: ['SCHOOL_MANAGER_NOT_ELIGIBLE'], description: 'The logged-in applicant\'s account is not active.' },
];

/** OpenAPI contract of `/organizations` (`organization-routes.ts`). Module 16 (Schools) owns the registration workflow. */
export const organizationApiDoc: ModuleApiDoc = {
  moduleId: '16',
  mountPath: '/organizations',
  tag: { name: 'Organizations', description: 'Register an organization and read the organizations the caller administers.' },
  operations: [
    {
      method: 'post',
      path: '/',
      operationId: 'registerOrganization',
      summary: 'Register an organization (public)',
      description:
        'Creates an ACTIVE organization with its country and address, and makes the applicant its ORGANIZATION_MANAGER (of THIS organization only). Login is optional: without a token a new account is created for the applicant with the password the applicant typed in the form (`applicant.password`, required in that case; the phone is not verified at this point); with a token the applicant is the logged-in user. The organization name is unique system-wide. A per-IP abuse limit applies.',
      authorization: {
        authentication: 'optional',
        roles: [],
        scope: 'None for the caller; the applicant becomes ORGANIZATION_MANAGER of the new organization only.',
        enforcement: 'Public endpoint with an optional Bearer token and a per-client-IP abuse limit (10 requests per hour). A token that is sent must be valid.',
        permissionId: null,
        decision: 'APPROVED',
        reference: 'docs/AUTHORIZATION-MATRIX.md, "Organization scope"; docs/SCHOOLS.md',
      },
      request: {
        description: 'The applicant and the organization with its own address: the administrative unit (Module 41, required; the organization\'s country is the unit\'s country) and an optional free-text locality.',
        schema: s.object(
          {
            applicant: s.object(
              {
                name: s.string({ maxLength: 200, example: 'Abdullah Emad Farghaly' }),
                phone: s.string({ maxLength: 40, example: '+201001234567' }),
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
            organization: s.object(
              {
                name: s.string({ maxLength: 200, example: 'Al-Noor Quran Foundation' }),
                administrativeUnitId: s.uuid({ example: UNIT_ID, description: 'REQUIRED: the LAST FORMAL administrative unit chosen from Module 41 (`nextStep = ENTER_LOCALITY`). The organization\'s country is the unit\'s country; there is no separate country field.' }),
                villageName: s.string({ nullable: true, maxLength: 200, description: 'Optional free text: the locality typed after the last formal level.' }),
              },
              ['name', 'administrativeUnitId'],
            ),
          },
          ['applicant', 'organization'],
        ),
        examples: {
          register: {
            summary: 'Register an organization',
            value: {
              applicant: { name: 'Abdullah Emad Farghaly', phone: '+201001234567', password: 'Pass1234' },
              organization: { name: 'Al-Noor Quran Foundation', administrativeUnitId: UNIT_ID },
            },
          },
        },
      },
      success: {
        status: 201,
        description: 'The organization was created.',
        data: ref('OrganizationRegistration'),
        example: {
          organization: {
            id: ORG_ID,
            code: 'ORG-000002',
            name: 'Al-Noor Quran Foundation',
            status: 'ACTIVE',
            countryId: COUNTRY_ID,
            address: { administrativeUnitId: UNIT_ID, villageName: null },
            createdAt: '2026-10-15T09:30:00.000Z',
            updatedAt: '2026-10-15T09:30:00.000Z',
          },
          applicant: { userId: USER_ID, accountCreated: true },
        },
      },
      errors: registrationErrors,
      rateLimited: true,
    },
    {
      method: 'get',
      path: '/',
      operationId: 'listOrganizations',
      summary: 'List the organization the session acts in',
      description:
        'A paginated list limited to the session\'s ACTIVE ENTITY: an Organization Manager receives ONLY the organization currently selected for the session (`POST /auth/switch-entity`), and only while they still administer it, never every organization the account administers. The active entity is read from the verified session and re-validated on every request; no request parameter can change it. A session with no selected organization receives an empty page (the Authorization Engine already refuses an entity-bound role without an entity). `total` counts only that organization. `sort` is validated against the whitelist but the endpoint currently applies no client-chosen ordering; the order is the service default. No filters or search are supported.',
      authorization: organizationManager(OrganizationPermissions.LIST, 'The organization the session acts in (its active entity), when the caller administers it (derived server-side from the session and the caller\'s own links).'),
      query: listQueryParameters(ORGANIZATION_LIST_SPEC),
      errors: [{ status: 403, codes: ['ACCESS_DENIED'], description: 'The caller is not an ORGANIZATION_MANAGER.' }],
      success: {
        status: 200,
        description: 'A page of organizations.',
        paginated: true,
        data: ref('Organization'),
        example: {
          id: ORG_ID,
          code: 'ORG-000002',
          name: 'Al-Noor Quran Foundation',
          status: 'ACTIVE',
          countryId: COUNTRY_ID,
          address: { administrativeUnitId: UNIT_ID, villageName: null },
          createdAt: '2026-10-15T09:30:00.000Z',
          updatedAt: '2026-10-15T09:30:00.000Z',
        },
      },
    },
    {
      method: 'get',
      path: '/lookup',
      operationId: 'getOrganizations',
      summary: 'The organizations a school submission may be sent to (public)',
      description:
        'Public, read-only lookup for the organization selector of the school submission form. Returns ONLY `{ id, name }` of the organizations that may receive school submissions under the existing rule of `POST /schools/submissions` (the organization is ACTIVE and has a country); every other organization is excluded. Ordered by name; paginated like every list (`pageSize` up to 100). `sort` is validated against the whitelist but the order is always by name. It never exposes the code, status, address, administrators or any other organization data. The authenticated `GET /organizations` is unchanged: it still returns only the organizations the caller administers. Organization names are user-entered free text and are returned as stored for `ar` and `en` alike.',
      authorization: {
        authentication: 'none',
        roles: [],
        scope: 'None.',
        enforcement: 'Public endpoint: no authentication and no permission. Read-only, and only `{ id, name }` leaves; it is a separate route from the protected `GET /organizations`.',
        permissionId: null,
        decision: 'NOT_APPLICABLE',
        reference: 'docs/SCHOOLS.md (public registration lookups); docs/ORGANIZATION.md',
      },
      query: listQueryParameters(ORGANIZATION_LIST_SPEC),
      success: {
        status: 200,
        description: 'A page of selectable organizations.',
        paginated: true,
        data: s.object({ id: s.uuid({ description: 'The organization id to submit in the school submission request.' }), name: s.string({ description: 'The organization name.' }) }, ['id', 'name']),
        example: { id: ORG_ID, name: 'Al-Noor Quran Foundation' },
      },
    },
    {
      method: 'get',
      path: '/:id',
      operationId: 'getOrganization',
      summary: 'Get one organization',
      description: 'Returns the organization only to its own manager; anyone else (including managers of other organizations) gets 403.',
      authorization: organizationManager(OrganizationPermissions.READ, 'The organization named in the path, only for its own manager.'),
      pathParams: { id: { description: 'The organization id.', example: ORG_ID, schema: s.uuid() } },
      success: {
        status: 200,
        description: 'The organization.',
        data: ref('Organization'),
        example: {
          id: ORG_ID,
          code: 'ORG-000002',
          name: 'Al-Noor Quran Foundation',
          status: 'ACTIVE',
          countryId: COUNTRY_ID,
          address: { administrativeUnitId: UNIT_ID, villageName: null },
          createdAt: '2026-10-15T09:30:00.000Z',
          updatedAt: '2026-10-15T09:30:00.000Z',
        },
      },
      errors: [
        { status: 403, codes: ['ACCESS_DENIED'], description: 'The caller does not manage this organization (no reason is given).' },
        { status: 404, codes: ['ORGANIZATION_NOT_FOUND'], description: 'The organization does not exist.' },
      ],
    },
    {
      method: 'get',
      path: '/:id/statistics',
      operationId: 'getOrganizationStatistics',
      summary: 'Dashboard counts of the active organization',
      description:
        "Organization-wide counts computed by the database (`COUNT(*)` over the whole organization, never from a page of a list). Included statuses: `schoolsCount` = ACTIVE schools (PENDING, INACTIVE and REJECTED are not counted); `groupsCount` = ACTIVE groups of those ACTIVE schools (ARCHIVED groups are not counted); `studentsCount` = ACTIVE students of those ACTIVE schools (INACTIVE and ARCHIVED students are not counted). The organization in the path must be EXACTLY the session's ACTIVE organization (`POST /auth/switch-entity`): another organization, even one the account also administers, or a session without a selected organization gets 403 ACCESS_DENIED. Not paginated.",
      authorization: organizationManager(OrganizationPermissions.READ, "The organization named in the path, only for its own manager AND only while it is the session's active entity."),
      pathParams: { id: { description: 'The organization id: the session\'s active organization.', example: ORG_ID, schema: s.uuid() } },
      success: { status: 200, description: 'The counts.', data: ref('OrganizationStatistics'), example: { organizationId: ORG_ID, schoolsCount: 25, groupsCount: 80, studentsCount: 1200 } },
      errors: [{ status: 403, codes: ['ACCESS_DENIED'], description: 'The caller does not manage this organization, or it is not the organization the session acts in (no reason is given).' }],
    },
    {
      method: 'get',
      path: '/:id/dashboard',
      operationId: 'getOrganizationDashboard',
      summary: 'School counts per status of the active organization',
      description:
        "0.72.0. Database counts (`COUNT(*)` per status, filtered by `organization_id`; no school is loaded) over EVERY school of the organization: `schools.active`, `schools.pending`, `schools.inactive`, `schools.rejected` (the four statuses of the school lifecycle) and `schools.total` (their sum). A school request is not a separate record: a created or submitted school IS the request while it is PENDING (approve -> ACTIVE, reject -> REJECTED), so `schoolRequests.pending` equals `schools.pending`. Nothing else (no trends, percentages or activity) is computed. The organization in the path must be EXACTLY the session's ACTIVE organization: another organization (even one the account also administers), no selected organization or another role gets 403 ACCESS_DENIED. Not paginated.",
      authorization: organizationManager(OrganizationPermissions.READ, "The organization named in the path, only for its own manager AND only while it is the session's active entity."),
      pathParams: { id: { description: 'The organization id: the session\'s active organization.', example: ORG_ID, schema: s.uuid() } },
      success: {
        status: 200,
        description: 'The counts.',
        data: ref('OrganizationDashboard'),
        example: { organizationId: ORG_ID, schools: { total: 31, active: 25, pending: 3, inactive: 2, rejected: 1 }, schoolRequests: { pending: 3 } },
      },
      errors: [{ status: 403, codes: ['ACCESS_DENIED'], description: 'The caller does not manage this organization, or it is not the organization the session acts in (no reason is given).' }],
    },
    {
      method: 'post',
      path: '/:id/region-managers',
      operationId: 'assignRegionManager',
      summary: 'Assign a Region Manager to an administrative area of the organization',
      description:
        'Makes the user a REGION_MANAGER of THIS organization for one administrative unit (Module 41). The unit must be usable, belong to the organization\'s country and have a NON-terminal division type (a village/locality can never be assigned: no village-level management exists). The same user cannot hold two ACTIVE assignments in this organization whose units are equal, ancestor or descendant of each other (checked under a per-user lock; concurrent attempts are serialized). Overlapping areas in DIFFERENT organizations are allowed. Revoked assignments never block a new one. Grants the REGION_MANAGER role when the user lacks it. Publishes `RegionManagerAssigned`.',
      authorization: regionAuthorization(SchoolPermissions.REGION_ASSIGN, 'The organization named in the path, only for its own manager acting in it.'),
      pathParams: regionPathParams,
      request: {
        description: 'The user and the administrative unit to manage.',
        schema: s.object({ userId: s.uuid(), administrativeUnitId: s.uuid() }, ['userId', 'administrativeUnitId']),
        examples: { assign: { summary: 'Assign a user to a unit', value: { userId: USER_ID, administrativeUnitId: UNIT_ID } } },
      },
      success: { status: 201, description: 'The new active assignment.', data: ref('RegionManagerAssignment'), example: REGION_EXAMPLE },
      errors: [
        { status: 400, codes: ['VALIDATION_FAILED', 'ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE', 'ADMINISTRATIVE_UNIT_INACTIVE', 'ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH', 'ADMINISTRATIVE_UNIT_SCHEME_NOT_ACTIVE'], description: 'Malformed input, or the unit cannot be a management area.' },
        { status: 403, codes: ['ACCESS_DENIED'], description: 'The caller is not the Organization Manager of this organization (no reason is given).' },
        { status: 404, codes: ['ADMINISTRATIVE_UNIT_NOT_FOUND', 'ORGANIZATION_NOT_FOUND'], description: 'The unit or the organization does not exist.' },
        { status: 409, codes: ['REGION_ASSIGNMENT_OVERLAP'], description: 'An active assignment of this user in this organization is the same unit, a parent or a child of it.' },
        { status: 422, codes: ['REGION_MANAGER_NOT_ELIGIBLE', 'SCHOOL_ORGANIZATION_INACTIVE'], description: 'The user is missing or inactive, or the organization is inactive.' },
      ],
    },
    {
      method: 'get',
      path: '/:id/region-managers',
      operationId: 'listRegionManagers',
      summary: 'List the active Region Manager assignments of the organization',
      description: 'A paginated list of the ACTIVE assignments of the organization named in the path (never another organization\'s).',
      authorization: regionAuthorization(SchoolPermissions.REGION_LIST, 'The organization named in the path, only for its own manager acting in it.'),
      pathParams: regionPathParams,
      query: listQueryParameters(ORGANIZATION_LIST_SPEC),
      success: { status: 200, description: 'A page of active assignments.', paginated: true, data: ref('RegionManagerAssignment'), example: REGION_EXAMPLE },
      errors: [{ status: 403, codes: ['ACCESS_DENIED'], description: 'The caller is not the Organization Manager of this organization.' }],
    },
    {
      method: 'get',
      path: '/:id/region-managers/history',
      operationId: 'listRegionManagerHistory',
      summary: 'The full Region Manager assignment history of the organization',
      description: 'Every assignment of the organization, active and revoked, oldest first. Assignments are never deleted.',
      authorization: regionAuthorization(SchoolPermissions.REGION_LIST, 'The organization named in the path, only for its own manager acting in it.'),
      pathParams: regionPathParams,
      success: { status: 200, description: 'The assignment history.', data: s.array(ref('RegionManagerAssignment')), example: [REGION_EXAMPLE] },
      errors: [{ status: 403, codes: ['ACCESS_DENIED'], description: 'The caller is not the Organization Manager of this organization.' }],
    },
    {
      method: 'get',
      path: '/:id/users',
      operationId: 'listOrganizationUsers',
      summary: 'List the users linked to the organization (to appoint a manager)',
      description:
        'Every ACTIVE account linked to THIS organization (its Organization Managers, School Managers, Region Managers, Teachers and Parents), so the Organization Manager can pick who to appoint as a School Manager (`PUT /schools/{id}/manager`) or a Region Manager (`POST /organizations/{id}/region-managers`) and send that user\'s `id` as `userId`. `linkedAs` lists every way the user is linked. Searchable by name (every word must be part of the name; spelling variants of alef, ya and ta marbuta, diacritics and tatweel are ignored) or by phone number (digits; a leading 0 is ignored). Not paginated: every matching user is returned, sorted by name. Only the organization named in the path is ever read.',
      authorization: regionAuthorization(SchoolPermissions.ORGANIZATION_USERS_LIST, 'The organization named in the path, only for its own manager acting in it.'),
      pathParams: regionPathParams,
      query: listQueryParameters(ORGANIZATION_USERS_SPEC).filter((p) => p.name === 'search'),
      success: { status: 200, description: 'The linked users (empty when none match).', data: s.array(ref('OrganizationUser')), example: [ORGANIZATION_USER_EXAMPLE] },
      errors: [{ status: 403, codes: ['ACCESS_DENIED'], description: 'The caller is not the Organization Manager of this organization.' }],
    },
    {
      method: 'delete',
      path: '/:id/region-managers/:assignmentId',
      operationId: 'revokeRegionManager',
      summary: 'Revoke a Region Manager assignment',
      description:
        'Ends an ACTIVE assignment OF THIS ORGANIZATION (an id of another organization answers 404: nothing is disclosed). The row stays as history (never deleted). The REGION_MANAGER role itself stays on the account (it grants nothing without an active assignment). Sessions acting in the assignment lose access at once (the active entity is re-validated on every request). Publishes `RegionManagerRevoked`.',
      authorization: regionAuthorization(SchoolPermissions.REGION_REVOKE, 'The organization named in the path, only for its own manager acting in it.'),
      pathParams: { ...regionPathParams, assignmentId: { description: 'The assignment id.', example: ASSIGNMENT_ID, schema: s.uuid() } },
      success: { status: 200, description: 'The revoked assignment.', data: ref('RegionManagerAssignment'), example: { ...REGION_EXAMPLE, revokedAt: '2026-11-28T09:00:00.000Z', revokedBy: '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e11', active: false } },
      errors: [
        { status: 403, codes: ['ACCESS_DENIED'], description: 'The caller is not the Organization Manager of this organization.' },
        { status: 404, codes: ['REGION_ASSIGNMENT_NOT_FOUND'], description: 'No active assignment with this id in this organization.' },
      ],
    },
  ],
  schemas: {
    OrganizationStatistics: s.object(
      {
        organizationId: s.uuid({ description: 'The organization (always the active one).' }),
        schoolsCount: s.integer({ minimum: 0, description: 'ACTIVE schools of the organization.' }),
        groupsCount: s.integer({ minimum: 0, description: 'ACTIVE groups of the ACTIVE schools.' }),
        studentsCount: s.integer({ minimum: 0, description: 'ACTIVE students of the ACTIVE schools.' }),
      },
      ['organizationId', 'schoolsCount', 'groupsCount', 'studentsCount'],
      { description: 'Organization-wide counts computed by the database.' },
    ),
    OrganizationDashboard: s.object(
      {
        organizationId: s.uuid({ description: 'The organization (always the active one).' }),
        schools: s.object(
          {
            total: s.integer({ minimum: 0, description: 'Every school of the organization (= active + pending + inactive + rejected).' }),
            active: s.integer({ minimum: 0, description: 'ACTIVE schools.' }),
            pending: s.integer({ minimum: 0, description: 'PENDING schools (created or submitted, awaiting approval).' }),
            inactive: s.integer({ minimum: 0, description: 'INACTIVE (deactivated) schools.' }),
            rejected: s.integer({ minimum: 0, description: 'REJECTED requests.' }),
          },
          ['total', 'active', 'pending', 'inactive', 'rejected'],
        ),
        schoolRequests: s.object({ pending: s.integer({ minimum: 0, description: 'School requests awaiting a decision (= PENDING schools).' }) }, ['pending']),
      },
      ['organizationId', 'schools', 'schoolRequests'],
    ),
    OrganizationUser: s.object(
      {
        id: s.uuid({ description: 'The account id: send it as `userId` when appointing a manager.' }),
        fullName: s.string({ nullable: true, description: 'The canonical three-part name, or null for an account that has none.', example: 'محمد أحمد علي' }),
        phone: s.string({ description: 'E.164.', example: '+201001234567' }),
        linkedAs: s.array(s.string({ enum: ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'REGION_MANAGER', 'TEACHER', 'PARENT'] }), { description: 'Every way the user is linked to the organization.' }),
      },
      ['id', 'fullName', 'phone', 'linkedAs'],
    ),
    RegionManagerAssignment: s.object(
      {
        id: s.uuid(),
        userId: s.uuid(),
        organizationId: s.uuid(),
        administrativeUnitId: s.uuid({ description: 'The Module 41 unit managed; its descendants are inside the scope, always intersected with the organization.' }),
        assignedAt: s.dateTime(),
        assignedBy: s.uuid(),
        revokedAt: s.dateTime({ nullable: true }),
        revokedBy: s.uuid({ nullable: true }),
        active: s.boolean(),
      },
      ['id', 'userId', 'organizationId', 'administrativeUnitId', 'assignedAt', 'assignedBy', 'revokedAt', 'revokedBy', 'active'],
    ),
    Organization: s.object(
      {
        id: s.uuid(),
        code: s.string({ description: 'Gap-free code such as `ORG-000002`.', example: 'ORG-000002' }),
        name: s.string(),
        status: s.string({ enum: ORGANIZATION_STATUSES }),
        countryId: s.uuid(),
        address: s.object({ administrativeUnitId: s.uuid({ nullable: true }), villageName: s.string({ nullable: true }) }, ['administrativeUnitId', 'villageName']),
        createdAt: s.dateTime(),
        updatedAt: s.dateTime(),
      },
      ['id', 'code', 'name', 'status', 'countryId', 'address', 'createdAt', 'updatedAt'],
    ),
    OrganizationRegistration: s.object(
      {
        organization: ref('Organization'),
        applicant: s.object(
          {
            userId: s.uuid(),
            accountCreated: s.boolean({ description: 'true when a new account was created for the applicant; never a password or token.' }),
          },
          ['userId', 'accountCreated'],
        ),
      },
      ['organization', 'applicant'],
    ),
  },
};
