import request from 'supertest';
import { Workbook } from 'exceljs';
import { describe, expect, it } from 'vitest';
import { REPORTS, createEntityReportsApi } from '../helpers/entity-reports-api-harness';

/**
 * Every report (JSON, CSV and XLSX) for an Organization Manager of TWO organizations, with the session's ACTIVE organization as the only scope (0.71.0 verification of Modules 37 and 38):
 * the real report router and ReportService over the in-memory Modules 16-34, real sessions WITH entities. Each organization has one school with a group, a Parent, a student, a Teacher,
 * subscriptions and activity; organization A's school is «مدرسة النور», B's is «مدرسة الفرقان».
 */
async function setup() {
  const r = await createEntityReportsApi();
  const { t } = r;
  let phone = 7000;
  const branch = async (organizationId: string, schoolName: string) => {
    const school = await t.newSchool(schoolName, organizationId);
    const manager = await t.newSchoolManager(school.id, organizationId);
    const group = await t.newGroup(school.id, manager.id, 'حلقة الفجر');
    const parent = await t.newParent(school.id, manager.id);
    const student = await t.registerStudent(school.id, parent.id, manager.id, { joinDate: '2026-09-01' });
    await t.groups.assignStudent(group.id, student.id, manager.id);
    const teacher = (await t.teachers.registerTeacher({ schoolId: school.id, name: 'محمود حسن علي', phone: `0100888${++phone}` }, manager.id)).teacher;
    await t.subscriptions.createMonthlySubscriptions(school.id, manager.id);
    const ids = { schoolId: school.id, groupId: group.id };
    r.recordAttendance({ ...ids, subjectType: 'STUDENT', subjectId: student.id, status: 'PRESENT', date: '2026-10-05' });
    r.recordMemorization({ ...ids, studentId: student.id, matches: true, sessionStart: '2026-10-05T09:00:00Z' });
    r.recordRevision({ ...ids, studentId: student.id, matches: true, sessionStart: '2026-10-05T09:00:00Z' });
    r.recordEvaluation({ ...ids, studentId: student.id, recordedBy: '00000000-0000-0000-0000-0000000000aa', sessionStart: '2026-10-05T09:00:00Z', scores: { MEMORIZATION: 1 } });
    return { school, manager, group, parent, student, teacher };
  };
  const a = await branch(t.org.id, 'مدرسة النور');
  const orgB = await t.otherOrg('مؤسسة الفرقان');
  const b = await branch(orgB.id, 'مدرسة الفرقان');
  const manager = await t.newOrgAdmin(t.org.id);
  await t.organizations.assignOrganizationAdmin({ organizationId: orgB.id, userId: manager.id, assignedBy: null });
  const auth = await r.login(manager);
  return { ...r, a, b, orgB, manager, auth };
}

type Branch = Awaited<ReturnType<typeof setup>>['a'];
/** One request per report type, for the given branch (the ids of THAT organization). */
const queries = (x: Branch): Record<string, string> => ({
  payment: `period=ACROSS_TIME&schoolId=${x.school.id}`,
  attendance: `period=ACROSS_TIME&schoolId=${x.school.id}&groupId=${x.group.id}&studentId=${x.student.id}`,
  memorization: `period=ACROSS_TIME&schoolId=${x.school.id}&groupId=${x.group.id}&studentId=${x.student.id}`,
  revision: `period=ACROSS_TIME&schoolId=${x.school.id}&groupId=${x.group.id}&studentId=${x.student.id}`,
  evaluation: `period=ACROSS_TIME&schoolId=${x.school.id}&groupId=${x.group.id}&studentId=${x.student.id}`,
  student: `period=ACROSS_TIME&studentId=${x.student.id}`,
  group: `period=ACROSS_TIME&groupId=${x.group.id}`,
  teacher: `period=ACROSS_TIME&teacherId=${x.teacher.id}`,
  parent: `period=ACROSS_TIME&parentId=${x.parent.id}`,
});
/** The unfiltered requests of the reports that need no target. */
const UNFILTERED = ['payment', 'attendance', 'memorization', 'revision', 'evaluation'];
const FORMATS = ['', '/csv', '/xlsx'];

/** Collects a binary answer into a Buffer (superagent does not buffer spreadsheet bodies by itself). */
const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void): void => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
/** Every cell of every sheet of an .xlsx answer, as text. */
async function xlsxText(app: Parameters<typeof request>[0], url: string, auth: Record<string, string>): Promise<{ status: number; text: string }> {
  const res = await request(app).get(url).set(auth).buffer(true).parse(binary as never);
  if (res.status !== 200) return { status: res.status, text: '' };
  const wb = new Workbook();
  await wb.xlsx.load(res.body as never);
  const cells: string[] = [];
  wb.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.text ?? cell.value ?? '')))));
  return { status: 200, text: cells.join('|') };
}

