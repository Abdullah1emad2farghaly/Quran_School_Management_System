import { SystemClock } from '../modules/00-shared-kernel/public';
import {
  AlertSettingsService,
  ConversationService,
  DisabledAiRuntime,
  LimitedAiRuntime,
  OllamaRuntime,
  SequelizeConversationRepository,
  type AiRuntime,
  AnalyticsService,
  InsightService,
  PublicIntelligenceDirectory,
  PublicIntelligenceReports,
  PublicIntelligenceScopes,
  SequelizeAlertSettingsRepository,
} from '../modules/43-intelligence/public';
import { getSequelize, getUnitOfWork } from './database';
import { env } from './env';
import { getGroupService } from './groups';
import { getOutboxService } from './outbox';
import { getReportScopeResolver } from './reports';
import { getReportService } from './report-modules';
import { getSchoolService } from './schools';
import { getStudentService } from './students';
import { getTeacherService } from './teachers';

let directory: PublicIntelligenceDirectory | undefined;
let analytics: AnalyticsService | undefined;
let insights: InsightService | undefined;
let settings: AlertSettingsService | undefined;

const directoryOf = (): PublicIntelligenceDirectory =>
  (directory ??= new PublicIntelligenceDirectory({ schools: getSchoolService(), groups: getGroupService(), students: getStudentService(), teachers: getTeacherService() }));
const scopesOf = () => new PublicIntelligenceScopes(getReportScopeResolver(), directoryOf());
const reportsOf = () => new PublicIntelligenceReports(getReportService());

/**
 * Module 43 — QSMS Intelligence, Phase 1 (0.96.0). Facts come ONLY from Module 38's ReportService (authorized by Module 37's reporting scope on every call); current counts from
 * the public contracts of Modules 16, 18, 19 and 20; Module 43 owns only its alert-settings tables. No AI provider is wired here (Phase 2).
 */
export function getIntelligenceAnalyticsService(): AnalyticsService {
  return (analytics ??= new AnalyticsService({ scopes: scopesOf(), reports: reportsOf(), directory: directoryOf(), clock: new SystemClock() }));
}

export function getIntelligenceAlertSettingsService(): AlertSettingsService {
  return (settings ??= new AlertSettingsService({
    scopes: scopesOf(),
    directory: directoryOf(),
    repository: new SequelizeAlertSettingsRepository(getSequelize()),
    unitOfWork: getUnitOfWork(),
    outbox: getOutboxService(),
    clock: new SystemClock(),
  }));
}

export function getIntelligenceInsightService(): InsightService {
  return (insights ??= new InsightService({ scopes: scopesOf(), reports: reportsOf(), directory: directoryOf(), settings: getIntelligenceAlertSettingsService(), clock: new SystemClock() }));
}

let conversations: ConversationService | undefined;

/** The self-hosted AI runtime (Ollama behind its authenticating proxy), or the disabled runtime when QSMS_AI_ENABLED is not true. Credentials stay here, server side. */
function aiRuntimeOf(): AiRuntime {
  const ai = env.ai;
  if (!ai.enabled) return new DisabledAiRuntime();
  return new LimitedAiRuntime(new OllamaRuntime({ baseUrl: ai.baseUrl, token: ai.token, model: ai.model, timeoutMs: ai.timeoutMs }), ai.maxConcurrency, ai.maxQueue);
}

/** Phase 2 (0.97.0): conversations over the Phase 1 services; owner decisions: phrasing allowed (checked), 30 questions / 24 h, 90 days retention, questions + executed requests stored. */
export function getIntelligenceConversationService(): ConversationService {
  return (conversations ??= new ConversationService({
    scopes: scopesOf(),
    analytics: getIntelligenceAnalyticsService(),
    insights: getIntelligenceInsightService(),
    directory: directoryOf(),
    runtime: aiRuntimeOf(),
    repository: new SequelizeConversationRepository(getSequelize()),
    unitOfWork: getUnitOfWork(),
    options: { dailyMessagesPerUser: env.ai.dailyMessagesPerUser, retentionDays: env.ai.conversationRetentionDays, phrasing: env.ai.phrasing },
    clock: new SystemClock(),
  }));
}
