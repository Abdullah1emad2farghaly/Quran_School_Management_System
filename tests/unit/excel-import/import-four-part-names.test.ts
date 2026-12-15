import { describe, expect, it } from 'vitest';
import { registerAllErrorMessages } from '../../../src/app/bootstrap/register-error-messages';
import { IMPORT_COLUMNS, ImportIssueCodes } from '../../../src/modules/36-excel-import/public';
import { createExcelImportHarness, validRow, workbook } from '../../helpers/excel-import-harness';

registerAllErrorMessages();

/**
 * 0.88.2 (the rule of `POST /students`, owner decision of 2026-12-14): the Excel file has NO Parent name column; the Student name is four parts and its
 * last three parts are the Parent's three-part name. A Parent cannot get two children with the same first name.
 */
const codes = (p: { issues: readonly { code: string }[] }) => p.issues.map((i) => i.code);

async function setup() {
  const t = await createExcelImportHarness();
  const school = await t.newSchool('مدرسة أ');
  const manager = await t.newSchoolManager(school.id);
  return { t, school, manager };
}

describe('Excel import: the Parent comes from the four-part Student name', () => {
  it('the Parent\'s name is the last three parts (a compound name is one part), and the account is created with it', async () => {
    const { t, school, manager } = await setup();
    const row = validRow('ar', { studentName: 'عبد الله صلاح الدين محمد علي', parentPhone: '01088880001' });
    const p = await t.upload(school.id, manager.id, workbook([row]));
    expect(p.canConfirm).toBe(true);
    expect(p.rows.items[0]!.parent).toMatchObject({ name: 'صلاح الدين محمد علي', decision: 'NEW' });
    await t.importer.confirmPreview(p.id, manager.id, 'ar');
    expect((await t.h.identity.findByPhone('01088880001'))!.fullName).toBe('صلاح الدين محمد علي');
    expect((await t.students.findByNationalId(row.studentNationalId!))!.fullName).toBe('عبد الله صلاح الدين محمد علي');
  });

  it('three or five parts are an error on the Student name column', async () => {
    const { t, school, manager } = await setup();
    const p = await t.upload(school.id, manager.id, workbook([validRow('ar', { studentName: 'عمر أحمد محمد' }), validRow('ar', { studentName: 'عمر أحمد محمد علي حسن' })]));
    expect(p.issues.filter((i) => i.code === 'STUDENT_NAME_NOT_FOUR_PARTS').map((i) => [i.rowNumber, i.column])).toEqual([[2, 'studentName'], [3, 'studentName']]);
    expect(p.canConfirm).toBe(false);
  });

  it('two NEW children of the same Parent with the same first name in the file are a conflict; different names are fine', async () => {
    const { t, school, manager } = await setup();
    const same = await t.upload(school.id, manager.id, workbook([validRow('ar', { parentPhone: '01088880002' }), validRow('ar', { parentPhone: '01088880002' })]));
    expect(codes(same).filter((c) => c === ImportIssueCodes.EXCEL_IMPORT_DUPLICATE_CHILD_NAME)).toHaveLength(2);
    expect(same.canConfirm).toBe(false);
    const siblings = await t.upload(school.id, manager.id, workbook([validRow('ar', { parentPhone: '01088880003' }), validRow('ar', { parentPhone: '01088880003', studentName: 'يوسف أحمد محمد علي' })]));
    expect(siblings.canConfirm).toBe(true);
  });

  it('an existing Parent who already has a child with that first name (any status): a conflict; the same student again (same National ID) is not', async () => {
    const { t, school, manager } = await setup();
    const first = validRow('ar', { parentPhone: '01088880004' });
    await t.importer.confirmPreview((await t.upload(school.id, manager.id, workbook([first]))).id, manager.id, 'ar');
    const again = await t.upload(school.id, manager.id, workbook([validRow('ar', { parentPhone: '01088880004' })]));
    expect(codes(again)).toContain(ImportIssueCodes.EXCEL_IMPORT_PARENT_HAS_CHILD_NAME);
    expect(again.canConfirm).toBe(false);
    const sameStudent = await t.upload(school.id, manager.id, workbook([first]));
    expect(codes(sameStudent)).not.toContain(ImportIssueCodes.EXCEL_IMPORT_PARENT_HAS_CHILD_NAME);
  });

  it('a file made from the OLD template (with a Parent name column) still imports: that column is ignored with a warning', async () => {
    const { t, school, manager } = await setup();
    const row = validRow('ar', { parentPhone: '01088880005' });
    const headers = [...IMPORT_COLUMNS.map((c) => `${c.header.ar}${c.required ? ' *' : ''}`), 'اسم ولي الأمر الكامل *'];
    const old = Buffer.from(JSON.stringify({ rows: [headers, [...IMPORT_COLUMNS.map((c) => row[c.key] ?? ''), 'اسم آخر تماما']] }), 'utf8');
    const p = await t.upload(school.id, manager.id, old);
    expect(codes(p)).toContain(ImportIssueCodes.EXCEL_IMPORT_UNKNOWN_COLUMN);
    expect(p.canConfirm).toBe(true);
    expect(p.rows.items[0]!.parent.name).toBe('أحمد محمد علي');
  });
});
