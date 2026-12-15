import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';
import type { TeacherService } from '../../application/services/teacher-service';
import type { AccountEditRequester } from '../../../17-parents/public';
import { serializeTeacher, serializeTeacherListItem, serializeTeacherSchoolLink } from './teacher-serializer';

export type TeacherHandlerService = Pick<TeacherService, 'registerTeacher' | 'getTeacher' | 'getOwnProfile' | 'listTeachersOfSchool' | 'listTeachersOfOrganization' | 'removeSchoolLink' | 'updateTeacher' | 'resetTeacherPassword'>;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

/**
 * The session reading a Teacher: its ACTIVE role and entity (from the verified token). `activeEntityId` is a school id, `null` for an entity-bound session without a selected
 * entity, and `undefined` only when the session service has no entity wiring at all (some test compositions; production always has it).
 */
export interface TeacherViewer {
  readonly role: string | undefined;
  readonly activeEntityId?: string | null;
}

/**
 * 0.78.1: a SCHOOL_MANAGER only sees the school they act in, so `schoolIds` is narrowed to ONE school the route guard has already proven:
 *  - in the school list, the school of the path (`GET /teachers/schools/{schoolId}`: the guard admits a School Manager only for their ACTIVE school);
 *  - in `GET /teachers/{id}`, the session's ACTIVE school (the guard admits a School Manager only for a Teacher linked to it).
 * The Teacher's other schools are never revealed to the School Manager. Every other role, and a call without a viewer, gets the Teacher's schools unchanged. Without any
 * entity wiring (`activeEntityId === undefined`, never in production) `GET /teachers/{id}` cannot know the active school and keeps the previous behaviour.
 */
const schoolIdsFor = (schoolIds: readonly string[], viewer: TeacherViewer | undefined, provenSchoolId?: string): string[] => {
  if (viewer?.role !== 'SCHOOL_MANAGER') return [...schoolIds];
  const school = provenSchoolId ?? viewer.activeEntityId;
  if (school === undefined) return [...schoolIds];
  return school === null ? [] : schoolIds.filter((id) => id === school);
};

/**
 * Framework-free handlers behind the teacher routes: they map an already validated request to the application service and the response data.
 * `actorId` / `userId` always come from the verified access token (`req.auth.userId`), never from the body.
 */
export function createTeacherHandlers(getService: () => TeacherHandlerService) {
  return {
    /** The actor was already authorized as the manager of `body.schoolId` by the Authorization Engine. */
    createTeacher: async (actorId: string, body: unknown) => {
      const b = obj(body);
      const result = await getService().registerTeacher({ schoolId: b.schoolId, name: b.name, phone: b.phone }, actorId);
      return { teacher: serializeTeacher(result.teacher), link: serializeTeacherSchoolLink(result.link), accountCreated: result.accountCreated };
    },

    getOwnProfile: async (userId: string) => serializeTeacher(await getService().getOwnProfile(userId)),

    getTeacher: async (teacherId: string, viewer?: TeacherViewer) => {
      const json = serializeTeacher(await getService().getTeacher(teacherId));
      return { ...json, schoolIds: schoolIdsFor(json.schoolIds, viewer) };
    },

    listTeachersOfSchool: async (input: { schoolId: string; sort: { key: string; direction: 'asc' | 'desc' }; search?: string; page: PageRequest; viewer?: TeacherViewer }): Promise<PageResult<ReturnType<typeof serializeTeacher>>> => {
      const page = await getService().listTeachersOfSchool({ schoolId: input.schoolId, direction: input.sort.direction, ...(input.search ? { search: input.search } : {}), page: input.page });
      return { ...page, items: page.items.map((t) => { const json = serializeTeacherListItem(t); return { ...json, schoolIds: schoolIdsFor(json.schoolIds, input.viewer, input.schoolId) }; }) };
    },

    /** 0.72.0: the route has proven the organization is the session's ACTIVE organization. */
    listTeachersOfOrganization: async (input: { organizationId: string; actor: { role: string | null; activeEntityId?: string | null } | undefined; schoolId?: string; sort: { key: string; direction: 'asc' | 'desc' }; search?: string; page: PageRequest }): Promise<PageResult<ReturnType<typeof serializeTeacher>>> => {
      const page = await getService().listTeachersOfOrganization({ organizationId: input.organizationId, actor: input.actor, ...(input.schoolId !== undefined ? { schoolId: input.schoolId } : {}), direction: input.sort.direction, ...(input.search ? { search: input.search } : {}), page: input.page });
      return { ...page, items: page.items.map(serializeTeacher) };
    },

    /** 0.81.0: correct the name / phone; the response narrows `schoolIds` exactly like `GET /teachers/{id}`. */
    updateTeacher: async (teacherId: string, body: unknown, requester: AccountEditRequester, viewer?: TeacherViewer) => {
      const b = obj(body);
      const json = serializeTeacher(
        await getService().updateTeacher(teacherId, { ...(b.name !== undefined ? { name: b.name } : {}), ...(b.phone !== undefined ? { phone: b.phone } : {}), requester }),
      );
      return { ...json, schoolIds: schoolIdsFor(json.schoolIds, viewer) };
    },

    /** 0.81.0: the new temporary password is returned ONCE, together with the Teacher (never any stored secret). */
    resetTeacherPassword: async (teacherId: string, requester: AccountEditRequester, viewer?: TeacherViewer) => {
      const result = await getService().resetTeacherPassword(teacherId, requester);
      const json = serializeTeacher(result.teacher);
      return { teacher: { ...json, schoolIds: schoolIdsFor(json.schoolIds, viewer) }, temporaryPassword: result.temporaryPassword, mustChangePassword: true };
    },

    removeSchoolLink: async (teacherId: string, schoolId: string, actorId: string) =>
      serializeTeacherSchoolLink(await getService().removeSchoolLink(teacherId, schoolId, actorId)),
  };
}
