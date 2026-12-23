import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { AlertPolicy, AlertSettingsRepository, StoredAlertRule } from '../../application/ports/alert-settings-repository';
import type { AlertRuleConfig } from '../../domain/value-objects/alert-rules';

/** In-memory AlertSettingsRepository (tests and the database-less mode). */
export class InMemoryAlertSettingsRepository implements AlertSettingsRepository {
  readonly policies = new Map<string, AlertPolicy>();
  readonly rules: StoredAlertRule[] = [];

  async getPolicy(organizationId: string, _tx?: TransactionContext): Promise<AlertPolicy> {
    return this.policies.get(organizationId) ?? { organizationId, allowSchoolOverride: false, updatedBy: null, updatedAt: null };
  }

  async savePolicy(organizationId: string, allowSchoolOverride: boolean, actorUserId: string, now: Date, _tx: TransactionContext): Promise<void> {
    this.policies.set(organizationId, { organizationId, allowSchoolOverride, updatedBy: actorUserId, updatedAt: now });
  }

  async listRules(organizationId: string, _tx?: TransactionContext): Promise<StoredAlertRule[]> {
    return this.rules.filter((r) => r.organizationId === organizationId).map((r) => ({ ...r }));
  }

  async replaceRules(organizationId: string, schoolId: string | null, rules: readonly AlertRuleConfig[], actorUserId: string, now: Date, _tx: TransactionContext): Promise<void> {
    for (let i = this.rules.length - 1; i >= 0; i -= 1) if (this.rules[i]!.organizationId === organizationId && this.rules[i]!.schoolId === schoolId) this.rules.splice(i, 1);
    for (const r of rules) this.rules.push({ ...r, organizationId, schoolId, updatedBy: actorUserId, updatedAt: now });
  }
}
