import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc } from '../../../04-validation-api/public';
import { ParentPermissions } from '../../application/services/parent-authorization';
import { PARENT_LIST_SPEC } from './parent-routes';

const PARENT_ID = '5d8e2a14-7b36-4c09-9f21-a8c4e6b0d173';
const USER_ID = '3f6b1d52-8a4e-4c1b-9d77-2b6f0c9a1e10';
const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const OTHER_SCHOOL_ID = 'c47a19e0-3d58-4e6b-b2f1-90a7d5c3e812';
const ORG_ID = '7c1d5e93-2b8a-4f60-a1d4-9e3b6c0f8a21';
const UNIT_ID = '1e9d4c7b-0a62-4b8f-9c35-d7f1a2b6e840';
const LINK_ID = 'b81f3c60-2e94-4a75-8d06-f1e2a9c47b35';

const REFERENCE = 'docs/AUTHORIZATION-MATRIX.md (Parents 17); docs/PARENTS.md';
const MANAGER_ENFORCEMENT =
  'Enforced by the Authorization Engine (deny by default): the caller must hold the SCHOOL_MANAGER role AND an active manager link to the school (for a Parent: to at least one school the Parent is actively linked to). The scope is loaded server-side. ORGANIZATION_MANAGER and MAIN_ADMIN have no Parent permission.';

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
const notFound: ErrorDoc = { status: 404, codes: ['PARENT_NOT_FOUND'], description: 'The Parent does not exist.' };
/** 0.81.0: the account rules of a manager's change to a Parent's login account. */
const accountRules = (what: string): ErrorDoc => ({
  status: 422,
  codes: ['PARENT_ACCOUNT_PRIVILEGED', 'PARENT_ACCOUNT_SHARED'],
  description: `The account holds a role other than PARENT / TEACHER (a manager, a collector...), so a School Manager never changes it (\`PARENT_ACCOUNT_PRIVILEGED\`), or ${what}`,
});
const addressErrors: ErrorDoc = {
  status: 400,
  codes: ['INVALID_PARENT_NAME', 'PARENT_UPDATE_EMPTY', 'INVALID_PARENT_ADDRESS', 'INVALID_PHONE_NUMBER'],
  description:
    'The name does not have exactly three parts, the phone is malformed, an update carries nothing to change (`PARENT_UPDATE_EMPTY`), or the free-text locality is invalid (not text, too long or containing control characters).',
};

const addressSchema = s.object(
  {
    administrativeUnitId: s.uuid({ nullable: true, example: UNIT_ID, description: 'The administrative unit (Module 41) of the school the Parent was registered through: a Parent\'s address follows the school\'s address. Null only for addresses stored before that rule. Read the unit and its path from `GET /api/v1/administrative-units/:id`.' }),
    villageName: s.string({ nullable: true, description: 'Free text: the last section of the address (village / locality, whatever the country\'s last division is called). Typed per Parent.', example: 'برمشا' }),
    since: s.dateTime({ description: 'When this address became the current one.' }),
  },
  ['administrativeUnitId', 'villageName', 'since'],
);

const parentSchema = s.object(
  {
    id: s.uuid(),
    userId: s.uuid({ description: 'The login account (Module 08).' }),
    organizationId: s.uuid({ description: 'The organization of the school that registered the Parent. Never changes.' }),
    name: s.string({ description: 'The account\'s canonical personal name: exactly three parts (stored once, on the account).', example: 'أحمد محمد علي' }),
    phone: s.string({ description: 'The normalized phone number (the login identifier).', example: '+201001234567' }),
    address: ref('ParentAddress'),
    schoolIds: s.array(s.uuid(), { description: 'The schools the Parent is currently linked to (all in the same organization).' }),
    createdAt: s.dateTime(),
    updatedAt: s.dateTime(),
  },
  ['id', 'userId', 'organizationId', 'name', 'phone', 'address', 'schoolIds', 'createdAt', 'updatedAt'],
);

