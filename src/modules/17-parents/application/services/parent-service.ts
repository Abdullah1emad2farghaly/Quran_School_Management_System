import {
  SystemClock,
  buildPageResult,
  personMatchesSearch,
  type Clock,
  type PageRequest,
  type PageResult,
  type TransactionContext,
  type UnitOfWork,
} from '../../../00-shared-kernel/public';
import type { OutboxService } from '../../../06-domain-events-outbox/public';
import { generateTemporaryPassword, initialPasswordFromPhone, normalizePhone, type IdentityService } from '../../../08-identity-core/public';
import type { RoleService } from '../../../09-roles-permissions/public';
import type { SchoolLookup } from '../../../16-schools/public';
import { normalizeAddressText } from '../../../15-unified-address/public';
import { newUuid } from '../../../00-shared-kernel/public';
import { Parent } from '../../domain/entities/parent';
import { ParentSchoolLink } from '../../domain/entities/parent-school-link';
import { parentError } from '../../domain/errors/parent-errors';
import { isSameParentName, normalizeParentName } from '../../domain/value-objects/parent-name';
import { toParentAddressDto, toParentDto, toParentSchoolLinkDto, type ParentAddressDto, type ParentDto, type ParentSchoolLinkDto } from '../dto/parent-dto';
import type { ParentAddressEntry, ParentRepository, ParentSortKey } from '../ports/parent-repository';
import type { ParentSchoolLinkRepository } from '../ports/parent-school-link-repository';
import type { ParentStudentDependencies } from '../ports/parent-student-dependencies';
import { NO_ACCOUNT_EDITS, type AccountEditRequester, type PersonAccountEditGuard } from '../ports/person-account-edit-guard';

/**
 * A Parent's address FOLLOWS THE SCHOOL: its administrative unit is the unit of the school the Parent is registered through (so the country and
 * every level down to the unit come from the school), and the only thing typed per Parent is the last section as free text (`villageName`:
 * the village / locality, whatever the country's last division is called). Neither the unit nor the country is ever an input.
 */
export interface RegisterParentInput {
  readonly schoolId: string;
  /** The Parent's personal name: exactly three parts. */
  readonly name: unknown;
  /** Any accepted phone format; normalized to E.164. */
  readonly phone: unknown;
  /** Optional free-text last section of the address (village / locality); blank means none. The rest of the address comes from the school. */
  readonly villageName?: unknown;
}

export interface ParentRegistrationResult {
  readonly parent: ParentDto;
  readonly link: ParentSchoolLinkDto;
  /** True when a NEW login account was created (with the initial password and the mandatory first-login change); false when an existing account was reused. */
  readonly accountCreated: boolean;
}

/**
 * The free-text locality (the administrative unit follows the school) and, since 0.81.0, the personal name and the phone. The name and the phone live on the shared login
 * account (Module 08): they can be changed only when the account belongs to the requester's schools alone and holds no role other than PARENT / TEACHER.
 */
export interface UpdateParentInput {
  /** `undefined` = no change; a text or `null` = the new locality (null / blank clears it). */
  readonly villageName?: unknown;
  /** 0.81.0: `undefined` = no change; otherwise the corrected personal name (exactly three parts). */
  readonly name?: unknown;
  /** 0.81.0: `undefined` = no change; otherwise the corrected phone (any accepted format, normalized to E.164; must not belong to another account). */
  readonly phone?: unknown;
  /** 0.81.0: the verified session (never the request body). Required to change the name or the phone; without it they are refused (fail closed). */
  readonly requester?: AccountEditRequester;
}

/** 0.81.0: the result of a manager-initiated password reset. `temporaryPassword` is shown ONCE and never stored in plain text. */
export interface ParentPasswordResetResult {
  readonly parent: ParentDto;
  readonly temporaryPassword: string;
}

