import type { TransactionContext } from '../../src/modules/00-shared-kernel/public';
import type { Logger } from '../../src/modules/05-logging-request-context/public';
import { BcryptPasswordHasher } from '../../src/modules/08-identity-core/public';
import type { RoleCode } from '../../src/modules/09-roles-permissions/public';
import {
  CryptoRefreshTokenGenerator,
  HmacRefreshTokenHasher,
  InMemorySessionRepository,
  JwtAccessTokenService,
  SessionService,
  createRequireAuthentication,
  type ActiveEntityResolver,
  type AvailableEntity,
  type EntityKind,
} from '../../src/modules/10-sessions-jwt/public';
import { AuthorizationService, createRequirePermission } from '../../src/modules/12-authorization-engine/public';
import type { OrganizationService } from '../../src/modules/13-organization-core/public';
import type { RegionManagerService, SchoolService } from '../../src/modules/16-schools/public';
import type { TeacherService } from '../../src/modules/18-teachers/public';
import type { createSchoolsApiHarness } from './schools-api-harness';
import { ACCESS_SECRET, REFRESH_SECRET } from './session-harness';

type SchoolsApi = Awaited<ReturnType<typeof createSchoolsApiHarness>>;

/** What the entity-aware sessions need from a harness (any harness built on `createSchoolsApiHarness`, plus the Teachers service when there is one). */
export interface EntitySessionsHarness {
  readonly h: SchoolsApi['h'];
  readonly permissions: SchoolsApi['permissions'];
  readonly policies: SchoolsApi['policies'];
  readonly resolvers: SchoolsApi['resolvers'];
  readonly organizations: Pick<OrganizationService, 'listAdministeredOrganizationIds' | 'findById'>;
  readonly service: Pick<SchoolService, 'findById' | 'listManagedSchoolIds'>;
  readonly regions: Pick<RegionManagerService, 'listEffectiveForUser'>;
  readonly teachers?: Pick<TeacherService, 'findByUserId' | 'listActiveSchoolIds'>;
}

const KINDS: Partial<Record<RoleCode, EntityKind>> = { ORGANIZATION_MANAGER: 'ORGANIZATION', SCHOOL_MANAGER: 'SCHOOL', TEACHER: 'SCHOOL', REGION_MANAGER: 'REGION_ASSIGNMENT' };

/**
 * What production has and the other API harnesses do not: sessions WITH ACTIVE ENTITIES and an Authorization Engine configured with the four entity-bound roles (like `src/config/authorization.ts`).
 * The entity resolver follows the same rules as `src/config/active-entities.ts`: the ACTIVE organizations an Organization Manager administers, the ACTIVE schools a School Manager manages, the
 * ACTIVE schools of a Teacher's teaching links, a Region Manager's effective assignments. The session store is its own, but the accounts and roles are the harness's.
 */
export function createEntitySessions(t: EntitySessionsHarness) {
  const activeSchools = async (schoolIds: readonly string[]): Promise<AvailableEntity[]> => {
    const found: AvailableEntity[] = [];
    for (const id of schoolIds) {
      const school = await t.service.findById(id);
      if (school && school.status === 'ACTIVE') found.push({ id: school.id, kind: 'SCHOOL', organizationId: school.organizationId, administrativeUnitId: null, name: school.name });
    }
    return found;
  };
  const entities: ActiveEntityResolver = {
    entityKindOf: (role) => KINDS[role] ?? null,
    listAvailable: async (userId, role) => {
      switch (role) {
        case 'ORGANIZATION_MANAGER': {
          const found: AvailableEntity[] = [];
          for (const id of await t.organizations.listAdministeredOrganizationIds(userId)) {
            const organization = await t.organizations.findById(id);
            if (organization && organization.status === 'ACTIVE') found.push({ id, kind: 'ORGANIZATION', organizationId: id, administrativeUnitId: null, name: organization.name });
          }
          return found;
        }
        case 'SCHOOL_MANAGER':
          return activeSchools(await t.service.listManagedSchoolIds(userId));
        case 'TEACHER': {
          const teacher = t.teachers ? await t.teachers.findByUserId(userId) : undefined;
          return t.teachers && teacher ? activeSchools(await t.teachers.listActiveSchoolIds(teacher.id)) : [];
        }
        case 'REGION_MANAGER':
          return (await t.regions.listEffectiveForUser(userId)).map((a) => ({ id: a.id, kind: 'REGION_ASSIGNMENT' as const, organizationId: a.organizationId, administrativeUnitId: a.administrativeUnitId }));
        default:
          return [];
      }
    },
  };
  const sessions = new SessionService({
    repository: new InMemorySessionRepository(),
    identity: t.h.identity,
    roles: t.h.roles,
    entities,
    accessTokens: new JwtAccessTokenService(ACCESS_SECRET),
    refreshTokenHasher: new HmacRefreshTokenHasher(REFRESH_SECRET),
    refreshTokenGenerator: new CryptoRefreshTokenGenerator(),
    passwordHasher: new BcryptPasswordHasher(4),
    unitOfWork: { run: (work) => work({} as TransactionContext) },
    outbox: t.h.outbox,
    clock: t.h.clock,
  });

  const silent: Logger = { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined, child: () => silent };
  const engine = new AuthorizationService({
    identity: t.h.identity,
    roles: t.h.roles,
    permissions: t.permissions,
    policies: t.policies,
    resolvers: t.resolvers,
    logger: silent,
    entityBoundRoles: ['ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'],
  });
  const requirePermission = createRequirePermission(() => engine);

  const requireAuthentication = createRequireAuthentication(() => sessions);
  const requireAuthenticationAllowingPasswordChange = createRequireAuthentication(() => sessions, { allowPasswordChangePending: true });
  return { sessions, engine, requirePermission, requireAuthentication, requireAuthenticationAllowingPasswordChange };
}
