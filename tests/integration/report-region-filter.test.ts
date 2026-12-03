import request from 'supertest';
import { Workbook } from 'exceljs';
import { describe, expect, it } from 'vitest';
import { gps } from '../helpers/schools-harness';
import { REPORTS, createEntityReportsApi } from '../helpers/entity-reports-api-harness';

/**
 * 0.73.0: the optional `administrativeUnitId` report filter (Module 37 narrows the session's scope; every report, nested report and export uses it), over the real report router,
 * ReportService, sessions WITH entities and the in-memory Modules 13-41. Geography of the reports harness (Module 41, `schools-api-harness`): RP1 > (RD1 > RV1, RD2), RP2 > RD3
 * (province > district > village); France has the same tree. Organization A: «أ-د1» in RD1, «أ-ق1» in RV1, «أ-د3» in RD3 (RD2 has no school of A). Organization B: «ب-د1» in RD1.
 * The manager administers A and B.
 */
async function setup() {
  const r = await createEntityReportsApi();
  const { t } = r;
  let phone = 7400;
  const orgB = await t.otherOrg('مؤسسة الفرقان');
  const adminB = await t.newOrgAdmin(orgB.id);
  const branch = async (organizationId: string, name: string, unit: string) => {
    const actorId = organizationId === t.org.id ? t.orgAdmin.id : adminB.id;
    const created = await t.service.createSchool({ actorId, organizationId, name, administrativeUnitId: t.unitIdOf(unit), gps });
    await t.service.approveSchool(created.id, actorId);
    const school = await t.service.getById(created.id);
    const manager = await t.newSchoolManager(school.id, organizationId);
    const group = await t.newGroup(school.id, manager.id, 'حلقة الفجر');
    const parent = await t.newParent(school.id, manager.id);
    const student = await t.registerStudent(school.id, parent.id, manager.id, { joinDate: '2026-09-01' });
    await t.groups.assignStudent(group.id, student.id, manager.id);
    const teacher = (await t.teachers.registerTeacher({ schoolId: school.id, name: 'محمود حسن علي', phone: `0100777${++phone}` }, manager.id)).teacher;
    await t.subscriptions.createMonthlySubscriptions(school.id, manager.id);
    const ids = { schoolId: school.id, groupId: group.id };
    r.recordAttendance({ ...ids, subjectType: 'STUDENT', subjectId: student.id, status: 'PRESENT', date: '2026-10-05' });
    r.recordMemorization({ ...ids, studentId: student.id, matches: true, sessionStart: '2026-10-05T09:00:00Z' });
    r.recordRevision({ ...ids, studentId: student.id, matches: true, sessionStart: '2026-10-05T09:00:00Z' });
    r.recordEvaluation({ ...ids, studentId: student.id, recordedBy: '00000000-0000-0000-0000-0000000000aa', sessionStart: '2026-10-05T09:00:00Z', scores: { MEMORIZATION: 1 } });
    return { school, manager, group, parent, student, teacher, name };
  };
  const aD1 = await branch(t.org.id, 'مدرسة أ-د1', 'RD1');
  const aV1 = await branch(t.org.id, 'مدرسة أ-ق1', 'RV1');
  const aD3 = await branch(t.org.id, 'مدرسة أ-د3', 'RD3');
  const bD1 = await branch(orgB.id, 'مدرسة ب-د1', 'RD1');
  const manager = await t.newOrgAdmin(t.org.id);
  await t.organizations.assignOrganizationAdmin({ organizationId: orgB.id, userId: manager.id, assignedBy: null });
  const auth = await r.login(manager);
  await r.switchEntity(auth, t.org.id);
  const unit = (name: string, iso2?: string) => t.unitIdOf(name, iso2);
  return { ...r, orgB, aD1, aV1, aD3, bD1, manager, auth, unit };
}
type S = Awaited<ReturnType<typeof setup>>;
type Branch = S['aD1'];

const AGGREGATED = ['payment', 'attendance', 'memorization', 'revision', 'evaluation'];
const FORMATS = ['', '/csv', '/xlsx'];

