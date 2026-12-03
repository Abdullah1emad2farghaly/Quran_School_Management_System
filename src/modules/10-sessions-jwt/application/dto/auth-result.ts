import type { RoleCode } from '../../../09-roles-permissions/public';
import type { EntityContext } from '../../domain/services/active-entity';

export interface AuthResult {
  readonly tokenType: 'Bearer';
  readonly accessToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: Date;
  /** The account (0.72.1: with its canonical three-part `fullName`, or null when the account has none). */
  readonly user: { readonly id: string; readonly phone: string; readonly fullName: string | null };
  /** True while the account still has an initial password that must be changed (the backend blocks everything else until then). */
  readonly mustChangePassword: boolean;
  /** Informational (for the client UI). Authorization is always decided on the backend. */
  readonly roles: readonly RoleCode[];
  /** The role THIS session acts as: the only role of a single-role account, the one chosen with `switch-role`, or null while a multi-role account has not chosen. */
  readonly activeRole: RoleCode | null;
  /** The id of the ACTIVE ENTITY when it is a school (a School Manager's or Teacher's selected school), otherwise null. Informational; kept for existing clients. */
  readonly schoolId: string | null;
  /** The entity context of this session: active entity, available entities, whether it was auto-selected and whether the client must choose. */
  readonly entity: EntityContext;
}

/** Who is making an authenticated request. */
export interface AuthPrincipal {
  readonly userId: string;
  readonly sessionId: string;
  /** Account-level requirement read from the user on every request: until the password is changed only the password change and logout work. */
  readonly mustChangePassword: boolean;
  /** The role this session currently acts as (derived from the persisted session and the CURRENT role assignments), or null when none is selected. */
  readonly activeRole: RoleCode | null;
  /**
   * The entity this session currently acts in (derived from the persisted choice and the CURRENT memberships, or the only valid one), or null when none
   * is selected / the role has no entity concept. Authorization must use it: it is a mandatory part of the decision for entity-bound roles.
   * `undefined` ONLY when the service was built without an `ActiveEntityResolver` (older wiring and tests): entities are then not enforced. The production composition
   * root (`src/config/sessions.ts`) always wires the resolver, and a boundary test pins that.
   */
  readonly activeEntityId?: string | null;
}

/** The authentication context returned by `switch-role` and `switch-entity`. */
export interface ActiveRoleResult {
  readonly roles: readonly RoleCode[];
  readonly activeRole: RoleCode | null;
  readonly schoolId: string | null;
  readonly entity: EntityContext;
}
