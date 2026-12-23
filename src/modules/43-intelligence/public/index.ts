/**
 * Module 43 — QSMS Intelligence (Phase 1: the deterministic analytics engine, proactive insights and configurable alert rules; no AI model is involved).
 * Reads every fact through Module 38's ReportService (authorized by Module 37 on each call) and current counts through Modules 16, 18, 19 and 20. Owns only its alert-settings tables.
 */
export { AnalyticsService, type AnalyticsServiceDeps, type OverviewRequest, type RankingRequest, type ComparisonRequest, type TrendRequest } from '../application/services/analytics-service';
export { InsightService, type InsightServiceDeps, type InsightsRequest } from '../application/services/insight-service';
export { AlertSettingsService, effectiveRulesOf, type AlertSettingsServiceDeps, type EffectiveAlertRule } from '../application/services/alert-settings-service';
export { INTELLIGENCE_ERROR_MESSAGES } from '../application/services/intelligence-error-messages';
export type { AlertSettingsRepository, AlertPolicy, StoredAlertRule } from '../application/ports/alert-settings-repository';
export type { IntelligenceDirectory, IntelligenceReports, IntelligenceRequester, IntelligenceScope, IntelligenceScopes, ReportFilter } from '../application/ports/intelligence-sources';
export { IntelligenceErrorCodes, intelligenceError, type IntelligenceErrorCode } from '../domain/errors/intelligence-errors';
export { IntelligenceEventTypes, INTELLIGENCE_ALERT_SETTINGS_AGGREGATE_TYPE } from '../domain/events/intelligence-events';
export { INTELLIGENCE_CONTRACT_VERSION, type IntelligenceResult, type Insight, type Kpi, type Chart, type TableBlock, type Suggestion } from '../domain/contracts/intelligence-result';
export { ENTITY_TYPES, METRICS, INTELLIGENCE_ROLES, ENTITIES_OF_ROLE, METRICS_OF_ENTITY, type EntityType, type Metric } from '../domain/value-objects/intelligence-metrics';
export { ALERT_RULE_CODES, ALERT_RULE_DEFINITIONS, alertRuleCatalog, parseAlertRules, type AlertRuleCode, type AlertRuleConfig } from '../domain/value-objects/alert-rules';
export { InMemoryAlertSettingsRepository } from '../infrastructure/services/in-memory-alert-settings-repository';
export { SequelizeAlertSettingsRepository } from '../infrastructure/persistence/sequelize/repositories/sequelize-alert-settings-repository';
export { PublicIntelligenceReports, PublicIntelligenceDirectory, PublicIntelligenceScopes, type PublicIntelligenceDirectoryDeps, type ReportServiceReads } from '../infrastructure/services/public-intelligence-sources';
export { createIntelligenceRouter, type IntelligenceRouterDeps } from '../presentation/http/intelligence-routes';
export { intelligenceApiDoc } from '../presentation/http/intelligence.openapi';
// Phase 2 (0.97.0): self-hosted AI conversations.
export { ConversationService, type ConversationServiceDeps, type ConversationServiceOptions, type AssistantAnswer } from '../application/services/conversation-service';
export { AiRuntimeError, type AiRuntime, type AiChatMessage, type AiChatRequest, type AiChatResponse, type AiHealth, type AiFailureReason } from '../application/ports/ai-runtime';
export { ASSISTANT_STATUSES, type AssistantStatus, type ConversationRepository, type StoredConversation, type StoredMessage } from '../application/ports/conversation-repository';
export { AI_TOOLS, parseAiIntent, AiIntentError, type AiIntent, type AiToolCall } from '../domain/ai/ai-intent';
export { interpreterSystemPrompt } from '../domain/ai/prompts';
export { emptyContext } from '../domain/ai/conversation-context';
export { OllamaRuntime, type OllamaRuntimeOptions } from '../infrastructure/ai/ollama-runtime';
export { LimitedAiRuntime, DisabledAiRuntime } from '../infrastructure/ai/limited-ai-runtime';
export { InMemoryConversationRepository } from '../infrastructure/services/in-memory-conversation-repository';
export { SequelizeConversationRepository } from '../infrastructure/persistence/sequelize/repositories/sequelize-conversation-repository';
