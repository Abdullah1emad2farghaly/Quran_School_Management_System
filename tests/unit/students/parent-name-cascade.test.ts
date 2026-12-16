import { describe, expect, it } from 'vitest';
import { studentNameWithParent } from '../../../src/modules/19-students/public';
import { createStudentsHarness } from '../../helpers/students-harness';

/**
 * 0.92.0 (owner decision of 2026-12-16): when a School Manager corrects a Parent's name (`PATCH /parents/{id}`), every child of that Parent whose name carries the previous Parent
 * name gets the new one in their own name, in the SAME transaction (the child keeps their own first name). ARCHIVED children and a child whose name does not carry the previous
 * Parent name are left unchanged. Each change is a Student name edit (history + StudentUpdated).
 */
const PARENT = 'محمد علي حسن';
const CORRECTED = 'محمود علي حسن';

async function setup() {
  const t = await createStudentsHarness();
  const school = await t.newSchool('مدرسة النور');
  const manager = await t.newSchoolManager(school.id);
  const as = { userId: manager.id, role: 'SCHOOL_MANAGER', activeEntityId: school.id };
  const parent = await t.newParent(school.id, manager.id, PARENT);
  const child = (fullName: string) => t.registerStudent(school.id, parent.id, manager.id, { fullName });
  return { t, school, manager, as, parent, child };
}

describe('a corrected Parent name is carried into the children\'s names (0.92.0)', () => {
  it('every child of the Parent gets the new Parent name; their first names are kept; history and events', async () => {
    const { t, manager, as, parent, child } = await setup();
    const ahmed = await child(`أحمد ${PARENT}`);
    const mona = await child(`منى ${PARENT}`);
    await t.parents.updateParent(parent.id, { name: CORRECTED, requester: as }, manager.id);
    expect((await t.students.getStudent(ahmed.id)).fullName).toBe(`أحمد ${CORRECTED}`);
    expect((await t.students.getStudent(mona.id)).fullName).toBe(`منى ${CORRECTED}`);
    const history = await t.students.listHistory(ahmed.id);
    expect(history.find((h) => h.reason === 'تصحيح اسم ولي الأمر')).toMatchObject({ previousFullName: `أحمد ${PARENT}`, newFullName: `أحمد ${CORRECTED}`, reason: 'تصحيح اسم ولي الأمر', actorId: manager.id });
    expect(t.h.store.messages.filter((m) => m.eventType === 'StudentUpdated').length).toBeGreaterThanOrEqual(2);
    // a later edit of a child's name is checked against the NEW Parent name (no mismatch is left behind)
    await expect(t.students.updateStudent(ahmed.id, { fullName: `أحمد ${CORRECTED}` }, manager.id)).resolves.toBeDefined();
  });

  it('an INACTIVE child is renamed too; an ARCHIVED child is left as it is', async () => {
    const { t, manager, as, parent, child } = await setup();
    const inactive = await child(`أحمد ${PARENT}`);
    const archived = await child(`علي ${PARENT}`);
    await t.students.deactivateStudent(inactive.id, null, manager.id);
    await t.students.archiveStudent(archived.id, null, manager.id);
    await t.parents.updateParent(parent.id, { name: CORRECTED, requester: as }, manager.id);
    expect((await t.students.getStudent(inactive.id)).fullName).toBe(`أحمد ${CORRECTED}`);
    expect((await t.students.getStudent(archived.id)).fullName).toBe(`علي ${PARENT}`);
  });

  it('only the name: a phone or locality correction changes no child; an unchanged name changes no child', async () => {
    const { t, manager, as, parent, child } = await setup();
    const ahmed = await child(`أحمد ${PARENT}`);
    await t.parents.updateParent(parent.id, { villageName: 'مطاي', requester: as }, manager.id);
    await t.parents.updateParent(parent.id, { name: PARENT, requester: as }, manager.id);
    expect((await t.students.getStudent(ahmed.id)).fullName).toBe(`أحمد ${PARENT}`);
    expect(await t.students.listHistory(ahmed.id)).toHaveLength(1); // REGISTERED only
  });

  it('a refused correction (another account\'s phone) renames no child: one transaction', async () => {
    const { t, manager, as, parent, child } = await setup();
    const ahmed = await child(`أحمد ${PARENT}`);
    await expect(t.parents.updateParent(parent.id, { name: CORRECTED, phone: manager.phone, requester: as }, manager.id)).rejects.toMatchObject({ code: 'USER_PHONE_ALREADY_EXISTS' });
    expect((await t.students.getStudent(ahmed.id)).fullName).toBe(`أحمد ${PARENT}`);
  });

  it('studentNameWithParent: keeps the first name and any part after the Parent\'s parts; compound names are one part', () => {
    expect(studentNameWithParent('أحمد محمد علي حسن', 'محمود علي حسن')).toBe('أحمد محمود علي حسن');
    expect(studentNameWithParent('عبد الله محمد علي حسن', 'صلاح الدين علي حسن')).toBe('عبد الله صلاح الدين علي حسن');
    expect(studentNameWithParent('أحمد محمد علي', 'محمود علي حسن')).toBe('أحمد محمود علي'); // an older three-part name keeps three parts
    expect(studentNameWithParent('أحمد محمد علي حسن سالم', 'محمود علي حسن')).toBe('أحمد محمود علي حسن سالم');
  });
});