const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void): void => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
/** The status and the whole answer as text (JSON body, CSV text, or every cell of every sheet of the XLSX). */
async function fetchText(s: S, url: string): Promise<{ status: number; text: string; body: { error?: { code?: string } } }> {
  if (url.includes('/xlsx')) {
    const res = await request(s.app).get(url).set(s.auth).buffer(true).parse(binary as never);
    if (res.status !== 200) return { status: res.status, text: '', body: JSON.parse((res.body as Buffer).toString() || '{}') };
    const wb = new Workbook();
    await wb.xlsx.load(res.body as never);
    const cells: string[] = [];
    wb.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.text ?? cell.value ?? '')))));
    return { status: 200, text: cells.join('|'), body: {} };
  }
  const res = await request(s.app).get(url).set(s.auth);
  return { status: res.status, text: res.text, body: res.body };
}
/** Which of the branches' school names appear in the answer. */
const namesIn = (text: string, ...branches: Branch[]) => branches.filter((b) => text.includes(b.name)).map((b) => b.name);

describe('reports: administrativeUnitId narrows the ACTIVE organization (0.73.0)', () => {
  it('no filter: every school of the active organization only; a province, a district and a village each narrow to their subtree, never to another organization (JSON, CSV, XLSX)', async () => {
    const s = await setup();
    const all = [s.aD1, s.aV1, s.aD3, s.bD1];
    const cases: Array<[string | undefined, Branch[]]> = [
      [undefined, [s.aD1, s.aV1, s.aD3]],
      [s.unit('RP1'), [s.aD1, s.aV1]], // province: its districts and villages
      [s.unit('RD1'), [s.aD1, s.aV1]], // district: itself and its village; B's school in D1 is NOT included
      [s.unit('RV1'), [s.aV1]],
      [s.unit('RP2'), [s.aD3]],
      [s.unit('RD3'), [s.aD3]],
    ];
    for (const [unitId, expected] of cases) {
      for (const type of AGGREGATED) {
        for (const format of FORMATS) {
          const url = `${REPORTS}/${type}${format}?period=ACROSS_TIME${unitId ? `&administrativeUnitId=${unitId}` : ''}`;
          const res = await fetchText(s, url);
          expect(res.status, url).toBe(200);
          expect(namesIn(res.text, ...all).sort(), url).toEqual(expected.map((b) => b.name).sort());
        }
      }
    }
  }, 60_000); // about 90 requests (6 regions × every aggregated report × JSON, CSV and Excel): the 5 s default is too short when the whole suite runs in parallel

  it('a region of the organization with no school gives empty aggregated reports (zero totals), and any target with it is refused', async () => {
    const s = await setup();
    const d2 = s.unit('RD2');
    const payment = await request(s.app).get(`${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=${d2}`).set(s.auth);
    expect(payment.status).toBe(200);
    expect(payment.body.data.rows).toEqual([]);
    expect(payment.body.data.totals).toEqual({ paid: 0, unpaid: 0, waived: 0, subscriptions: 0, paymentsRecorded: 0, paymentsReversed: 0 });
    const memorization = await request(s.app).get(`${REPORTS}/memorization?period=ACROSS_TIME&administrativeUnitId=${d2}`).set(s.auth);
    expect(memorization.body.data.rows).toEqual([]);
    expect(memorization.body.meta.total).toBe(0);
    for (const q of [`schoolId=${s.aD1.school.id}`, `groupId=${s.aD1.group.id}`, `studentId=${s.aD1.student.id}`]) {
      const res = await request(s.app).get(`${REPORTS}/attendance?period=ACROSS_TIME&administrativeUnitId=${d2}&${q}`).set(s.auth);
      expect(res.status, q).toBe(403);
      expect(res.body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
    }
    for (const q of [`student?studentId=${s.aD1.student.id}`, `group?groupId=${s.aD1.group.id}`, `teacher?teacherId=${s.aD1.teacher.id}`]) {
      expect((await request(s.app).get(`${REPORTS}/${q}&period=ACROSS_TIME&administrativeUnitId=${d2}`).set(s.auth)).status, q).toBe(403);
    }
  });

  it('a school outside the region, or of another organization, is refused together with the filter (contradictory filters), in every format', async () => {
    const s = await setup();
    const d1 = s.unit('RD1');
    for (const format of FORMATS) {
      for (const type of AGGREGATED) {
        const outside = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME&administrativeUnitId=${d1}&schoolId=${s.aD3.school.id}`);
        expect(outside.status, `${type}${format} outside`).toBe(403);
        const foreign = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME&administrativeUnitId=${d1}&schoolId=${s.bD1.school.id}`);
        expect(foreign.status, `${type}${format} foreign`).toBe(403);
        const inside = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME&administrativeUnitId=${d1}&schoolId=${s.aV1.school.id}`);
        expect(inside.status, `${type}${format} inside`).toBe(200);
        expect(namesIn(inside.text, s.aD1, s.aV1, s.aD3, s.bD1), `${type}${format} inside`).toEqual([s.aV1.name]);
      }
    }
  });

  it('detailed reports (student, group, teacher; JSON, CSV, XLSX): inside the region 200; outside the region or another organization 403', async () => {
    const s = await setup();
    const d1 = s.unit('RD1');
    const detailed = (x: Branch) => [`student?studentId=${x.student.id}`, `group?groupId=${x.group.id}`, `teacher?teacherId=${x.teacher.id}`];
    for (const format of FORMATS) {
      for (const q of detailed(s.aV1)) {
        const [type, rest] = q.split('?');
        const res = await fetchText(s, `${REPORTS}/${type}${format}?${rest}&period=ACROSS_TIME&administrativeUnitId=${d1}`);
        expect(res.status, `${q}${format}`).toBe(200);
        expect(namesIn(res.text, s.aD1, s.aD3, s.bD1), `${q}${format}`).toEqual([]); // nothing of another school leaks into the detailed report
      }
      for (const x of [s.aD3, s.bD1]) {
        for (const q of detailed(x)) {
          const [type, rest] = q.split('?');
          const res = await fetchText(s, `${REPORTS}/${type}${format}?${rest}&period=ACROSS_TIME&administrativeUnitId=${d1}`);
          expect(res.status, `${q}${format} ${x.name}`).toBe(403);
        }
      }
    }
  });

  it('an unknown unit, a unit of another country and a non-UUID are refused (403 / 403 / 400); the filter never widens', async () => {
    const s = await setup();
    for (const type of [...AGGREGATED, 'student', 'group', 'teacher']) {
      const target = type === 'student' ? `&studentId=${s.aD1.student.id}` : type === 'group' ? `&groupId=${s.aD1.group.id}` : type === 'teacher' ? `&teacherId=${s.aD1.teacher.id}` : '';
      for (const format of FORMATS) {
        const unknown = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME${target}&administrativeUnitId=00000000-0000-4000-8000-00000000beef`);
        expect(unknown.status, `${type}${format} unknown`).toBe(403);
        const france = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME${target}&administrativeUnitId=${s.unit('RD1', 'FR')}`);
        expect(france.status, `${type}${format} other country`).toBe(403);
        const malformed = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME${target}&administrativeUnitId=not-a-uuid`);
        expect(malformed.status, `${type}${format} malformed`).toBe(400);
      }
    }
    const unknown = await request(s.app).get(`${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=00000000-0000-4000-8000-00000000beef`).set(s.auth);
    expect(unknown.body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
  });

  it('switching the active organization switches the filtered scope (D1 in B: only B\'s school)', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgB.id);
    for (const type of AGGREGATED) {
      for (const format of FORMATS) {
        const res = await fetchText(s, `${REPORTS}/${type}${format}?period=ACROSS_TIME&administrativeUnitId=${s.unit('RD1')}`);
        expect(res.status).toBe(200);
        expect(namesIn(res.text, s.aD1, s.aV1, s.aD3, s.bD1), `${type}${format}`).toEqual([s.bD1.name]);
      }
    }
    expect((await request(s.app).get(`${REPORTS}/student?period=ACROSS_TIME&studentId=${s.aV1.student.id}&administrativeUnitId=${s.unit('RD1')}`).set(s.auth)).status).toBe(403);
  });

  it('roles without a geographic scope may not use the filter (School Manager: 403); without the filter they keep their reports', async () => {
    const s = await setup();
    const auth = await s.login(s.aD1.manager); // the school's own (single) manager

    expect((await request(s.app).get(`${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=${s.unit('RD1')}`).set(auth)).status).toBe(403);
    expect((await request(s.app).get(`${REPORTS}/payment?period=ACROSS_TIME`).set(auth)).status).toBe(200);
  });
});

