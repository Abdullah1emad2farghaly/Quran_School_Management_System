import request from 'supertest';
import { Workbook } from 'exceljs';
import { describe, expect, it } from 'vitest';
import { gps } from '../helpers/schools-harness';
import { REPORTS, createEntityReportsApi } from '../helpers/entity-reports-api-harness';

/**
 * 0.74.0: the Parent LIST report (`GET /reports/parents[/csv|/xlsx]`) over the real report router, ReportService, Module 17 / 19 services, sessions WITH entities and the entity-bound
 * engine. Geography of the reports harness: RP1 > (RD1 > RV1, RD2), RP2 > RD3. Organization A: «أ-د1» in RD1, «أ-ق1» in RV1, «أ-د3» in RD3. Organization B: «ب-د1» in RD1.
 * Parents: «أبو الشمال» has children in «أ-د1» AND «أ-ق1» (and is linked to both); «أبو الجنوب» has a child in «أ-د3»; «أبو الفرقان» only in B.
 */
async function setup() {
  const r = await createEntityReportsApi();
  const { t } = r;
  const orgB = await t.otherOrg('مؤسسة الفرقان');
  const adminB = await t.newOrgAdmin(orgB.id);
  const school = async (organizationId: string, name: string, unit: string) => {
    const actorId = organizationId === t.org.id ? t.orgAdmin.id : adminB.id;
    const created = await t.service.createSchool({ actorId, organizationId, name, administrativeUnitId: t.unitIdOf(unit), gps });
    await t.service.approveSchool(created.id, actorId);
    const s = await t.service.getById(created.id);
    return { school: s, manager: await t.newSchoolManager(s.id, organizationId), name };
  };
  const aD1 = await school(t.org.id, 'مدرسة أ-د1', 'RD1');
  const aV1 = await school(t.org.id, 'مدرسة أ-ق1', 'RV1');
  const aD3 = await school(t.org.id, 'مدرسة أ-د3', 'RD3');
  const bD1 = await school(orgB.id, 'مدرسة ب-د1', 'RD1');
  const address = { villageName: 'برمشا' } as const;
  // One Parent with children in TWO schools of A: registered at «أ-د1», then reused (same phone and name) at «أ-ق1».
  const north = (await t.parents.registerParent({ schoolId: aD1.school.id, name: 'سعيد حسن الشمال', phone: '01010004001', ...address }, aD1.manager.id)).parent;
  await t.parents.registerParent({ schoolId: aV1.school.id, name: 'سعيد حسن الشمال', phone: '01010004001', ...address }, aV1.manager.id);
  const northKid1 = await t.registerStudent(aD1.school.id, north.id, aD1.manager.id, { joinDate: '2026-09-01', fullName: 'علي سعيد حسن' });
  const northKid2 = await t.registerStudent(aV1.school.id, north.id, aV1.manager.id, { joinDate: '2026-09-01', fullName: 'بكر سعيد حسن' });
  const south = (await t.parents.registerParent({ schoolId: aD3.school.id, name: 'خالد عمر الجنوب', phone: '01010004002', ...address }, aD3.manager.id)).parent;
  const southKid = await t.registerStudent(aD3.school.id, south.id, aD3.manager.id, { joinDate: '2026-09-01', fullName: 'يوسف خالد عمر' });
  const other = (await t.parents.registerParent({ schoolId: bD1.school.id, name: 'ماجد سالم الفرقان', phone: '01010004003', ...address }, bD1.manager.id)).parent;
  const otherKid = await t.registerStudent(bD1.school.id, other.id, bD1.manager.id, { joinDate: '2026-09-01', fullName: 'سالم ماجد سالم' });
  const manager = await t.newOrgAdmin(t.org.id);
  await t.organizations.assignOrganizationAdmin({ organizationId: orgB.id, userId: manager.id, assignedBy: null });
  const auth = await r.login(manager);
  return { ...r, orgB, aD1, aV1, aD3, bD1, north, south, other, northKid1, northKid2, southKid, otherKid, manager, auth };
}
type S = Awaited<ReturnType<typeof setup>>;
type Row = { parentId: string; name: string | null; schools: Array<{ schoolId: string; schoolName: string | null }>; children: Array<{ studentId: string; schoolId: string }>; childrenCount: number };

