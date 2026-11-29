import type { AvailableEntity, EntityKind } from '../../application/ports/active-entity-resolver';

/** The entity context of a session, communicated to the client with every login, refresh, role switch and entity switch. */
export interface EntityContext {
  /** Null when the active role has no entity concept (MAIN_ADMIN, PARENT, ...). */
  readonly entityKind: EntityKind | null;
  readonly activeEntity: AvailableEntity | null;
  readonly availableEntities: readonly AvailableEntity[];
  /** True when the entity is selected for the client because it is the ONLY valid one (not because it was stored). */
  readonly autoSelected: boolean;
  /** True when several valid entities exist and none is selected: the client must call `switch-entity`; entity-scoped operations are denied until then. */
  readonly selectionRequired: boolean;
}

export const NO_ENTITY_CONTEXT: EntityContext = Object.freeze({ entityKind: null, activeEntity: null, availableEntities: [], autoSelected: false, selectionRequired: false });

/**
 * The entity a session acts in, derived from what is stored on the session and the account's CURRENT valid entities (same idea as `effectiveActiveRole`):
 *  - the stored entity, while it is still valid (a revoked or inactive one can never stay active);
 *  - otherwise the ONLY valid entity (auto-selected);
 *  - otherwise none: with several valid entities the client must choose (`selectionRequired`), with none nothing is invented.
 * Never selects "the first" of several.
 */
export function effectiveActiveEntity(stored: string | null, entityKind: EntityKind | null, available: readonly AvailableEntity[]): EntityContext {
  if (entityKind === null) return NO_ENTITY_CONTEXT;
  const kept = stored === null ? undefined : available.find((entity) => entity.id === stored);
  if (kept) return { entityKind, activeEntity: kept, availableEntities: available, autoSelected: false, selectionRequired: false };
  if (available.length === 1) return { entityKind, activeEntity: available[0] as AvailableEntity, availableEntities: available, autoSelected: true, selectionRequired: false };
  return { entityKind, activeEntity: null, availableEntities: available, autoSelected: false, selectionRequired: available.length > 1 };
}