const linkSchema = s.object(
  {
    id: s.uuid(),
    parentId: s.uuid(),
    schoolId: s.uuid(),
    linkedAt: s.dateTime(),
    linkedBy: s.uuid(),
    unlinkedAt: s.dateTime({ nullable: true }),
    unlinkedBy: s.uuid({ nullable: true }),
    isActive: s.boolean(),
  },
  ['id', 'parentId', 'schoolId', 'linkedAt', 'linkedBy', 'unlinkedAt', 'unlinkedBy', 'isActive'],
);

const addressExample = {
  administrativeUnitId: UNIT_ID,
  villageName: 'برمشا',
  since: '2026-10-18T09:30:00.000Z',
};
/** 0.78.0: a Parent in the school list, with the number of their children in THAT school. */
const parentWithChildrenCountSchema = s.object(
  {
    ...(parentSchema.properties ?? {}),
    childrenCount: s.integer({ minimum: 0, description: 'How many students this Parent has in THIS school (every status: ACTIVE, INACTIVE, ARCHIVED). Children in other schools are not counted.', example: 2 }),
  },
  [...(parentSchema.required ?? []), 'childrenCount'],
  { description: 'A Parent with their number of children in the listed school.' },
);
const parentExample = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: PARENT_ID,
  userId: USER_ID,
  organizationId: ORG_ID,
  name: 'أحمد محمد علي',
  phone: '+201001234567',
  address: addressExample,
  schoolIds: [SCHOOL_ID],
  createdAt: '2026-10-18T09:30:00.000Z',
  updatedAt: '2026-10-18T09:30:00.000Z',
  ...overrides,
});
const linkExample = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: LINK_ID,
  parentId: PARENT_ID,
  schoolId: SCHOOL_ID,
  linkedAt: '2026-10-18T09:30:00.000Z',
  linkedBy: USER_ID,
  unlinkedAt: null,
  unlinkedBy: null,
  isActive: true,
  ...overrides,
});

const VILLAGE_NAME = s.string({
  nullable: true,
  maxLength: 200,
  description: 'Optional free text: the last section of the Parent\'s address (the village / locality). Everything above it (country down to the administrative unit) is taken from the school; it is never an input.',
  example: 'برمشا',
});

const parentIdParam = { id: { description: 'The Parent id.', example: PARENT_ID, schema: s.uuid() } };
const schoolIdParam = { schoolId: { description: 'The school id.', example: SCHOOL_ID, schema: s.uuid() } };