const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void): void => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
async function fileText(app: S['app'], auth: Record<string, string>, url: string): Promise<{ status: number; text: string }> {
  if (url.includes('/xlsx')) {
    const res = await request(app).get(url).set(auth).buffer(true).parse(binary as never);
    if (res.status !== 200) return { status: res.status, text: '' };
    const wb = new Workbook();
    await wb.xlsx.load(res.body as never);
    const cells: string[] = [];
    wb.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.text ?? cell.value ?? '')))));
    return { status: 200, text: cells.join('|') };
  }
  const res = await request(app).get(url).set(auth);
  return { status: res.status, text: res.text };
}
const PARENT_NAMES = ['سعيد حسن الشمال', 'خالد عمر الجنوب', 'ماجد سالم الفرقان'];
const namesIn = (text: string) => PARENT_NAMES.filter((n) => text.includes(n)).sort();
const rowsOf = (res: request.Response) => res.body.data.rows as Row[];

describe('GET /reports/parents: Organization Manager (0.74.0)', () => {
  it('only the Parents of the ACTIVE organization, one row per Parent even with children in two schools, totals counted once; JSON, CSV and XLSX identical', async () => {
    const s = await setup();
    // two organizations, none selected yet
    expect((await request(s.app).get(`${REPORTS}/parents`).set(s.auth)).status).toBe(403);
    await s.switchEntity(s.auth, s.t.org.id);
    const res = await request(s.app).get(`${REPORTS}/parents?pageSize=100`).set(s.auth);
    expect(res.status).toBe(200);
    const rows = rowsOf(res);
    expect(rows.filter((r) => r.parentId === s.north.id)).toHaveLength(1);
    const north = rows.find((r) => r.parentId === s.north.id)!;
    expect(north.schools.map((x) => x.schoolId).sort()).toEqual([s.aD1.school.id, s.aV1.school.id].sort());
    expect(north.children.map((c) => c.studentId).sort()).toEqual([s.northKid1.id, s.northKid2.id].sort());
    expect(north.childrenCount).toBe(2);
    expect(rows.map((r) => r.parentId)).toContain(s.south.id);
    expect(rows.map((r) => r.parentId)).not.toContain(s.other.id);
    expect(res.body.data.totals.parents).toBe(rows.length);
    expect(res.body.meta.total).toBe(rows.length);
    expect(JSON.stringify(res.body)).not.toContain('مدرسة ب-د1');
    for (const format of ['csv', 'xlsx']) {
      const file = await fileText(s.app, s.auth, `${REPORTS}/parents/${format}`);
      expect(file.status, format).toBe(200);
      expect(namesIn(file.text), format).toEqual(['خالد عمر الجنوب', 'سعيد حسن الشمال'].sort());
      expect(file.text, format).not.toContain('مدرسة ب-د1');
    }
    // pagination: one Parent per page, total unchanged, no Parent twice
    const p1 = await request(s.app).get(`${REPORTS}/parents?page=1&pageSize=1`).set(s.auth);
    const p2 = await request(s.app).get(`${REPORTS}/parents?page=2&pageSize=1`).set(s.auth);
    expect([p1.body.meta.total, p2.body.meta.total]).toEqual([rows.length, rows.length]);
    expect(rowsOf(p1)[0]!.parentId).not.toBe(rowsOf(p2)[0]!.parentId);
  });

  it('switching to the other organization shows ONLY its Parents (in every format)', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.orgB.id);
    const res = await request(s.app).get(`${REPORTS}/parents`).set(s.auth);
    expect(rowsOf(res).map((r) => r.parentId)).toEqual([s.other.id]);
    for (const format of ['csv', 'xlsx']) expect(namesIn((await fileText(s.app, s.auth, `${REPORTS}/parents/${format}`)).text), format).toEqual(['ماجد سالم الفرقان']);
  });

  it('schoolId and administrativeUnitId narrow (each row then shows only the links and children inside); out-of-scope or invalid filters are refused in every format', async () => {
    const s = await setup();
    await s.switchEntity(s.auth, s.t.org.id);
    const inV1 = await request(s.app).get(`${REPORTS}/parents?schoolId=${s.aV1.school.id}`).set(s.auth);
    expect(rowsOf(inV1).map((r) => r.parentId)).toEqual([s.north.id]);
    expect(rowsOf(inV1)[0]!.schools.map((x) => x.schoolId)).toEqual([s.aV1.school.id]);
    expect(rowsOf(inV1)[0]!.children.map((c) => c.studentId)).toEqual([s.northKid2.id]);
    const inRD3 = await request(s.app).get(`${REPORTS}/parents?administrativeUnitId=${s.t.unitIdOf('RD3')}`).set(s.auth);
    expect(rowsOf(inRD3).map((r) => r.parentId)).toEqual([s.south.id]);
    const inRP1 = await request(s.app).get(`${REPORTS}/parents?administrativeUnitId=${s.t.unitIdOf('RP1')}`).set(s.auth);
    expect(rowsOf(inRP1).map((r) => r.parentId)).toEqual([s.north.id]); // B's parent in RD1 never appears
    for (const format of ['', '/csv', '/xlsx']) {
      for (const [query, status] of [
        [`schoolId=${s.bD1.school.id}`, 403], // another organization's school
        [`administrativeUnitId=${s.t.unitIdOf('RD3')}&schoolId=${s.aD1.school.id}`, 403], // contradictory filters
        [`administrativeUnitId=00000000-0000-4000-8000-00000000beef`, 403], // unknown unit
        [`administrativeUnitId=${s.t.unitIdOf('RD1', 'FR')}`, 403], // another country
        ['schoolId=not-a-uuid', 400],
        ['administrativeUnitId=not-a-uuid', 400],
      ] as const) {
        const res = await fileText(s.app, s.auth, `${REPORTS}/parents${format}?${query}`);
        expect(res.status, `${format} ${query}`).toBe(status);
      }
    }
  });

  it('0.75.0: a Parent account (or any role outside the managers) may not list Parents', async () => {
    const s = await setup();
    const auth = await s.login(await s.t.h.createUser({ role: 'PARENT' }));
    expect((await request(s.app).get(`${REPORTS}/parents`).set(auth)).status).toBe(403);
    expect((await request(s.app).get(`${REPORTS}/parents/csv`).set(auth)).status).toBe(403);
  });
});

