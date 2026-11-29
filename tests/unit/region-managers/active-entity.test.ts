import { describe, expect, it } from 'vitest';
import { createSessionHarness } from '../../helpers/session-harness';
import { effectiveActiveEntity, type ActiveEntityResolver, type AvailableEntity, type EntityKind } from '../../../src/modules/10-sessions-jwt/public';
import type { RoleCode } from '../../../src/modules/09-roles-permissions/public';

const entity = (id: string, kind: EntityKind = 'SCHOOL'): AvailableEntity => ({ id, kind, organizationId: 'org-1', administrativeUnitId: kind === 'REGION_ASSIGNMENT' ? 'unit-1' : null });

describe('effectiveActiveEntity (the pure selection rule)', () => {
  it('one valid entity is auto-selected; several require an explicit choice; none invents nothing', () => {
    expect(effectiveActiveEntity(null, 'SCHOOL', [entity('a')])).toMatchObject({ activeEntity: { id: 'a' }, autoSelected: true, selectionRequired: false });
    expect(effectiveActiveEntity(null, 'SCHOOL', [entity('a'), entity('b')])).toMatchObject({ activeEntity: null, autoSelected: false, selectionRequired: true });
    expect(effectiveActiveEntity(null, 'SCHOOL', [])).toMatchObject({ activeEntity: null, autoSelected: false, selectionRequired: false, availableEntities: [] });
  });

  it('a stored entity is kept only while it is still valid; a stale one never survives', () => {
    expect(effectiveActiveEntity('b', 'SCHOOL', [entity('a'), entity('b')])).toMatchObject({ activeEntity: { id: 'b' }, autoSelected: false, selectionRequired: false });
    expect(effectiveActiveEntity('gone', 'SCHOOL', [entity('a'), entity('b')])).toMatchObject({ activeEntity: null, selectionRequired: true });
    expect(effectiveActiveEntity('gone', 'SCHOOL', [entity('a')])).toMatchObject({ activeEntity: { id: 'a' }, autoSelected: true });
    expect(effectiveActiveEntity('gone', 'SCHOOL', [])).toMatchObject({ activeEntity: null, selectionRequired: false });
  });

  it('a role without an entity concept has no entity context at all', () => {
    expect(effectiveActiveEntity('x', null, [entity('a')])).toMatchObject({ entityKind: null, activeEntity: null, availableEntities: [], selectionRequired: false, autoSelected: false });
  });
});

/** A resolver whose data the test controls (stands for the live memberships of Modules 13, 16, 18). */
function resolver() {
  const data = new Map<string, AvailableEntity[]>();
  const kinds: Partial<Record<RoleCode, EntityKind>> = { ORGANIZATION_MANAGER: 'ORGANIZATION', SCHOOL_MANAGER: 'SCHOOL', TEACHER: 'SCHOOL', REGION_MANAGER: 'REGION_ASSIGNMENT' };
  const port: ActiveEntityResolver = { entityKindOf: (role) => kinds[role] ?? null, listAvailable: async (userId, role) => data.get(`${userId}:${role}`) ?? [] };
  return { port, set: (userId: string, role: RoleCode, entities: AvailableEntity[]) => data.set(`${userId}:${role}`, entities) };
}

async function setup() {
  const entities = resolver();
  const h = createSessionHarness({ entities: entities.port });
  const login = async (user: { phone: string; password: string }) => {
    const result = await h.service.login({ phone: user.phone, password: user.password });
    const principal = await h.service.authenticate(result.accessToken);
    return { result, principal };
  };
  return { h, entities, login };
}

