import type { AuditNameDirectory, AuditNameRequest, AuditNames } from '../modules/35-history-audit/public';

/**
 * The audit trail's names (0.74.0), answered through the PUBLIC services of the owning modules (Module 35 depends on no business module, so the composition root does this).
 * Every id is looked up once (de-duplicated per page); the user accounts and the groups in ONE batched read each (`IdentityService.findManyByIds`,
 * `GroupService.listNamesByIds`), the other entities one read per DISTINCT id (the same convention as the reports' `schoolNames`). A failed or empty lookup leaves the name out
 * (the response carries null), never the id. Typed structurally so tests can wire in-memory services; no side effects at import.
 */
export interface AuditNameDirectoryDeps {
  readonly organizations: { findById(id: string): Promise<{ readonly name: string } | undefined> };
  readonly schools: { findById(id: string): Promise<{ readonly name: string } | undefined> };
  readonly students: { findById(id: string): Promise<{ readonly fullName: string } | undefined> };
  readonly parents: { findById(id: string): Promise<{ readonly name: string } | undefined> };
  readonly teachers: { findById(id: string): Promise<{ readonly name: string } | undefined> };
  readonly groups: { listNamesByIds(ids: readonly string[]): Promise<ReadonlyMap<string, string>> };
  readonly identity: { findManyByIds(ids: readonly string[]): Promise<ReadonlyArray<{ readonly id: string; readonly fullName: string | null }>> };
  /** 0.84.0 (optional): a country's name (Module 14), for `countryId` inside an audit record. */
  readonly countries?: { getCountry(id: string): Promise<{ readonly name: string } | undefined> };
}

const safely = async <T>(read: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await read();
  } catch {
    return undefined; // a record whose entity can no longer be read keeps its row; only the name is missing
  }
};

async function namesByOne(ids: readonly string[], read: (id: string) => Promise<string | undefined>): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const name = await safely(() => read(id));
      if (typeof name === 'string' && name !== '') names.set(id, name);
    }),
  );
  return names;
}

export function createAuditNameDirectory(deps: AuditNameDirectoryDeps): AuditNameDirectory {
  return {
    async namesOf(request: AuditNameRequest): Promise<AuditNames> {
      const idsOf = (type: string) => request.entities.filter((e) => e.type === type).map((e) => e.id);
      const organizationIds = [...request.organizationIds, ...idsOf('Organization')];
      const schoolIds = [...request.schoolIds, ...idsOf('School')];
      const countries = deps.countries;
      const [organizations, schools, students, parents, teachers, groups, users, countryNames] = await Promise.all([
        namesByOne(organizationIds, async (id) => (await deps.organizations.findById(id))?.name),
        namesByOne(schoolIds, async (id) => (await deps.schools.findById(id))?.name),
        namesByOne(idsOf('Student'), async (id) => (await deps.students.findById(id))?.fullName),
        namesByOne(idsOf('Parent'), async (id) => (await deps.parents.findById(id))?.name),
        namesByOne(idsOf('Teacher'), async (id) => (await deps.teachers.findById(id))?.name),
        idsOf('Group').length > 0 ? safely(() => deps.groups.listNamesByIds([...new Set(idsOf('Group'))])) : Promise.resolve(new Map<string, string>()),
        idsOf('User').length > 0 ? safely(() => deps.identity.findManyByIds([...new Set(idsOf('User'))])) : Promise.resolve([]),
        countries ? namesByOne(idsOf('Country'), async (id) => (await countries.getCountry(id))?.name) : Promise.resolve(new Map<string, string>()),
      ]);
      const entities = new Map<string, string>();
      const put = (type: string, names: ReadonlyMap<string, string> | undefined) => {
        for (const id of idsOf(type)) {
          const name = names?.get(id);
          if (name) entities.set(`${type}:${id}`, name);
        }
      };
      put('Organization', organizations);
      put('School', schools);
      put('Student', students);
      put('Parent', parents);
      put('Teacher', teachers);
      put('Group', groups);
      put('Country', countryNames);
      put('User', new Map((users ?? []).filter((u) => u.fullName).map((u) => [u.id, u.fullName as string])));
      return { organizations, schools, entities };
    },
  };
}
