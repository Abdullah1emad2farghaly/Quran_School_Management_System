import { describe, expect, it } from 'vitest';
import { createStudentsHarness } from '../../helpers/students-harness';

/**
 * 0.86.0 (owner decision of 2026-12-14): search in the Parent and Teacher lists by name or phone, and in the Student list by name. The search narrows the list BEFORE
 * counting and paging (the total counts the matches only); nothing else of the lists changes.
 */
const page = { page: 1, pageSize: 10 };

async function world() {
  const t = await createStudentsHarness();
  const school = await t.newSchool();
  const other = await t.newSchool('مدرسة أخرى');
  const manager = await t.newSchoolManager(school.id);
  const otherManager = await t.newSchoolManager(other.id);
  const ahmed = (await t.parents.registerParent({ schoolId: school.id, name: 'أحمد محمد علي', phone: '01011112222', villageName: 'برمشا' }, manager.id)).parent;
  const fatma = (await t.parents.registerParent({ schoolId: school.id, name: 'فاطمة حسن سعيد', phone: '01233334444', villageName: 'برمشا' }, manager.id)).parent;
  await t.parents.registerParent({ schoolId: other.id, name: 'أحمد خالد سالم', phone: '01055556666', villageName: 'برمشا' }, otherManager.id); // another school
  const ibrahim = (await t.teachers.registerTeacher({ schoolId: school.id, name: 'إبراهيم يوسف مصطفى', phone: '01577778888' }, manager.id)).teacher;
  await t.teachers.registerTeacher({ schoolId: school.id, name: 'سعيد علي حسن', phone: '01099990000' }, manager.id);
  const omar = await t.registerStudent(school.id, ahmed.id, manager.id, { fullName: 'عمر أحمد محمد' });
  await t.registerStudent(school.id, fatma.id, manager.id, { fullName: 'مريم فاطمة حسن' });
  return { t, school, ahmed, fatma, ibrahim, omar };
}

describe('Parent list search (name or phone)', () => {
  it('by name with the Arabic letters folded, by part of the phone in any typing; only the school\'s Parents; the total counts matches', async () => {
    const { t, school, ahmed, fatma } = await world();
    const list = (search?: string) => t.parents.listParentsOfSchool({ schoolId: school.id, ...(search !== undefined ? { search } : {}), page });
    const found = await list('احمد');
    expect(found.items.map((p) => p.id)).toEqual([ahmed.id]); // not the Ahmed of the other school
    expect(found.total).toBe(1); // the total counts the matches only
    expect((await list('فاطمه')).items.map((p) => p.id)).toEqual([fatma.id]);
    expect((await list('2222')).items.map((p) => p.id)).toEqual([ahmed.id]);
    expect((await list('+20123')).items.map((p) => p.id)).toEqual([fatma.id]);
    const none = await list('لا أحد');
    expect(none.items).toEqual([]);
    expect(none.total).toBe(0);
    expect((await list('')).items).toHaveLength(2); // an empty search lists everything, as before
    expect((await list()).items).toHaveLength(2);
  });
});

describe('Teacher list search (name or phone)', () => {
  it('in the school list and in the organization list', async () => {
    const { t, school, ibrahim } = await world();
    const ofSchool = (search: string) => t.teachers.listTeachersOfSchool({ schoolId: school.id, search, page });
    expect((await ofSchool('ابراهيم مصطفي')).items.map((x) => x.id)).toEqual([ibrahim.id]);
    expect((await ofSchool('7777')).items.map((x) => x.id)).toEqual([ibrahim.id]);
    expect((await ofSchool('حسن')).items).toHaveLength(1);
    const ofOrganization = await t.teachers.listTeachersOfOrganization({ organizationId: t.org.id, actor: { role: 'ORGANIZATION_MANAGER', activeEntityId: t.org.id }, search: '0157', page });
    expect(ofOrganization.items.map((x) => x.id)).toEqual([ibrahim.id]);
  });
});

describe('Student list search (name)', () => {
  it('every word, folded letters, in the school list and in a Parent\'s list', async () => {
    const { t, school, ahmed, omar } = await world();
    const result = await t.students.listStudentsOfSchool(school.id, { search: 'عمر احمد', page });
    expect(result.items.map((s) => s.id)).toEqual([omar.id]);
    expect((await t.students.listStudentsOfSchool(school.id, { search: 'حسن', page })).items).toHaveLength(1);
    expect((await t.students.listStudentsOfSchool(school.id, { search: 'خالد', page })).items).toEqual([]);
    const user = (await t.parents.getParent(ahmed.id)).userId;
    expect((await t.students.listChildrenOfParentUser(user, { search: 'عمر', page })).items.map((s) => s.id)).toEqual([omar.id]);
  });
});