describe('reports: the Organization Manager\'s ACTIVE organization is the only scope (JSON, CSV, XLSX)', () => {
  it('without a selected organization every report and export is refused (never the union of the organizations)', async () => {
    const s = await setup();
    for (const [type, query] of Object.entries(queries(s.a))) {
      for (const format of FORMATS) {
        const res = await request(s.app).get(`${REPORTS}/${type}${format}?${query}`).set(s.auth);
        expect(res.status, `${type}${format}`).toBe(403);
        if (format === '') expect(res.body.error.code, type).toBe('REPORT_NOT_ALLOWED');
      }
    }
  });

  it('with A active: every report of A is served in all three formats, and B\'s school never appears in an unfiltered report', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    for (const [type, query] of Object.entries(queries(s.a))) {
      for (const format of ['', '/csv']) {
        const res = await request(s.app).get(`${REPORTS}/${type}${format}?${query}`).set(s.auth);
        expect(res.status, `${type}${format}`).toBe(200);
        expect(JSON.stringify(res.body) + (res.text ?? ''), `${type}${format}`).not.toContain('مدرسة الفرقان');
      }
      const xlsx = await xlsxText(s.app, `${REPORTS}/${type}/xlsx?${query}`, s.auth);
      expect(xlsx.status, `${type}/xlsx`).toBe(200);
      expect(xlsx.text, `${type}/xlsx`).not.toContain('مدرسة الفرقان');
    }
    for (const type of UNFILTERED) {
      const json = await request(s.app).get(`${REPORTS}/${type}?period=ACROSS_TIME`).set(s.auth);
      expect(json.status, type).toBe(200);
      const text = JSON.stringify(json.body);
      expect(text, type).toContain(s.a.school.id);
      expect(text, type).not.toContain(s.b.school.id);
      expect(text, type).not.toContain(s.b.student.id);
      const csv = await request(s.app).get(`${REPORTS}/${type}/csv?period=ACROSS_TIME`).set(s.auth);
      expect(csv.text, `${type}/csv`).toContain('مدرسة النور');
      expect(csv.text, `${type}/csv`).not.toContain('مدرسة الفرقان');
      const xlsx = await xlsxText(s.app, `${REPORTS}/${type}/xlsx?period=ACROSS_TIME`, s.auth);
      expect(xlsx.text, `${type}/xlsx`).toContain('مدرسة النور');
      expect(xlsx.text, `${type}/xlsx`).not.toContain('مدرسة الفرقان');
    }
    // The payment totals count only A's subscriptions.
    const payment = await request(s.app).get(`${REPORTS}/payment?period=ACROSS_TIME`).set(s.auth);
    expect(payment.body.data.rows.every((row: { schoolId: string }) => row.schoolId === s.a.school.id)).toBe(true);
  });

  it('with A active: B\'s school, group, student, Teacher and Parent ids are refused in every report and format, before anything is read', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    for (const [type, query] of Object.entries(queries(s.b))) {
      for (const format of FORMATS) {
        const res = await request(s.app).get(`${REPORTS}/${type}${format}?${query}`).set(s.auth);
        expect(res.status, `${type}${format}`).toBe(403);
        if (format === '') expect(res.body.error.code, type).toBe('REPORT_SCOPE_FORBIDDEN');
      }
    }
    // Mixing A's school with B's group or student is refused too.
    for (const q of [`schoolId=${s.a.school.id}&groupId=${s.b.group.id}`, `schoolId=${s.a.school.id}&studentId=${s.b.student.id}`, `groupId=${s.a.group.id}&studentId=${s.b.student.id}`]) {
      expect((await request(s.app).get(`${REPORTS}/memorization?period=ACROSS_TIME&${q}`).set(s.auth)).status, q).toBe(403);
    }
  });

  it('switching to B switches every report: B is served, A is now the foreign organization', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgB.id);
    for (const [type, query] of Object.entries(queries(s.b))) {
      expect((await request(s.app).get(`${REPORTS}/${type}?${query}`).set(s.auth)).status, type).toBe(200);
    }
    for (const [type, query] of Object.entries(queries(s.a))) {
      const res = await request(s.app).get(`${REPORTS}/${type}?${query}`).set(s.auth);
      expect(res.status, type).toBe(403);
      expect(res.body.error.code, type).toBe('REPORT_SCOPE_FORBIDDEN');
    }
    const memorization = await request(s.app).get(`${REPORTS}/memorization?period=ACROSS_TIME`).set(s.auth);
    expect(JSON.stringify(memorization.body)).toContain(s.b.student.id);
    expect(JSON.stringify(memorization.body)).not.toContain(s.a.student.id);
  });

  it('paged JSON reports return the standard meta { page, pageSize, total, totalPages }, counted inside the active organization', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    for (const type of ['memorization', 'revision', 'evaluation']) {
      const res = await request(s.app).get(`${REPORTS}/${type}?period=ACROSS_TIME&page=1&pageSize=1`).set(s.auth);
      expect(res.body.meta, type).toEqual({ page: 1, pageSize: 1, total: 1, totalPages: 1 }); // B's row is not counted
      expect(res.body.data.rows, type).toHaveLength(1);
    }
    for (const [type, query] of Object.entries({ student: queries(s.a).student, parent: queries(s.a).parent, group: queries(s.a).group, teacher: queries(s.a).teacher })) {
      const res = await request(s.app).get(`${REPORTS}/${type}?${query}&page=1&pageSize=5`).set(s.auth);
      expect(Object.keys(res.body.meta).sort(), type).toEqual(['page', 'pageSize', 'total', 'totalPages']);
      expect(res.body.meta, type).toMatchObject({ page: 1, pageSize: 5 });
    }
    // Payment and Attendance are not paginated: no meta.
    for (const type of ['payment', 'attendance']) expect((await request(s.app).get(`${REPORTS}/${type}?period=ACROSS_TIME`).set(s.auth)).body.meta, type).toBeUndefined();
  });

  it('other roles keep their boundaries: a School Manager of B cannot read A, and A\'s School Manager sees only A', async () => {
    const s = await setup();
    const managerB = await s.login(s.b.manager);
    const res = await request(s.app).get(`${REPORTS}/memorization?period=ACROSS_TIME&schoolId=${s.a.school.id}`).set(managerB);
    expect(res.status).toBe(403);
    const managerA = await s.login(s.a.manager);
    const own = await request(s.app).get(`${REPORTS}/memorization?period=ACROSS_TIME`).set(managerA);
    expect(JSON.stringify(own.body)).not.toContain(s.b.student.id);
    expect((await request(s.app).get(`${REPORTS}/teacher?period=ACROSS_TIME&teacherId=${s.b.teacher.id}`).set(managerA)).status).toBe(403);
  });
});