export interface ListParentsInput {
  readonly schoolId: string;
  readonly sort?: ParentSortKey;
  readonly direction?: 'asc' | 'desc';
  /** 0.86.0 (owner decision of 2026-12-14): by name (every word; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal) or by part of the phone (3+ digits, any typing). */
  readonly search?: string;
  readonly page: PageRequest;
}

export interface ParentServiceDeps {
  readonly parents: ParentRepository;
  readonly links: ParentSchoolLinkRepository;
  readonly schools: Pick<SchoolLookup, 'findById'>;
  readonly identity: Pick<IdentityService, 'findById' | 'findByPhone' | 'createUser' | 'findManyByIds'> & Partial<Pick<IdentityService, 'changePhone' | 'correctFullName' | 'resetPassword'>>;
  readonly roles: Pick<RoleService, 'assignRole' | 'hasRole'>;
  /** Students that depend on a Parent-to-School relationship (Module 19 supplies the real one; see `parent-student-dependencies.ts`). */
  readonly studentDependencies: ParentStudentDependencies;
  /** 0.81.0: may the requester change this account (see the port)? Absent = nothing about an account may be changed (fail closed). */
  readonly accountGuard?: PersonAccountEditGuard;
  /** 0.81.0: the temporary password of a reset (default: 8 random digits from a secure source). Tests inject a fixed one. */
  readonly temporaryPassword?: () => string;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  readonly clock?: Clock;
}

/**
 * Public application contract of Module 17 (Parents), Master Specification §32/§34 and the approved Module 17 decisions.
 *
 * It does NOT authorize its callers: routes use the Authorization Engine (`parents.*` permissions, see parent-authorization.ts) before they
 * call it. What it enforces itself are the business rules:
 *  - a Parent is `User -> PARENT role -> Parent entity`, with an EXACTLY three-part personal name, the phone and a Parent Address (country =
 *    the organization's). The name is stored once, on the account (`users.full_name`, Module 08), never on the Parent record;
 *  - the school must exist and be ACTIVE; the organization is the school's organization;
 *  - a NEW phone creates a new account (with the name) whose initial password is the last four digits of the phone, flagged as "must change
 *    password" (account level, Module 08/10). An EXISTING phone is never merged, overwritten or given a new password: the account is reused
 *    only when its stored three-part name equals the submitted one (the approved matching criterion; it is not independent proof of
 *    identity) and, if it already has a Parent record, that record belongs to the same organization. A missing or different stored name, or
 *    anything else that cannot be matched, is PARENT_IDENTITY_CONFLICT. The account's name, password and security state are never touched and
 *    the PARENT role is added only when missing;
 *  - a Parent is never reused across organizations (PARENT_ORGANIZATION_CONFLICT); within the organization each school gets its own link;
 *  - removing a school link keeps the account, the Parent record, the address history and the other links, and is refused while the Parent
 *    still has students in that school (PARENT_HAS_STUDENTS_IN_SCHOOL);
 *  - there is deliberately NO global deactivation or deletion of a Parent (decision D-3 is still open).
 * Every write is one transaction together with its outbox events.
 */
export class ParentService {
  private readonly parents: ParentRepository;
  private readonly links: ParentSchoolLinkRepository;
  private readonly schools: ParentServiceDeps['schools'];
  private readonly identity: ParentServiceDeps['identity'];
  private readonly roles: ParentServiceDeps['roles'];
  private readonly studentDependencies: ParentStudentDependencies;
  private readonly accountGuard: PersonAccountEditGuard;
  private readonly temporaryPassword: () => string;
  private readonly unitOfWork: UnitOfWork;
  private readonly outbox: OutboxService;
  private readonly clock: Clock;

  constructor(deps: ParentServiceDeps) {
    this.parents = deps.parents;
    this.links = deps.links;
    this.schools = deps.schools;
    this.identity = deps.identity;
    this.roles = deps.roles;
    this.studentDependencies = deps.studentDependencies;
    this.accountGuard = deps.accountGuard ?? NO_ACCOUNT_EDITS;
    this.temporaryPassword = deps.temporaryPassword ?? (() => generateTemporaryPassword());
    this.unitOfWork = deps.unitOfWork;
    this.outbox = deps.outbox;
    this.clock = deps.clock ?? new SystemClock();
  }