/** OpenAPI contract of `/parents` (`parent-routes.ts`). Module 17: parents. */
export const parentApiDoc: ModuleApiDoc = {
  moduleId: '17',
  mountPath: '/parents',
  tag: {
    name: 'Parents',
    description:
      'Parent registration by the School Manager (with account reuse inside the same organization), the Parent Address with history, the Parent-to-School relationship, and the Parent\'s own profile.',
  },
  operations: [
    {
      method: 'post',
      path: '/',
      operationId: 'registerParent',
      summary: 'Register a Parent (or reuse the existing one) for a school',
      description:
        'The School Manager registers a Parent of THEIR school with a three-part personal name, a phone number and an optional free-text village / locality. **The rest of the address follows the school:** the Parent\'s administrative unit (and so the country and every division above) is the unit of the school the Parent is registered through (`PARENT_SCHOOL_ADDRESS_MISSING` when the school has none). **New phone:** a new account is created with the last four digits of the phone as its initial password and the mandatory first-login password change (the Parent can use nothing but `POST /auth/change-password` and logout until it is changed); the PARENT role is assigned. **Existing phone:** the account is never merged, overwritten or given a new password. The account is matched by the canonical three-part name stored on the account: the same name reuses the account and links it to this school (the stored name, password and address are never changed; use `PATCH /parents/{id}` for the address) - for an existing Parent of the same organization, or for an account that holds another role such as ORGANIZATION_MANAGER or SCHOOL_MANAGER, which then also receives the PARENT role. A different name, an account with no stored name, or any other identity that cannot be matched is `PARENT_IDENTITY_CONFLICT`; a deactivated account is `PARENT_ACCOUNT_INACTIVE`. A matching name is the approved matching criterion, not independent proof of identity; a Parent of another organization is `PARENT_ORGANIZATION_CONFLICT`. Linking the same school twice is `PARENT_ALREADY_LINKED_TO_SCHOOL`. The password is never returned.',
      authorization: schoolManager(ParentPermissions.CREATE, 'The school named in the body (the caller must be its active manager).'),
      request: {
        description: 'The school, the Parent\'s name and phone, and the optional free-text village / locality.',
        schema: s.object(
          {
            schoolId: s.uuid({ example: SCHOOL_ID }),
            name: s.string({ maxLength: 200, description: 'The Parent\'s personal name: EXACTLY three parts (two or four parts are `INVALID_PARENT_NAME`).', example: 'أحمد محمد علي' }),
            phone: s.string({ maxLength: 40, description: 'Any accepted phone format; normalized to E.164.', example: '01001234567' }),
            villageName: VILLAGE_NAME,
          },
          ['schoolId', 'name', 'phone'],
        ),
        examples: {
          withVillage: { summary: 'With the village', value: { schoolId: SCHOOL_ID, name: 'أحمد محمد علي', phone: '01001234567', villageName: 'برمشا' } },
          withoutVillage: { summary: 'Without a village (the school\'s address only)', value: { schoolId: SCHOOL_ID, name: 'أحمد محمد علي', phone: '01001234567' } },
        },
      },
      success: { status: 201, description: 'The Parent was registered (or reused) and linked to the school.', data: ref('ParentRegistration'), example: { parent: parentExample(), link: linkExample(), accountCreated: true } },
      errors: [
        addressErrors,
        NOT_ALLOWED,
        { status: 409, codes: ['PARENT_IDENTITY_CONFLICT', 'PARENT_ORGANIZATION_CONFLICT', 'PARENT_ALREADY_LINKED_TO_SCHOOL', 'PARENT_CONCURRENT_MODIFICATION', 'USER_PHONE_ALREADY_EXISTS', 'PARENT_SCHOOL_ADDRESS_MISSING'], description: 'The school has no administrative unit, the phone belongs to an account that cannot be reused for this Parent, the Parent is already linked, or a concurrent registration could not be resolved (retry).' },
        { status: 422, codes: ['PARENT_SCHOOL_NOT_ACTIVE', 'PARENT_ACCOUNT_INACTIVE'], description: 'The school does not exist or is not ACTIVE, or the existing account is deactivated.' },
      ],
    },
    {
      method: 'get',
      path: '/me',
      operationId: 'getOwnParentProfile',
      summary: 'The caller\'s own Parent profile',
      description: 'A Parent reads their own profile (name, phone, current address, linked schools). No id is accepted: the record is the one of the verified token. V1: a Parent cannot edit their own address or name.',
      authorization: {
        authentication: 'required',
        roles: ['PARENT'],
        scope: 'The caller\'s own Parent record (derived from the access token).',
        enforcement: 'Authorization Engine permission (unscoped); the record is looked up by the verified user id, never by a client-supplied id.',
        permissionId: ParentPermissions.READ_OWN,
        decision: 'APPROVED',
        reference: REFERENCE,
      },
      success: { status: 200, description: 'The caller\'s Parent profile.', data: ref('Parent'), example: parentExample() },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'get',
      path: '/schools/:schoolId',
      operationId: 'listSchoolParents',
      summary: 'List the Parents of a school',
      description: 'A paginated list of the Parents with an ACTIVE link to the school, newest first by default (`sort=createdAt` or `-createdAt`; the name cannot be sorted: it lives on the account, data of another module).',
      authorization: schoolManager(ParentPermissions.LIST, 'The school in the path (the caller must be its active manager).'),
      pathParams: schoolIdParam,
      query: listQueryParameters(PARENT_LIST_SPEC),
      success: { status: 200, description: 'A page of Parents, each with `childrenCount`: how many students the Parent has in this school (every status).', paginated: true, data: ref('ParentWithChildrenCount'), example: parentExample({ childrenCount: 2 }) },
      errors: [NOT_ALLOWED],
    },
    {
      method: 'get',
      path: '/:id',
      operationId: 'getParent',
      summary: 'Get one Parent',
      description: 'Returns the Parent to a School Manager of any school the Parent is actively linked to. A Parent linked only to other schools is `403 ACCESS_DENIED`.',
      authorization: schoolManager(ParentPermissions.READ, 'A school the Parent is actively linked to (loaded server-side).'),
      pathParams: parentIdParam,
      success: { status: 200, description: 'The Parent.', data: ref('Parent'), example: parentExample() },
      errors: [NOT_ALLOWED, notFound],
    },
    {
      method: 'patch',
      path: '/:id',
      operationId: 'updateParent',
      summary: 'Correct a Parent\'s name, phone and/or village / locality',
      description:
        'Every field is optional but at least one is required (`PARENT_UPDATE_EMPTY`); a value equal to the current one changes nothing. **`villageName`:** the free-text village / locality of the address (the administrative unit stays the one that follows the school); a changed address becomes the current one and the previous address stays in the history; `null` or a blank text clears it. **`name` and `phone` (0.81.0):** they live on the Parent\'s login ACCOUNT, shared by every role and school of the account, so they change only when the account holds no role other than PARENT / TEACHER (`PARENT_ACCOUNT_PRIVILEGED`) and every school it is linked to (as a Parent and as a Teacher) is one the caller manages (`PARENT_ACCOUNT_SHARED`). The name must have exactly three parts; the phone must not belong to another account (`USER_PHONE_ALREADY_EXISTS`, never merged). A changed phone becomes the login identifier and every session of the account is revoked. The children\'s names are NOT changed automatically (correct them with `PATCH /students/{id}`). Name and phone changes are audited (`UserFullNameCorrected`, `UserPhoneChanged`). The organization, the password and the roles never change here (use `POST /parents/{id}/reset-password` for the password).',
      authorization: schoolManager(ParentPermissions.UPDATE, 'A school the Parent is actively linked to (loaded server-side).'),
      pathParams: parentIdParam,
      request: {
        description: 'The corrected name, phone and/or free-text village / locality (at least one).',
        schema: s.object(
          {
            name: s.string({ maxLength: 200, description: '0.81.0: the corrected personal name: EXACTLY three parts.', example: 'أحمد محمد علي' }),
            phone: s.string({ maxLength: 40, description: '0.81.0: the corrected phone (any accepted format; normalized to E.164). It becomes the login identifier.', example: '01001234599' }),
            villageName: VILLAGE_NAME,
          },
          [],
        ),
        examples: {
          newVillage: { summary: 'Correct the village', value: { villageName: 'مطاي' } },
          nameAndPhone: { summary: 'Correct the name and the phone', value: { name: 'أحمد محمد علي', phone: '01001234599' } },
        },
      },
      success: { status: 200, description: 'The Parent after the change.', data: ref('Parent'), example: parentExample({ address: { ...addressExample, villageName: 'مطاي' } }) },
      errors: [
        addressErrors,
        NOT_ALLOWED,
        notFound,
        { status: 409, codes: ['PARENT_CONCURRENT_MODIFICATION', 'USER_PHONE_ALREADY_EXISTS', 'USER_CONCURRENT_MODIFICATION'], description: 'The new phone belongs to another account (never merged), or a concurrent update could not be resolved (retry).' },
        accountRules('the account is also linked to schools the caller does not manage, so its name and phone (shared by all of them) cannot be changed here (`PARENT_ACCOUNT_SHARED`).'),
      ],
    },
    {
      method: 'post',
      path: '/:id/reset-password',
      operationId: 'resetParentPassword',
      summary: 'Issue a new temporary password for a Parent (0.81.0)',
      description:
        'Existing passwords are stored only as one-way hashes and can never be shown to anyone (Master Specification §23). Instead the School Manager issues a NEW temporary password: 8 random digits, returned ONCE in this response (hand it to the Parent; it is never stored in plain text and cannot be read again). The account must change it at the next sign-in (only `POST /auth/change-password` and logout work until then) and every session of the account is revoked. Refused for an account that holds a role other than PARENT / TEACHER (`PARENT_ACCOUNT_PRIVILEGED`). The reset is audited (`UserPasswordReset`, actor = the manager). No request body.',
      authorization: schoolManager(ParentPermissions.RESET_PASSWORD, 'A school the Parent is actively linked to (loaded server-side).'),
      pathParams: parentIdParam,
      success: {
        status: 200,
        description: 'The Parent and the new temporary password (shown once).',
        data: ref('ParentPasswordReset'),
        example: { parent: parentExample(), temporaryPassword: '48215937', mustChangePassword: true },
      },
      errors: [
        NOT_ALLOWED,
        notFound,
        { status: 409, codes: ['PARENT_CONCURRENT_MODIFICATION', 'USER_CONCURRENT_MODIFICATION'], description: 'A concurrent update could not be resolved; retry.' },
        { status: 422, codes: ['PARENT_ACCOUNT_PRIVILEGED'], description: 'The account holds a role other than PARENT / TEACHER (a manager, a collector...): a School Manager never resets it.' },
      ],
    },
    {
      method: 'delete',
      path: '/:id/schools/:schoolId',
      operationId: 'removeParentSchoolLink',
      summary: 'End a Parent\'s link to one school',
      description:
        'Ends the Parent-to-School relationship for THIS school only, and only while the Parent has no students in this school (`PARENT_HAS_STUDENTS_IN_SCHOOL`; enforced through the Students module guard). The login account, the Parent record, the address history and the links to other schools are untouched, and the ended link stays in the history. There is no global deactivation or deletion of a Parent in V1.',
      authorization: schoolManager(ParentPermissions.REMOVE_SCHOOL_LINK, 'The school in the path (the caller must be its active manager).'),
      pathParams: { ...parentIdParam, ...schoolIdParam },
      success: { status: 200, description: 'The ended link.', data: ref('ParentSchoolLink'), example: linkExample({ schoolId: OTHER_SCHOOL_ID, unlinkedAt: '2026-10-19T08:00:00.000Z', unlinkedBy: USER_ID, isActive: false }) },
      errors: [
        NOT_ALLOWED,
        { status: 404, codes: ['PARENT_NOT_FOUND', 'PARENT_SCHOOL_LINK_NOT_FOUND'], description: 'The Parent does not exist, or is not linked to this school.' },
        { status: 409, codes: ['PARENT_CONCURRENT_MODIFICATION'], description: 'A concurrent update could not be resolved; retry.' },
        { status: 422, codes: ['PARENT_HAS_STUDENTS_IN_SCHOOL'], description: 'The Parent still has students in this school; the relationship cannot be removed.' },
      ],
    },
  ],
  schemas: {
    ParentAddress: addressSchema,
    Parent: parentSchema,
    ParentWithChildrenCount: parentWithChildrenCountSchema,
    ParentSchoolLink: linkSchema,
    ParentPasswordReset: s.object(
      {
        parent: ref('Parent'),
        temporaryPassword: s.string({ description: 'The NEW temporary password (8 digits), shown ONCE. It is never stored in plain text and cannot be read again.', example: '48215937' }),
        mustChangePassword: s.boolean({ description: 'Always true: the Parent must change this password at the next sign-in.' }),
      },
      ['parent', 'temporaryPassword', 'mustChangePassword'],
    ),
    ParentRegistration: s.object(
      {
        parent: ref('Parent'),
        link: ref('ParentSchoolLink'),
        accountCreated: s.boolean({ description: 'True when a NEW login account was created (initial password + mandatory first-login change); false when an existing account was reused.' }),
      },
      ['parent', 'link', 'accountCreated'],
    ),
  },
};
