import { AppError, SystemClock, newUuid, type Clock, type UnitOfWork } from '../../../00-shared-kernel/public';
import { AiIntentError, parseAiIntent, AI_INTENT_JSON_SCHEMA, type AiIntent, type AiPeriod, type AiToolCall, type AiToolName } from '../../domain/ai/ai-intent';
import { emptyContext, nameVariants, parseContext, rememberEntities, resolveInContext, type ConversationContext, type ExecutedCall } from '../../domain/ai/conversation-context';
import { guardPhrasing, replaceAliases } from '../../domain/ai/phrasing-guard';
import { interpreterSystemPrompt, phrasingSystemPrompt, PHRASING_JSON_SCHEMA } from '../../domain/ai/prompts';
import type { EntityRef, IntelligenceResult, Language } from '../../domain/contracts/intelligence-result';
import { intelligenceError } from '../../domain/errors/intelligence-errors';
import { assistantText, entityPlural, metricLabel } from '../../domain/services/intelligence-texts';
import { ENTITIES_OF_ROLE, METRICS_OF_ENTITY, type EntityType } from '../../domain/value-objects/intelligence-metrics';
import { AiRuntimeError, type AiChatMessage, type AiRuntime } from '../ports/ai-runtime';
import type { AssistantStatus, ConversationOwner, ConversationRepository, StoredConversation, StoredMessage } from '../ports/conversation-repository';
import type { IntelligenceDirectory, IntelligenceRequester, IntelligenceScopes } from '../ports/intelligence-sources';
import type { AnalyticsService } from './analytics-service';
import type { InsightService } from './insight-service';
import { contextOf, type Context } from './intelligence-context';

export interface ConversationServiceOptions {
  /** Questions per user in any 24 hours (owner decision: 30). */
  readonly dailyMessagesPerUser: number;
  /** Days without activity after which a conversation is deleted (owner decision: 90). */
  readonly retentionDays: number;
  /** The model may phrase the explanation (checked; owner decision: yes). */
  readonly phrasing: boolean;
  /** Earlier messages given to the model for follow-ups (default 12). */
  readonly historyMessages?: number;
}

export interface ConversationServiceDeps {
  readonly scopes: IntelligenceScopes;
  readonly analytics: Pick<AnalyticsService, 'overview' | 'ranking' | 'comparison' | 'trend' | 'catalog'>;
  readonly insights: Pick<InsightService, 'insights'>;
  readonly directory: Pick<IntelligenceDirectory, 'activeSchoolIdsOfOrganization' | 'schoolNames'>;
  readonly runtime: AiRuntime;
  readonly repository: ConversationRepository;
  readonly unitOfWork: UnitOfWork;
  readonly options: ConversationServiceOptions;
  readonly clock?: Clock;
}

export interface AssistantAnswer {
  readonly id: string;
  readonly status: AssistantStatus;
  readonly language: Language;
  /** The explanation shown to the user; `textSource` says who wrote it (AI = checked model phrasing, TEMPLATE = fixed sentence). Never the source of a number. */
  readonly text: string;
  readonly textSource: 'AI' | 'TEMPLATE';
  /** The analytics request the backend executed (ids resolved and authorized by the backend), or null. */
  readonly tool: { readonly name: AiToolName; readonly arguments: Readonly<Record<string, unknown>> } | null;
  /** The analytics answer (contract 1.0) computed by the engine; the only source of figures, tables and charts. */
  readonly result: IntelligenceResult | null;
  readonly errorCode: string | null;
  readonly createdAt: string;
}

const MAX_TEXT = 1000;
const DAY_MS = 86_400_000;
const isArabic = (text: string): boolean => /[\u0600-\u06FF]/.test(text);
const toDto = (c: StoredConversation) => ({ id: c.id, title: c.title, messageCount: c.messageCount, createdAt: c.createdAt.toISOString(), lastMessageAt: c.lastMessageAt.toISOString() });