  // ---------------------------------------------------------------------------------------------- registration / reuse

  /** Creates or reuses the Parent for `phone` and links it to `schoolId`. See the class comment for the exact identity rules. */
  async registerParent(input: RegisterParentInput, actorId: string, tx?: TransactionContext): Promise<ParentRegistrationResult> {
    return this.resolveParent(input, actorId, false, tx);
  }

  /**
   * 0.88.0 (owner decision of 2026-12-14), used by Module 19 when a Student is registered with the Parent's PHONE (there is no Parent registration endpoint
   * any more): the same identity rules as `registerParent` (the account found by the phone must carry the same three-part name, same organization, active
   * account), but a Parent ALREADY linked to the school is simply reused instead of refused, and a Parent of the organization not linked to the school yet
   * is linked to it. A new phone creates the login account (initial password, mandatory first-login change), the Parent and the school link.
   * Runs inside the caller's transaction.
   */
  async ensureParentForStudent(input: RegisterParentInput, actorId: string, tx?: TransactionContext): Promise<ParentRegistrationResult & { readonly linkCreated: boolean }> {
    return this.resolveParent(input, actorId, true, tx);
  }

  private async resolveParent(input: RegisterParentInput, actorId: string, reuseLinked: boolean, tx?: TransactionContext): Promise<ParentRegistrationResult & { readonly linkCreated: boolean }> {
    // Input that needs no database is validated first (fail fast, no transaction opened for a malformed request).
    const name = normalizeParentName(input.name);
    const phone = normalizePhone(input.phone);

    return this.inTransaction(tx, async (t) => {
      const school = await this.schools.findById(input.schoolId, t);
      if (!school || school.status !== 'ACTIVE') throw parentError('PARENT_SCHOOL_NOT_ACTIVE');
      const organizationId = school.organizationId;
      // The address follows the school: its unit, plus the free-text last section typed for this Parent.
      if (!school.administrativeUnitId) throw parentError('PARENT_SCHOOL_ADDRESS_MISSING');
      const address: ParentAddressValue = { administrativeUnitId: school.administrativeUnitId, villageName: normalizeAddressText(input.villageName, 'village') };

      const existingUser = await this.identity.findByPhone(phone, t);
      if (!existingUser) {
        const user = await this.identity.createUser({ phone, password: initialPasswordFromPhone(phone), mustChangePassword: true, fullName: name }, t);
        await this.roles.assignRole({ userId: user.id, roleCode: 'PARENT', assignedBy: actorId }, t);
        const parent = await this.createParent(user.id, organizationId, address, actorId, t);
        const link = await this.createLink(parent, school.id, actorId, t);
        return { parent: await this.toDto(parent, t), link: toParentSchoolLinkDto(link), accountCreated: true, linkCreated: true };
      }

      // An existing account: nothing about it is changed (no password, no flag, no merge, no overwrite).
      if (!existingUser.isActive) throw parentError('PARENT_ACCOUNT_INACTIVE');
      const existingParent = await this.parents.lockByUserId(existingUser.id, t);

      if (existingParent) {
        if (existingParent.organizationId !== organizationId) throw parentError('PARENT_ORGANIZATION_CONFLICT');
        if (!isSameParentName(existingUser.fullName, name)) throw parentError('PARENT_IDENTITY_CONFLICT');
        const activeLink = await this.links.findActive(existingParent.id, school.id, t);
        if (activeLink) {
          if (!reuseLinked) throw parentError('PARENT_ALREADY_LINKED_TO_SCHOOL');
          return { parent: await this.toDto(existingParent, t), link: toParentSchoolLinkDto(activeLink), accountCreated: false, linkCreated: false };
        }
        await this.ensureParentRole(existingUser.id, actorId, t);
        const link = await this.createLink(existingParent, school.id, actorId, t);
        return { parent: await this.toDto(existingParent, t), link: toParentSchoolLinkDto(link), accountCreated: false, linkCreated: true };
      }

      // An account that is not a Parent yet (an organization manager, a school manager, a teacher...): the approved matching criterion is the
      // canonical three-part name stored on the account. A missing or different stored name is an identity conflict. (A matching name is the
      // approved criterion for this workflow; it is not independent proof of identity.)
      if (!isSameParentName(existingUser.fullName, name)) throw parentError('PARENT_IDENTITY_CONFLICT');
      await this.ensureParentRole(existingUser.id, actorId, t);
      const parent = await this.createParent(existingUser.id, organizationId, address, actorId, t);
      const link = await this.createLink(parent, school.id, actorId, t);
      return { parent: await this.toDto(parent, t), link: toParentSchoolLinkDto(link), accountCreated: false, linkCreated: true };
    });
  }

