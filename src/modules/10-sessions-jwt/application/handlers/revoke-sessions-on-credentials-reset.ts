import type { DomainEvent } from '../../../00-shared-kernel/public';
import type { EventHandler } from '../../../06-domain-events-outbox/public';
import { IdentityEventTypes } from '../../../08-identity-core/public';
import type { SessionService } from '../services/session-service';
import type { SessionRevokeReason } from '../../domain/value-objects/session-revoke-reason';

const REASON_BY_EVENT: Readonly<Record<string, SessionRevokeReason>> = {
  [IdentityEventTypes.USER_PASSWORD_RESET]: 'PASSWORD_RESET',
  [IdentityEventTypes.USER_PHONE_CHANGED]: 'PHONE_CHANGED',
};

/**
 * 0.81.0: when a manager resets an account's password or corrects its login phone (Modules 17/18 through Module 08), EVERY session of the account is revoked, so the person
 * signs in again with the new phone / temporary password. Until the event is delivered the account is already restricted: after a reset `mustChangePassword` is read on every
 * request (only the password change and logout work). Delivery is at-least-once, so this is idempotent (revoking when nothing is active does nothing).
 */
export function createRevokeSessionsOnCredentialsResetHandler(service: Pick<SessionService, 'revokeAllForUser'>): EventHandler {
  return {
    name: 'sessions.revoke-on-credentials-reset',
    eventTypes: [IdentityEventTypes.USER_PASSWORD_RESET, IdentityEventTypes.USER_PHONE_CHANGED],
    async handle(event: DomainEvent): Promise<void> {
      const userId = (event.payload as { userId?: unknown } | null)?.userId;
      const reason = REASON_BY_EVENT[event.eventType];
      if (typeof userId !== 'string' || userId === '' || reason === undefined) return;
      await service.revokeAllForUser(userId, reason);
    },
  };
}
