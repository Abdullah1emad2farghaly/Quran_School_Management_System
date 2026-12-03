import type { PageResult } from '../../../00-shared-kernel/public';
import type { OrganizationRegistrationService } from '../../application/services/organization-registration-service';
import type { ActingContext } from '../../application/services/school-management-access';
import { serializeOrganization, serializeOrganizationRegistration } from './school-serializer';

export type OrganizationHandlerService = Pick<OrganizationRegistrationService, 'registerOrganization' | 'listOrganizationsForActor' | 'getOrganization' | 'listRegistrationOrganizations'>;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

/** Framework-free handlers behind /organizations. The actor and `authenticatedUserId` come only from the verified token. */
export function createOrganizationHandlers(getService: () => OrganizationHandlerService) {
  return {
    register: async (body: unknown, authenticatedUserId?: string) => {
      const organization = obj(obj(body).organization);
      return serializeOrganizationRegistration(
        await getService().registerOrganization({
          applicant: obj(body).applicant,
          organization: {
            name: organization.name,
            administrativeUnitId: organization.administrativeUnitId,
            villageName: organization.villageName ?? null,
          },
          ...(authenticatedUserId ? { authenticatedUserId } : {}),
        }),
      );
    },

    /** `actor` is the role and ENTITY of the verified session: an Organization Manager lists ONLY the organization the session acts in. */
    list: async (actorId: string, page: { page: number; pageSize: number }, actor?: ActingContext): Promise<PageResult<ReturnType<typeof serializeOrganization>>> => {
      const result = actor === undefined ? await getService().listOrganizationsForActor(actorId, page) : await getService().listOrganizationsForActor(actorId, page, undefined, actor);
      return { ...result, items: result.items.map(serializeOrganization) };
    },

    /** Public lookup: already `{ id, name }` only (Module 13 builds it), so nothing can leak through the serializer. */
    lookup: (page: { page: number; pageSize: number }) => getService().listRegistrationOrganizations(page),

    get: async (organizationId: string) => serializeOrganization(await getService().getOrganization(organizationId)),
  };
}