/** The internal result of resolving the model's references; never shown to the model. */
type Resolved = { readonly ok: true; readonly args: Record<string, unknown> } | { readonly ok: false; readonly status: 'REFERENCE_NOT_FOUND' };

/**
 * QSMS Intelligence CONVERSATIONS (Phase 2). The self-hosted model only INTERPRETS the question into one allowlisted analytics request and (optionally) PHRASES the computed facts:
 *  1. the verified session is checked (Intelligence role, Module 37 scope) BEFORE anything else, on every question;
 *  2. the model's request is parsed strictly; its references (aliases or typed names) are resolved by the backend only among the conversation's entities and the caller's
 *     own schools — the model never sees or chooses an id;
 *  3. the request runs through the Phase 1 services WITH THE CURRENT SESSION, so Module 43 / Module 37 / Module 38 authorize it again;
 *  4. every figure, table and chart comes from that result; a phrased sentence is shown only if each of its numbers and aliases is in the facts, else the template is used.
 * Any AI failure answers with an explicit status and no invented content; the analytics endpoints never depend on the AI.
 */
export class ConversationService {
  private readonly clock: Clock;
  private readonly inFlight = new Set<string>();
  private healthCache: { at: number; value: { available: boolean; reason: string | null } } | null = null;

  constructor(private readonly deps: ConversationServiceDeps) {
    this.clock = deps.clock ?? new SystemClock();
  }

  // ------------------------------------------------------------------ ownership
  private async ownerOf(requester: IntelligenceRequester, lang: Language): Promise<{ ctx: Context; owner: ConversationOwner }> {
    const ctx = await contextOf(this.deps.scopes, requester, lang);
    return { ctx, owner: { userId: requester.userId, role: ctx.role, entityId: String(requester.activeEntityId) } };
  }

  /** A conversation the caller may use: the same user, role and active entity, and not expired. Anything else is NOT FOUND (no existence leak). */
  private async owned(owner: ConversationOwner, id: string): Promise<StoredConversation> {
    const c = await this.deps.repository.find(id);
    const expired = c ? this.clock.now().getTime() - c.lastMessageAt.getTime() > this.deps.options.retentionDays * DAY_MS : true;
    if (!c || expired || c.userId !== owner.userId || c.role !== owner.role || c.entityId !== owner.entityId) throw intelligenceError('INTELLIGENCE_CONVERSATION_NOT_FOUND');
    return c;
  }

  private async purge(userId: string): Promise<void> {
    await this.deps.repository.deleteInactiveSince(new Date(this.clock.now().getTime() - this.deps.options.retentionDays * DAY_MS), userId);
  }

  // ------------------------------------------------------------------ status, CRUD
  async status(requester: IntelligenceRequester) {
    const { owner } = await this.ownerOf(requester, 'ar');
    const now = this.clock.now().getTime();
    if (!this.healthCache || now - this.healthCache.at > 30_000) this.healthCache = { at: now, value: await this.deps.runtime.health() };
    const used = await this.deps.repository.countAiQuestionsSince(owner.userId, new Date(now - DAY_MS));
    return {
      ai: { available: this.healthCache.value.available, reason: this.healthCache.value.reason, model: this.deps.runtime.model, phrasing: this.deps.options.phrasing },
      analytics: { available: true },
      quota: { limit: this.deps.options.dailyMessagesPerUser, used, remaining: Math.max(0, this.deps.options.dailyMessagesPerUser - used), windowHours: 24 },
      retentionDays: this.deps.options.retentionDays,
    };
  }

  async create(requester: IntelligenceRequester, input: { title?: unknown }) {
    const { owner } = await this.ownerOf(requester, 'ar');
    await this.purge(owner.userId);
    const title = typeof input.title === 'string' && input.title.trim() !== '' ? input.title.trim().slice(0, 120) : null;
    const now = this.clock.now();
    const c: StoredConversation = { id: newUuid(), ...owner, title, contextJson: JSON.stringify(emptyContext()), messageCount: 0, createdAt: now, lastMessageAt: now };
    await this.deps.repository.create(c);
    return toDto(c);
  }

