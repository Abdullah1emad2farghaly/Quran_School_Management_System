import type { OrganizationUserDto, OrganizationUserService } from '../../application/services/organization-user-service';

export type OrganizationUserHandlerService = Pick<OrganizationUserService, 'list'>;

export const serializeOrganizationUser = (u: OrganizationUserDto) => ({ id: u.id, fullName: u.fullName, phone: u.phone, linkedAs: [...u.linkedAs] });

/** Framework-free handler of `GET /organizations/:id/users`. The organization comes from the URL and was already proven by the Authorization Engine. */
export function createOrganizationUserHandlers(getService: () => OrganizationUserHandlerService) {
  return {
    list: async (organizationId: string, search: string | undefined) => (await getService().list(organizationId, search)).map(serializeOrganizationUser),
  };
}
