import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { IdentityService } from '../../../08-identity-core/public';

/** How a user is linked to an organization. One user may have several links (e.g. a Teacher who is also a Parent). */
export type OrganizationUserLink = 'ORGANIZATION_MANAGER' | 'SCHOOL_MANAGER' | 'REGION_MANAGER' | 'TEACHER' | 'PARENT';

/**
 * One way of being linked to an organization, answered by the module that owns it (the composition root wires them; this module never reads other modules' tables).
 * `listUserIds` returns the account ids of the users linked to the organization in that way.
 */
export interface OrganizationUserSource {
  readonly link: OrganizationUserLink;
  listUserIds(organizationId: string, tx?: TransactionContext): Promise<string[]>;
}

export interface OrganizationUserDto {
  readonly id: string;
  /** The canonical three-part name, or null for an account that has none. */
  readonly fullName: string | null;
  /** E.164, e.g. +201001234567. */
  readonly phone: string;
  /** Every way the user is linked to the organization. */
  readonly linkedAs: readonly OrganizationUserLink[];
}

export interface OrganizationUserServiceDeps {
  readonly sources: readonly OrganizationUserSource[];
  readonly identity: Pick<IdentityService, 'findManyByIds'>;
}

// ------------------------------------------------------------------------------------------ search

/** Case-, spacing- and Arabic-spelling-insensitive form of a name (diacritics, tatweel, alef/ya/ta-marbuta variants), for matching only. */
export function foldName(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[ـً-ٰٟ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const digitsOf = (value: string): string =>
  value
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/\D/g, '');

/**
 * A user matches when EVERY word of the query is part of the name, or when the digits of the query are part of the phone number (a leading 0 is ignored, so
 * `0100123` finds `+20100123...`). An empty query matches everyone.
 */
export function matchesUserSearch(user: { fullName: string | null; phone: string }, rawQuery: string | undefined): boolean {
  const query = (rawQuery ?? '').trim();
  if (query === '') return true;
  const name = user.fullName === null ? '' : foldName(user.fullName);
  const words = foldName(query).split(' ').filter((w) => w !== '');
  if (name !== '' && words.every((w) => name.includes(w))) return true;
  const queryDigits = digitsOf(query).replace(/^0+/, '');
  return queryDigits !== '' && /^[\d\s+\-()٠-٩]+$/.test(query) && digitsOf(user.phone).includes(queryDigits);
}

/**
 * The users linked to an organization, for choosing who to appoint as a manager (a School Manager or a Region Manager). Read-only; it authorizes nothing: the route
 * guard already proved the caller is the manager of exactly this organization. Only ACTIVE accounts are listed (an inactive account cannot be appointed).
 * Not paginated (approved); optional search by name or phone; sorted by name.
 */
export class OrganizationUserService {
  private readonly sources: readonly OrganizationUserSource[];
  private readonly identity: OrganizationUserServiceDeps['identity'];

  constructor(deps: OrganizationUserServiceDeps) {
    this.sources = deps.sources;
    this.identity = deps.identity;
  }

  async list(organizationId: string, search?: string, tx?: TransactionContext): Promise<OrganizationUserDto[]> {
    const links = new Map<string, Set<OrganizationUserLink>>();
    const perSource = await Promise.all(this.sources.map(async (s) => ({ link: s.link, ids: await s.listUserIds(organizationId, tx) })));
    for (const { link, ids } of perSource) for (const id of ids) (links.get(id) ?? links.set(id, new Set()).get(id)!).add(link);
    if (links.size === 0) return [];

    const users = await this.identity.findManyByIds([...links.keys()], tx);
    return users
      .filter((u) => u.isActive && matchesUserSearch(u, search))
      .map((u): OrganizationUserDto => ({ id: u.id, fullName: u.fullName, phone: u.phone, linkedAs: [...links.get(u.id)!] }))
      .sort((a, b) => (a.fullName === null ? 1 : 0) - (b.fullName === null ? 1 : 0) || (a.fullName ?? '').localeCompare(b.fullName ?? '', 'ar') || a.phone.localeCompare(b.phone));
  }
}
