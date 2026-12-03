import { AppError, SystemClock, buildPageResult, isUuid, type Clock, type PageRequest, type PageResult, type TransactionContext, type UnitOfWork } from '../../../00-shared-kernel/public';
import { normalizePhone, type IdentityService } from '../../../08-identity-core/public';
import type { RoleService } from '../../../09-roles-permissions/public';
import { normalizeOrganizationName, organizationError, type OrganizationDto, type OrganizationLookupItemDto, type OrganizationService } from '../../../13-organization-core/public';
import { normalizeAddressText } from '../../../15-unified-address/public';
import type { AdministrativeUnitPort } from '../ports/administrative-unit-port';
import { normalizeApplicantName } from '../../domain/value-objects/applicant-name';
import { ApplicantAccountResolver } from './applicant-account-resolver';
import type { ActingContext } from './school-management-access';
import type { ApplicantInput } from './school-service';

export interface RegisterOrganizationInput {
  /** `password` is the password the new account is created with (required when the applicant is not logged in; never stored in clear, logged or returned). */
  readonly applicant: ApplicantInput;
  /** The address is the Module 41 administrative unit (its country becomes the organization's country) plus the free-text locality. */
  readonly organization: { readonly name: unknown; readonly administrativeUnitId: unknown; readonly villageName?: unknown };
  /** Set only by the HTTP layer from a verified access token (see ApplicantAccountResolver). */
  readonly authenticatedUserId?: string;
}

export interface OrganizationRegistrationResult {
  readonly organization: OrganizationDto;
  readonly applicant: { readonly userId: string; readonly accountCreated: boolean };
}

export interface OrganizationRegistrationDeps {
  readonly organizations: Pick<OrganizationService, 'createOrganization' | 'assignOrganizationAdmin' | 'requireById' | 'isOrganizationAdmin' | 'listAdministeredOrganizationIds' | 'listSubmissionEligible'>;
  readonly administrativeUnits: AdministrativeUnitPort;
  readonly identity: Pick<IdentityService, 'findById' | 'createUser' | 'ensureFullName'>;
  readonly roles: Pick<RoleService, 'hasRole' | 'assignRole'>;
  readonly unitOfWork: UnitOfWork;
  readonly generateApplicantPassword?: () => string;
  readonly clock?: Clock;
}

/**
 * Organization registration: its own workflow, independent of any school (no main school is needed or created).
 * ONE transaction: validate the form (applicant, name and the organization's own address: a Module 41 administrative unit plus a free-text locality; the country follows the unit) -> create the applicant's account through IAM with the password the applicant chose (or use the logged-in account) -> create the organization (ACTIVE; name unique
 * system-wide; country immutable) -> assign the applicant the ORGANIZATION_MANAGER role through Module 09 (history kept) -> link them
 * as manager of THAT organization only. MAIN_ADMIN (the platform administrator) is NEVER assigned here. Any failure rolls everything
 * back, including the new account.
 *
 * The applicant types the new account's password in the registration form (IAM password policy, INVALID_PASSWORD otherwise), so
 * they can log in immediately. The phone is NOT verified at this point; the role grants nothing outside the linked organization
 * (the Authorization Engine checks the organization link, not the role). A phone that already has an account is never reused.
 */
export class OrganizationRegistrationService {
  private readonly organizations: OrganizationRegistrationDeps['organizations'];
  private readonly administrativeUnits: OrganizationRegistrationDeps['administrativeUnits'];
  private readonly identity: OrganizationRegistrationDeps['identity'];
  private readonly roles: OrganizationRegistrationDeps['roles'];
  private readonly unitOfWork: UnitOfWork;
  private readonly applicants: ApplicantAccountResolver;
  readonly clock: Clock;

  constructor(deps: OrganizationRegistrationDeps) {
    this.organizations = deps.organizations;
    this.administrativeUnits = deps.administrativeUnits;
    this.identity = deps.identity;
    this.roles = deps.roles;
    this.unitOfWork = deps.unitOfWork;
    this.applicants = new ApplicantAccountResolver(deps.identity, deps.generateApplicantPassword);
    this.clock = deps.clock ?? new SystemClock();
  }

