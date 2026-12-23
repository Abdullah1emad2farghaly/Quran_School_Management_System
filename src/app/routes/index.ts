import { Router } from 'express';
import { requirePermission } from '../../config/authorization';
import { requireAuthentication, requireAuthenticationAllowingPasswordChange, getSessionService } from '../../config/sessions';
import { getOrganizationUserService } from '../../config/organization-users';
import { getOrganizationStatisticsService } from '../../config/organization-statistics';
import { getOrganizationRegistrationService, getRegionManagerService, getSchoolService, PUBLIC_SUBMISSION_RATE_LIMIT } from '../../config/schools';
import { getAdministrativeGeographyService } from '../../config/administrative-geography';
import { getSchoolDashboardService } from '../../config/school-dashboard';
import { getGroupSessionStateLookup } from '../../config/group-session-state';
import { getGroupCurrentSurahLookup } from '../../config/group-current-surah';
import { getStudentGroupLookup } from '../../config/student-group-lookup';
import { getParentChildrenCounter } from '../../config/parent-children-counter';
import { getGeographyService } from '../../config/geography';
import { getOrganizationLookupForLegacyGeography } from '../../config/unified-address';
import { getParentService } from '../../config/parents';
import { getTeacherService } from '../../config/teachers';
import { getStudentService } from '../../config/students';
import { getExcelImportService } from '../../config/excel-import';
import { getGroupService } from '../../config/groups';
import { getAuditQueryService } from '../../config/audit';
import { getAttendanceService } from '../../config/attendance';
import { getEvaluationService } from '../../config/evaluations';
import { getExamService } from '../../config/exams';
import { getNotificationService, getPushSubscriptionService } from '../../config/notifications';
import { getPaymentService } from '../../config/payments';
import { getReportSelectorService, getReportService } from '../../config/report-modules';
import { getIntelligenceAlertSettingsService, getIntelligenceAnalyticsService, getIntelligenceConversationService, getIntelligenceInsightService } from '../../config/intelligence';
import { getCollectorService, getSubscriptionGroupService, getSubscriptionService } from '../../config/subscriptions';
import { getMemorizationService } from '../../config/memorization';
import { getRevisionService } from '../../config/revision';
import { getSessionRecitationService } from '../../config/session-recitation';
import { getClassSessionService } from '../../config/class-sessions';
import { getGroupScheduleService } from '../../config/schedules';
import { getQuranStructureService } from '../../config/quran';
import { getPasswordRecoveryService } from '../../config/password-recovery';
import { createAuthRouter } from '../../modules/10-sessions-jwt/public';
import { createRecoveryRouter } from '../../modules/11-otp-password-recovery/public';
import { createGeographyRouter } from '../../modules/14-geography/public';
import { createAdministrativeUnitRouter, createCountryRouter } from '../../modules/41-administrative-geography/public';
import { createOrganizationRouter, createPublicSubmissionRateLimiter, createSchoolRouter } from '../../modules/16-schools/public';
import { createParentRouter } from '../../modules/17-parents/public';
import { createTeacherRouter } from '../../modules/18-teachers/public';
import { createStudentRouter } from '../../modules/19-students/public';
import { createExcelImportRouter } from '../../modules/36-excel-import/public';
import { createGroupRouter } from '../../modules/20-groups/public';
import { createScheduleRouter } from '../../modules/23-group-schedules/public';
import { createSessionRouter } from '../../modules/24-sessions/public';
import { createAuditRouter } from '../../modules/35-history-audit/public';
import { createAttendanceRouter } from '../../modules/26-attendance/public';
import { createEvaluationRouter } from '../../modules/29-evaluations/public';
import { createExamRouter } from '../../modules/30-exams/public';
import { createNotificationRouter } from '../../modules/31-notifications-core/public';
import { createSubscriptionRouter } from '../../modules/33-subscriptions/public';
import { createPaymentRouter } from '../../modules/34-payments-collection/public';
import { createReportRouter, createReportSelectorRouter } from '../../modules/38-report-modules/public';
import { createIntelligenceRouter } from '../../modules/43-intelligence/public';
import { createMemorizationRouter } from '../../modules/27-memorization/public';
import { createRevisionRouter } from '../../modules/28-revision/public';
import { createRecitationRouter } from '../../modules/42-session-recitation/public';
import { createQuranRouter } from '../../modules/21-quran-structure/public';
import { healthRouter } from './health.routes';

export const API_BASE_PATH = '/api/v1';

