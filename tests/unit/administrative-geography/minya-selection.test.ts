import { describe, expect, it } from 'vitest';
import type { TransactionContext, UnitOfWork } from '../../../src/modules/00-shared-kernel/public';
import {
  AdministrativeGeographyService,
  EGYPT_SEED,
  InMemoryAdministrativeGeographyRepository,
  SeedCountryGeography,
  validateCountrySeed,
  type CountrySeedModule,
} from '../../../src/modules/41-administrative-geography/public';
import { codeOf, createSchoolsHarness, gps } from '../../helpers/schools-harness';

const tx = {} as TransactionContext;
const unitOfWork: UnitOfWork = { run: (work) => work(tx) };
const clock = { now: () => new Date('2026-11-25T10:00:00Z') };

const MINYA_MARKAZ_AR = ['العدوة', 'مغاغة', 'بني مزار', 'مطاي', 'سمالوط', 'المنيا', 'أبو قرقاص', 'ملوي', 'دير مواس'];
const minyaSeed = () => EGYPT_SEED.units.find((u) => u.name === 'المنيا' && u.type === 'governorate')!;

async function seededEgypt() {
  const repository = new InMemoryAdministrativeGeographyRepository();
  const seeder = new SeedCountryGeography({ repository, unitOfWork, clock });
  await seeder.run(EGYPT_SEED);
  const service = new AdministrativeGeographyService({ repository, clock });
  const egypt = (await service.listCountries({ locale: 'ar' })).items.find((c) => c.iso2 === 'EG')!;
  return { repository, seeder, service, egypt };
}