describe('GET /reports/parents: Region Manager, ONE active assignment (0.74.0)', () => {
  async function regionSetup() {
    const s = await setup();
    const { t } = s;
    const person = await t.h.createUser({ role: 'REGION_MANAGER' });
    const p1 = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('RP1'), actorId: t.orgAdmin.id });
    const d3 = await t.regions.assign({ organizationId: t.org.id, userId: person.id, administrativeUnitId: t.unitIdOf('RD3'), actorId: t.orgAdmin.id });
    return { s, t, p1, d3, auth: await s.login(person) };
  }

  it('no active region: refused; RP1 active: only its Parents; switching to RD3: only RD3\'s; never both at once; same in the files', async () => {
    const { s, p1, d3, auth } = await regionSetup();
    expect((await request(s.app).get(`${REPORTS}/parents`).set(auth)).status).toBe(403);
    await s.switchEntity(auth, p1.id);
    expect(rowsOf(await request(s.app).get(`${REPORTS}/parents`).set(auth)).map((r) => r.parentId)).toEqual([s.north.id]);
    for (const format of ['csv', 'xlsx']) expect(namesIn((await fileText(s.app, auth, `${REPORTS}/parents/${format}`)).text), format).toEqual(['سعيد حسن الشمال']);
    // a unit of the other assignment cannot widen the active one
    expect((await request(s.app).get(`${REPORTS}/parents?administrativeUnitId=${s.t.unitIdOf('RD3')}`).set(auth)).status).toBe(403);
    expect((await request(s.app).get(`${REPORTS}/parents?schoolId=${s.aD3.school.id}`).set(auth)).status).toBe(403);
    await s.switchEntity(auth, d3.id);
    expect(rowsOf(await request(s.app).get(`${REPORTS}/parents`).set(auth)).map((r) => r.parentId)).toEqual([s.south.id]);
    for (const format of ['csv', 'xlsx']) expect(namesIn((await fileText(s.app, auth, `${REPORTS}/parents/${format}`)).text), format).toEqual(['خالد عمر الجنوب']);
  });

  it('a revoked assignment loses its Parents at once (the remaining one is auto-selected); with none left everything is refused', async () => {
    const { s, t, p1, d3, auth } = await regionSetup();
    await s.switchEntity(auth, p1.id);
    expect(rowsOf(await request(s.app).get(`${REPORTS}/parents`).set(auth)).map((r) => r.parentId)).toEqual([s.north.id]);
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: p1.id, actorId: t.orgAdmin.id });
    const after = await request(s.app).get(`${REPORTS}/parents`).set(auth);
    expect(rowsOf(after).map((r) => r.parentId)).toEqual([s.south.id]); // RD3, the only remaining assignment (Module 10 auto-selection)
    await t.regions.revoke({ organizationId: t.org.id, assignmentId: d3.id, actorId: t.orgAdmin.id });
    for (const path of ['', '/csv', '/xlsx']) expect((await fileText(s.app, auth, `${REPORTS}/parents${path}`)).status, path).toBe(403);
  });
});