describe('Region Manager: ONE active assigned region at a time (switch-entity), the filter only narrows it (0.73.0)', () => {
  async function regionSetup() {
    const s = await setup();
    const { t } = s;
    const person = await t.h.createUser({ role: 'REGION_MANAGER' });
    const p1 = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: s.unit('RP1'), actorId: t.orgAdmin.id });
    const d3 = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: s.unit('RD3'), actorId: t.orgAdmin.id });
    const auth = await s.login(person);
    return { s, t, person, p1, d3, auth };
  }
  const get = async (s: S, auth: Record<string, string>, url: string) => request(s.app).get(url).set(auth);

  it('no active region: refused; region P1 active: only P1\'s schools (never D3, never another organization); switching to D3: only D3', async () => {
    const { s, auth, p1, d3 } = await regionSetup();
    expect((await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME`)).status).toBe(403); // two assignments, none selected
    await s.switchEntity(auth, p1.id);
    for (const type of AGGREGATED) {
      const res = await get(s, auth, `${REPORTS}/${type}?period=ACROSS_TIME`);
      expect(res.status, type).toBe(200);
      expect(namesIn(res.text, s.aD1, s.aV1, s.aD3, s.bD1).sort(), type).toEqual([s.aD1.name, s.aV1.name].sort());
    }
    expect((await get(s, auth, `${REPORTS}/student?period=ACROSS_TIME&studentId=${s.aD3.student.id}`)).status).toBe(403);
    await s.switchEntity(auth, d3.id);
    for (const type of AGGREGATED) {
      const res = await get(s, auth, `${REPORTS}/${type}?period=ACROSS_TIME`);
      expect(namesIn(res.text, s.aD1, s.aV1, s.aD3, s.bD1), type).toEqual([s.aD3.name]);
    }
    expect((await get(s, auth, `${REPORTS}/student?period=ACROSS_TIME&studentId=${s.aD1.student.id}`)).status).toBe(403);
  });

  it('the filter narrows the active region (P1 -> V1) and a unit outside it (D3, another assignment of the same user) is refused', async () => {
    const { s, auth, p1 } = await regionSetup();
    await s.switchEntity(auth, p1.id);
    const v1 = await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=${s.unit('RV1')}`);
    expect(v1.status).toBe(200);
    expect(namesIn(v1.text, s.aD1, s.aV1, s.aD3, s.bD1)).toEqual([s.aV1.name]);
    const outside = await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=${s.unit('RD3')}`);
    expect(outside.status).toBe(403);
    expect(outside.body.error.code).toBe('REPORT_SCOPE_FORBIDDEN');
    expect((await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=${s.unit('RP2')}`)).status).toBe(403); // an ancestor of another assignment
  });

  it('a revoked assignment stops granting its region at once: the session falls back to the ONLY remaining assignment (Module 10 auto-selection) and never shows the revoked region; with none left everything is refused', async () => {
    const { s, t, auth, p1, d3 } = await regionSetup();
    await s.switchEntity(auth, p1.id);
    const before = await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME`);
    expect(before.status).toBe(200);
    expect(namesIn(before.text, s.aD1, s.aV1, s.aD3, s.bD1).sort()).toEqual([s.aD1.name, s.aV1.name].sort());

    // P1 revoked while it is the selected region: re-validated on the next request. One assignment remains (RD3), so it becomes the active region
    // (the existing rule of Module 10: exactly one valid entity is selected automatically). P1's schools are gone at once.
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: p1.id, actorId: t.orgAdmin.id });
    const after = await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME`);
    expect(after.status).toBe(200);
    expect(namesIn(after.text, s.aD1, s.aV1, s.aD3, s.bD1)).toEqual([s.aD3.name]);
    for (const type of AGGREGATED) {
      for (const format of FORMATS) {
        const res = await fetchText({ ...s, auth } as S, `${REPORTS}/${type}${format}?period=ACROSS_TIME`);
        expect(res.status, `${type}${format}`).toBe(200);
        expect(namesIn(res.text, s.aD1, s.aV1, s.aD3, s.bD1), `${type}${format}`).toEqual([s.aD3.name]);
      }
    }
    // the revoked region can neither be selected again nor used as a filter
    expect((await request(s.app).post('/api/v1/auth/switch-entity').set(auth).send({ entityId: p1.id })).status).not.toBe(200);
    expect((await get(s, auth, `${REPORTS}/payment?period=ACROSS_TIME&administrativeUnitId=${s.unit('RD1')}`)).status).toBe(403);
    expect((await get(s, auth, `${REPORTS}/student?period=ACROSS_TIME&studentId=${s.aD1.student.id}`)).status).toBe(403);
    // an unassigned entity (another organization) cannot be selected
    expect((await request(s.app).post('/api/v1/auth/switch-entity').set(auth).send({ entityId: s.orgB.id })).status).not.toBe(200);

    // the last assignment revoked too: no region at all, every report refused
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: d3.id, actorId: t.orgAdmin.id });
    for (const type of AGGREGATED) expect((await get(s, auth, `${REPORTS}/${type}?period=ACROSS_TIME`)).status, type).toBe(403);
  });
});