describe('entity selection in authentication (login, refresh, switch-role, switch-entity)', () => {
  it('one organization: auto-selected at login and reported to the client; the principal carries it', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'ORGANIZATION_MANAGER' });
    entities.set(user.id, 'ORGANIZATION_MANAGER', [entity('org-1', 'ORGANIZATION')]);
    const { result, principal } = await login(user);
    expect(result.entity).toMatchObject({ entityKind: 'ORGANIZATION', activeEntity: { id: 'org-1' }, autoSelected: true, selectionRequired: false });
    expect(principal.activeEntityId).toBe('org-1');
    expect(result.schoolId).toBeNull(); // the entity is an organization, not a school
  });

  it('several schools: NOTHING is selected (no "first school"), the client must choose; the principal has no entity until it does', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'SCHOOL_MANAGER' });
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-1'), entity('s-2')]);
    const { result, principal } = await login(user);
    expect(result.entity).toMatchObject({ activeEntity: null, autoSelected: false, selectionRequired: true });
    expect(result.entity.availableEntities.map((e) => e.id)).toEqual(['s-1', 's-2']);
    expect(result.schoolId).toBeNull();
    expect(principal.activeEntityId).toBeNull();
  });

  it('switch-entity selects one of the valid entities, persists it for the session and the next request sees it (schoolId follows)', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'SCHOOL_MANAGER' });
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-1'), entity('s-2')]);
    const { result, principal } = await login(user);
    const switched = await h.service.switchEntity(user.id, principal.sessionId, 's-2');
    expect(switched).toMatchObject({ activeRole: 'SCHOOL_MANAGER', schoolId: 's-2', entity: { activeEntity: { id: 's-2' }, autoSelected: false, selectionRequired: false } });
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBe('s-2');
    const refreshed = await h.service.refresh(result.refreshToken);
    expect(refreshed.entity.activeEntity?.id).toBe('s-2'); // refresh restores the selection
  });

  it('switch-entity refuses an id that is not valid for this account and role (unknown, another user\'s, wrong kind), nothing disclosed', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'SCHOOL_MANAGER' });
    const stranger = await h.createUser({ role: 'SCHOOL_MANAGER' });
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-1'), entity('s-2')]);
    entities.set(stranger.id, 'SCHOOL_MANAGER', [entity('s-9')]);
    const { principal } = await login(user);
    for (const bad of ['s-9', 'nope', '', null, undefined, 42, { id: 's-1' }]) {
      await expect(h.service.switchEntity(user.id, principal.sessionId, bad)).rejects.toMatchObject({ code: 'ENTITY_NOT_AVAILABLE' });
    }
  });

  it('a role with no entity concept cannot select one', async () => {
    const { h, login } = await setup();
    const parent = await h.createUser({ role: 'PARENT' });
    const { principal, result } = await login(parent);
    expect(result.entity).toMatchObject({ entityKind: null, activeEntity: null, selectionRequired: false });
    await expect(h.service.switchEntity(parent.id, principal.sessionId, 'anything')).rejects.toMatchObject({ code: 'ENTITY_NOT_AVAILABLE' });
  });

  it('no valid entity: nothing is selected or invented', async () => {
    const { h, login } = await setup();
    const user = await h.createUser({ role: 'ORGANIZATION_MANAGER' });
    const { result, principal } = await login(user);
    expect(result.entity).toMatchObject({ entityKind: 'ORGANIZATION', activeEntity: null, availableEntities: [], autoSelected: false, selectionRequired: false });
    expect(principal.activeEntityId).toBeNull();
    await expect(h.service.switchEntity(user.id, principal.sessionId, 'org-1')).rejects.toMatchObject({ code: 'ENTITY_NOT_AVAILABLE' });
  });

  it('a revoked or inactive membership cannot stay selected: the next request re-validates against the CURRENT entities', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'SCHOOL_MANAGER' });
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-1'), entity('s-2'), entity('s-3')]);
    const { result, principal } = await login(user);
    await h.service.switchEntity(user.id, principal.sessionId, 's-2');
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBe('s-2');
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-1'), entity('s-3')]); // s-2 revoked
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBeNull(); // stale selection dropped, two left: must choose
    await expect(h.service.switchEntity(user.id, principal.sessionId, 's-2')).rejects.toMatchObject({ code: 'ENTITY_NOT_AVAILABLE' });
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-3')]); // only one left: auto-selected, never the revoked one
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBe('s-3');
  });

  it('switching the ROLE clears the entity: a different role never inherits it, and coming back does not restore it', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'TEACHER' });
    await h.roles.assignRole({ userId: user.id, roleCode: 'REGION_MANAGER', assignedBy: user.id });
    entities.set(user.id, 'TEACHER', [entity('s-1'), entity('s-2')]);
    entities.set(user.id, 'REGION_MANAGER', [entity('assign-1', 'REGION_ASSIGNMENT'), entity('assign-2', 'REGION_ASSIGNMENT')]);
    const { result, principal } = await login(user);
    expect(principal.activeRole).toBeNull(); // two roles: the client chooses one
    const teacher = await h.service.switchRole(user.id, principal.sessionId, 'TEACHER');
    expect(teacher.entity).toMatchObject({ entityKind: 'SCHOOL', selectionRequired: true, activeEntity: null });
    await h.service.switchEntity(user.id, principal.sessionId, 's-2');
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBe('s-2');

    const region = await h.service.switchRole(user.id, principal.sessionId, 'REGION_MANAGER');
    expect(region.entity).toMatchObject({ entityKind: 'REGION_ASSIGNMENT', activeEntity: null, selectionRequired: true }); // s-2 did not follow
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBeNull();
    await expect(h.service.switchEntity(user.id, principal.sessionId, 's-2')).rejects.toMatchObject({ code: 'ENTITY_NOT_AVAILABLE' }); // a school is not a region assignment
    await h.service.switchEntity(user.id, principal.sessionId, 'assign-1');

    const back = await h.service.switchRole(user.id, principal.sessionId, 'TEACHER');
    expect(back.entity).toMatchObject({ activeEntity: null, selectionRequired: true });
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBeNull();
  });

  it('switching to the role that is already active keeps the selected entity (no accidental reset)', async () => {
    const { h, entities, login } = await setup();
    const user = await h.createUser({ role: 'SCHOOL_MANAGER' });
    entities.set(user.id, 'SCHOOL_MANAGER', [entity('s-1'), entity('s-2')]);
    const { result, principal } = await login(user);
    await h.service.switchEntity(user.id, principal.sessionId, 's-1');
    await h.service.switchRole(user.id, principal.sessionId, 'SCHOOL_MANAGER');
    expect((await h.service.authenticate(result.accessToken)).activeEntityId).toBe('s-1');
  });
});