  // ---------------------------------------------------------------------------------------------- reads

  async getParent(parentId: string, tx?: TransactionContext): Promise<ParentDto> {
    const parent = await this.parents.findById(parentId, tx);
    if (!parent) throw parentError('PARENT_NOT_FOUND');
    return this.toDto(parent, tx);
  }

  /** The caller's own profile (the PARENT role reads only their own record). */
  async getOwnProfile(userId: string, tx?: TransactionContext): Promise<ParentDto> {
    const parent = await this.parents.findByUserId(userId, tx);
    if (!parent) throw parentError('PARENT_NOT_FOUND');
    return this.toDto(parent, tx);
  }

  /** The Parents with an ACTIVE link to `schoolId` (the route has already proven the caller manages that school). */
  async listParentsOfSchool(input: ListParentsInput, tx?: TransactionContext): Promise<PageResult<ParentDto>> {
    const matching = input.search !== undefined && input.search.trim() !== '' ? await this.parentIdsMatching(input.schoolId, input.search, tx) : undefined;
    const { items, total } = await this.parents.listBySchool(
      { schoolId: input.schoolId, sort: input.sort ?? 'createdAt', direction: input.direction ?? 'desc', ...(matching !== undefined ? { ids: matching } : {}), page: input.page },
      tx,
    );
    const ids = items.map((p) => p.id);
    const [addresses, links] = await Promise.all([this.parents.findCurrentAddresses(ids, tx), this.links.listActiveByParents(ids, tx)]);
    const dtos = await Promise.all(
      items.map(async (parent) => toParentDto({ parent, ...(await this.accountOf(parent.userId, tx)), address: addresses.get(parent.id), links: links.get(parent.id) ?? [] })),
    );
    return buildPageResult(dtos, total, input.page);
  }

  /**
   * 0.86.0: the Parents of the school whose account name or phone matches the search. The name and phone live on the login account (Module 08), so the school's Parents
   * are matched on ONE batched account read (the shared rule of Module 00), then the list is paged in SQL on the matching ids (the total counts matches only).
   */
  private async parentIdsMatching(schoolId: string, search: string, tx?: TransactionContext): Promise<string[]> {
    const candidates = await this.parents.listAccountsOfSchool(schoolId, tx);
    if (candidates.length === 0) return [];
    const accounts = new Map((await this.identity.findManyByIds(candidates.map((c) => c.userId), tx)).map((a) => [a.id, a]));
    return candidates.filter((c) => { const a = accounts.get(c.userId); return a !== undefined && personMatchesSearch(a, search); }).map((c) => c.parentId);
  }

