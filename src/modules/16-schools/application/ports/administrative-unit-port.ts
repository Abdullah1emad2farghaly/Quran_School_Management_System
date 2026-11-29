import type { TransactionContext } from '../../../00-shared-kernel/public';

/**
 * What Schools needs from Module 41 (Administrative Geography), expressed as a port so this module depends on no higher-numbered module;
 * the composition root wires Module 41's public service in. Resolution of the unit's country, scheme and type happens THERE, never here.
 */
export interface AdministrativeUnitPort {
  /**
   * The unit chosen for an organization or a school, with the country it belongs to (`administrative_countries.id`).
   * Throws ADMINISTRATIVE_UNIT_NOT_FOUND / _INACTIVE / _COUNTRY_MISMATCH / _SCHEME_NOT_ACTIVE unless the unit may be referenced.
   * When `requiredCountryId` is given (a school is in its organization's country) a unit of another country is ADMINISTRATIVE_UNIT_COUNTRY_MISMATCH.
   */
  resolveUsableUnit(unitId: string, tx?: TransactionContext, requiredCountryId?: string): Promise<{ readonly id: string; readonly name: string; readonly countryId: string }>;
}

export interface AdministrativeUnitReference {
  readonly id: string;
  readonly name: string;
  readonly divisionType: { readonly id: string; readonly code: string; readonly name: string; readonly pluralName: string | null };
  readonly country: { readonly id: string; readonly iso2: string; readonly name: string };
  readonly path: readonly { readonly id: string; readonly name: string; readonly divisionType: { readonly id: string; readonly code: string; readonly name: string; readonly pluralName: string | null } }[];
}

/** Read-only description of referenced units for responses (one set-based call for any number of ids; unknown ids are absent). */
export interface AdministrativeUnitDescriber {
  describeUnits(unitIds: readonly string[], locale: string): Promise<Map<string, AdministrativeUnitReference>>;
}

/**
 * What the Region Manager assignment needs from Module 41 (the SINGLE source of truth for the hierarchy; nothing here knows a country or a level name).
 */
export interface AdministrativeHierarchyPort {
  /**
   * The unit may be a management area: usable (active, in the default scheme, in `requiredCountryId`) AND of a non-terminal division type.
   * Throws the Module 41 errors ADMINISTRATIVE_UNIT_NOT_FOUND / _INACTIVE / _COUNTRY_MISMATCH / _SCHEME_NOT_ACTIVE / _NOT_ASSIGNABLE.
   */
  resolveAssignableUnit(unitId: string, tx?: TransactionContext, requiredCountryId?: string): Promise<{ readonly id: string; readonly name: string; readonly countryId: string }>;
  /** The unit id followed by all its ancestor ids; used to decide whether one unit lies inside another. */
  selfAndAncestorIds(unitId: string, tx?: TransactionContext): Promise<string[]>;
}
