import { SystemClock, type Clock, type DomainEvent, type UnitOfWork } from '../../../00-shared-kernel/public';
import { createDomainEvent, type OutboxService } from '../../../06-domain-events-outbox/public';
import { reportError } from '../../../37-reports-core/public';
import { intelligenceError } from '../../domain/errors/intelligence-errors';
import {
  INTELLIGENCE_ALERT_SETTINGS_AGGREGATE_TYPE,
  IntelligenceEventTypes,
  type IntelligenceAlertPolicyEventPayload,
  type IntelligenceAlertRulesEventPayload,
} from '../../domain/events/intelligence-events';
import { alertRuleCatalog, parseAlertRules, type AlertRuleCode, type AlertRuleConfig } from '../../domain/value-objects/alert-rules';
import type { AlertPolicy, AlertSettingsRepository, StoredAlertRule } from '../ports/alert-settings-repository';
import type { IntelligenceDirectory, IntelligenceRequester, IntelligenceScopes } from '../ports/intelligence-sources';

export interface AlertSettingsServiceDeps {
  readonly scopes: IntelligenceScopes;
  readonly directory: IntelligenceDirectory;
  readonly repository: AlertSettingsRepository;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  readonly clock?: Clock;
}

/** A rule that applies to a school, and where it comes from. */
export interface EffectiveAlertRule extends AlertRuleConfig {
  readonly source: 'ORGANIZATION' | 'SCHOOL';
}

const ruleDto = (r: StoredAlertRule) => ({ code: r.code, enabled: r.enabled, params: r.params, updatedBy: r.updatedBy, updatedAt: r.updatedAt.toISOString() });

/**
 * The rules that apply in ONE school (owner decision of 2026-12-23): the organization defaults, each replaced by the school's override of the same code ONLY while the organization
 * allows School Managers to customise. A stored override is kept (not deleted) while the permission is off, and simply not applied. A rule configured nowhere does not exist.
 */
export function effectiveRulesOf(policy: AlertPolicy, rules: readonly StoredAlertRule[], schoolId: string): EffectiveAlertRule[] {
  const out = new Map<AlertRuleCode, EffectiveAlertRule>();
  for (const r of rules) if (r.schoolId === null) out.set(r.code, { code: r.code, enabled: r.enabled, params: r.params, source: 'ORGANIZATION' });
  if (policy.allowSchoolOverride) for (const r of rules) if (r.schoolId === schoolId) out.set(r.code, { code: r.code, enabled: r.enabled, params: r.params, source: 'SCHOOL' });
  return [...out.values()];
}

/**
 * Alert SETTINGS of QSMS Intelligence (Module 43):
 *  - Organization Manager (ACTIVE organization): sets the organization defaults, whether School Managers may customise, and the overrides of any school of the organization;
 *  - School Manager (ACTIVE school): sets the overrides of their school, only while the organization allows it; reads the organization defaults;
 *  - Teacher and every other role: no access.
 * Every change is one transaction with its outbox event (audited by Module 35).
 */
export class AlertSettingsService {
  private readonly clock: Clock;

  constructor(private readonly deps: AlertSettingsServiceDeps) {
    this.clock = deps.clock ?? new SystemClock();
  }

  /** The organization (and, for a School Manager, the school) the caller manages. */
  private async managerContext(requester: IntelligenceRequester): Promise<{ organizationId: string; schoolId: string | null }> {
    if (requester.activeRole !== 'ORGANIZATION_MANAGER' && requester.activeRole !== 'SCHOOL_MANAGER') throw intelligenceError('INTELLIGENCE_SETTINGS_NOT_ALLOWED');
    const scope = await this.deps.scopes.scopeOf(requester);
    if (scope.level === 'ORGANIZATION') return { organizationId: scope.organizationId, schoolId: null };
    if (scope.level === 'SCHOOL') return { organizationId: scope.organizationId, schoolId: scope.schoolId };
    throw intelligenceError('INTELLIGENCE_SETTINGS_NOT_ALLOWED');
  }

  async getSettings(requester: IntelligenceRequester) {
    const ctx = await this.managerContext(requester);
    return this.view(ctx);
  }

  private async view(ctx: { organizationId: string; schoolId: string | null }) {
    const [policy, rules] = await Promise.all([this.deps.repository.getPolicy(ctx.organizationId), this.deps.repository.listRules(ctx.organizationId)]);
    const organizationRules = rules.filter((r) => r.schoolId === null).map(ruleDto);
    if (ctx.schoolId === null) {
      const schoolIds = [...new Set(rules.filter((r) => r.schoolId !== null).map((r) => r.schoolId!))];
      const names = await this.deps.directory.schoolNames(schoolIds);
      return {
        organizationId: ctx.organizationId,
        schoolId: null,
        allowSchoolOverride: policy.allowSchoolOverride,
        canEditOrganizationRules: true,
        canEditSchoolRules: true,
        catalog: alertRuleCatalog(),
        organizationRules,
        schools: schoolIds.map((schoolId) => ({
          schoolId,
          schoolName: names.get(schoolId) ?? null,
          overrides: rules.filter((r) => r.schoolId === schoolId).map(ruleDto),
          effectiveRules: effectiveRulesOf(policy, rules, schoolId),
        })),
      };
    }
    const schoolId = ctx.schoolId;
    return {
      organizationId: ctx.organizationId,
      schoolId,
      allowSchoolOverride: policy.allowSchoolOverride,
      canEditOrganizationRules: false,
      canEditSchoolRules: policy.allowSchoolOverride,
      catalog: alertRuleCatalog(),
      organizationRules,
      schools: [
        {
          schoolId,
          schoolName: (await this.deps.directory.schoolNames([schoolId])).get(schoolId) ?? null,
          overrides: rules.filter((r) => r.schoolId === schoolId).map(ruleDto),
          effectiveRules: effectiveRulesOf(policy, rules, schoolId),
        },
      ],
    };
  }