  /**
   * Read-only, for the Parent LIST report (Module 38, 0.74.0): a page of the Parents with an ACTIVE link to at least one of `schoolIds` (the report has already narrowed them to the
   * requester's scope). One row per Parent. `schoolIds` of each row is only its active links INSIDE the given schools (a link to a school outside the scope is never exposed).
   * Names and phones come from ONE batched account read (Module 08); a Parent whose account has no name keeps `name: null` (never an id instead).
   */
  async listParentsLinkedToSchoolsForReport(
    input: { readonly schoolIds: readonly string[]; readonly page: PageRequest },
    tx?: TransactionContext,
  ): Promise<PageResult<{ readonly id: string; readonly name: string | null; readonly phone: string | null; readonly schoolIds: string[]; readonly createdAt: Date }>> {
    if (input.schoolIds.length === 0) return buildPageResult([], 0, input.page);
    const { items, total } = await this.parents.listBySchools({ schoolIds: input.schoolIds, sort: 'createdAt', direction: 'asc', page: input.page }, tx);
    const ids = items.map((p) => p.id);
    const [links, accounts] = await Promise.all([this.links.listActiveByParents(ids, tx), this.identity.findManyByIds(items.map((p) => p.userId), tx)]);
    const inScope = new Set(input.schoolIds);
    const accountOf = new Map(accounts.map((a) => [a.id, a]));
    const rows = items.map((parent) => {
      const account = accountOf.get(parent.userId);
      return {
        id: parent.id,
        name: account?.fullName ?? null,
        phone: account?.phone ?? null,
        schoolIds: [...new Set((links.get(parent.id) ?? []).map((l) => l.snapshot.schoolId).filter((id) => inScope.has(id)))],
        createdAt: parent.snapshot.createdAt,
      };
    });
    return buildPageResult(rows, total, input.page);
  }

  // ---------------------------------------------------------------------------------------------- update

  /**
   * Corrects the Parent. Every field is optional but at least one is required (PARENT_UPDATE_EMPTY):
   *  - `villageName`: the free-text locality. The administrative unit stays the one the current address already has (it follows the school). A changed address becomes the
   *    current one and the previous one stays in the history; an unchanged address changes nothing.
   *  - `name` / `phone` (0.81.0): live on the shared login account (Module 08). Allowed only when the account holds no role other than PARENT / TEACHER
   *    (PARENT_ACCOUNT_PRIVILEGED) and every school it is linked to (as a Parent and as a Teacher) is one the requester manages (PARENT_ACCOUNT_SHARED). A phone of another
   *    account is USER_PHONE_ALREADY_EXISTS (never merged). A changed phone revokes every session of the account (Module 10, PHONE_CHANGED). The account's own events
   *    (UserFullNameCorrected, UserPhoneChanged) are audited. The students' names are NOT changed automatically.
   * Everything runs in ONE transaction. The organization, the password and the roles never change here.
   */
  async updateParent(parentId: string, input: UpdateParentInput, actorId: string, tx?: TransactionContext): Promise<ParentDto> {
    if (input.villageName === undefined && input.name === undefined && input.phone === undefined) throw parentError('PARENT_UPDATE_EMPTY');
    const villageName = input.villageName === undefined ? undefined : normalizeAddressText(input.villageName, 'village');
    const name = input.name === undefined ? undefined : normalizeParentName(input.name);
    const phone = input.phone === undefined ? undefined : normalizePhone(input.phone);

    return this.inTransaction(tx, async (t) => {
      const parent = await this.parents.lockById(parentId, t);
      if (!parent) throw parentError('PARENT_NOT_FOUND');

      if (name !== undefined || phone !== undefined) {
        const account = await this.identity.findById(parent.userId, t);
        if (!account) throw new Error(`Parent account ${parent.userId} is missing`); // data-integrity failure, not a client error
        const nameChanges = name !== undefined && name !== account.fullName;
        const phoneChanges = phone !== undefined && phone !== account.phone;
        if (nameChanges || phoneChanges) {
          await this.requireEditableAccount(parent.userId, input.requester, 'NAME_PHONE', t);
          const identity = this.accountWriter();
          if (nameChanges) {
            await identity.correctFullName(parent.userId, name, t);
            // 0.92.0 (owner decision of 2026-12-16): the children carry the Parent's name in theirs: corrected with it, in this transaction (Module 19's rules).
            // (an account without a stored name has no child carrying it: nothing to carry)
            if (account.fullName) await this.studentDependencies.renameChildrenAfterParentNameChange?.(parent.id, account.fullName, name, actorId, t);
          }
          if (phoneChanges) await identity.changePhone(parent.userId, phone, t);
        }
      }

      if (villageName !== undefined) {
        const current = await this.parents.findCurrentAddress(parent.id, t);
        const next: ParentAddressValue = { administrativeUnitId: current?.administrativeUnitId ?? null, villageName };
        if (!current || !sameAddress(current, next)) {
          await this.parents.replaceCurrentAddress(this.addressEntry(parent.id, next, actorId), t);
          parent.addressChanged(actorId, this.clock);
          await this.parents.update(parent, t);
          await this.outbox.publishFrom(parent, t);
        }
      }
      return this.toDto(parent, t);
    });
  }

