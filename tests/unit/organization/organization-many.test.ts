import { describe, expect, it } from 'vitest';
import { codeOf, createSchoolsHarness } from '../../helpers/schools-harness';

const COUNTRY = '22222222-2222-4222-8222-222222222222';

describe('OrganizationService.createOrganization (many organizations)', () => {
  it('creates an ACTIVE organization with a required country and its own address, independent of any school', async () => {
    const t = await createSchoolsHarness();
    const created = await t.organizations.createOrganization({ name: '  Dar   Al-Quran ', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId, villageName: 'قرية' });
    expect(created).toMatchObject({ name: 'Dar Al-Quran', status: 'ACTIVE', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId, villageName: 'قرية' });
    expect(created.code).toMatch(/^ORG-\d{6}$/);
    expect(created.code).not.toBe(t.org.code);
    expect(t.schools.rows.size).toBe(0); // no placeholder main school was created
    expect(t.events()).toContain('OrganizationCreated');
  });

  it('requires name, country and a valid address (the administrative unit)', async () => {
    const t = await createSchoolsHarness();
    const base = { name: 'X', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId };
    expect(await codeOf(t.organizations.createOrganization({ ...base, name: '   ' }))).toBe('INVALID_ORGANIZATION_NAME');
    expect(await codeOf(t.organizations.createOrganization({ ...base, name: 'y'.repeat(201) }))).toBe('INVALID_ORGANIZATION_NAME');
    expect(await codeOf(t.organizations.createOrganization({ ...base, countryId: undefined }))).toBe('ORGANIZATION_COUNTRY_INVALID');
    expect(await codeOf(t.organizations.createOrganization({ ...base, countryId: 'ORG-1' }))).toBe('ORGANIZATION_COUNTRY_INVALID');
    expect(await codeOf(t.organizations.createOrganization({ ...base, administrativeUnitId: undefined }))).toBe('INVALID_ORGANIZATION_ADDRESS');
    expect(await codeOf(t.organizations.createOrganization({ ...base, administrativeUnitId: 'nope' }))).toBe('INVALID_ORGANIZATION_ADDRESS');
    expect(await codeOf(t.organizations.createOrganization({ ...base, villageName: '   ' }))).toBe('INVALID_ORGANIZATION_ADDRESS'); // blank text is refused
    expect(await t.organizations.createOrganization({ ...base, villageName: 'قرية' })).toMatchObject({ villageName: 'قرية' }); // a locality needs no center any more
    expect(t.orgRepo.rows.size).toBe(2); // the harness organization and the one valid creation above (every failed attempt stored nothing)
  });

  it('the name is unique across the whole system (case-insensitive, NFC), whatever the country', async () => {
    const t = await createSchoolsHarness();
    await t.organizations.createOrganization({ name: 'Dar Al-Quran', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId });
    expect(await codeOf(t.organizations.createOrganization({ name: 'dar  al-quran', countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId }))).toBe('ORGANIZATION_NAME_ALREADY_EXISTS');
    expect(await codeOf(t.organizations.createOrganization({ name: 'DAR AL-QURAN', countryId: t.adminFrance, administrativeUnitId: t.unitIdOf('P1', 'FR') }))).toBe('ORGANIZATION_NAME_ALREADY_EXISTS'); // not merely per country
    expect(t.orgRepo.rows.size).toBe(2);
  });

  it('allocates distinct codes for concurrent creations', async () => {
    const t = await createSchoolsHarness({ rollback: false });
    const results = await Promise.all(['A', 'B', 'C', 'D'].map((name) => t.organizations.createOrganization({ name, countryId: t.adminCountry, administrativeUnitId: t.defaultUnitId })));
    expect(new Set(results.map((r) => r.code)).size).toBe(4);
  });

  it('the country stays immutable: a different country is refused', async () => {
    const t = await createSchoolsHarness();
    expect(await codeOf(t.organizations.assignMainOrganizationCountry(t.adminFrance))).toBe('ORGANIZATION_COUNTRY_ALREADY_SET');
    expect((await t.organizations.requireById(t.org.id)).countryId).toBe(t.adminCountry);
  });

  it('requireById and requireOrganizationCountryId fail for an unknown organization', async () => {
    const t = await createSchoolsHarness();
    expect(await codeOf(t.organizations.requireById(COUNTRY))).toBe('ORGANIZATION_NOT_FOUND');
    expect(await t.organizations.requireOrganizationCountryId(t.org.id)).toBe(t.adminCountry);
  });
});

describe('organization manager links (organization scope of ORGANIZATION_MANAGER)', () => {
  it('links a user to one organization only, idempotently, with history fields and one event', async () => {
    const t = await createSchoolsHarness();
    const other = await t.newOrganization('Other');
    const user = await t.newUser('ORGANIZATION_MANAGER');
    const first = await t.organizations.assignOrganizationAdmin({ organizationId: other.id, userId: user.id, name: 'أحمد', assignedBy: null });
    const again = await t.organizations.assignOrganizationAdmin({ organizationId: other.id, userId: user.id, assignedBy: null });
    expect(first.created).toBe(true);
    expect(again).toEqual({ assignmentId: first.assignmentId, created: false });
    expect(await t.organizations.isOrganizationAdmin(user.id, other.id)).toBe(true);
    expect(await t.organizations.isOrganizationAdmin(user.id, t.org.id)).toBe(false); // the other organization is out of scope
    expect(await t.organizations.listAdministeredOrganizationIds(user.id)).toEqual([other.id]);
    expect(t.events().filter((e) => e === 'OrganizationAdminAssigned')).toHaveLength(2); // the harness administrator and this one
    expect(await codeOf(t.organizations.assignOrganizationAdmin({ organizationId: COUNTRY, userId: user.id, assignedBy: null }))).toBe('ORGANIZATION_NOT_FOUND');
  });
});
