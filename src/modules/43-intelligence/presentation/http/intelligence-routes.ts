import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { body, param, query } from 'express-validator';
import { AppError } from '../../../00-shared-kernel/public';
import { buildPageResult } from '../../../00-shared-kernel/public';
import { sendCreated, sendNoContent, sendPaginated, sendSuccess, validate } from '../../../04-validation-api/public';
import type { ConversationService } from '../../application/services/conversation-service';
import type { IntelligenceRequester } from '../../application/ports/intelligence-sources';
import type { AnalyticsService } from '../../application/services/analytics-service';
import type { AlertSettingsService } from '../../application/services/alert-settings-service';
import type { InsightService } from '../../application/services/insight-service';
import type { Language } from '../../domain/contracts/intelligence-result';
import { ENTITY_TYPES, METRICS, type EntityType, type Metric } from '../../domain/value-objects/intelligence-metrics';

export interface IntelligenceRouterDeps {
  readonly getAnalytics: () => Pick<AnalyticsService, 'overview' | 'ranking' | 'comparison' | 'trend' | 'catalog'>;
  readonly getInsights: () => Pick<InsightService, 'insights'>;
  readonly getAlertSettings: () => Pick<AlertSettingsService, 'getSettings' | 'setOrganizationSettings' | 'setSchoolSettings'>;
  /** Phase 2 (0.97.0): the AI conversations; absent = the conversation endpoints are not mounted. */
  readonly getConversations?: () => Pick<ConversationService, 'status' | 'create' | 'list' | 'get' | 'remove' | 'send' | 'result'>;
  /** Module 10 `requireAuthentication` (blocks accounts that still must change their initial password). */
  readonly requireAuthentication: RequestHandler;
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const handle =
  (fn: AsyncHandler): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

/** The verified session (user, ACTIVE role, ACTIVE entity). Never read from the query or the body. */
export function intelligenceRequesterOf(req: Request): IntelligenceRequester {
  if (!req.auth) throw new AppError('AUTHENTICATION_REQUIRED', 'UNAUTHENTICATED');
  return { userId: req.auth.userId, activeRole: req.auth.activeRole ?? '', activeEntityId: req.auth.activeEntityId };
}

/** The resolved request locale (account preference, Accept-Language, then the default): the language of every label and template sentence. */
const languageOf = (req: Request): Language => ((req as Request & { locale?: string }).locale === 'en' ? 'en' : 'ar');

const positiveInteger = (value: unknown): boolean => typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
const intIn = (min: number, max: number) => (value: unknown): boolean => positiveInteger(value) && Number(value) >= min && Number(value) <= max;

const period = query('period').exists({ values: 'falsy' }).withMessage('REQUIRED_FIELD').bail().isString().withMessage('INVALID_VALUE');
const optionalPeriod = query('period').optional().isString().withMessage('INVALID_VALUE');
const startDate = query('startDate').optional().isString().withMessage('INVALID_VALUE');
const endDate = query('endDate').optional().isString().withMessage('INVALID_VALUE');
const schoolId = query('schoolId').optional().isUUID().withMessage('INVALID_VALUE');
const groupId = query('groupId').optional().isUUID().withMessage('INVALID_VALUE');
const studentId = query('studentId').optional().isUUID().withMessage('INVALID_VALUE');
const requiredEntityType = query('entityType').exists({ values: 'falsy' }).withMessage('REQUIRED_FIELD').bail().isIn(ENTITY_TYPES).withMessage('INVALID_VALUE');
const optionalEntityType = query('entityType').optional().isIn(ENTITY_TYPES).withMessage('INVALID_VALUE');
const optionalMetric = query('metric').optional().isIn(METRICS).withMessage('INVALID_VALUE');
const requiredMetric = query('metric').exists({ values: 'falsy' }).withMessage('REQUIRED_FIELD').bail().isIn(METRICS).withMessage('INVALID_VALUE');
const order = query('order').optional().isIn(['asc', 'desc']).withMessage('INVALID_VALUE');
const minRecords = query('minRecords').optional().custom(intIn(1, 100000)).withMessage('INVALID_VALUE');
const page = query('page').optional().custom(positiveInteger).withMessage('INVALID_PAGE');
const pageSize = query('pageSize').optional().custom(positiveInteger).withMessage('INVALID_PAGE_SIZE');
const ids = query('ids')
  .exists({ values: 'falsy' })
  .withMessage('REQUIRED_FIELD')
  .bail()
  .isString()
  .withMessage('INVALID_VALUE')
  .bail()
  .custom((v: string) => v.split(',').every((x) => /^[0-9a-fA-F-]{36}$/.test(x.trim())))
  .withMessage('INVALID_VALUE');
const months = query('months').optional().custom(intIn(1, 12)).withMessage('INVALID_VALUE');
const entityId = query('entityId').optional().isUUID().withMessage('INVALID_VALUE');
const observationsPerDirection = query('observationsPerDirection').optional().custom(intIn(1, 10)).withMessage('INVALID_VALUE');
const allowSchoolOverride = body('allowSchoolOverride').exists({ values: 'null' }).withMessage('REQUIRED_FIELD').bail().isBoolean({ strict: true }).withMessage('INVALID_VALUE');
const rules = body('rules').exists({ values: 'null' }).withMessage('REQUIRED_FIELD').bail().isArray({ max: 20 }).withMessage('INVALID_VALUE');
const schoolIdParam = param('schoolId').isUUID().withMessage('INVALID_VALUE');
const conversationIdParam = param('conversationId').isUUID().withMessage('INVALID_VALUE');
const messageIdParam = param('messageId').isUUID().withMessage('INVALID_VALUE');
const messageText = body('text').exists({ values: 'null' }).withMessage('REQUIRED_FIELD').bail().isString().withMessage('INVALID_VALUE').bail().isLength({ min: 1, max: 1000 }).withMessage('INVALID_VALUE');
const conversationTitle = body('title').optional({ values: 'null' }).isString().withMessage('INVALID_VALUE').bail().isLength({ max: 120 }).withMessage('INVALID_VALUE');

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const periodOf = (req: Request, fallback?: string) => ({ kind: str(req.query.period) ?? fallback ?? '', startDate: str(req.query.startDate), endDate: str(req.query.endDate) });
/** Standard list pagination: default 20, maximum 100 (a larger size is capped, not rejected). */
const pageOf = (req: Request) => ({ page: Number(str(req.query.page) ?? '1'), pageSize: Math.min(Number(str(req.query.pageSize) ?? '20'), 100) });

/**
 * /intelligence (Module 43, QSMS Intelligence Phase 1: the deterministic analytics engine; no AI involved). Every endpoint is a read except the two alert-settings PUTs:
 *   GET /intelligence/catalog          what the ACTIVE role can analyse (entities and metrics)
 *   GET /intelligence/overview         KPIs, charts and a breakdown of the scope (optional drill-down `schoolId`, `groupId`, `studentId`)
 *   GET /intelligence/rankings         a ranking of one entity type by ONE metric (no metric: CRITERION_REQUIRED, never an invented "best")
 *   GET /intelligence/comparisons      2-10 entities side by side on every metric of their type
 *   GET /intelligence/trends           a monthly series of one metric (the scope, or one entity)
 *   GET /intelligence/insights         observations (largest changes) and alerts of the configured rules (period optional: THIS_MONTH)
 *   GET /intelligence/alert-settings   the alert rule catalog and the rules of the organization / school
 *   PUT /intelligence/alert-settings/organization        Organization Manager: allow school overrides + organization default rules
 *   PUT /intelligence/alert-settings/schools/:schoolId   the overrides of one school (Organization Manager, or the School Manager when allowed)
 *   Phase 2 (0.97.0): GET /ai/status; POST|GET /conversations; GET|DELETE /conversations/:conversationId; POST /conversations/:conversationId/messages;
 *   GET /conversations/:conversationId/messages/:messageId/result (recomputed with the current permissions, no AI call)
 * Authorization: QSMS Intelligence roles (Organization Manager, School Manager, Teacher) + Module 37's reporting scope from the verified session on every request; every data read
 * goes through Module 38, which checks each requested id against that scope.
 */
export function createIntelligenceRouter(deps: IntelligenceRouterDeps): Router {
  const router = Router();
  const auth = deps.requireAuthentication;
  const periodInputs = [period, startDate, endDate];

  router.get('/catalog', auth, handle(async (req, res) => sendSuccess(res, await deps.getAnalytics().catalog(intelligenceRequesterOf(req), languageOf(req)))));

  router.get(
    '/overview',
    auth,
    validate(...periodInputs, schoolId, groupId, studentId),
    handle(async (req, res) =>
      sendSuccess(
        res,
        await deps.getAnalytics().overview(intelligenceRequesterOf(req), { period: periodOf(req), schoolId: str(req.query.schoolId), groupId: str(req.query.groupId), studentId: str(req.query.studentId) }, languageOf(req)),
      ),
    ),
  );

  router.get(
    '/rankings',
    auth,
    validate(...periodInputs, requiredEntityType, optionalMetric, order, minRecords, schoolId, groupId, page, pageSize),
    handle(async (req, res) =>
      sendSuccess(
        res,
        await deps.getAnalytics().ranking(
          intelligenceRequesterOf(req),
          {
            period: periodOf(req),
            entityType: req.query.entityType as EntityType,
            metric: str(req.query.metric) as Metric | undefined,
            order: (str(req.query.order) as 'asc' | 'desc' | undefined) ?? 'desc',
            minRecords: Number(str(req.query.minRecords) ?? '1'),
            schoolId: str(req.query.schoolId),
            groupId: str(req.query.groupId),
            ...pageOf(req),
          },
          languageOf(req),
        ),
      ),
    ),
  );

  router.get(
    '/comparisons',
    auth,
    validate(...periodInputs, requiredEntityType, ids),
    handle(async (req, res) =>
      sendSuccess(
        res,
        await deps.getAnalytics().comparison(
          intelligenceRequesterOf(req),
          { period: periodOf(req), entityType: req.query.entityType as EntityType, ids: (req.query.ids as string).split(',').map((x) => x.trim().toLowerCase()) },
          languageOf(req),
        ),
      ),
    ),
  );

  router.get(
    '/trends',
    auth,
    validate(requiredMetric, months, optionalEntityType, entityId),
    handle(async (req, res) =>
      sendSuccess(
        res,
        await deps.getAnalytics().trend(
          intelligenceRequesterOf(req),
          { metric: req.query.metric as Metric, months: Number(str(req.query.months) ?? '6'), entityType: str(req.query.entityType) as EntityType | undefined, entityId: str(req.query.entityId) },
          languageOf(req),
        ),
      ),
    ),
  );

  router.get(
    '/insights',
    auth,
    validate(optionalPeriod, startDate, endDate, observationsPerDirection),
    handle(async (req, res) =>
      sendSuccess(
        res,
        await deps.getInsights().insights(intelligenceRequesterOf(req), { period: periodOf(req, 'THIS_MONTH'), observationsPerDirection: Number(str(req.query.observationsPerDirection) ?? '3') }, languageOf(req)),
      ),
    ),
  );

  router.get('/alert-settings', auth, handle(async (req, res) => sendSuccess(res, await deps.getAlertSettings().getSettings(intelligenceRequesterOf(req)))));

  router.put(
    '/alert-settings/organization',
    auth,
    validate(allowSchoolOverride, rules),
    handle(async (req, res) =>
      sendSuccess(res, await deps.getAlertSettings().setOrganizationSettings(intelligenceRequesterOf(req), { allowSchoolOverride: req.body.allowSchoolOverride, rules: req.body.rules })),
    ),
  );

  router.put(
    '/alert-settings/schools/:schoolId',
    auth,
    validate(schoolIdParam, rules),
    handle(async (req, res) => sendSuccess(res, await deps.getAlertSettings().setSchoolSettings(intelligenceRequesterOf(req), req.params.schoolId as string, { rules: req.body.rules }))),
  );

  // ---------------------------------------------------------------- Phase 2 (0.97.0): AI conversations
  const conversations = deps.getConversations;
  if (conversations) {
    router.get('/ai/status', auth, handle(async (req, res) => sendSuccess(res, await conversations().status(intelligenceRequesterOf(req)))));
    router.post('/conversations', auth, validate(conversationTitle), handle(async (req, res) => sendCreated(res, await conversations().create(intelligenceRequesterOf(req), { title: req.body?.title }))));
    router.get(
      '/conversations',
      auth,
      validate(page, pageSize),
      handle(async (req, res) => {
        const p = pageOf(req);
        const { items, total } = await conversations().list(intelligenceRequesterOf(req), p);
        sendPaginated(res, buildPageResult(items, total, p));
      }),
    );
    router.get('/conversations/:conversationId', auth, validate(conversationIdParam), handle(async (req, res) => sendSuccess(res, await conversations().get(intelligenceRequesterOf(req), req.params.conversationId as string))));
    router.delete(
      '/conversations/:conversationId',
      auth,
      validate(conversationIdParam),
      handle(async (req, res) => {
        await conversations().remove(intelligenceRequesterOf(req), req.params.conversationId as string);
        sendNoContent(res);
      }),
    );
    router.post(
      '/conversations/:conversationId/messages',
      auth,
      validate(conversationIdParam, messageText),
      handle(async (req, res) => sendSuccess(res, await conversations().send(intelligenceRequesterOf(req), req.params.conversationId as string, { text: req.body.text }))),
    );
    router.get(
      '/conversations/:conversationId/messages/:messageId/result',
      auth,
      validate(conversationIdParam, messageIdParam),
      handle(async (req, res) => sendSuccess(res, await conversations().result(intelligenceRequesterOf(req), req.params.conversationId as string, req.params.messageId as string, languageOf(req)))),
    );
  }

  return router;
}