  /**
   * 0.81.0 (owner decision of 2026-12-09, replacing "show the password", which is impossible and forbidden by §23): the School Manager issues a NEW temporary password for the
   * Parent's account. It is returned ONCE (to be handed to the Parent) and stored only as a hash; the account must change it at the next sign-in, and every session of the account
   * is revoked (Module 10, PASSWORD_RESET). Refused for an account that holds a role other than PARENT / TEACHER (PARENT_ACCOUNT_PRIVILEGED); a Parent linked to several schools may
   * be reset by a manager of any of them (the password is not shared data the way the name is).
   */
  async resetParentPassword(parentId: string, requester: AccountEditRequester | undefined, tx?: TransactionContext): Promise<ParentPasswordResetResult> {
    return this.inTransaction(tx, async (t) => {
      const parent = await this.parents.lockById(parentId, t);
      if (!parent) throw parentError('PARENT_NOT_FOUND');
      await this.requireEditableAccount(parent.userId, requester, 'PASSWORD', t);
      const temporaryPassword = this.temporaryPassword();
      await this.accountWriter().resetPassword(parent.userId, temporaryPassword, t);
      return { parent: await this.toDto(parent, t), temporaryPassword };
    });
  }

  // ---------------------------------------------------------------------------------------------- school relationship

  /**
   * Ends the Parent's relationship with ONE school. The account, the Parent record, the address history and the links to other schools are
   * untouched; the ended link stays in the history. A Parent who still has students in the school cannot be unlinked (PARENT_HAS_STUDENTS_IN_SCHOOL, via the Module 19 guard).
   */
  removeSchoolLink(parentId: string, schoolId: string, actorId: string, tx?: TransactionContext): Promise<ParentSchoolLinkDto> {
    return this.inTransaction(tx, async (t) => {
      if (!(await this.parents.lockById(parentId, t))) throw parentError('PARENT_NOT_FOUND');
      const link = await this.links.lockActive(parentId, schoolId, t);
      if (!link) throw parentError('PARENT_SCHOOL_LINK_NOT_FOUND');
      // Never leave a student whose Parent relationship with this school would become invalid.
      if ((await this.studentDependencies.countStudentsOfParentInSchool(parentId, schoolId, t)) > 0) throw parentError('PARENT_HAS_STUDENTS_IN_SCHOOL');
      link.unlink(actorId, this.clock);
      await this.links.update(link, t);
      await this.outbox.publishFrom(link, t);
      return toParentSchoolLinkDto(link);
    });
  }

  // ---------------------------------------------------------------------------------------------- guard for Students (Module 19)

