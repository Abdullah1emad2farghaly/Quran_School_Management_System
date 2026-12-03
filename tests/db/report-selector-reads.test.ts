/**
 * Real-database check of the READ-ONLY query additions behind the report selectors (Module 38, `/reports/schools/:schoolId/groups|students`): the organization guard, the name search and the id list
 * of `SequelizeGroupRepository.listBySchool` / `SequelizeStudentRepository.listBySchool`, and `SequelizeGroupRepository.listCurrentGroupsOfStudents`. No migration. NOT part of `npm test`.
 * Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Everything runs inside ONE outer transaction that is ALWAYS rolled back (random ids), so it is safe on any database.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import type { TransactionContext } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { SequelizeStudentRepository } from '../../src/modules/19-students/public';
import { SequelizeGroupRepository } from '../../src/modules/20-groups/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const groups = new SequelizeGroupRepository(sequelize);
const students = new SequelizeStudentRepository(sequelize);
const page = { page: 1, pageSize: 20 };

class Rollback extends Error {}
afterAll(async () => {
  await sequelize.close();
});

async function inRolledBackTransaction(work: (tx: TransactionContext, run: (sql: string, replacements?: Record<string, unknown>) => Promise<void>) => Promise<void>): Promise<void> {
  try {
    await uow.run(async (tx) => {
      const transaction = sequelizeTransactionOf(tx) ?? null;
      await work(tx, async (sql, replacements = {}) => {
        await sequelize.query(sql, { replacements, transaction, type: QueryTypes.RAW });
      });
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

let nationalIds = 0;
const nationalId = () => `9${String(Date.now() % 1e9).padStart(9, '0')}${String(++nationalIds).padStart(4, '0')}`;

describe('report selector reads (real MariaDB)', () => {
  it('groups of a school: the organization guard, the name search and the counts are applied in the query', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, org, otherOrg, actor] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const insertGroup = async (name: string, organizationId: string, status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE') => {
        const id = randomUUID();
        await run(
          `INSERT INTO school_groups (id, school_id, organization_id, name, name_key, teacher_id, learning_mode, progression, starting_surah, status, active, created_by, version, created_at, updated_at)
           VALUES (:id, :school, :organizationId, :name, :nameKey, NULL, 'GROUP', 'FORWARD', 78, :status, :active, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, school, organizationId, name, nameKey: `${name}-${id}`, status, active: status === 'ACTIVE' ? 1 : null, actor },
        );
        return id;
      };
      const fajr = await insertGroup('حلقة الفجر', org);
      const asr = await insertGroup('حلقة العصر', org);
      const old = await insertGroup('حلقة 100%_قديمة', org, 'ARCHIVED');
      await insertGroup('حلقة الفجر الأخرى', otherOrg); // the same school id under another organization: must never match the guard

      const list = (q: Record<string, unknown>) => groups.listBySchool(school, { sort: 'name', direction: 'asc', page, ...q } as never, tx);
      expect((await list({ organizationId: org })).total).toBe(3);
      expect((await list({})).total).toBe(4); // without the guard (the existing callers): unchanged behaviour
      const searched = await list({ organizationId: org, search: 'الفجر' });
      expect(searched.items.map((g) => g.id)).toEqual([fajr]);
      expect(searched.total).toBe(1);
      expect((await list({ organizationId: org, status: ['ACTIVE'] })).items.map((g) => g.id).sort()).toEqual([asr, fajr].sort());
      // LIKE metacharacters are literal: "100%_" matches only the group that contains it.
      expect((await list({ organizationId: org, search: '100%_' })).items.map((g) => g.id)).toEqual([old]);
      expect((await list({ organizationId: org, search: '%' })).items.map((g) => g.id)).toEqual([old]);
      expect((await list({ organizationId: randomUUID() })).total).toBe(0);
    });
  });

  it('students of a school: organization guard, name search and id list, in the same WHERE as COUNT(*)', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, org, otherOrg, parent, actor] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const insertStudent = async (fullName: string, organizationId: string, status = 'ACTIVE') => {
        const id = randomUUID();
        await run(
          `INSERT INTO students (id, school_id, organization_id, parent_id, full_name, national_id, join_date, status, created_by, version, created_at, updated_at)
           VALUES (:id, :school, :organizationId, :parent, :fullName, :nationalId, '2026-09-01', :status, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, school, organizationId, parent, fullName, nationalId: nationalId(), status, actor },
        );
        return id;
      };
      const omar = await insertStudent('عمر أحمد محمد', org);
      const ali = await insertStudent('علي أحمد محمد', org, 'ARCHIVED');
      await insertStudent('عمر أحمد محمد', otherOrg);

      const list = (q: Record<string, unknown>) => students.listBySchool(school, { sort: 'fullName', direction: 'asc', page, ...q } as never, tx);
      expect((await list({ organizationId: org })).total).toBe(2); // every status
      expect((await list({})).total).toBe(3); // without the guard (the existing callers): unchanged behaviour
      const searched = await list({ organizationId: org, search: 'عمر' });
      expect(searched.items.map((s) => s.id)).toEqual([omar]);
      expect(searched.total).toBe(1);
      expect((await list({ organizationId: org, ids: [ali] })).items.map((s) => s.id)).toEqual([ali]);
      expect((await list({ organizationId: org, ids: [] })).total).toBe(0); // an empty id list matches nothing
      expect((await list({ organizationId: org, status: ['ARCHIVED'] })).items.map((s) => s.id)).toEqual([ali]);
    });
  });

  it('listCurrentGroupsOfStudents: the OPEN period of each student, only inside the given school', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, otherSchool, org, actor, group, otherGroup, a, b, c] = Array.from({ length: 9 }, () => randomUUID());
      for (const [id, schoolId, name] of [[group, school, 'حلقة الفجر'], [otherGroup, otherSchool, 'حلقة العصر']] as const) {
        await run(
          `INSERT INTO school_groups (id, school_id, organization_id, name, name_key, teacher_id, learning_mode, progression, starting_surah, status, active, created_by, version, created_at, updated_at)
           VALUES (:id, :schoolId, :org, :name, :name, NULL, 'GROUP', 'FORWARD', 78, 'ACTIVE', 1, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, schoolId, org, name, actor },
        );
      }
      const assign = (groupId: string, schoolId: string, student: string, open: boolean) =>
        run(
          `INSERT INTO group_students (id, group_id, student_id, school_id, organization_id, assigned_at, assigned_by, unassigned_at, unassigned_by, end_reason, active)
           VALUES (:id, :groupId, :student, :schoolId, :org, UTC_TIMESTAMP(3), :actor, :unassignedAt, NULL, :endReason, :active)`,
          { id: randomUUID(), groupId, student, schoolId, org, actor, unassignedAt: open ? null : new Date(), endReason: open ? null : 'MANUAL', active: open ? 1 : null },
        );
      await assign(group, school, a, true); // current, this school
      await assign(group, school, b, false); // ended
      await assign(otherGroup, otherSchool, c, true); // current, another school
      const rows = await groups.listCurrentGroupsOfStudents([a, b, c], school, tx);
      expect(rows).toEqual([{ studentId: a, groupId: group, groupName: 'حلقة الفجر', schoolId: school }]);
      expect(await groups.listCurrentGroupsOfStudents([], school, tx)).toEqual([]);
    });
  });
});