describe('0.75.0: a School Manager of TWO schools sees the reports of the ACTIVE school only', () => {
  async function managerOfTwo() {
    const s = await setup();
    const { t } = s;
    // The manager of «أ-د1» also becomes the manager of «أ-د3» (its own manager removed first: one manager per school).
    await t.service.revokeSchoolManager({ schoolId: s.aD3.school.id, actorId: t.orgAdmin.id });
    await t.service.assignSchoolManager({ schoolId: s.aD3.school.id, userId: s.aD1.manager.id, actorId: t.orgAdmin.id });
    return { s, auth: await s.login(s.aD1.manager) };
  }
  const get = (s: S, auth: Record<string, string>, path: string) => request(s.app).get(`${REPORTS}${path}`).set(auth);

  it('no school selected: every report is refused (never both schools merged)', async () => {
    const { s, auth } = await managerOfTwo();
    expect((await get(s, auth, '/parents')).status).toBe(403);
    expect((await get(s, auth, '/payment?period=ACROSS_TIME')).status).toBe(403);
    expect((await get(s, auth, '/attendance?period=ACROSS_TIME')).status).toBe(403);
  });

  it('school 1 active: only its Parents, links and children; the other school is refused in every format and report; switching shows only school 2', async () => {
    const { s, auth } = await managerOfTwo();
    await s.switchEntity(auth, s.aD1.school.id);
    const one = await get(s, auth, '/parents');
    expect(one.status).toBe(200);
    expect(rowsOf(one).map((r) => r.name)).toEqual(['سعيد حسن الشمال']);
    expect(rowsOf(one)[0]!.schools.map((x) => x.schoolId)).toEqual([s.aD1.school.id]); // the link to «أ-ق1» (another manager's school) is not shown
    expect(rowsOf(one)[0]!.children.map((c) => c.studentId)).toEqual([s.northKid1.id]);
    for (const format of ['/csv', '/xlsx']) expect(namesIn((await fileText(s.app, auth, `${REPORTS}/parents${format}`)).text), format).toEqual(['سعيد حسن الشمال']);
    for (const path of [
      `/parents?schoolId=${s.aD3.school.id}`,
      `/parents/csv?schoolId=${s.aD3.school.id}`,
      `/payment?period=ACROSS_TIME&schoolId=${s.aD3.school.id}`,
      `/attendance?period=ACROSS_TIME&studentId=${s.southKid.id}`,
      `/parents?administrativeUnitId=${s.t.unitIdOf('RD1')}`, // the region filter is for Organization / Region Managers only
    ]) expect((await get(s, auth, path)).status, path).toBe(403);
    expect((await get(s, auth, `/attendance?period=ACROSS_TIME&studentId=${s.northKid1.id}`)).status).toBe(200);

    await s.switchEntity(auth, s.aD3.school.id);
    const three = await get(s, auth, '/parents');
    expect(rowsOf(three).map((r) => r.name)).toEqual(['خالد عمر الجنوب']);
    expect((await get(s, auth, `/attendance?period=ACROSS_TIME&studentId=${s.northKid1.id}`)).status).toBe(403);
    expect((await get(s, auth, `/attendance?period=ACROSS_TIME&studentId=${s.southKid.id}`)).status).toBe(200);
  });

  it('removed from the active school: refused on the very next request; the remaining school becomes the only one', async () => {
    const { s, auth } = await managerOfTwo();
    await s.switchEntity(auth, s.aD1.school.id);
    expect((await get(s, auth, '/parents')).status).toBe(200);
    await s.t.service.revokeSchoolManager({ schoolId: s.aD1.school.id, actorId: s.t.orgAdmin.id });
    expect((await get(s, auth, `/parents?schoolId=${s.aD1.school.id}`)).status).toBe(403);
    const now = await get(s, auth, '/parents'); // Module 10's existing rule: the ONLY remaining school is selected automatically
    expect(now.status).toBe(200);
    expect(rowsOf(now).map((r) => r.name)).toEqual(['خالد عمر الجنوب']);
  });
});