/** Module routers are mounted here as their phases are implemented. */
export function buildApiRouter(): Router {
  const router = Router();
  router.use('/health', healthRouter);
  router.use('/geography', createGeographyRouter({ getGeography: getGeographyService, getOrganizations: getOrganizationLookupForLegacyGeography }));
  router.use('/countries', createCountryRouter({ getService: getAdministrativeGeographyService }));
  router.use('/administrative-units', createAdministrativeUnitRouter({ getService: getAdministrativeGeographyService }));
  router.use('/auth/password-recovery', createRecoveryRouter({ getService: getPasswordRecoveryService }));
  router.use(
    '/organizations',
    createOrganizationRouter({
      getService: getOrganizationRegistrationService,
      getRegionManagers: getRegionManagerService,
      getOrganizationUsers: getOrganizationUserService,
      getStatistics: getOrganizationStatisticsService,
      requireAuthentication,
      requirePermission,
      publicSubmissionLimit: createPublicSubmissionRateLimiter(PUBLIC_SUBMISSION_RATE_LIMIT),
    }),
  );
  router.use(
    '/schools',
    createSchoolRouter({
      getService: getSchoolService,
      getUnitDescriber: getAdministrativeGeographyService,
      getDashboard: getSchoolDashboardService,
      requireAuthentication,
      requirePermission,
      publicSubmissionLimit: createPublicSubmissionRateLimiter(PUBLIC_SUBMISSION_RATE_LIMIT),
    }),
  );
  router.use('/parents', createParentRouter({ getService: getParentService, requireAuthentication, requirePermission, getChildrenCounter: getParentChildrenCounter }));
  router.use('/teachers', createTeacherRouter({ getService: getTeacherService, requireAuthentication, requirePermission }));
  router.use('/students', createStudentRouter({ getService: getStudentService, requireAuthentication, requirePermission, getGroupLookup: getStudentGroupLookup }));
  router.use('/groups', createGroupRouter({ getService: getGroupService, requireAuthentication, requirePermission, getSessionState: getGroupSessionStateLookup, getCurrentSurah: getGroupCurrentSurahLookup }));
  router.use('/group-schedules', createScheduleRouter({ getService: getGroupScheduleService, requireAuthentication, requirePermission }));
  router.use('/sessions', createSessionRouter({ getService: getClassSessionService, requireAuthentication, requirePermission }));
  router.use('/audit-logs', createAuditRouter({ getService: getAuditQueryService, requireAuthentication, requirePermission }));
  router.use('/attendance', createAttendanceRouter({ getService: getAttendanceService, requireAuthentication, requirePermission }));
  router.use('/memorization', createMemorizationRouter({ getService: getMemorizationService, getQuran: getQuranStructureService, requireAuthentication, requirePermission }));
  router.use('/revision', createRevisionRouter({ getService: getRevisionService, getQuran: getQuranStructureService, requireAuthentication, requirePermission }));
  // 0.85.0: one endpoint for the memorization AND the revision of a session (Module 42 over Modules 27 and 28).
  router.use('/recitation', createRecitationRouter({ getService: getSessionRecitationService, requireAuthentication, requirePermission }));
  router.use('/evaluations', createEvaluationRouter({ getService: getEvaluationService, requireAuthentication, requirePermission }));
  router.use('/exams', createExamRouter({ getService: getExamService, requireAuthentication, requirePermission }));
  router.use('/subscriptions', createSubscriptionRouter({ getSubscriptions: getSubscriptionService, getCollectors: getCollectorService, getGroups: getSubscriptionGroupService, requireAuthentication, requirePermission }));
  router.use('/payments', createPaymentRouter({ getPayments: getPaymentService, requireAuthentication, requirePermission }));
  // The report SELECTORS are mounted BEFORE the reports so `/reports/schools/...` reaches them (the report router has no `/schools` route).
  router.use('/reports/schools', createReportSelectorRouter({ getSelectors: getReportSelectorService, requireAuthentication }));
  router.use('/reports', createReportRouter({ getReports: getReportService, requireAuthentication }));
  // 0.96.0: Module 43, QSMS Intelligence (Phase 1: deterministic analytics, insights and alert settings).
  router.use(
    '/intelligence',
    createIntelligenceRouter({
      getAnalytics: getIntelligenceAnalyticsService,
      getInsights: getIntelligenceInsightService,
      getAlertSettings: getIntelligenceAlertSettingsService,
      getConversations: getIntelligenceConversationService, // 0.97.0: Phase 2
      requireAuthentication,
    }),
  );
  router.use('/notifications', createNotificationRouter({ getNotifications: getNotificationService, getPush: getPushSubscriptionService, requireAuthentication }));
  router.use('/excel-imports', createExcelImportRouter({ getService: getExcelImportService, getSchools: getSchoolService, requireAuthentication, requirePermission }));
  router.use('/quran', createQuranRouter({ getService: getQuranStructureService, requireAuthentication, requirePermission }));
  router.use('/auth', createAuthRouter({ getService: getSessionService, requireAuthentication, requireAuthenticationAllowingPasswordChange }));
  return router;
}
