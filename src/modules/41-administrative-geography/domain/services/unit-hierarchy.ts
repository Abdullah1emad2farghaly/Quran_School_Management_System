import { administrativeGeographyError } from '../errors/administrative-geography-errors';

/** The data a unit's hierarchy check needs about a division type (all of it comes from the database, never from the client). */
export interface TypeFacts {
  readonly id: string;
  readonly schemeId: string;
  readonly isTerminal: boolean;
  readonly isActive: boolean;
}

export interface ParentFacts {
  readonly id: string;
  readonly countryId: string;
  readonly schemeId: string;
  readonly type: TypeFacts;
  /** Ids of the parent's ancestors (and the parent itself is checked separately), used to prevent cycles. */
  readonly ancestorIds: readonly string[];
}

export interface NewUnitFacts {
  /** The id the unit has (or will have); used to refuse self-parenting and cycles. */
  readonly id: string;
  readonly countryId: string;
  readonly schemeId: string;
  readonly type: TypeFacts;
  readonly parent: ParentFacts | null;
}

export interface SchemeRuleFacts {
  /** parentTypeId -> allowed child type ids (DATA: administrative_division_type_rules). */
  readonly allowedChildren: ReadonlyMap<string, ReadonlySet<string>>;
  /** Types that are never a child in any rule: the only types a root unit (no parent) may have. */
  readonly rootTypeIds: ReadonlySet<string>;
}

/** Derives the root types of a scheme from its rules: a type that no rule lists as a child. */
export function rootTypeIdsOf(typeIds: readonly string[], rules: readonly { readonly parentTypeId: string; readonly childTypeId: string }[]): Set<string> {
  const children = new Set(rules.map((r) => r.childTypeId));
  return new Set(typeIds.filter((id) => !children.has(id)));
}

export function allowedChildrenOf(rules: readonly { readonly parentTypeId: string; readonly childTypeId: string }[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const rule of rules) {
    const set = map.get(rule.parentTypeId) ?? new Set<string>();
    set.add(rule.childTypeId);
    map.set(rule.parentTypeId, set);
  }
  return map;
}

/**
 * The hierarchy rules for placing a unit (the application's half of the integrity; the database enforces same country / same scheme with
 * composite foreign keys). Throws ADMINISTRATIVE_HIERARCHY_INVALID for: a type outside the unit's scheme, an inactive type, a parent in
 * another country or scheme, a unit that is its own parent or an ancestor of its parent (cycle), a terminal parent type, a child type
 * that the rules do not allow under the parent's type, or a root unit whose type is not a root type. Pure: no database, no country knowledge.
 */
export function assertUnitPlacement(unit: NewUnitFacts, rules: SchemeRuleFacts): void {
  const invalid = () => administrativeGeographyError('ADMINISTRATIVE_HIERARCHY_INVALID');
  if (unit.type.schemeId !== unit.schemeId || !unit.type.isActive) throw invalid();
  const { parent } = unit;
  if (!parent) {
    if (!rules.rootTypeIds.has(unit.type.id)) throw invalid();
    return;
  }
  if (parent.countryId !== unit.countryId || parent.schemeId !== unit.schemeId) throw invalid();
  if (parent.id === unit.id || parent.ancestorIds.includes(unit.id)) throw invalid();
  if (parent.type.isTerminal) throw invalid();
  if (!rules.allowedChildren.get(parent.type.id)?.has(unit.type.id)) throw invalid();
}

/** True when the unit may be referenced by business records today: ACTIVE and inside its validity window (YYYY-MM-DD strings compare as dates). */
export function isUnitUsable(unit: { readonly status: string; readonly validFrom: string | null; readonly validTo: string | null }, today: string): boolean {
  if (unit.status !== 'ACTIVE') return false;
  if (unit.validFrom !== null && unit.validFrom > today) return false;
  if (unit.validTo !== null && unit.validTo < today) return false;
  return true;
}
