import { describe, expect, it } from 'vitest';
import { codeOf, createSchoolsHarness, gps } from '../../helpers/schools-harness';

const PAGE = { page: 1, pageSize: 50 };

describe('schools and administrative units (Module 41 integration)', () => {
  it('a school cannot be created without a unit: it is the address', async () => {
    const t = await createSchoolsHarness();
    const school = await t.create();
    expect(school.administrativeUnitId).toBe(t.defaultUnitId);
    expect(await codeOf(t.service.createSchool({ organizationId: t.org.id, name: 'بدون وحدة', gps, actorId: t.admin.id } as never))).toBe('SCHOOL_ADMINISTRATIVE_UNIT_REQUIRED');
  });

  it('creates a school with a unit of the organization country; the unit is stored', async () => {
    const t = await createSchoolsHarness();
    const unitId = t.unitIdOf('V1');
    const school = await t.service.createSchool({ organizationId: t.org.id, name: 'مدرسة القرية', ...t.address, gps, actorId: t.admin.id, administrativeUnitId: unitId });
    expect(school.administrativeUnitId).toBe(unitId);
    expect((await t.service.getById(school.id)).administrativeUnitId).toBe(unitId);
  });

  it('rejects a unit of another country, an unknown unit and a malformed id, and creates nothing', async () => {
    const t = await createSchoolsHarness();
    const base = { organizationId: t.org.id, name: 'مدرسة', ...t.address, gps, actorId: t.admin.id };
    expect(await codeOf(t.service.createSchool({ ...base, administrativeUnitId: t.unitIdOf('V1', 'FR') }))).toBe('ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH');
    expect(await codeOf(t.service.createSchool({ ...base, administrativeUnitId: '00000000-0000-4000-8000-000000000000' }))).toBe('ADMINISTRATIVE_UNIT_NOT_FOUND');
    expect(await codeOf(t.service.createSchool({ ...base, administrativeUnitId: 'not-a-uuid' }))).toBe('ADMINISTRATIVE_UNIT_NOT_FOUND');
    expect((await t.service.listSchools({ actorId: t.admin.id, page: PAGE })).total).toBe(0);
  });

  it('rejects an inactive unit', async () => {
    const t = await createSchoolsHarness();
    const id = t.unitIdOf('D2');
    t.unitRepo.units.set(id, { ...t.unitRepo.units.get(id)!, status: 'INACTIVE' });
    expect(await codeOf(t.service.createSchool({ organizationId: t.org.id, name: 'م', ...t.address, gps, actorId: t.admin.id, administrativeUnitId: id }))).toBe('ADMINISTRATIVE_UNIT_INACTIVE');
  });

  it('changes the unit of an existing school (a unit is always required); REJECTED schools are refused', async () => {
    const t = await createSchoolsHarness();
    const school = await t.create();
    const set = await t.service.setAdministrativeUnit({ schoolId: school.id, administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id });
    expect(set.administrativeUnitId).toBe(t.unitIdOf('D1'));
    expect((await t.service.setAdministrativeUnit({ schoolId: school.id, administrativeUnitId: t.unitIdOf('P2'), actorId: t.admin.id })).administrativeUnitId).toBe(t.unitIdOf('P2'));
    expect(await codeOf(t.service.setAdministrativeUnit({ schoolId: school.id, administrativeUnitId: null as never, actorId: t.admin.id }))).toBe('SCHOOL_ADMINISTRATIVE_UNIT_REQUIRED');
    expect(await codeOf(t.service.setAdministrativeUnit({ schoolId: school.id, administrativeUnitId: t.unitIdOf('V1', 'FR'), actorId: t.admin.id }))).toBe('ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH');
    await t.service.rejectSchool(school.id, t.admin.id, 'incomplete');
    expect(await codeOf(t.service.setAdministrativeUnit({ schoolId: school.id, administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id }))).toBe('SCHOOL_INVALID_STATUS_TRANSITION');
  });

  it('does not change the locality text or the status when the unit changes', async () => {
    const t = await createSchoolsHarness();
    const school = await t.create();
    const after = await t.service.setAdministrativeUnit({ schoolId: school.id, administrativeUnitId: t.unitIdOf('D1'), actorId: t.admin.id });
    expect(after).toMatchObject({ villageName: school.villageName, status: school.status, countryId: school.countryId });
  });

  it('filters by exact unit, by unit including descendants, by country; includeDescendants is explicit', async () => {
    const t = await createSchoolsHarness();
    const mk = async (name: string, unit: string) =>
      t.service.createSchool({ organizationId: t.org.id, name, ...t.address, gps, actorId: t.admin.id, administrativeUnitId: t.unitIdOf(unit) });
    await mk('s-p1', 'P1');
    await mk('s-d1', 'D1');
    await mk('s-v1', 'V1');
    await mk('s-d3', 'D3');
    const names = async (query: Record<string, unknown>) =>
      (await t.service.listSchools({ actorId: t.admin.id, page: PAGE, ...query } as never)).items.map((s) => s.name).sort();
    expect(await names({ administrativeUnit: { id: t.unitIdOf('P1'), includeDescendants: false } })).toEqual(['s-p1']);
    expect(await names({ administrativeUnit: { id: t.unitIdOf('P1'), includeDescendants: true } })).toEqual(['s-d1', 's-p1', 's-v1']);
    expect(await names({ administrativeUnit: { id: t.unitIdOf('D1'), includeDescendants: true } })).toEqual(['s-d1', 's-v1']);
    expect(await names({ administrativeUnit: { id: t.unitIdOf('V1'), includeDescendants: true } })).toEqual(['s-v1']);
    expect(await names({ administrativeUnit: { id: t.unitIdOf('P2'), includeDescendants: true } })).toEqual(['s-d3']);
    expect(await names({ countryId: t.adminCountry })).toHaveLength(4);
    expect(await names({ countryId: t.adminFrance })).toEqual([]);
  });

  it('keeps organization isolation: another organization manager never sees these schools through the filter', async () => {
    const t = await createSchoolsHarness();
    await t.service.createSchool({ organizationId: t.org.id, name: 'mine', ...t.address, gps, actorId: t.admin.id, administrativeUnitId: t.unitIdOf('P1') });
    const other = await t.newOrganization('Other');
    const otherAdmin = await t.newOrgAdmin(other.id);
    const seen = await t.service.listSchools({ actorId: otherAdmin.id, page: PAGE, administrativeUnit: { id: t.unitIdOf('P1'), includeDescendants: true } } as never);
    expect(seen.total).toBe(0);
  });

  it('describes a referenced unit (localized real type names and path) through Module 41', async () => {
    const t = await createSchoolsHarness();
    const described = await t.administrativeUnits.describeUnits([t.unitIdOf('V1')], 'ar');
    const ref = described.get(t.unitIdOf('V1'))!;
    expect(ref.divisionType.name).toBe('قرية');
    expect(ref.path.map((p) => p.name)).toEqual(['P1', 'D1', 'V1']);
  });
});
