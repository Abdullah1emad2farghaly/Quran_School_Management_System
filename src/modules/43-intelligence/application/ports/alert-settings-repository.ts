import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { AlertRuleConfig } from '../../domain/value-objects/alert-rules';

/** A stored rule: an organization default (`schoolId` null) or a school override. */
export interface StoredAlertRule extends AlertRuleConfig {
  readonly organizationId: string;
  readonly schoolId: string | null;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface AlertPolicy {
  readonly organizationId: string;
  readonly allowSchoolOverride: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: Date | null;
}

/** Module 43's own tables (`intelligence_alert_policies`, `intelligence_alert_rules`). */
export interface AlertSettingsRepository {
  /** The policy of an organization; a never-configured organization has `allowSchoolOverride` false. */
  getPolicy(organizationId: string, tx?: TransactionContext): Promise<AlertPolicy>;
  savePolicy(organizationId: string, allowSchoolOverride: boolean, actorUserId: string, now: Date, tx: TransactionContext): Promise<void>;
  /** Every rule of the organization: the defaults and every school override. */
  listRules(organizationId: string, tx?: TransactionContext): Promise<StoredAlertRule[]>;
  /** Replaces the rules of ONE level (organization defaults when `schoolId` is null, else that school's overrides) by `rules` (an empty list removes them all). */
  replaceRules(organizationId: string, schoolId: string | null, rules: readonly AlertRuleConfig[], actorUserId: string, now: Date, tx: TransactionContext): Promise<void>;
}
