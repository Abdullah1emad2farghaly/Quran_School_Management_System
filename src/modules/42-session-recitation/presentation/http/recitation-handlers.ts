import { serializeMemorizationAssignment, serializeMemorizationBatch, serializeMemorizationSession } from '../../../27-memorization/public';
import { serializeRevisionAssignment, serializeRevisionBatch, serializeRevisionSession } from '../../../28-revision/public';
import type { SessionRecitationService } from '../../application/services/session-recitation-service';

export type RecitationHandlerService = Pick<SessionRecitationService, 'getSession' | 'recordSession' | 'defineAssignments' | 'findGroupIdOfSession'>;

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});

/** Framework-free handlers. Each part keeps EXACTLY the response shape of its former separate endpoint (Modules 27 and 28 serializers). */
export function createRecitationHandlers(getService: () => RecitationHandlerService) {
  return {
    getSession: async (sessionId: string, userId: string) => {
      const view = await getService().getSession(sessionId, userId);
      return { sessionId: view.sessionId, memorization: serializeMemorizationSession(view.memorization), revision: serializeRevisionSession(view.revision) };
    },
    recordSession: async (sessionId: string, userId: string, body: unknown) => {
      const saved = await getService().recordSession(sessionId, userId, { gps: obj(body).gps, memorization: obj(body).memorization, revision: obj(body).revision });
      return {
        sessionId: saved.sessionId,
        memorization: saved.memorization ? serializeMemorizationBatch(saved.memorization) : null,
        revision: saved.revision ? serializeRevisionBatch(saved.revision) : null,
      };
    },
    defineAssignments: async (sessionId: string, userId: string, body: unknown) => {
      const defined = await getService().defineAssignments(sessionId, userId, { memorization: obj(body).memorization, revision: obj(body).revision });
      return { sessionId: defined.sessionId, memorization: defined.memorization.map(serializeMemorizationAssignment), revision: defined.revision.map(serializeRevisionAssignment) };
    },
    groupIdOfSession: (sessionId: string) => getService().findGroupIdOfSession(sessionId),
  };
}