  /**
   * Locks the Parent row and then the ACTIVE Parent-to-School link row (the same order as `removeSchoolLink`, so the two can never deadlock)
   * and tells whether the link is active. Module 19 calls it INSIDE the transaction that registers a student, so a student can never be
   * attached to a relationship that is being removed at the same moment: either the unlink commits first (this returns false) or the student
   * is committed first (the unlink guard then sees it and refuses). It changes nothing.
   */
  async lockActiveSchoolLink(parentId: string, schoolId: string, tx: TransactionContext): Promise<boolean> {
    if (!(await this.parents.lockById(parentId, tx))) return false;
    return (await this.links.lockActive(parentId, schoolId, tx)) !== undefined;
  }

  // ---------------------------------------------------------------------------------------------- ParentLookup (read-only contract for other modules)

  async findById(parentId: string, tx?: TransactionContext): Promise<ParentDto | undefined> {
    const parent = await this.parents.findById(parentId, tx);
    return parent ? this.toDto(parent, tx) : undefined;
  }

  /** The account ids of the Parents of an organization. A read-only lookup for the organization's user list (Module 16); it authorizes nothing. */
  listUserIdsOfOrganization(organizationId: string, tx?: TransactionContext): Promise<string[]> {
    return this.parents.listUserIdsByOrganization(organizationId, tx);
  }

  async findByUserId(userId: string, tx?: TransactionContext): Promise<ParentDto | undefined> {
    const parent = await this.parents.findByUserId(userId, tx);
    return parent ? this.toDto(parent, tx) : undefined;
  }

  async listActiveSchoolIds(parentId: string, tx?: TransactionContext): Promise<string[]> {
    return (await this.links.listActiveByParent(parentId, tx)).map((l) => l.snapshot.schoolId);
  }

  async isLinkedToSchool(parentId: string, schoolId: string, tx?: TransactionContext): Promise<boolean> {
    return (await this.links.findActive(parentId, schoolId, tx)) !== undefined;
  }

  /** The current Parent Address (students derive their address from it, §28/§37). */
  async getCurrentAddress(parentId: string, tx?: TransactionContext): Promise<ParentAddressDto | undefined> {
    const entry = await this.parents.findCurrentAddress(parentId, tx);
    return entry ? toParentAddressDto(entry) : undefined;
  }

  /** Every address the Parent ever had (current and ended), oldest first. */
  async listAddressHistory(parentId: string, tx?: TransactionContext): Promise<Array<ParentAddressDto & { readonly endedAt: Date | null }>> {
    return (await this.parents.listAddressHistory(parentId, tx)).map((e) => ({ ...toParentAddressDto(e), endedAt: e.endedAt }));
  }

  async listSchoolLinkHistory(parentId: string, tx?: TransactionContext): Promise<ParentSchoolLinkDto[]> {
    return (await this.links.listHistoryByParent(parentId, tx)).map(toParentSchoolLinkDto);
  }

  // ---------------------------------------------------------------------------------------------- internals

  private addressEntry(parentId: string, address: ParentAddressValue, actorId: string): ParentAddressEntry {
    return {
      id: newUuid(),
      parentId,
      administrativeUnitId: address.administrativeUnitId,
      villageName: address.villageName,
      createdBy: actorId,
      createdAt: this.clock.now(),
      endedAt: null,
    };
  }

  private async createParent(userId: string, organizationId: string, address: ParentAddressValue, actorId: string, t: TransactionContext): Promise<Parent> {
    const parent = Parent.register({ userId, organizationId, createdBy: actorId, clock: this.clock });
    await this.parents.insert(parent, t);
    await this.parents.insertAddress(this.addressEntry(parent.id, address, actorId), t);
    await this.outbox.publishFrom(parent, t);
    return parent;
  }

  private async createLink(parent: Parent, schoolId: string, actorId: string, t: TransactionContext): Promise<ParentSchoolLink> {
    const link = ParentSchoolLink.link({ parentId: parent.id, userId: parent.userId, organizationId: parent.organizationId, schoolId, linkedBy: actorId, clock: this.clock });
    await this.links.insert(link, t);
    await this.outbox.publishFrom(link, t);
    return link;
  }