describe('Minya seed (Task 2)', () => {
  it('Minya Governorate is seeded and the seed module is structurally valid', () => {
    expect(() => validateCountrySeed(EGYPT_SEED)).not.toThrow();
    expect(minyaSeed().translations?.map((t) => t.name)).toEqual(['المنيا', 'Minya']);
  });

  it('seeds exactly the nine required markaz with their Arabic names, directly under the governorate, with English names', () => {
    const markaz = (minyaSeed().children ?? []).filter((c) => c.type === 'markaz');
    expect(markaz.map((m) => m.name).sort()).toEqual([...MINYA_MARKAZ_AR].sort());
    expect(markaz.map((m) => m.translations?.find((t) => t.locale === 'en')?.name).sort()).toEqual(
      ['Abu Qurqas', 'Al-Adwa', 'Beni Mazar', 'Deir Mawas', 'Maghagha', 'Mallawi', 'Matai', 'Minya', 'Samalut'].sort(),
    );
    for (const m of markaz) expect(m.children).toBeUndefined(); // no village-level or other children below a markaz
  });

  it('Samalut is exactly ONE markaz (no East/West split)', () => {
    const all = JSON.stringify(EGYPT_SEED.units);
    expect(all).not.toContain('سمالوط شرق');
    expect(all).not.toContain('سمالوط غرب');
    expect((minyaSeed().children ?? []).filter((c) => c.name.includes('سمالوط'))).toEqual([expect.objectContaining({ name: 'سمالوط', type: 'markaz' })]);
  });

  it('New Minya is ONE city whose parent is the governorate (not a markaz); there is no duplicate Qism record', () => {
    const matches: { parent: string; type: string; name: string }[] = [];
    const walk = (units: readonly (typeof EGYPT_SEED.units)[number][], parent: string): void => {
      for (const u of units) {
        if (u.name.includes('المنيا الجديدة')) matches.push({ parent, type: u.type, name: u.name });
        walk(u.children ?? [], `${parent}/${u.type}:${u.name}`);
      }
    };
    walk(EGYPT_SEED.units, '');
    expect(matches).toEqual([{ parent: '/governorate:المنيا', type: 'city', name: 'المنيا الجديدة' }]);
    const nm = (minyaSeed().children ?? []).find((c) => c.name === 'المنيا الجديدة')!;
    expect(nm.translations).toEqual(expect.arrayContaining([{ locale: 'ar', name: 'المنيا الجديدة' }, { locale: 'en', name: 'New Minya' }]));
  });

  it('seeds ONLY formal units: nothing but markaz and the city under Minya; no village type; no locality words; no identifiers', () => {
    expect(minyaSeed().children).toHaveLength(10);
    expect((minyaSeed().children ?? []).every((c) => c.type === 'markaz' || c.type === 'city')).toBe(true);
    expect(EGYPT_SEED.divisionTypes.map((d) => d.code)).not.toContain('village');
    expect(EGYPT_SEED.rules.some((r) => r.parent === 'village' || r.child === 'village')).toBe(false);
    expect(JSON.stringify(EGYPT_SEED.units)).not.toMatch(/قرية|عزبة|نجع|تابع|شياخة/);
    expect(JSON.stringify(EGYPT_SEED.units)).not.toContain('أسطال');
    expect(JSON.stringify(EGYPT_SEED.units)).not.toContain('"identifiers"');
    expect(JSON.stringify(EGYPT_SEED.units)).not.toContain('"code"'); // no invented official codes
  });

  it('stores correct parent-child relationships in the database model and is idempotent (no duplicates on repeated runs)', async () => {
    const { repository, seeder, service, egypt } = await seededEgypt();
    const typeCode = (id: string) => repository.types.get(id)!.code;
    const minya = [...repository.units.values()].find((u) => u.name === 'المنيا' && u.parentId === null)!;
    const children = [...repository.units.values()].filter((u) => u.parentId === minya.id);
    expect(children).toHaveLength(10);
    expect(children.filter((u) => typeCode(u.divisionTypeId) === 'markaz').map((u) => u.name).sort()).toEqual([...MINYA_MARKAZ_AR].sort());
    const newMinya = children.find((u) => u.name === 'المنيا الجديدة')!;
    expect(typeCode(newMinya.divisionTypeId)).toBe('city');
    expect(newMinya.parentId).toBe(minya.id);
    // the markaz "المنيا" is a different unit from the governorate "المنيا"
    const minyaMarkaz = children.find((u) => u.name === 'المنيا')!;
    expect(minyaMarkaz.id).not.toBe(minya.id);
    // no unit below a markaz or the city
    for (const c of children) expect([...repository.units.values()].filter((u) => u.parentId === c.id)).toHaveLength(0);
    const before = repository.units.size;
    expect(before).toBe(37);
    const again = await seeder.run(EGYPT_SEED);
    expect(again).toMatchObject({ unitsCreated: 0, unitsAlreadyPresent: 37, divisionTypesCreated: 0, rulesCreated: 0 });
    await seeder.run(EGYPT_SEED);
    expect(repository.units.size).toBe(before);
    expect((await service.listRootUnits(egypt.id, { locale: 'ar' })).items).toHaveLength(27);
  });

  it('other governorates stay untouched (only the 27 governorates, no children)', () => {
    for (const u of EGYPT_SEED.units) if (u.name !== 'المنيا') expect(u.children).toBeUndefined();
  });
});

