import { closeDatabase, initializeDatabaseConfiguration } from '../config/database';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { registerAuditEventHandlers } from '../config/audit';
import { registerAttendanceEventHandlers, startTeacherAbsenceScheduler, stopTeacherAbsenceScheduler } from '../config/attendance';
import { registerClassSessionEventHandlers, startClassSessionScheduler, stopClassSessionScheduler } from '../config/class-sessions';
import { registerExamEventHandlers, startExamScheduler, stopExamScheduler } from '../config/exams';
import { registerNotificationEventHandlers, startPushDeliveryScheduler, stopPushDeliveryScheduler } from '../config/notifications';
import { registerNotificationRuleHandlers, startReminderScheduler, stopReminderScheduler } from '../config/notification-rules';
import { startOutbox, stopOutbox } from '../config/outbox';
import { registerRevisionEventHandlers } from '../config/revision';
import { startRealtime, stopRealtime } from '../config/realtime';
import { registerSessionEventHandlers, startSessionExpiryScheduler, stopSessionExpiryScheduler } from '../config/sessions';
import { createApp } from './bootstrap/create-app';

initializeDatabaseConfiguration();
const app = createApp();
const server = app.listen(env.port, () => {
  logger.info('server listening', { port: env.port, environment: env.nodeEnv });
  if (env.apiDocs.enabled) logger.info('api documentation enabled', { swaggerUi: '/api-docs', openApi: '/api-docs.json' });
});
void startRealtime(server); // Socket.IO shares this HTTP server; a startup failure is logged and never stops the API
registerSessionEventHandlers();
registerClassSessionEventHandlers();
registerAttendanceEventHandlers();
registerRevisionEventHandlers();
registerExamEventHandlers();
registerNotificationEventHandlers();
registerNotificationRuleHandlers();
registerAuditEventHandlers();
startOutbox();
startClassSessionScheduler();
startTeacherAbsenceScheduler();
startExamScheduler();
startPushDeliveryScheduler();
startReminderScheduler();
startSessionExpiryScheduler();

async function shutdown(signal: string): Promise<void> {
  logger.info('shutting down', { signal });
  stopSessionExpiryScheduler();
  stopPushDeliveryScheduler();
  stopReminderScheduler();
  stopExamScheduler();
  await stopTeacherAbsenceScheduler();
  await stopClassSessionScheduler();
  await stopOutbox();
  await stopRealtime(); // closes the live connections (and the HTTP server with them)
  server.close(async () => {
    await closeDatabase();
    process.exit(0);
  });
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
