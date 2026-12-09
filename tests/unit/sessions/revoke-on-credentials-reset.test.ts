import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import { createRevokeSessionsOnCredentialsResetHandler, SESSION_REVOKE_REASONS } from '../../../src/modules/10-sessions-jwt/public';
import { createSessionHarness } from '../../helpers/session-harness';

const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

describe('0.81.0: sessions end when a manager resets the password or corrects the phone', () => {
  it('UserPasswordReset revokes every session with PASSWORD_RESET; UserPhoneChanged with PHONE_CHANGED; idempotent', async () => {
    const h = createSessionHarness();
    const handler = createRevokeSessionsOnCredentialsResetHandler(h.service);
    expect(handler.eventTypes).toEqual(['UserPasswordReset', 'UserPhoneChanged']);

    const a = await h.createUser();
    const s1 = await h.service.login({ phone: a.phone, password: a.password });
    const s2 = await h.service.login({ phone: a.phone, password: a.password });
    const reset = { eventType: 'UserPasswordReset', payload: { userId: a.id } } as never;
    await handler.handle(reset);
    await handler.handle(reset);
    expect(await codeOf(h.service.authenticate(s1.accessToken))).toBe('SESSION_REVOKED');
    expect(await codeOf(h.service.authenticate(s2.accessToken))).toBe('SESSION_REVOKED');
    expect([...h.repository.sessions.values()].filter((s) => s.userId === a.id).map((s) => s.revokedReason)).toEqual(['PASSWORD_RESET', 'PASSWORD_RESET']);

    const b = await h.createUser();
    const s3 = await h.service.login({ phone: b.phone, password: b.password });
    await handler.handle({ eventType: 'UserPhoneChanged', payload: { userId: b.id } } as never);
    expect(await codeOf(h.service.authenticate(s3.accessToken))).toBe('SESSION_REVOKED');
    expect([...h.repository.sessions.values()].filter((s) => s.userId === b.id).map((s) => s.revokedReason)).toEqual(['PHONE_CHANGED']);
  });

  it('ignores malformed or unrelated events', async () => {
    const h = createSessionHarness();
    const handler = createRevokeSessionsOnCredentialsResetHandler(h.service);
    const a = await h.createUser();
    const s = await h.service.login({ phone: a.phone, password: a.password });
    await handler.handle({ eventType: 'UserPasswordReset', payload: {} } as never);
    await handler.handle({ eventType: 'UserPasswordReset', payload: null } as never);
    await handler.handle({ eventType: 'UserDeactivated', payload: { userId: a.id } } as never);
    expect(await codeOf(h.service.authenticate(s.accessToken))).toBe('NO_ERROR');
  });

  it('PHONE_CHANGED is a known revoke reason', () => {
    expect(SESSION_REVOKE_REASONS).toContain('PHONE_CHANGED');
  });
});
