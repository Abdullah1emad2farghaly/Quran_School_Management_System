import type { DomainEvent } from '../../../00-shared-kernel/public';
import type { EventHandler } from '../../../06-domain-events-outbox/public';
import { SessionEventTypes, type SessionEventPayload } from '../../../24-sessions/public';
import { dedupKeys } from '../../domain/value-objects/dedup-keys';
import { formatCairoDateTime } from '../../domain/value-objects/message-format';
import { TEMPLATE_KEYS } from '../services/rule-templates';
import { idOf, notifyTeacher, payloadOf, type RuleDeps } from '../services/rule-support';

/**
 * 0.82.0 (owner decision of 2026-12-09): the substitute Teacher of ONE session is told when a School Manager assigns them (ClassSessionSubstituteAssigned) and when the substitution
 * is removed (ClassSessionSubstituteRemoved). The group's own Teacher and the parents are not told. One notification per event (dedup by event id).
 */
export function createSessionSubstituteHandlers(deps: RuleDeps): EventHandler[] {
  return [
    {
      name: 'notification-rules.session-substitute',
      eventTypes: [SessionEventTypes.SUBSTITUTE_ASSIGNED, SessionEventTypes.SUBSTITUTE_REMOVED],
      async handle(event: DomainEvent): Promise<void> {
        const p = payloadOf<SessionEventPayload>(event);
        const substituteTeacherId = idOf(p.substituteTeacherId);
        const groupId = idOf(p.groupId);
        if (!substituteTeacherId || !groupId) return;
        const group = await deps.groups.find(groupId);
        if (!group) return;
        const assigned = event.eventType === SessionEventTypes.SUBSTITUTE_ASSIGNED;
        await notifyTeacher(
          deps,
          substituteTeacherId,
          assigned ? TEMPLATE_KEYS.sessionSubstituteAssigned : TEMPLATE_KEYS.sessionSubstituteRemoved,
          { group: group.name, start: formatCairoDateTime(p.scheduledStart) },
          { sessionId: idOf(p.sessionId) ?? '', groupId },
          dedupKeys.sessionSubstitute(event.eventId),
        );
      },
    },
  ];
}
