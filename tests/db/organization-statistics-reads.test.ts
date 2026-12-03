/**
 * Real-database check of the organization statistics counts (0.71.0): `SequelizeGroupRepository.countActiveByOrganizationSchools` and `SequelizeStudentRepository.countActiveByOrganizationSchools`
 * (`COUNT(*)` filtered by organization, schools and ACTIVE status). No migration. NOT part of `npm test`.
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
const nationalId = () => `8${String(Date.now() % 1e9).padStart(9, '0')}${String(++nationalIds).padStart(4, '0')}`;

describe('organization statistics counts (real MariaDB)', () => {
  it('counts only ACTIVE groups and students of the organization inside the given schools', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [org, otherOrg, schoolA, schoolB, inactiveSchool, actor, parent] = Array.from({ length: 7 }, () => randomUUID());
      const group = (schoolId: string, organizationId: string, status: 'ACTIVE' | 'ARCHIVED') => {
        const id = randomUUID();
        return run(
          `INSERT INTO school_groups (id, school_id, organization_id, name, name_key, teacher_id, learning_mode, progression, starting_surah, status, active, created_by, version, created_at, updated_at)
           VALUES (:id, :schoolId, :organizationId, :id, :id, NULL, 'GROUP', 'FORWARD', 78, :status, :active, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, schoolId, organizationId, status, active: status === 'ACTIVE' ? 1 : null, actor },
        );
      };
      const student = (schoolId: string, organizationId: string, status: string) =>
        run(
          `INSERT INTO students (id, school_id, organization_id, parent_id, full_name, national_id, join_date, status, created_by, version, created_at, updated_at)
           VALUES (:id, :schoolId, :organizationId, :parent, 'عمر أحمد محمد', :nationalId, '2026-09-01', :status, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id: randomUUID(), schoolId, organizationId, parent, nationalId: nationalId(), status, actor },
        );
      await group(schoolA, org, 'ACTIVE');
      await group(schoolA, org, 'ACTIVE');
      await group(schoolA, org, 'ARCHIVED'); // not counted
      await group(schoolB, org, 'ACTIVE');
      await group(inactiveSchool, org, 'ACTIVE'); // school not in the list: not counted
      await group(schoolA, otherOrg, 'ACTIVE'); // another organization: not counted
      await student(schoolA, org, 'ACTIVE');
      await student(schoolB, org, 'ACTIVE');
      await student(schoolA, org, 'INACTIVE'); // not counted
      await student(schoolA, org, 'ARCHIVED'); // not counted
      await student(inactiveSchool, org, 'ACTIVE'); // school not in the list
      await student(schoolA, otherOrg, 'ACTIVE'); // another organization
      expect(await groups.countActiveByOrganizationSchools(org, [schoolA, schoolB], tx)).toBe(3);
      expect(await students.countActiveByOrganizationSchools(org, [schoolA, schoolB], tx)).toBe(2);
      expect(await groups.countActiveByOrganizationSchools(org, [], tx)).toBe(0);
      expect(await students.countActiveByOrganizationSchools(org, [], tx)).toBe(0);
      expect(await groups.countActiveByOrganizationSchools(randomUUID(), [schoolA], tx)).toBe(0);
    });
  });
});
