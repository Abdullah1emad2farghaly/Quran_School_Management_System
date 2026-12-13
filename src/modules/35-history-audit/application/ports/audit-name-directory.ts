/**
 * Human-readable names for the audit list (0.74.0), answered by the composition root through the OWNING modules' public services (Module 35 depends on no business module).
 * Asked ONCE per page with the de-duplicated ids of the records the caller may already see, so a name can never come from outside the caller's scope.
 * A missing entry means "no name" (deleted, never had one, or a type without a name): the response then carries null, never the id.
 */
export interface AuditNameRequest {
  readonly organizationIds: readonly string[];
  readonly schoolIds: readonly string[];
  /** The records' target entities, by their stable `entityType`. */
  readonly entities: ReadonlyArray<{ readonly type: string; readonly id: string }>;
}

export interface AuditNames {
  readonly organizations: ReadonlyMap<string, string>;
  readonly schools: ReadonlyMap<string, string>;
  /** Keyed by `${type}:${id}`. */
  readonly entities: ReadonlyMap<string, string>;
}

export interface AuditNameDirectory {
  namesOf(request: AuditNameRequest): Promise<AuditNames>;
}

/** The entity types that have a name of their own (every other type, such as an assignment or a record, has `entityName: null`). */
export const NAMED_AUDIT_ENTITY_TYPES = ['Organization', 'School', 'Student', 'Parent', 'Teacher', 'Group', 'User'] as const;
/**
 * 0.84.0: the types an id inside `before` / `after` may point to (asked in the same `entities` list): the named types above plus `Country` (an organization's country).
 * They are only ever asked for ids carried by records the caller may already see.
 */
export const AUDIT_REFERENCE_TYPES = [...NAMED_AUDIT_ENTITY_TYPES, 'Country'] as const;
