/**
 * Module 43 events (outbox; audited by Module 35, owner decision of 2026-12-23: "all configuration changes must be auditable"):
 *  - IntelligenceAlertPolicyChanged: the Organization Manager allowed or stopped School Managers customising alert rules.
 *  - IntelligenceAlertRulesChanged: the alert rules of the organization (defaults, `schoolId` null) or of one school (overrides) were replaced.
 * The payloads carry ids and rule codes only, never student data.
 */
export const IntelligenceEventTypes = {
  ALERT_POLICY_CHANGED: 'IntelligenceAlertPolicyChanged',
  ALERT_RULES_CHANGED: 'IntelligenceAlertRulesChanged',
} as const;

export const INTELLIGENCE_ALERT_SETTINGS_AGGREGATE_TYPE = 'IntelligenceAlertSettings';

export interface IntelligenceAlertPolicyEventPayload {
  readonly organizationId: string;
  readonly allowSchoolOverride: boolean;
  readonly actorUserId: string;
}

export interface IntelligenceAlertRulesEventPayload {
  readonly organizationId: string;
  readonly schoolId: string | null;
  readonly enabledRuleCodes: readonly string[];
  readonly disabledRuleCodes: readonly string[];
  readonly actorUserId: string;
}
