import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';
import type { RoleCode } from '../../../09-roles-permissions/public';
import type { GroupSortKey } from '../../application/ports/group-repository';
import type { GroupCurrentSurah, GroupCurrentSurahLookup, GroupSessionState, GroupSessionStateLookup } from '../../application/ports/group-session-state';
import type { GroupDto } from '../../application/dto/group-dto';
import type { GroupService } from '../../application/services/group-service';
import { isGroupStatus, type GroupStatus } from '../../domain/value-objects/group-settings';
import { serializeGroup, serializeGroupForParent, serializeGroupHistory, serializeGroupStudent, serializeStudentAssignment } from './group-serializer';

export type GroupHandlerService = Pick<
  GroupService,
  | 'createGroup' | 'getGroup' | 'listGroupsOfSchool' | 'listGroupsOfTeacher' | 'listOwnGroups' | 'listHistory' | 'updateGroup' | 'assignTeacher' | 'removeTeacher' | 'archiveGroup'
  | 'assignStudent' | 'unassignStudent' | 'moveStudent' | 'listStudentsOfGroup' | 'listAssignmentHistoryOfStudent'
>;

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

export interface GroupListRequest {
  readonly sort: { key: string; direction: 'asc' | 'desc' };
  readonly status: readonly string[] | undefined;
  readonly page: PageRequest;
}
export interface PagedRequest {
  readonly sort: { key: string; direction: 'asc' | 'desc' };
  readonly page: PageRequest;
}

const statuses = (value: readonly string[] | undefined): GroupStatus[] | undefined => value?.filter(isGroupStatus);

/**
 * Framework-free handlers behind the group routes: they map an already validated request to the application service and the response data.
 * The actor / user id and the authorized `role` always come from the verified token and the Authorization Engine, never from the body.
 */
