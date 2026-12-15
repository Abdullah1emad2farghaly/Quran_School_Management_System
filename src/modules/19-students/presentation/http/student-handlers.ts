import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';
import type { StudentSortKey } from '../../application/ports/student-repository';
import type { StudentGroupLookup } from '../../application/ports/student-group-lookup';
import type { StudentDto } from '../../application/dto/student-dto';
import type { StudentService } from '../../application/services/student-service';
import { isStudentStatus, type StudentStatus } from '../../domain/value-objects/student-status';
import { serializeStudent, serializeStudentForTeacher, serializeStudentHistory } from './student-serializer';

export type StudentHandlerService = Pick<
  StudentService,
  'registerStudentWithParent' | 'getStudent' | 'listStudentsOfSchool' | 'listChildrenOfParentUser' | 'listChildrenOfParentForManager' | 'listHistory' | 'updateStudent' | 'deactivateStudent' | 'reactivateStudent' | 'archiveStudent'
>;

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

export interface StudentListRequest {
  readonly sort: { key: string; direction: 'asc' | 'desc' };
  readonly status: readonly string[] | undefined;
  /** 0.86.0: the name search (shared rule: every word, Arabic letters folded). */
  readonly search?: string;
  readonly page: PageRequest;
}

const statuses = (value: readonly string[] | undefined): StudentStatus[] | undefined => value?.filter(isStudentStatus);

/**
 * Framework-free handlers behind the student routes: they map an already validated request to the application service and the response
 * data. `actorId` / `userId` and the authorized `role` always come from the verified token and the Authorization Engine, never from the body.
 */
export function createStudentHandlers(getService: () => StudentHandlerService, getGroupLookup?: () => StudentGroupLookup) {
  /**
   * 0.78.0: the FULL student view of the READ endpoints (`GET /students/{id}` for the School Manager and the Parent, `/schools/{schoolId}`, `/parents/{parentId}`, `/mine`) carries
   * the student's current group: `groupId` and `groupName` (null when the student is in no group). ONE read per school present in the page (no N+1). Without a lookup (a router
   * built without Module 20) both are null. The Teacher's minimal view and the write responses are unchanged.
   */
  const withGroup = async (students: readonly StudentDto[]): Promise<Array<ReturnType<typeof serializeStudent> & { groupId: string | null; groupName: string | null }>> => {
    const current = new Map<string, { groupId: string; groupName: string }>();
    if (students.length > 0 && getGroupLookup) {
      const bySchool = new Map<string, string[]>();
      for (const st of students) bySchool.set(st.schoolId, [...(bySchool.get(st.schoolId) ?? []), st.id]);
      for (const [schoolId, ids] of bySchool) for (const row of await getGroupLookup().listCurrentGroupsOfStudents(ids, schoolId)) current.set(row.studentId, { groupId: row.groupId, groupName: row.groupName });
    }
    return students.map((st) => ({ ...serializeStudent(st), groupId: current.get(st.id)?.groupId ?? null, groupName: current.get(st.id)?.groupName ?? null }));
  };
  return {
    /** The actor was already authorized as the manager of `body.schoolId` by the Authorization Engine. */
    createStudent: async (actorId: string, body: unknown) => {
      const b = obj(body);
      const result = await getService().registerStudentWithParent(
        { schoolId: b.schoolId as string, fullName: b.fullName, nationalId: b.nationalId, gender: b.gender, joinDate: b.joinDate, parentPhone: b.parentPhone, villageName: b.villageName },
        actorId,
      );
      return { ...serializeStudent(result.student), parentAccountCreated: result.parentAccountCreated, parentLinkedToSchool: result.parentLinkedToSchool };
    },

    /** A TEACHER (authorized through a group assigned to them) gets the minimal view; the School Manager and the Parent get the full one. */
    getStudent: async (studentId: string, role: string | undefined) => {
      const student = await getService().getStudent(studentId);
      return role === 'TEACHER' ? serializeStudentForTeacher(student) : (await withGroup([student]))[0]!;
    },

    listStudentsOfSchool: async (schoolId: string, input: StudentListRequest): Promise<PageResult<ReturnType<typeof serializeStudent> & { groupId: string | null; groupName: string | null }>> => {
      const page = await getService().listStudentsOfSchool(schoolId, { sort: input.sort.key as StudentSortKey, direction: input.sort.direction, ...(input.status ? { status: statuses(input.status)! } : {}), ...(input.search ? { search: input.search } : {}), page: input.page });
      return { ...page, items: await withGroup(page.items) };
    },

    listOwnChildren: async (userId: string, input: StudentListRequest): Promise<PageResult<ReturnType<typeof serializeStudent> & { groupId: string | null; groupName: string | null }>> => {
      const page = await getService().listChildrenOfParentUser(userId, { sort: input.sort.key as StudentSortKey, direction: input.sort.direction, ...(input.status ? { status: statuses(input.status)! } : {}), ...(input.search ? { search: input.search } : {}), page: input.page });
      return { ...page, items: await withGroup(page.items) };
    },

    /** The caller (a School Manager) lists one Parent's Students in the schools they manage; the Parent link was already proven by the engine. */
    listParentStudents: async (managerUserId: string, parentId: string, input: StudentListRequest): Promise<PageResult<ReturnType<typeof serializeStudent> & { groupId: string | null; groupName: string | null }>> => {
      const page = await getService().listChildrenOfParentForManager(parentId, managerUserId, { sort: input.sort.key as StudentSortKey, direction: input.sort.direction, ...(input.status ? { status: statuses(input.status)! } : {}), ...(input.search ? { search: input.search } : {}), page: input.page });
      return { ...page, items: await withGroup(page.items) };
    },

    listHistory: async (studentId: string) => (await getService().listHistory(studentId)).map(serializeStudentHistory),

    updateStudent: async (studentId: string, actorId: string, body: unknown) => {
      const b = obj(body);
      return serializeStudent(
        await getService().updateStudent(
          studentId,
          {
            ...(b.fullName !== undefined ? { fullName: b.fullName } : {}),
            ...(b.gender !== undefined ? { gender: b.gender } : {}),
            ...(b.joinDate !== undefined ? { joinDate: b.joinDate } : {}),
            // 0.81.0: the National ID can be corrected (with a reason); the Parent and the school still never change (ignored if sent).
            ...(b.nationalId !== undefined ? { nationalId: b.nationalId } : {}),
            ...(b.reason !== undefined ? { reason: b.reason } : {}),
          },
          actorId,
        ),
      );
    },

    deactivateStudent: async (studentId: string, actorId: string, body: unknown) => serializeStudent(await getService().deactivateStudent(studentId, obj(body).reason, actorId)),
    reactivateStudent: async (studentId: string, actorId: string, body: unknown) => serializeStudent(await getService().reactivateStudent(studentId, obj(body).reason, actorId)),
    archiveStudent: async (studentId: string, actorId: string, body: unknown) => serializeStudent(await getService().archiveStudent(studentId, obj(body).reason, actorId)),
  };
}
