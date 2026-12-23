/**
 * Real-database checks for Module 43 (QSMS Intelligence): the schema of `intelligence_alert_policies` and `intelligence_alert_rules` (one rule per organization, level and code;
 * the scope-key CHECK; the rule-code CHECK; no foreign keys to other modules) and the SQL repository (policy upsert, replacing one level without touching the others).
 * NOT part of `npm test`. Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Safe on any database: everything runs in ONE outer transaction that is ALWAYS rolled back, using random identifiers.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import type { TransactionContext } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { SequelizeAlertSettingsRepository } from '../../src/modules/43-intelligence/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const repo = new SequelizeAlertSettingsRepository(sequelize);
const now = new Date('2026-12-23T10:00:00.000Z');

class Rollback extends Error {}
afterAll(async () => {
  await sequelize.close();
});

async function inRolledBackTransaction(work: (tx: TransactionContext, run: (sql: string, r?: Record<string, unknown>) => Promise<void>, fails: (sql: string, r?: Record<string, unknown>) => Promise<void>) => Promise<void>): Promise<void> {
  try {
    await uow.run(async (tx) => {
      const transaction = sequelizeTransactionOf(tx) ?? null;
      const run = async (sql: string, replacements: Record<string, unknown> = {}) => {
        await sequelize.query(sql, { replacements, transaction });
      };
      let sp = 0;
      const fails = async (sql: string, replacements: Record<string, unknown> = {}) => {
        const name = `sp_${++sp}`;
        await run(`SAVEPOINT ${name}`);
        await expect(run(sql, replacements)).rejects.toThrow();
        await run(`ROLLBACK TO SAVEPOINT ${name}`);
      };
      await work(tx, run, fails);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

const rule = (code: string, enabled = true) => ({ code: code as never, enabled, params: { minAbsences: 3 } });
const INSERT = `INSERT INTO intelligence_alert_rules (id, organization_id, school_id, scope_key, rule_code, enabled, params_json, created_by, created_at, updated_by, updated_at)
                VALUES (UUID(), :org, :school, :key, :code, 1, '{}', UUID(), NOW(3), UUID(), NOW(3))`;

describe('Module 43 alert settings (real database)', () => {
  it('has no foreign key to another module\'s table', async () => {
    const fks = await sequelize.query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('intelligence_alert_policies', 'intelligence_alert_rules') AND REFERENCED_TABLE_NAME IS NOT NULL`,
      { type: QueryTypes.SELECT },
    );
    expect(Number(fks[0]!.n)).toBe(0);
  });

  it('enforces one rule per level and code, the scope key and the code list', async () => {
    await inRolledBackTransaction(async (_tx, run, fails) => {
      const org = randomUUID();
      const school = randomUUID();
      await run(INSERT, { org, school: null, key: 'ORGANIZATION', code: 'ABSENCES_IN_PERIOD' });
      await run(INSERT, { org, school, key: school, code: 'ABSENCES_IN_PERIOD' }); // the same code as a school override is another level
      await fails(INSERT, { org, school: null, key: 'ORGANIZATION', code: 'ABSENCES_IN_PERIOD' }); // repeated at the same level
      await fails(INSERT, { org, school: null, key: school, code: 'HIGH_ABSENCE_RATE' }); // organization rule with a school key
      await fails(INSERT, { org, school, key: 'ORGANIZATION', code: 'HIGH_ABSENCE_RATE' }); // school rule with the organization key
      await fails(INSERT, { org, school: null, key: 'ORGANIZATION', code: 'MADE_UP_RULE' });
    });
  });

  it('saves the policy (upsert) and replaces one level without touching the other', async () => {
    await inRolledBackTransaction(async (tx) => {
      const org = randomUUID();
      const school = randomUUID();
      const actor = randomUUID();
      expect((await repo.getPolicy(org, tx)).allowSchoolOverride).toBe(false);
      await repo.savePolicy(org, true, actor, now, tx);
      await repo.savePolicy(org, true, actor, now, tx);
      expect(await repo.getPolicy(org, tx)).toMatchObject({ organizationId: org, allowSchoolOverride: true, updatedBy: actor });
      await repo.replaceRules(org, null, [rule('ABSENCES_IN_PERIOD'), rule('ATTENDED_WITHOUT_EVALUATION', false)], actor, now, tx);
      await repo.replaceRules(org, school, [rule('ABSENCES_IN_PERIOD')], actor, now, tx);
      await repo.replaceRules(org, null, [rule('HIGH_ABSENCE_RATE')], actor, now, tx);
      const rules = await repo.listRules(org, tx);
      expect(rules.map((r) => [r.schoolId, r.code, r.enabled])).toEqual([
        [null, 'HIGH_ABSENCE_RATE', true],
        [school, 'ABSENCES_IN_PERIOD', true],
      ]);
      expect(rules[1]!.params).toEqual({ minAbsences: 3 });
      await repo.replaceRules(org, school, [], actor, now, tx);
      expect((await repo.listRules(org, tx)).map((r) => r.schoolId)).toEqual([null]);
    });
  });
});
