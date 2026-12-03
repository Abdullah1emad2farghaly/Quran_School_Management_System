import type { PageResult } from '../../../00-shared-kernel/public';
import type { SchoolService } from '../../application/services/school-service';
import type { SchoolSortKey } from '../../application/ports/school-repository';
import type { AdministrativeUnitDescriber, AdministrativeUnitReference } from '../../application/ports/administrative-unit-port';
import type { SchoolStatus } from '../../domain/value-objects/school-status';
import type { ActingContext } from '../../application/services/school-management-access';
import { serializeApproval, serializeManager, serializeSchool, serializeSubmission, serializeManagerView } from './school-serializer';

export type SchoolHandlerService = Pick<
  SchoolService,
  | 'createSchool'
  | 'submitSchool'
  | 'listSchools'
  | 'getById'
  | 'approveSchool'
  | 'rejectSchool'
  | 'deactivateSchool'
  | 'reactivateSchool'
  | 'correctPendingGps'
  | 'setAdministrativeUnit'
  | 'assignSchoolManager'
  | 'revokeSchoolManager'
  | 'getCurrentManager'
  | 'getManagerHistory'
>;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

/**
 * Framework-free handlers behind the school routes: they map an already validated request to the application service
 * and the response data. They know nothing about Express; the router adds validation, authentication and the envelope.
 * `actorId` always comes from the verified access token (`req.auth.userId`), never from the body.
 */
export function createSchoolHandlers(getService: () => SchoolHandlerService, getDescriber?: () => AdministrativeUnitDescriber) {
  type SerializedSchool = ReturnType<typeof serializeSchool>;
  /** Adds the localized administrative unit (name, real division type, country, path) to serialized schools: ONE set-based call for any number of schools. */
  const withUnits = async (schools: readonly SerializedSchool[], locale: string): Promise<Array<SerializedSchool & { administrativeUnit: AdministrativeUnitReference | null }>> => {
    const ids = schools.map((s) => s.administrativeUnitId).filter((id): id is string => id !== null);
    const described = getDescriber && ids.length > 0 ? await getDescriber().describeUnits(ids, locale) : new Map<string, AdministrativeUnitReference>();
    return schools.map((s) => ({ ...s, administrativeUnit: s.administrativeUnitId ? (described.get(s.administrativeUnitId) ?? null) : null }));
  };
  const withUnit = async (school: SerializedSchool, locale: string) => (await withUnits([school], locale))[0] as SerializedSchool & { administrativeUnit: AdministrativeUnitReference | null };

  return {
    /** The actor (from the token) was already authorized for the organization by the Authorization Engine. */
    createSchool: async (actorId: string, body: unknown, locale = 'ar', actor?: ActingContext) => {
      const school = obj(obj(body).school);
      return withUnit(
        serializeSchool(
        await getService().createSchool({
          actorId,
          organizationId: obj(body).organizationId,
          ...(actor ? { actor } : {}),
          name: school.name,
          countryId: school.countryId,
          administrativeUnitId: school.administrativeUnitId,
          villageName: school.villageName ?? null,
          gps: school.gps,
        }),
        ),
        locale,
      );
    },

    submitSchool: async (body: unknown, authenticatedUserId?: string) => {
      const school = obj(obj(body).school);
      return serializeSubmission(
        await getService().submitSchool({
          applicant: obj(body).applicant,
          organizationId: obj(body).organizationId,
          name: school.name,
          countryId: school.countryId,
          administrativeUnitId: school.administrativeUnitId,
          villageName: school.villageName ?? null,
          gps: school.gps,
          ...(authenticatedUserId ? { authenticatedUserId } : {}),
        }),
      );
    },

    listSchools: async (
      actorId: string,
      query: {
        statuses?: readonly string[];
        countryId?: string;
        administrativeUnit?: { id: string; includeDescendants: boolean };
        search?: string;
        sort: { key: string; direction: 'asc' | 'desc' };
        page: { page: number; pageSize: number };
      },
      locale = 'ar',
      actor?: ActingContext,
    ) => {
      const result = await getService().listSchools({
        actorId,
        ...(actor ? { actor } : {}),
        ...(query.statuses ? { statuses: query.statuses as SchoolStatus[] } : {}),
        ...(query.countryId ? { countryId: query.countryId } : {}),
        ...(query.administrativeUnit ? { administrativeUnit: query.administrativeUnit } : {}),
        ...(query.search !== undefined ? { search: query.search } : {}),
        sort: query.sort.key as SchoolSortKey,
        direction: query.sort.direction,
        page: query.page,
      });
      return { ...result, items: await withUnits(result.items.map(serializeSchool), locale) } as PageResult<SerializedSchool & { administrativeUnit: AdministrativeUnitReference | null }>;
    },

    getSchool: async (schoolId: string, locale = 'ar') => withUnit(serializeSchool(await getService().getById(schoolId)), locale),

    setAdministrativeUnit: async (actorId: string, schoolId: string, body: unknown, locale = 'ar', actor?: ActingContext) =>
      withUnit(serializeSchool(await getService().setAdministrativeUnit({ schoolId, administrativeUnitId: obj(body).administrativeUnitId, actorId, ...(actor ? { actor } : {}) })), locale),

    approve: async (actorId: string, schoolId: string) => serializeApproval(await getService().approveSchool(schoolId, actorId)),

    reject: async (actorId: string, schoolId: string, body: unknown) => serializeSchool(await getService().rejectSchool(schoolId, actorId, obj(body).reason)),

    deactivate: async (actorId: string, schoolId: string) => serializeSchool(await getService().deactivateSchool(schoolId, actorId)),

    reactivate: async (actorId: string, schoolId: string) => serializeSchool(await getService().reactivateSchool(schoolId, actorId)),

    correctGps: async (actorId: string, schoolId: string, body: unknown) => serializeSchool(await getService().correctPendingGps(schoolId, obj(body).gps, actorId)),

    assignManager: async (actorId: string, schoolId: string, body: unknown) =>
      serializeManager(await getService().assignSchoolManager({ schoolId, userId: obj(body).userId, actorId })),

    revokeManager: async (actorId: string, schoolId: string) => serializeManager(await getService().revokeSchoolManager({ schoolId, actorId })),

    /** 0.72.0: `{ schoolId, manager }`, `manager` null when the school has no ACTIVE assignment. */
    currentManager: async (schoolId: string) => {
      const current = await getService().getCurrentManager(schoolId);
      return { schoolId: current.schoolId, manager: current.manager ? serializeManagerView(current.manager) : null };
    },

    managerHistory: async (schoolId: string) => (await getService().getManagerHistory(schoolId)).map(serializeManagerView),
  };
}