describe('0.71.1: a missing or invalid active entity is refused by every report (no fallback to the managed organizations)', () => {
  it('an active entity that is not one of the user\'s organizations cannot be selected, and every report and export stays refused (JSON, CSV, XLSX)', async () => {
    const s = await setup();
    const foreign = await s.t.otherOrg('مؤسسة ثالثة');
    for (const entityId of [foreign.id, s.a.school.id, '00000000-0000-4000-8000-00000000dead']) {
      const res = await request(s.app).post('/api/v1/auth/switch-entity').set(s.auth).send({ entityId });
      expect(res.status, entityId).not.toBe(200);
    }
    for (const x of [s.a, s.b]) {
      for (const [type, query] of Object.entries(queries(x))) {
        for (const format of FORMATS) {
          const res = await request(s.app).get(`${REPORTS}/${type}${format}?${query}`).set(s.auth);
          expect(res.status, `${type}${format}`).toBe(403);
          if (format === '') expect(res.body.error.code, type).toBe('REPORT_NOT_ALLOWED');
        }
      }
    }
    for (const type of UNFILTERED) {
      for (const format of FORMATS) {
        const res = await request(s.app).get(`${REPORTS}/${type}${format}?period=ACROSS_TIME`).set(s.auth);
        expect(res.status, `${type}${format} unfiltered`).toBe(403);
        expect(JSON.stringify(res.body) + (res.text ?? ''), `${type}${format}`).not.toMatch(/مدرسة النور|مدرسة الفرقان/);
      }
    }
  });

  it('the real ReportService refuses all nine reports for a requester whose entity is absent, empty or not theirs (the wiring without an entity resolver gets nothing either)', async () => {
    const s = await setup();
    const ACROSS = { kind: 'ACROSS_TIME' } as never;
    const calls = (x: Branch): Array<[string, (r: never) => Promise<unknown>]> => [
      ['payment', (r) => s.reports.paymentReport(r, { period: ACROSS })],
      ['attendance', (r) => s.reports.attendanceReport(r, { period: ACROSS })],
      ['memorization', (r) => s.reports.memorizationReport(r, { period: ACROSS })],
      ['revision', (r) => s.reports.revisionReport(r, { period: ACROSS })],
      ['evaluation', (r) => s.reports.evaluationReport(r, { period: ACROSS })],
      ['student', (r) => s.reports.studentReport(r, { period: ACROSS, studentId: x.student.id })],
      ['group', (r) => s.reports.groupReport(r, { period: ACROSS, groupId: x.group.id })],
      ['teacher', (r) => s.reports.teacherReport(r, { period: ACROSS, teacherId: x.teacher.id })],
      ['parent', (r) => s.reports.parentReport(r, { period: ACROSS, parentId: x.parent.id } as never)],
    ];
    const userId = s.manager.id;
    for (const entity of [undefined, null, '', s.b.school.id, '00000000-0000-4000-8000-00000000dead']) {
      const requester = { userId, activeRole: 'ORGANIZATION_MANAGER', ...(entity !== undefined ? { activeEntityId: entity } : {}) } as never;
      for (const [type, run] of calls(s.a)) {
        let code: string | undefined;
        try { await run(requester); } catch (e) { code = (e as { code?: string }).code; }
        expect(code, `${type} entity=${String(entity)}`).toBe('REPORT_NOT_ALLOWED');
      }
    }
    // The same user with organization A active is served (the refusals above are about the entity, not the role).
    await expect(s.reports.paymentReport({ userId, activeRole: 'ORGANIZATION_MANAGER', activeEntityId: s.t.org.id }, { period: ACROSS })).resolves.toBeDefined();
  });
});
