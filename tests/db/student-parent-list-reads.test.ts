/**
 * Real-database check of Module 19 `countByParentsInSchool` (0.78.0, `childrenCount` of `GET /parents/schools/{schoolId}`): ONE grouped read over `students`
 * (`ix_students_parent_school`). NOT part of `npm test`. Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Runs inside ONE outer transaction that is ALWAYS rolled back (random ids), so it is safe on any database.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { SequelizeStudentRepository } from '../../src/modules/19-students/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const students = new SequelizeStudentRepository(sequelize);
class Rollback extends Error {}
afterAll(async () => {
  await sequelize.close();
});
let seq = 0;
const nationalId = () => `6${String(Date.now() % 1e9).padStart(9, '0')}${String(++seq).padStart(4, '0')}`;

describe('Module 19 countByParentsInSchool (real MariaDB)', () => {
  it('per Parent, the students in THAT school in every status; other schools and Parents without students are not counted', async () => {
    try {
      await uow.run(async (tx) => {
        const transaction = sequelizeTransactionOf(tx) ?? null;
        const [schoolA, schoolB, org, p1, p2, p3, actor] = Array.from({ length: 7 }, () => randomUUID());
        const add = (parentId: string, schoolId: string, status: string) =>
          sequelize.query(
            `INSERT INTO students (id, school_id, organization_id, parent_id, full_name, national_id, join_date, status, created_by, version, created_at, updated_at)
             VALUES (:id, :schoolId, :org, :parentId, 'عمر أحمد محمد', :nid, '2026-09-01', :status, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            { replacements: { id: randomUUID(), schoolId, org, parentId, nid: nationalId(), status, actor }, transaction, type: QueryTypes.RAW },
          );
        await add(p1, schoolA, 'ACTIVE');
        await add(p1, schoolA, 'INACTIVE');
        await add(p1, schoolA, 'ARCHIVED');
        await add(p1, schoolB, 'ACTIVE');
        await add(p2, schoolA, 'ACTIVE');
        const out = await students.countByParentsInSchool([p1, p2, p3], schoolA, tx);
        expect(Object.fromEntries(out.map((r) => [r.parentId, r.total]))).toEqual({ [p1]: 3, [p2]: 1 });
        expect(await students.countByParentsInSchool([], schoolA, tx)).toEqual([]);
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  });
});
