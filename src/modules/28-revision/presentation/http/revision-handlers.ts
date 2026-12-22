import type { PageRequest, PageResult } from '../../../00-shared-kernel/public';
import type { QuranStructureLookup } from '../../../21-quran-structure/public';
import type { RevisionService } from '../../application/services/revision-service';
import { serializeAssignment, serializeCorrection, serializeRecord, serializeSetSyllabus, serializeSyllabus } from './revision-serializer';

export type RevisionHandlerService = Pick<
  RevisionService,
  | 'modifyAssignment' | 'cancelAssignment' | 'correctRecord' | 'listStudentRecords' | 'findGroupIdOfAssignment' | 'findGroupIdOfRecord'
  | 'listSyllabi' | 'setSyllabus' | 'stopSyllabus'
>;

export interface StudentRecordsRequest {
  readonly direction: 'asc' | 'desc';
  readonly page: PageRequest;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

/** Framework-free handlers behind the revision routes. The caller always comes from the verified token, never from the body. Ranges are validated by Module 22. */
export function createRevisionHandlers(getService: () => RevisionHandlerService, getQuran: () => Pick<QuranStructureLookup, 'listAyahs'>) {
  return {
    /** The approved Quran ayahs for the revision selection UI: Module 21's own contract and DTO, unchanged and not filtered by any student progress. */
    listAyahs: (input: StudentRecordsRequest) => getQuran().listAyahs(input.page, input.direction),
    modifyAssignment: async (assignmentId: string, userId: string, body: unknown) => serializeAssignment(await getService().modifyAssignment(assignmentId, userId, { range: obj(body).range })),
    cancelAssignment: async (assignmentId: string, userId: string) => serializeAssignment(await getService().cancelAssignment(assignmentId, userId)),
    correctRecord: async (recordId: string, userId: string, body: unknown) => serializeCorrection(await getService().correctRecord(recordId, userId, { gps: obj(body).gps, range: obj(body).range, reason: obj(body).reason })),
    listStudent: async (studentId: string, input: StudentRecordsRequest): Promise<PageResult<ReturnType<typeof serializeRecord>>> => {
      const page = await getService().listStudentRecords(studentId, input);
      return { ...page, items: page.items.map(serializeRecord) };
    },
    // 0.93.0: the revision syllabus (School Manager).
    listSyllabi: async (groupId: string) => (await getService().listSyllabi(groupId)).map(serializeSyllabus),
    setSyllabus: async (groupId: string, userId: string, body: unknown) => {
      const b = obj(body);
      return serializeSetSyllabus(await getService().setSyllabus(groupId, userId, { studentId: b.studentId, range: b.range, unit: b.unit, amount: b.amount }));
    },
    stopSyllabus: async (groupId: string, userId: string, body: unknown) => serializeSyllabus(await getService().stopSyllabus(groupId, userId, { studentId: obj(body).studentId })),
    groupIdOfAssignment: (assignmentId: string) => getService().findGroupIdOfAssignment(assignmentId),
    groupIdOfRecord: (recordId: string) => getService().findGroupIdOfRecord(recordId),
  };
}