  /** 0.81.0: refuses unless the requester may change this account (privileged account: never; name / phone: only an account of the requester's schools alone). */
  private async requireEditableAccount(userId: string, requester: AccountEditRequester | undefined, what: 'PASSWORD' | 'NAME_PHONE', t: TransactionContext): Promise<void> {
    if (!requester) throw parentError('PARENT_ACCOUNT_PRIVILEGED'); // no verified session: fail closed
    const assessment = await this.accountGuard.assess(userId, requester, t);
    if (assessment.privileged) throw parentError('PARENT_ACCOUNT_PRIVILEGED');
    if (what === 'NAME_PHONE' && !assessment.onlyRequesterSchools) throw parentError('PARENT_ACCOUNT_SHARED');
  }

  /** The account writes of Module 08 (wired in production; a composition without them cannot change an account). */
  private accountWriter(): Pick<IdentityService, 'changePhone' | 'correctFullName' | 'resetPassword'> {
    const { changePhone, correctFullName, resetPassword } = this.identity;
    if (!changePhone || !correctFullName || !resetPassword) throw new Error('ParentService was built without the account writes of Module 08');
    return {
      changePhone: changePhone.bind(this.identity),
      correctFullName: correctFullName.bind(this.identity),
      resetPassword: resetPassword.bind(this.identity),
    };
  }

  /** Gives an existing, identity-confirmed account the PARENT role only if it does not hold it. Nothing else about the account changes. */
  private async ensureParentRole(userId: string, actorId: string, t: TransactionContext): Promise<void> {
    if (!(await this.roles.hasRole(userId, 'PARENT', t))) await this.roles.assignRole({ userId, roleCode: 'PARENT', assignedBy: actorId }, t);
  }

  /** The phone and the canonical personal name come from the account (Module 08), the single source of both. */
  private async accountOf(userId: string, tx?: TransactionContext): Promise<{ phone: string; name: string }> {
    const user = await this.identity.findById(userId, tx);
    // Accounts are never deleted and a Parent's account always carries its name: a data-integrity failure, not a client error.
    if (!user || user.fullName === null) throw new Error(`Parent account ${userId} is missing or has no personal name`);
    return { phone: user.phone, name: user.fullName };
  }

  private async toDto(parent: Parent, tx?: TransactionContext): Promise<ParentDto> {
    const [account, address, links] = await Promise.all([
      this.accountOf(parent.userId, tx),
      this.parents.findCurrentAddress(parent.id, tx),
      this.links.listActiveByParent(parent.id, tx),
    ]);
    return toParentDto({ parent, ...account, address, links });
  }

  private inTransaction<T>(tx: TransactionContext | undefined, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.unitOfWork.run(work);
  }
}

/** The stored shape of a Parent's address (the unit is null only when an address stored before the unit rule is being corrected). */
interface ParentAddressValue {
  readonly administrativeUnitId: string | null;
  readonly villageName: string | null;
}

function sameAddress(current: ParentAddressEntry, next: ParentAddressValue): boolean {
  return current.administrativeUnitId === next.administrativeUnitId && current.villageName === next.villageName;
}

/** The locking check Students (19) runs inside their own registration transaction (see `ParentService.lockActiveSchoolLink`). It changes nothing. */
export type ParentSchoolLinkLocker = Pick<ParentService, 'lockActiveSchoolLink'>;

/** 0.88.0: what Module 19 uses to find or create the Parent of a Student being registered (by the Parent's phone and three-part name). */
export type ParentForStudentResolver = Pick<ParentService, 'ensureParentForStudent'>;

/** What downstream modules (Students 19, Reports...) should depend on (read-only). */
export type ParentLookup = Pick<
  ParentService,
  'findById' | 'findByUserId' | 'listUserIdsOfOrganization' | 'listActiveSchoolIds' | 'isLinkedToSchool' | 'getCurrentAddress' | 'listAddressHistory' | 'listSchoolLinkHistory' | 'listParentsLinkedToSchoolsForReport'
>;
