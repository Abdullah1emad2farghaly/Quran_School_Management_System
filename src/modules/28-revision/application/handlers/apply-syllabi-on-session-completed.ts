import type { EventHandler } from '../../../06-domain-events-outbox/public';
import { SessionEventTypes, type SessionEventPayload } from '../../../24-sessions/public';
import type { RevisionService } from '../services/revision-service';

/**
 * 0.93.0 (owner decisions of 2026-12-20): when a session is COMPLETED (Module 24's ClassSessionCompleted event), the revision syllabi of its group give the assignment of the
 * next session (`RevisionService.applySyllabiAfterSession`). Delivery is at least once and the service is idempotent (one ACTIVE assignment per session and subject).
 */
export function createApplyRevisionSyllabiOnSessionCompletedHandler(getService: () => Pick<RevisionService, 'applySyllabiAfterSession'>): EventHandler {
  return {
    name: 'revision.syllabus-on-session-completed',
    eventTypes: [SessionEventTypes.COMPLETED],
    async handle(event) {
      const p = event.payload as Partial<SessionEventPayload> | null;
      if (!p?.sessionId) return;
      await getService().applySyllabiAfterSession(p.sessionId);
    },
  };
}