  registerOrganization(input: RegisterOrganizationInput, tx?: TransactionContext): Promise<OrganizationRegistrationResult> {
    return this.inTransaction(tx, async (t) => {
      // 1. Pure validation first: nothing is written when the form is wrong.
      const applicant = (typeof input.applicant === 'object' && input.applicant !== null ? input.applicant : {}) as Partial<ApplicantInput>;
      const applicantName = normalizeApplicantName(applicant.name);
      const phone = normalizePhone(applicant.phone as string);
      const organization = (typeof input.organization === 'object' && input.organization !== null ? input.organization : {}) as Partial<RegisterOrganizationInput['organization']>;
      const name = normalizeOrganizationName(organization.name as string);
      // 2. The organization's OWN address: a usable Module 41 unit (the last formal level) + free-text locality. Its country is the organization's country.
      if (organization.administrativeUnitId === undefined || organization.administrativeUnitId === null) throw organizationError('INVALID_ORGANIZATION_ADDRESS');
      if (typeof organization.administrativeUnitId !== 'string' || !isUuid(organization.administrativeUnitId)) throw new AppError('ADMINISTRATIVE_UNIT_NOT_FOUND', 'NOT_FOUND');
      const unit = await this.administrativeUnits.resolveUsableUnit(organization.administrativeUnitId, t);
      const villageName = normalizeAddressText(organization.villageName, 'village');
      const address = { countryId: unit.countryId, administrativeUnitId: unit.id, villageName };
      // 3-5. Account, organization, scoped administrator.
      const resolved = await this.applicants.resolve(phone, input.authenticatedUserId, t, applicant.password, true, applicantName);
      const created = await this.organizations.createOrganization({ name, ...address }, t);
      if (!(await this.roles.hasRole(resolved.userId, 'ORGANIZATION_MANAGER', t))) {
        await this.roles.assignRole({ userId: resolved.userId, roleCode: 'ORGANIZATION_MANAGER', assignedBy: null }, t);
      }
      await this.organizations.assignOrganizationAdmin({ organizationId: created.id, userId: resolved.userId, name: applicantName, assignedBy: null }, t);
      return { organization: created, applicant: resolved };
    });
  }

  /**
   * The organizations the caller manages (ORGANIZATION_MANAGER role AND an organization link); nothing else. With a session (`actor`), the list follows the ENTITY the session acts in:
   * an Organization Manager sees ONLY the selected organization (and only while they still administer it), never the union of every organization they administer; no selected
   * organization (or another acting role) yields an empty page. The narrowing happens before pagination, so `total` counts only the active organization. Without `actor` (system
   * callers and older wiring) the original link-based list applies.
   */
  async listOrganizationsForActor(actorId: string, page: PageRequest, tx?: TransactionContext, actor?: ActingContext): Promise<PageResult<OrganizationDto>> {
    const administered = (await this.holdsOrganizationManagerRole(actorId, tx)) ? await this.organizations.listAdministeredOrganizationIds(actorId, tx) : [];
    const ids = actor === undefined ? administered : actor.role === 'ORGANIZATION_MANAGER' && typeof actor.activeEntityId === 'string' ? administered.filter((id) => id === actor.activeEntityId) : [];
    const slice = ids.slice((page.page - 1) * page.pageSize, page.page * page.pageSize);
    const items = await Promise.all(slice.map((id) => this.organizations.requireById(id, tx)));
    return buildPageResult(items, ids.length, page);
  }

  /**
   * PUBLIC registration lookup: the organizations a school submission may be sent to (the Module 16 rule: ACTIVE with a country), only `{ id, name }`, by name.
   * Nothing about the caller is used or needed; no private organization data leaves (the full `OrganizationDto` is never returned here).
   */
  listRegistrationOrganizations(page: PageRequest, tx?: TransactionContext): Promise<PageResult<OrganizationLookupItemDto>> {
    return this.organizations.listSubmissionEligible(page, tx);
  }

  /** One organization (ORGANIZATION_NOT_FOUND when it does not exist). Who may read it is decided by the Authorization Engine at the route. */
  getOrganization(organizationId: string, tx?: TransactionContext): Promise<OrganizationDto> {
    return this.organizations.requireById(organizationId, tx);
  }

  private async holdsOrganizationManagerRole(actorId: string, tx?: TransactionContext): Promise<boolean> {
    const actor = typeof actorId === 'string' ? await this.identity.findById(actorId, tx) : undefined;
    return !!actor && actor.isActive && (await this.roles.hasRole(actor.id, 'ORGANIZATION_MANAGER', tx));
  }

  private inTransaction<T>(tx: TransactionContext | undefined, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.unitOfWork.run(work);
  }
}