  /** Organization Manager only: the policy and the organization DEFAULT rules (the list replaces the previous defaults; an empty list removes them). */
  async setOrganizationSettings(requester: IntelligenceRequester, input: { allowSchoolOverride: unknown; rules: unknown }) {
    const ctx = await this.managerContext(requester);
    if (ctx.schoolId !== null) throw intelligenceError('INTELLIGENCE_SETTINGS_NOT_ALLOWED');
    if (typeof input.allowSchoolOverride !== 'boolean') throw intelligenceError('INTELLIGENCE_ALERT_RULE_INVALID', { code: '', field: 'allowSchoolOverride' });
    const allow = input.allowSchoolOverride;
    const rules = parseAlertRules(input.rules);
    const now = this.clock.now();
    await this.deps.unitOfWork.run(async (tx) => {
      const policy = await this.deps.repository.getPolicy(ctx.organizationId, tx);
      await this.deps.repository.savePolicy(ctx.organizationId, allow, requester.userId, now, tx);
      await this.deps.repository.replaceRules(ctx.organizationId, null, rules, requester.userId, now, tx);
      const events: DomainEvent[] = [this.rulesEvent(ctx.organizationId, null, rules, requester.userId)];
      if (policy.allowSchoolOverride !== allow || policy.updatedAt === null) {
        events.unshift(
          createDomainEvent<IntelligenceAlertPolicyEventPayload>(
            {
              eventType: IntelligenceEventTypes.ALERT_POLICY_CHANGED,
              aggregateType: INTELLIGENCE_ALERT_SETTINGS_AGGREGATE_TYPE,
              aggregateId: ctx.organizationId,
              payload: { organizationId: ctx.organizationId, allowSchoolOverride: allow, actorUserId: requester.userId },
            },
            this.clock,
          ),
        );
      }
      await this.deps.outbox.publish(events, tx);
    });
    return this.view(ctx);
  }

  /** The overrides of ONE school (the list replaces the previous overrides; an empty list = inherit every organization default). */
  async setSchoolSettings(requester: IntelligenceRequester, schoolId: string, input: { rules: unknown }) {
    const ctx = await this.managerContext(requester);
    if (ctx.schoolId === null) {
      if ((await this.deps.directory.organizationOfSchool(schoolId)) !== ctx.organizationId) throw reportError('REPORT_SCOPE_FORBIDDEN');
    } else {
      if (schoolId !== ctx.schoolId) throw reportError('REPORT_SCOPE_FORBIDDEN');
    }
    const rules = parseAlertRules(input.rules);
    const now = this.clock.now();
    await this.deps.unitOfWork.run(async (tx) => {
      if (ctx.schoolId !== null && !(await this.deps.repository.getPolicy(ctx.organizationId, tx)).allowSchoolOverride) throw intelligenceError('INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED');
      await this.deps.repository.replaceRules(ctx.organizationId, schoolId, rules, requester.userId, now, tx);
      await this.deps.outbox.publish([this.rulesEvent(ctx.organizationId, schoolId, rules, requester.userId)], tx);
    });
    return this.view(ctx);
  }

  /** For the insights: the policy and every rule of an organization (no authorization here: the caller already resolved the scope). */
  async rulesOfOrganization(organizationId: string): Promise<{ policy: AlertPolicy; rules: StoredAlertRule[] }> {
    const [policy, rules] = await Promise.all([this.deps.repository.getPolicy(organizationId), this.deps.repository.listRules(organizationId)]);
    return { policy, rules };
  }

  private rulesEvent(organizationId: string, schoolId: string | null, rules: readonly AlertRuleConfig[], actorUserId: string) {
    return createDomainEvent<IntelligenceAlertRulesEventPayload>(
      {
        eventType: IntelligenceEventTypes.ALERT_RULES_CHANGED,
        aggregateType: INTELLIGENCE_ALERT_SETTINGS_AGGREGATE_TYPE,
        aggregateId: schoolId ?? organizationId,
        payload: {
          organizationId,
          schoolId,
          enabledRuleCodes: rules.filter((r) => r.enabled).map((r) => r.code),
          disabledRuleCodes: rules.filter((r) => !r.enabled).map((r) => r.code),
          actorUserId,
        },
      },
      this.clock,
    );
  }
}
