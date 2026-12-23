import { QueryTypes, type Sequelize } from 'sequelize';
import { newUuid, type TransactionContext } from '../../../../../00-shared-kernel/public';
import { sequelizeTransactionOf } from '../../../../../02-database/public';
import type { AlertPolicy, AlertSettingsRepository, StoredAlertRule } from '../../../../application/ports/alert-settings-repository';
import { isAlertRuleCode, type AlertRuleConfig, type AlertRuleParams } from '../../../../domain/value-objects/alert-rules';

type Queryable = Pick<Sequelize, 'query'>;
type D = Date | string;
const asDate = (v: D): Date => (v instanceof Date ? v : new Date(v));
/** The `scope_key` of an organization default (a school override uses the school id). */
const ORGANIZATION_KEY = 'ORGANIZATION';

interface PolicyRow { organizationId: string; allowSchoolOverride: number | string; updatedBy: string; updatedAt: D }
interface RuleRow { organizationId: string; schoolId: string | null; ruleCode: string; enabled: number | string; paramsJson: string; updatedBy: string; updatedAt: D }

/**
 * 0.96.0: MariaDB AlertSettingsRepository (Module 43 only). UNIQUE (organization_id, scope_key, rule_code) keeps one rule per code and level. Replacing the rules of a level deletes
 * that level's rows and inserts the new list in the same transaction (configuration, not business history: every change is an audited event).
 */
export class SequelizeAlertSettingsRepository implements AlertSettingsRepository {
  constructor(private readonly db: Queryable) {}

  private t(tx?: TransactionContext) {
    return sequelizeTransactionOf(tx) ?? null;
  }

  async getPolicy(organizationId: string, tx?: TransactionContext): Promise<AlertPolicy> {
    const rows = await this.db.query<PolicyRow>(
      `SELECT organization_id AS organizationId, allow_school_override AS allowSchoolOverride, updated_by AS updatedBy, updated_at AS updatedAt
         FROM intelligence_alert_policies WHERE organization_id = :organizationId`,
      { replacements: { organizationId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    const r = rows[0];
    return r ? { organizationId, allowSchoolOverride: Number(r.allowSchoolOverride) === 1, updatedBy: r.updatedBy, updatedAt: asDate(r.updatedAt) } : { organizationId, allowSchoolOverride: false, updatedBy: null, updatedAt: null };
  }

  async savePolicy(organizationId: string, allowSchoolOverride: boolean, actorUserId: string, now: Date, tx: TransactionContext): Promise<void> {
    await this.db.query(
      `INSERT INTO intelligence_alert_policies (organization_id, allow_school_override, updated_by, created_at, updated_at)
       VALUES (:organizationId, :allow, :actor, :now, :now)
       ON DUPLICATE KEY UPDATE allow_school_override = VALUES(allow_school_override), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
      { replacements: { organizationId, allow: allowSchoolOverride ? 1 : 0, actor: actorUserId, now }, type: QueryTypes.INSERT, transaction: this.t(tx) },
    );
  }

  async listRules(organizationId: string, tx?: TransactionContext): Promise<StoredAlertRule[]> {
    const rows = await this.db.query<RuleRow>(
      `SELECT organization_id AS organizationId, school_id AS schoolId, rule_code AS ruleCode, enabled, params_json AS paramsJson, updated_by AS updatedBy, updated_at AS updatedAt
         FROM intelligence_alert_rules WHERE organization_id = :organizationId ORDER BY school_id IS NOT NULL, school_id, rule_code`,
      { replacements: { organizationId }, type: QueryTypes.SELECT, transaction: this.t(tx) },
    );
    return rows.flatMap((r): StoredAlertRule[] =>
      isAlertRuleCode(r.ruleCode)
        ? [{ organizationId: r.organizationId, schoolId: r.schoolId, code: r.ruleCode, enabled: Number(r.enabled) === 1, params: JSON.parse(r.paramsJson) as AlertRuleParams, updatedBy: r.updatedBy, updatedAt: asDate(r.updatedAt) }]
        : [],
    );
  }

  async replaceRules(organizationId: string, schoolId: string | null, rules: readonly AlertRuleConfig[], actorUserId: string, now: Date, tx: TransactionContext): Promise<void> {
    const scopeKey = schoolId ?? ORGANIZATION_KEY;
    await this.db.query('DELETE FROM intelligence_alert_rules WHERE organization_id = :organizationId AND scope_key = :scopeKey', {
      replacements: { organizationId, scopeKey },
      type: QueryTypes.DELETE,
      transaction: this.t(tx),
    });
    for (const rule of rules) {
      await this.db.query(
        `INSERT INTO intelligence_alert_rules (id, organization_id, school_id, scope_key, rule_code, enabled, params_json, created_by, created_at, updated_by, updated_at)
         VALUES (:id, :organizationId, :schoolId, :scopeKey, :code, :enabled, :params, :actor, :now, :actor, :now)`,
        {
          replacements: { id: newUuid(), organizationId, schoolId, scopeKey, code: rule.code, enabled: rule.enabled ? 1 : 0, params: JSON.stringify(rule.params), actor: actorUserId, now },
          type: QueryTypes.INSERT,
          transaction: this.t(tx),
        },
      );
    }
  }
}