  async list(requester: IntelligenceRequester, page: { page: number; pageSize: number }) {
    const { owner } = await this.ownerOf(requester, 'ar');
    await this.purge(owner.userId);
    const { items, total } = await this.deps.repository.list(owner, page);
    return { items: items.map(toDto), total };
  }

  async get(requester: IntelligenceRequester, id: string) {
    const { owner } = await this.ownerOf(requester, 'ar');
    const c = await this.owned(owner, id);
    const messages = await this.deps.repository.messages(c.id);
    return {
      ...toDto(c),
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text,
        language: m.language,
        status: m.status,
        tool: m.toolName ? { name: m.toolName, arguments: m.toolArgsJson ? (JSON.parse(m.toolArgsJson) as Record<string, unknown>) : {} } : null,
        errorCode: m.errorCode,
        resultAvailable: m.role === 'ASSISTANT' && m.status === 'ANSWERED' && m.toolName !== null && m.toolName !== 'catalog',
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  async remove(requester: IntelligenceRequester, id: string): Promise<void> {
    const { owner } = await this.ownerOf(requester, 'ar');
    const c = await this.owned(owner, id);
    await this.deps.repository.delete(c.id);
  }

  /** Recomputes the analytics of one stored answer WITH THE CURRENT PERMISSIONS (no AI call). */
  async result(requester: IntelligenceRequester, id: string, messageId: string, lang: Language) {
    const { ctx, owner } = await this.ownerOf(requester, lang);
    const c = await this.owned(owner, id);
    const m = (await this.deps.repository.messages(c.id)).find((x) => x.id === messageId);
    if (!m || m.role !== 'ASSISTANT' || m.status !== 'ANSWERED' || !m.toolName || m.toolName === 'catalog' || !m.toolArgsJson) throw intelligenceError('INTELLIGENCE_MESSAGE_NOT_FOUND');
    const result = await this.execute(ctx, m.toolName, JSON.parse(m.toolArgsJson) as Record<string, unknown>, lang);
    return { messageId: m.id, text: result.summary.text, textSource: 'TEMPLATE' as const, result };
  }

  // ------------------------------------------------------------------ a question
  async send(requester: IntelligenceRequester, id: string, input: { text: unknown }) {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (text.length < 1 || text.length > MAX_TEXT) throw intelligenceError('INTELLIGENCE_MESSAGE_INVALID');
    const lang: Language = isArabic(text) ? 'ar' : 'en';
    const { ctx, owner } = await this.ownerOf(requester, lang);
    const conversation = await this.owned(owner, id);
    const now = this.clock.now();
    const used = await this.deps.repository.countAiQuestionsSince(owner.userId, new Date(now.getTime() - DAY_MS));
    if (used >= this.deps.options.dailyMessagesPerUser) throw intelligenceError('INTELLIGENCE_AI_QUOTA_EXCEEDED', { limit: this.deps.options.dailyMessagesPerUser, retryAfterSeconds: 3600 });
    if (this.inFlight.has(owner.userId)) throw intelligenceError('INTELLIGENCE_AI_REQUEST_IN_PROGRESS');
    this.inFlight.add(owner.userId);
    try {
      return await this.answer(ctx, conversation, text, lang, now);
    } finally {
      this.inFlight.delete(owner.userId);
    }
  }

  private async answer(ctx: Context, conversation: StoredConversation, text: string, lang: Language, now: Date) {
    const context = parseContext(conversation.contextJson);
    const history = await this.deps.repository.messages(conversation.id);
    const started = this.clock.now().getTime();
    let aiInvoked = false;
    let status: AssistantStatus;
    let call: ExecutedCall | null = null;
    let result: IntelligenceResult | null = null;
    let assistant = '';
    let textSource: 'AI' | 'TEMPLATE' = 'TEMPLATE';
    let errorCode: string | null = null;
    let nextContext: ConversationContext = context;

    try {
      const intent = await this.interpret(ctx, context, history, text, () => {
        aiInvoked = true;
      });
      if (intent.action === 'UNSUPPORTED') {
        status = 'UNSUPPORTED';
        assistant = assistantText('UNSUPPORTED', lang);
      } else if (intent.action === 'CLARIFY') {
        status = 'CLARIFICATION_NEEDED';
        const checked = guardPhrasing(intent.question, {}, new Set(context.entities.map((e) => e.alias)));
        if (checked.ok && isArabic(checked.text) === (lang === 'ar')) {
          assistant = checked.text;
          textSource = 'AI';
        } else assistant = assistantText('CLARIFICATION_NEEDED', lang);
      } else if (intent.call.tool === 'catalog') {
        status = 'ANSWERED';
        call = { tool: 'catalog', args: {} };
        assistant = this.catalogText(ctx, lang);
        nextContext = { ...context, lastCall: call };
      } else {
        const resolved = await this.resolve(ctx, context, intent.call);
        if (!resolved.ok) {
          status = resolved.status;
          assistant = assistantText(resolved.status, lang);
        } else {
          call = { tool: intent.call.tool, args: resolved.args };
          try {
            result = await this.execute(ctx, call.tool, call.args, lang);
            status = 'ANSWERED';
            nextContext = rememberEntities(context, shownEntities(result), call);
            const phrased = await this.phrase(result, nextContext, lang);
            assistant = phrased?.text ?? result.summary.text;
            textSource = phrased ? 'AI' : 'TEMPLATE';
          } catch (error) {
            const mapped = mapAnalyticsError(error);
            status = mapped;
            errorCode = (error as AppError).code;
            assistant = assistantText(mapped, lang);
            result = null;
          }
        }
      }
    } catch (error) {
      if (error instanceof AiRuntimeError) {
        status = error.reason === 'TIMEOUT' ? 'AI_TIMEOUT' : error.reason === 'BUSY' ? 'AI_BUSY' : error.reason === 'INVALID_RESPONSE' ? 'AI_INVALID_OUTPUT' : 'AI_UNAVAILABLE';
        aiInvoked = error.reason === 'TIMEOUT' || error.reason === 'INVALID_RESPONSE';
        errorCode = error.reason;
      } else if (error instanceof AiIntentError || error instanceof SyntaxError) {
        status = 'AI_INVALID_OUTPUT';
        errorCode = error instanceof AiIntentError ? `INVALID_${error.field}` : 'INVALID_JSON';
      } else throw error;
      assistant = assistantText(status as Exclude<AssistantStatus, 'ANSWERED'>, lang);
    }

    const durationMs = this.clock.now().getTime() - started;
    const seq = conversation.messageCount;
    const userMessage: StoredMessage = {
      id: newUuid(), conversationId: conversation.id, userId: conversation.userId, seq: seq + 1, role: 'USER', text, language: lang, status: null, toolName: null, toolArgsJson: null,
      errorCode: null, aiInvoked, durationMs: null, createdAt: now,
    };
    const assistantMessage: StoredMessage = {
      id: newUuid(), conversationId: conversation.id, userId: conversation.userId, seq: seq + 2, role: 'ASSISTANT', text: null, language: lang, status, toolName: call?.tool ?? null,
      toolArgsJson: call ? JSON.stringify(call.args) : null, errorCode, aiInvoked: false, durationMs, createdAt: this.clock.now(),
    };
    await this.deps.unitOfWork.run((tx) => this.deps.repository.append(conversation.id, [userMessage, assistantMessage], JSON.stringify(nextContext), text.slice(0, 120), assistantMessage.createdAt, tx));
    const usedNow = await this.deps.repository.countAiQuestionsSince(conversation.userId, new Date(this.clock.now().getTime() - DAY_MS));
    const answer: AssistantAnswer = {
      id: assistantMessage.id, status, language: lang, text: assistant, textSource, tool: call ? { name: call.tool, arguments: call.args } : null, result, errorCode, createdAt: assistantMessage.createdAt.toISOString(),
    };
    return {
      conversationId: conversation.id,
      userMessage: { id: userMessage.id, text, language: lang, createdAt: now.toISOString() },
      assistantMessage: answer,
      ai: { available: !['AI_UNAVAILABLE'].includes(status), model: this.deps.runtime.model },
      quota: { limit: this.deps.options.dailyMessagesPerUser, used: usedNow, remaining: Math.max(0, this.deps.options.dailyMessagesPerUser - usedNow) },
    };
  }

  // ------------------------------------------------------------------ model calls
  private async interpret(ctx: Context, context: ConversationContext, history: readonly StoredMessage[], text: string, onCall: () => void): Promise<AiIntent> {
    const today = this.clock.now().toISOString().slice(0, 10);
    const messages: AiChatMessage[] = [{ role: 'system', content: interpreterSystemPrompt({ allowedEntities: ENTITIES_OF_ROLE[ctx.role], context, today }) }];
    const byId = new Map(context.entities.map((e) => [e.id, e.alias]));
    const swap = (v: unknown): unknown => (typeof v === 'string' && byId.has(v) ? byId.get(v) : Array.isArray(v) ? v.map(swap) : v);
    for (const m of history.slice(-(this.deps.options.historyMessages ?? 12))) {
      if (m.role === 'USER' && m.text) messages.push({ role: 'user', content: m.text });
      else if (m.role === 'ASSISTANT') {
        const args = m.toolArgsJson ? Object.fromEntries(Object.entries(JSON.parse(m.toolArgsJson) as Record<string, unknown>).map(([k, v]) => [k, swap(v)])) : undefined;
        messages.push({ role: 'assistant', content: JSON.stringify(m.toolName ? { action: 'TOOL', tool: m.toolName, args } : { action: m.status === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'CLARIFY', question: '' }) });
      }
    }
    messages.push({ role: 'user', content: text });
    onCall();
    const response = await this.deps.runtime.chat({ messages, format: AI_INTENT_JSON_SCHEMA, maxTokens: 300, temperature: 0 });
    return parseAiIntent(JSON.parse(response.content));
  }

  /** Optional phrasing of the computed facts with aliases only; checked; null = use the template. A failure here never fails the answer. */
  private async phrase(result: IntelligenceResult, context: ConversationContext, lang: Language): Promise<{ text: string } | null> {
    if (!this.deps.options.phrasing || (result.status !== 'OK' && result.status !== 'INSUFFICIENT_DATA')) return null;
    const aliasOf = new Map(context.entities.map((e) => [`${e.type}:${e.id}`, e.alias]));
    const facts = factsFor(result, aliasOf);
    try {
      const response = await this.deps.runtime.chat({
        messages: [
          { role: 'system', content: phrasingSystemPrompt(lang) },
          { role: 'user', content: JSON.stringify(facts) },
        ],
        format: PHRASING_JSON_SCHEMA,
        maxTokens: 250,
        temperature: 0.2,
      });
      const parsed = JSON.parse(response.content) as { text?: unknown };
      const checked = guardPhrasing(parsed.text, facts, new Set(context.entities.map((e) => e.alias)));
      if (!checked.ok || isArabic(checked.text) !== (lang === 'ar')) return null;
      const names = new Map<string, string>();
      for (const ref of allEntityRefs(result)) {
        const alias = aliasOf.get(`${ref.type}:${ref.id}`);
        if (alias && ref.name) names.set(alias, ref.name);
      }
      const replaced = replaceAliases(checked.text, names);
      return /\b(ST|S|G|T)\d{1,4}\b/i.test(replaced) ? null : { text: replaced };
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ references
  private async resolve(ctx: Context, context: ConversationContext, call: Exclude<AiToolCall, { tool: 'catalog' }>): Promise<Resolved> {
    const one = async (reference: string | undefined, type: EntityType): Promise<string | null | undefined> => {
      if (reference === undefined) return undefined;
      const found = resolveInContext(context, reference, type);
      if (found.kind === 'FOUND') return found.entity.id;
      if (found.kind === 'AMBIGUOUS') return null;
      return type === 'SCHOOL' ? this.schoolByName(ctx, reference) : null;
    };
    const p = (period: AiPeriod) => ({ period: period.kind, ...(period.startDate ? { startDate: period.startDate, endDate: period.endDate } : {}) });
    const notFound: Resolved = { ok: false, status: 'REFERENCE_NOT_FOUND' };
    switch (call.tool) {
      case 'overview': {
        const [schoolId, groupId, studentId] = [await one(call.school, 'SCHOOL'), await one(call.group, 'GROUP'), await one(call.student, 'STUDENT')];
        if (schoolId === null || groupId === null || studentId === null) return notFound;
        return { ok: true, args: { ...p(call.period), ...(schoolId ? { schoolId } : {}), ...(groupId ? { groupId } : {}), ...(studentId ? { studentId } : {}) } };
      }
      case 'rankings': {
        const [schoolId, groupId] = [await one(call.school, 'SCHOOL'), await one(call.group, 'GROUP')];
        if (schoolId === null || groupId === null) return notFound;
        return {
          ok: true,
          args: { ...p(call.period), entityType: call.entityType, ...(call.metric ? { metric: call.metric } : {}), order: call.order, limit: call.limit, minRecords: call.minRecords, ...(schoolId ? { schoolId } : {}), ...(groupId ? { groupId } : {}) },
        };
      }
      case 'comparisons': {
        const ids: string[] = [];
        for (const ref of call.entities) {
          const id = await one(ref, call.entityType);
          if (!id) return notFound;
          ids.push(id);
        }
        return { ok: true, args: { ...p(call.period), entityType: call.entityType, ids } };
      }
      case 'trends': {
        const entityId = call.entityType ? await one(call.entity, call.entityType) : undefined;
        if (entityId === null) return notFound;
        return { ok: true, args: { metric: call.metric, months: call.months, ...(call.entityType && entityId ? { entityType: call.entityType, entityId } : {}) } };
      }
      case 'insights':
        return { ok: true, args: { ...p(call.period) } };
    }
  }

  /** A school the user typed by name, among the schools of the caller's OWN scope only (never a global search). */
  private async schoolByName(ctx: Context, reference: string): Promise<string | null> {
    const s = ctx.scope;
    const candidates = s.level === 'ORGANIZATION' ? await this.deps.directory.activeSchoolIdsOfOrganization(s.organizationId) : s.schoolId ? [s.schoolId] : [];
    const names = await this.deps.directory.schoolNames(candidates);
    const wanted = nameVariants(reference);
    const hits = [...names.entries()].filter(([, name]) => {
      const variants = nameVariants(name);
      return variants.some((v) => wanted.some((w) => v === w || (w.length >= 3 && v.includes(w))));
    });
    return hits.length === 1 ? hits[0]![0] : null;
  }

  // ------------------------------------------------------------------ execution (Phase 1 services, current session)
  private async execute(ctx: Context, tool: AiToolName, args: Record<string, unknown>, lang: Language): Promise<IntelligenceResult> {
    const r = ctx.requester;
    const period = { kind: String(args.period ?? 'THIS_MONTH'), startDate: args.startDate as string | undefined, endDate: args.endDate as string | undefined };
    const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    switch (tool) {
      case 'overview':
        return this.deps.analytics.overview(r, { period, schoolId: str(args.schoolId), groupId: str(args.groupId), studentId: str(args.studentId) }, lang);
      case 'rankings':
        return this.deps.analytics.ranking(
          r,
          {
            period,
            entityType: args.entityType as EntityType,
            metric: args.metric as never,
            order: (args.order as 'asc' | 'desc') ?? 'desc',
            minRecords: Number(args.minRecords ?? 1),
            schoolId: str(args.schoolId),
            groupId: str(args.groupId),
            page: 1,
            pageSize: Number(args.limit ?? 10),
          },
          lang,
        );
      case 'comparisons':
        return this.deps.analytics.comparison(r, { period, entityType: args.entityType as EntityType, ids: args.ids as string[] }, lang);
      case 'trends':
        return this.deps.analytics.trend(r, { metric: args.metric as never, months: Number(args.months ?? 6), entityType: args.entityType as EntityType | undefined, entityId: str(args.entityId) }, lang);
      case 'insights':
        return this.deps.insights.insights(r, { period, observationsPerDirection: 3 }, lang);
      default:
        throw intelligenceError('INTELLIGENCE_MESSAGE_NOT_FOUND');
    }
  }

  private catalogText(ctx: Context, lang: Language): string {
    const entities = ENTITIES_OF_ROLE[ctx.role];
    const metrics = [...new Set(entities.flatMap((e) => METRICS_OF_ENTITY[e]))];
    const sep = lang === 'ar' ? '، ' : ', ';
    return assistantText('catalog', lang, { entities: entities.map((e) => entityPlural(e, lang)).join(sep), metrics: metrics.map((m) => metricLabel(m, lang)).join(sep) });
  }
}

/** The entities an answer shows, in display order (the first table's rows, then insight entities), for the next turn's references. */
function shownEntities(result: IntelligenceResult): EntityRef[] {
  const out: EntityRef[] = [];
  const seen = new Set<string>();
  const add = (e: EntityRef | null) => {
    if (!e) return;
    const k = `${e.type}:${e.id}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(e);
    }
  };
  for (const t of result.tables) for (const row of t.rows) add(row.entity);
  for (const i of result.insights) for (const e of i.entities) add(e);
  return out;
}

const allEntityRefs = (result: IntelligenceResult): EntityRef[] => shownEntities(result);

/** The PSEUDONYMOUS facts given to the model for phrasing: labels, numbers and aliases; never a name, an id or a free text of the database. */
function factsFor(result: IntelligenceResult, aliasOf: ReadonlyMap<string, string>) {
  const aliasOfRef = (e: EntityRef | null) => (e ? (aliasOf.get(`${e.type}:${e.id}`) ?? null) : null);
  const numeric = (cells: Readonly<Record<string, string | number | null>>) => Object.fromEntries(Object.entries(cells).filter(([, v]) => typeof v === 'number'));
  return {
    analysis: result.analysisType,
    status: result.status,
    metric: result.methodology.metric,
    entityType: result.methodology.entityType,
    period: result.period,
    comparisonPeriod: result.comparisonPeriod,
    kpis: result.kpis.slice(0, 12).map((k) => ({ label: k.label, value: k.value, unit: k.unit, comparisonValue: k.comparisonValue, change: k.change })),
    rows: (result.tables[0]?.rows ?? []).slice(0, 10).map((r) => ({ alias: aliasOfRef(r.entity), rank: r.rank, ...numeric(r.cells) })),
    insights: result.insights.slice(0, 6).map((i) => ({ kind: i.kind, category: i.category, entities: i.entities.map(aliasOfRef), metrics: i.metrics.map((m) => ({ label: m.label, value: m.value, unit: m.unit })) })),
    coverage: result.coverage,
  };
}

function mapAnalyticsError(error: unknown): 'ACCESS_DENIED' | 'INVALID_REQUEST' {
  if (!(error instanceof AppError)) throw error;
  if (error.kind === 'FORBIDDEN') return 'ACCESS_DENIED';
  if (error.kind === 'VALIDATION') return 'INVALID_REQUEST';
  throw error;
}