describe('selection workflow contract (Task 1): the hierarchy decides the last formal level', () => {
  it('Egypt -> Minya -> Samalut: Samalut says ENTER_LOCALITY, the others before it say SELECT_UNIT; there is no village level in the structure', async () => {
    const { service, egypt } = await seededEgypt();
    const structure = await service.getAdministrativeStructure(egypt.id, 'ar');
    expect(structure.divisionTypes.map((d) => d.code)).not.toContain('village');
    const roots = await service.listRootUnits(egypt.id, { locale: 'ar', search: 'المنيا' });
    const minya = roots.items.find((u) => u.name === 'المنيا')!;
    expect(minya).toMatchObject({ hasChildren: true, nextStep: 'SELECT_UNIT', divisionType: { code: 'governorate', name: 'محافظة' } });
    const kids = await service.listChildren(minya.id, { locale: 'ar' });
    expect(kids.items).toHaveLength(10);
    const samalut = kids.items.find((u) => u.name === 'سمالوط')!;
    expect(samalut).toMatchObject({ nextStep: 'ENTER_LOCALITY', hasChildren: false, divisionType: { code: 'markaz', name: 'مركز' } });
    // the selected unit remains Samalut; nothing offers a village selector: no child type of Samalut has any unit
    const samalutChildren = await service.listChildren(samalut.id, { locale: 'ar' });
    expect(samalutChildren.items).toEqual([]);
    expect(samalutChildren.childTypes.every((c) => !c.hasUnits)).toBe(true);
    expect(samalutChildren.childTypes.map((c) => c.code)).not.toContain('village');
    const details = await service.getUnit(samalut.id, 'ar');
    expect(details.nextStep).toBe('ENTER_LOCALITY');
    expect(details.path.map((p) => `${p.divisionType.name} ${p.name}`)).toEqual(['محافظة المنيا']);
    // New Minya: also a last formal level
    expect(kids.items.find((u) => u.name === 'المنيا الجديدة')).toMatchObject({ nextStep: 'ENTER_LOCALITY', divisionType: { code: 'city', name: 'مدينة' } });
  });

  it('another country follows ITS OWN configured hierarchy (three levels, different type names)', async () => {
    const testland: CountrySeedModule = {
      iso2: 'TL',
      country: { iso3: 'TLD', phoneCode: null, defaultLocale: 'en', currencyCode: null, translations: [{ locale: 'en', name: 'Testland' }] },
      scheme: { code: 'default', name: 'd', version: 'v1' },
      divisionTypes: [
        { code: 'province', level: 1, isTerminal: false, translations: [{ locale: 'en', name: 'Province' }] },
        { code: 'commune', level: 2, isTerminal: false, translations: [{ locale: 'en', name: 'Commune' }] },
        { code: 'ward', level: 3, isTerminal: true, translations: [{ locale: 'en', name: 'Ward' }] },
      ],
      rules: [{ parent: 'province', child: 'commune' }, { parent: 'commune', child: 'ward' }],
      units: [{ name: 'North', type: 'province', children: [{ name: 'Alpha', type: 'commune', children: [{ name: 'W1', type: 'ward' }] }] }, { name: 'South', type: 'province' }],
    };
    const repository = new InMemoryAdministrativeGeographyRepository();
    await new SeedCountryGeography({ repository, unitOfWork, clock }).run(testland);
    const service = new AdministrativeGeographyService({ repository, clock });
    const tl = (await service.listCountries({ locale: 'en' })).items[0]!;
    const roots = await service.listRootUnits(tl.id, { locale: 'en' });
    expect(Object.fromEntries(roots.items.map((u) => [u.name, u.nextStep]))).toEqual({ North: 'SELECT_UNIT', South: 'ENTER_LOCALITY' });
    const alpha = (await service.listChildren(roots.items.find((u) => u.name === 'North')!.id, { locale: 'en' })).items[0]!;
    expect(alpha.nextStep).toBe('SELECT_UNIT'); // two more formal levels here than in Egypt/Minya
    const ward = (await service.listChildren(alpha.id, { locale: 'en' })).items[0]!;
    expect(ward).toMatchObject({ nextStep: 'ENTER_LOCALITY', isTerminal: true });
  });
});

