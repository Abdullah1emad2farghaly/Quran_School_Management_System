import { describe, expect, it } from 'vitest';
import { AppError, FixedClock, type TransactionContext, type UnitOfWork } from '../../../src/modules/00-shared-kernel/public';
import { InMemoryOutboxStore, OutboxService } from '../../../src/modules/06-domain-events-outbox/public';
import {
  BcryptPasswordHasher,
  IdentityEventTypes,
  IdentityService,
  InMemoryUserRepository,
  TEMPORARY_PASSWORD_LENGTH,
  generateTemporaryPassword,
} from '../../../src/modules/08-identity-core/public';

const clock = new FixedClock(new Date('2026-12-09T10:00:00Z'));
const tx = {} as TransactionContext;
const NAME = 'أحمد محمد علي';

function setup() {
  const repository = new InMemoryUserRepository();
  const store = new InMemoryOutboxStore();
  const unitOfWork: UnitOfWork = { run: async (work) => work(tx) };
  const service = new IdentityService({ repository, hasher: new BcryptPasswordHasher(4), unitOfWork, outbox: new OutboxService(store, clock), clock });
  const eventTypes = () => store.messages.map((m) => m.eventType);
  return { service, repository, store, eventTypes };
}

const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

describe('0.81.0 account corrections (Module 08)', () => {
  it('resetPassword: replaces the hash, flags the account for a mandatory change and publishes UserPasswordReset (no secret in the payload)', async () => {
    const { service, eventTypes, store } = setup();
    const user = await service.createUser({ phone: '01001234567', password: 'old-pass', fullName: NAME });
    const reset = await service.resetPassword(user.id, '48215937');
    expect(reset.mustChangePassword).toBe(true);
    expect(await service.verifyPassword(user.id, '48215937')).toBe(true);
    expect(await service.verifyPassword(user.id, 'old-pass')).toBe(false);
    expect(eventTypes()).toEqual([IdentityEventTypes.USER_CREATED, IdentityEventTypes.USER_PASSWORD_RESET]);
    expect(store.messages.map((m) => m.payload).join('')).not.toMatch(/48215937|old-pass|\+20/);
    expect(await codeOf(service.resetPassword(user.id, '12'))).toBe('INVALID_PASSWORD');
    // changing it afterwards clears the flag (the existing mechanism)
    expect((await service.changePassword(user.id, 'my-new-1')).mustChangePassword).toBe(false);
  });

  it('changePhone: normalizes, refuses a phone of another account, changes nothing for the same phone, and publishes UserPhoneChanged without the phone', async () => {
    const { service, eventTypes, store } = setup();
    const a = await service.createUser({ phone: '01001234567', password: 'pass-1', fullName: NAME });
    const b = await service.createUser({ phone: '01002222222', password: 'pass-2', fullName: 'محمود خالد سعيد' });
    expect(await codeOf(service.changePhone(a.id, '01002222222'))).toBe('USER_PHONE_ALREADY_EXISTS');
    expect(await codeOf(service.changePhone(a.id, '12'))).toBe('INVALID_PHONE_NUMBER');
    const same = await service.changePhone(a.id, '+201001234567');
    expect(same.phone).toBe('+201001234567');
    expect(eventTypes().filter((t) => t === IdentityEventTypes.USER_PHONE_CHANGED)).toHaveLength(0);
    const changed = await service.changePhone(a.id, '0100 123 9999');
    expect(changed.phone).toBe('+201001239999');
    expect((await service.findByPhone('01001239999'))?.id).toBe(a.id);
    expect(await service.findByPhone('01001234567')).toBeUndefined();
    expect(eventTypes().filter((t) => t === IdentityEventTypes.USER_PHONE_CHANGED)).toHaveLength(1);
    expect(store.messages.map((m) => m.payload).join('')).not.toMatch(/\+20|0100/);
    expect((await service.getById(b.id)).phone).toBe('+201002222222');
  });

  it('correctFullName: replaces an existing name (unlike ensureFullName), validates three parts, and an identical name changes nothing', async () => {
    const { service, eventTypes } = setup();
    const user = await service.createUser({ phone: '01001234567', password: 'pass-1', fullName: NAME });
    expect(await codeOf(service.ensureFullName(user.id, 'محمود خالد سعيد'))).toBe('PERSON_NAME_MISMATCH');
    expect(await codeOf(service.correctFullName(user.id, 'محمود خالد'))).toBe('INVALID_PERSON_NAME');
    await service.correctFullName(user.id, NAME);
    expect(eventTypes().filter((t) => t === IdentityEventTypes.USER_FULL_NAME_CORRECTED)).toHaveLength(0);
    expect((await service.correctFullName(user.id, 'محمود خالد سعيد')).fullName).toBe('محمود خالد سعيد');
    expect(eventTypes().filter((t) => t === IdentityEventTypes.USER_FULL_NAME_CORRECTED)).toHaveLength(1);
  });

  it('unknown accounts are USER_NOT_FOUND', async () => {
    const { service } = setup();
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect(await codeOf(service.resetPassword(unknown, '12345678'))).toBe('USER_NOT_FOUND');
    expect(await codeOf(service.changePhone(unknown, '01001234567'))).toBe('USER_NOT_FOUND');
    expect(await codeOf(service.correctFullName(unknown, NAME))).toBe('USER_NOT_FOUND');
  });

  it('generateTemporaryPassword: digits only, inside the 4-12 policy, not constant', () => {
    const values = new Set(Array.from({ length: 20 }, () => generateTemporaryPassword()));
    for (const v of values) expect(v).toMatch(new RegExp(`^[0-9]{${TEMPORARY_PASSWORD_LENGTH}}$`));
    expect(values.size).toBeGreaterThan(1);
    expect(() => generateTemporaryPassword(3)).toThrow();
    expect(() => generateTemporaryPassword(13)).toThrow();
  });
});