export function createGroupHandlers(getService: () => GroupHandlerService, getSessionState?: () => GroupSessionStateLookup, getCurrentSurah?: () => GroupCurrentSurahLookup) {
  /**
   * 0.77.0: the full group view of the READ endpoints (`GET /groups/{id}`, `/schools/{schoolId}`, `/teacher/{id}`, `/mine`) carries `sessionState`: OPEN when the group has a
   * session whose status is OPEN or IN_PROGRESS now, CLOSED otherwise. ONE read for the whole page (no N+1). Without a lookup (a router built without Module 24) every group is CLOSED.
   */
  const withSessionState = async (groups: readonly GroupDto[]): Promise<Array<ReturnType<typeof serializeGroup> & { sessionState: GroupSessionState; currentSurah: GroupCurrentSurah | null }>> => {
    const open = groups.length > 0 && getSessionState ? new Set(await getSessionState().listGroupIdsWithOpenSession(groups.map((g) => g.id))) : new Set<string>();
    // 0.94.0: the current surah of each GROUP-mode group (null for an INDIVIDUAL group, where each student has their own, or a group with no memorization assignment yet). ONE read.
    const collective = groups.filter((g) => g.learningMode === 'GROUP').map((g) => g.id);
    const surahs = collective.length > 0 && getCurrentSurah ? await getCurrentSurah().currentSurahOfGroups(collective) : new Map<string, GroupCurrentSurah>();
    return groups.map((g) => ({ ...serializeGroup(g), sessionState: open.has(g.id) ? 'OPEN' : 'CLOSED', currentSurah: surahs.get(g.id) ?? null }));
  };
  return {
    createGroup: async (actorId: string, body: unknown) => {
      const b = obj(body);
      return serializeGroup(await getService().createGroup({ schoolId: b.schoolId as string, name: b.name, learningMode: b.learningMode, progression: b.progression, startingSurah: b.startingSurah, ...(b.teacherId ? { teacherId: b.teacherId as string } : {}) }, actorId));
    },

    /** A PARENT (authorized through their own child) gets the minimal view; the School Manager and the group's Teacher get the full one. */
    getGroup: async (groupId: string, role: string | undefined) => {
      const group = await getService().getGroup(groupId);
      return role === 'PARENT' ? serializeGroupForParent(group) : (await withSessionState([group]))[0]!;
    },

    listGroupsOfSchool: async (schoolId: string, input: GroupListRequest): Promise<PageResult<ReturnType<typeof serializeGroup> & { sessionState: GroupSessionState; currentSurah: GroupCurrentSurah | null }>> => {
      const page = await getService().listGroupsOfSchool(schoolId, { sort: input.sort.key as GroupSortKey, direction: input.sort.direction, ...(input.status ? { status: statuses(input.status)! } : {}), page: input.page });
      return { ...page, items: await withSessionState(page.items) };
    },

    /** The groups of one Teacher, narrowed by the service to the schools the viewer (role from the Authorization Engine decision) manages. */
    listGroupsOfTeacher: async (teacherId: string, viewer: { userId: string; role: string | undefined; activeEntityId?: string | null }, input: GroupListRequest): Promise<PageResult<ReturnType<typeof serializeGroup> & { sessionState: GroupSessionState; currentSurah: GroupCurrentSurah | null }>> => {
      const page = await getService().listGroupsOfTeacher(
        teacherId,
        { sort: input.sort.key as GroupSortKey, direction: input.sort.direction, ...(input.status ? { status: statuses(input.status)! } : {}), page: input.page },
        { userId: viewer.userId, role: viewer.role as RoleCode, ...(viewer.activeEntityId !== undefined ? { activeEntityId: viewer.activeEntityId } : {}) },
      );
      return { ...page, items: await withSessionState(page.items) };
    },

    listOwnGroups: async (userId: string, input: PagedRequest, activeEntityId?: string | null): Promise<PageResult<ReturnType<typeof serializeGroup> & { sessionState: GroupSessionState; currentSurah: GroupCurrentSurah | null }>> => {
      const page = await getService().listOwnGroups(userId, input.page, input.sort.direction, undefined, activeEntityId);
      return { ...page, items: await withSessionState(page.items) };
    },

    listHistory: async (groupId: string) => (await getService().listHistory(groupId)).map(serializeGroupHistory),

    updateGroup: async (groupId: string, actorId: string, body: unknown) => {
      const b = obj(body);
      const input = { ...(b.name !== undefined ? { name: b.name } : {}), ...(b.learningMode !== undefined ? { learningMode: b.learningMode } : {}), ...(b.progression !== undefined ? { progression: b.progression } : {}), ...(b.startingSurah !== undefined ? { startingSurah: b.startingSurah } : {}) };
      return serializeGroup(await getService().updateGroup(groupId, input, actorId));
    },

    assignTeacher: async (groupId: string, actorId: string, body: unknown) => serializeGroup(await getService().assignTeacher(groupId, obj(body).teacherId as string, actorId)),
    removeTeacher: async (groupId: string, actorId: string) => serializeGroup(await getService().removeTeacher(groupId, actorId)),
    archiveGroup: async (groupId: string, actorId: string, body: unknown) => serializeGroup(await getService().archiveGroup(groupId, obj(body).reason, actorId)),

    listStudents: async (groupId: string, input: PagedRequest): Promise<PageResult<ReturnType<typeof serializeGroupStudent>>> => {
      const page = await getService().listStudentsOfGroup(groupId, input.page, input.sort.direction);
      return { ...page, items: page.items.map(serializeGroupStudent) };
    },
    assignStudent: async (groupId: string, actorId: string, body: unknown) => serializeGroupStudent(await getService().assignStudent(groupId, obj(body).studentId as string, actorId)),
    unassignStudent: async (groupId: string, studentId: string, actorId: string): Promise<void> => getService().unassignStudent(groupId, studentId, actorId),
    moveStudent: async (groupId: string, studentId: string, actorId: string, body: unknown) => serializeGroupStudent(await getService().moveStudent(groupId, studentId, obj(body).targetGroupId as string, actorId, (obj(body).reason ?? '') as string)),

    listStudentAssignments: async (studentId: string) => (await getService().listAssignmentHistoryOfStudent(studentId)).map(serializeStudentAssignment),
  };
}
