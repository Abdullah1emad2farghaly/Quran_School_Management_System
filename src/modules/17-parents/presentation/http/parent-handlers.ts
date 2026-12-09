import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';
import type { ParentService } from '../../application/services/parent-service';
import type { ParentSortKey } from '../../application/ports/parent-repository';
import { serializeParent, serializeParentSchoolLink } from './parent-serializer';
import type { ParentChildrenCounter } from '../../application/ports/parent-children-counter';

import type { AccountEditRequester } from '../../application/ports/person-account-edit-guard';

export type ParentHandlerService = Pick<ParentService, 'registerParent' | 'getParent' | 'getOwnProfile' | 'listParentsOfSchool' | 'updateParent' | 'removeSchoolLink' | 'resetParentPassword'>;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

/**
 * Framework-free handlers behind the parent routes: they map an already validated request to the application service and the response
 * data. `actorId` / `userId` always come from the verified access token (`req.auth.userId`), never from the body.
 */
export function createParentHandlers(getService: () => ParentHandlerService, getChildrenCounter?: () => ParentChildrenCounter) {
  return {
    /** The actor was already authorized as the manager of `body.schoolId` by the Authorization Engine. */
    createParent: async (actorId: string, body: unknown) => {
      const b = obj(body);
      const result = await getService().registerParent({ schoolId: b.schoolId, name: b.name, phone: b.phone, villageName: b.villageName }, actorId);
      return { parent: serializeParent(result.parent), link: serializeParentSchoolLink(result.link), accountCreated: result.accountCreated };
    },

    getOwnProfile: async (userId: string) => serializeParent(await getService().getOwnProfile(userId)),

    getParent: async (parentId: string) => serializeParent(await getService().getParent(parentId)),

    /**
     * 0.78.0: every Parent carries `childrenCount`: how many students they have in THIS school (every status; children in other schools are never counted or revealed). ONE
     * grouped read for the page (no N+1). Without a counter (a router built without Module 19) it is 0.
     */
    listParentsOfSchool: async (input: { schoolId: string; sort: { key: string; direction: 'asc' | 'desc' }; page: PageRequest }): Promise<PageResult<ReturnType<typeof serializeParent> & { childrenCount: number }>> => {
      const page = await getService().listParentsOfSchool({ schoolId: input.schoolId, sort: input.sort.key as ParentSortKey, direction: input.sort.direction, page: input.page });
      const counts = page.items.length > 0 && getChildrenCounter ? await getChildrenCounter().countChildrenInSchool(page.items.map((p) => p.id), input.schoolId) : new Map<string, number>();
      return { ...page, items: page.items.map((p) => ({ ...serializeParent(p), childrenCount: counts.get(p.id) ?? 0 })) };
    },

    /** 0.81.0: `name` and `phone` are passed on too; `requester` is the verified session (the service decides whether the account may be changed). */
    updateParent: async (parentId: string, actorId: string, body: unknown, requester?: AccountEditRequester) => {
      const b = obj(body);
      return serializeParent(
        await getService().updateParent(
          parentId,
          {
            ...(b.villageName !== undefined ? { villageName: b.villageName } : {}),
            ...(b.name !== undefined ? { name: b.name } : {}),
            ...(b.phone !== undefined ? { phone: b.phone } : {}),
            ...(requester ? { requester } : {}),
          },
          actorId,
        ),
      );
    },

    /** 0.81.0: the new temporary password is returned ONCE, together with the Parent (never any stored secret). */
    resetParentPassword: async (parentId: string, requester: AccountEditRequester) => {
      const result = await getService().resetParentPassword(parentId, requester);
      return { parent: serializeParent(result.parent), temporaryPassword: result.temporaryPassword, mustChangePassword: true };
    },

    removeSchoolLink: async (parentId: string, schoolId: string, actorId: string) =>
      serializeParentSchoolLink(await getService().removeSchoolLink(parentId, schoolId, actorId)),
  };
}