describe('schools: the locality is free text, the unit stays the last formal level (Task 1)', () => {
  const unit = (t: Awaited<ReturnType<typeof createSchoolsHarness>>, name: string, typeCode: string) =>
    [...t.unitRepo.units.values()].find((u) => u.name === name && t.unitRepo.types.get(u.divisionTypeId)?.code === typeCode)!;

  it('Samalut + an unknown locality: the unit stays Samalut and the locality is stored as text, not as a unit', async () => {
    const t = await createSchoolsHarness({ egyptSeed: true });
    const samalut = unit(t, 'سمالوط', 'markaz');
    const unitsBefore = t.unitRepo.units.size;
    const school = await t.service.createSchool({
      organizationId: t.org.id, name: 'مدرسة أسطال', villageName: 'أسطال', gps, actorId: t.admin.id, administrativeUnitId: samalut.id,
    });
    expect(school.administrativeUnitId).toBe(samalut.id);
    expect(school.villageName).toBe('أسطال');
    expect(school).not.toHaveProperty('centerName'); // there is no separate center text: the unit IS the center level
    expect(t.unitRepo.units.size).toBe(unitsBefore); // no unit was created for the locality
    expect([...t.unitRepo.units.values()].some((u) => u.name === 'أسطال')).toBe(false);
    const stored = await t.service.getById(school.id);
    expect(stored).toMatchObject({ administrativeUnitId: samalut.id, villageName: 'أسطال' });
    // the saved result reads: Egypt, Minya Governorate, Samalut Markaz, village Astal
    const ref = (await t.administrativeUnits.describeUnits([samalut.id], 'ar')).get(samalut.id)!;
    // `path` runs from the root down to the unit itself
    expect(ref.path.map((p) => p.id).pop()).toBe(samalut.id);
    const line = [ref.country.name, ...ref.path.map((p) => `${p.divisionType.name} ${p.name}`), `قرية ${stored.villageName}`].join('، ');
    expect(line).toBe('مصر، محافظة المنيا، مركز سمالوط، قرية أسطال');
  });

  it('keeps any kind of locality as text (ezba, nagaa, neighborhood, a free local name)', async () => {
    const t = await createSchoolsHarness({ egyptSeed: true });
    const samalut = unit(t, 'سمالوط', 'markaz');
    for (const [i, locality] of ['عزبة النخل', 'نجع حمادي', 'شياخة السلام', 'اسم محلي حر'].entries()) {
      const school = await t.service.createSchool({
        organizationId: t.org.id, name: `مدرسة ${i}`, villageName: locality, gps, actorId: t.admin.id, administrativeUnitId: samalut.id,
      });
      expect([school.villageName, school.administrativeUnitId]).toEqual([locality, samalut.id]);
    }
  });

  it('works for New Minya City (a last formal level whose parent is the governorate)', async () => {
    const t = await createSchoolsHarness({ egyptSeed: true });
    const nm = unit(t, 'المنيا الجديدة', 'city');
    const school = await t.service.createSchool({ organizationId: t.org.id, name: 'مدرسة', villageName: 'الحي الأول', gps, actorId: t.admin.id, administrativeUnitId: nm.id });
    expect([school.administrativeUnitId, school.villageName]).toEqual([nm.id, 'الحي الأول']);
  });

  it('a unit is required; a unit without a locality leaves the free text empty', async () => {
    const t = await createSchoolsHarness({ egyptSeed: true });
    expect(await codeOf(t.service.createSchool({ organizationId: t.org.id, name: 'x', villageName: 'قرية', gps, actorId: t.admin.id } as never))).toBe('SCHOOL_ADMINISTRATIVE_UNIT_REQUIRED');
    const samalut = unit(t, 'سمالوط', 'markaz');
    const classified = await t.service.createSchool({ organizationId: t.org.id, name: 'بدون محلية', gps, actorId: t.admin.id, administrativeUnitId: samalut.id });
    expect([classified.administrativeUnitId, classified.villageName]).toEqual([samalut.id, null]);
  });

  it('a unit of another country is still rejected (same-country validation)', async () => {
    const t = await createSchoolsHarness({ egyptSeed: true });
    expect(await codeOf(t.service.createSchool({ organizationId: t.org.id, name: 'x', villageName: 'محلية', gps, actorId: t.admin.id, administrativeUnitId: t.unitIdOf('V1', 'FR') }))).toBe('ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH');
  });
});
