/** Stored shapes (what the repository returns; dates are YYYY-MM-DD strings). */
export interface CountryTranslationRecord {
  readonly locale: string;
  readonly name: string;
  readonly nativeName: string | null;
}
export interface CountryRecord {
  readonly id: string;
  readonly iso2: string;
  readonly iso3: string;
  readonly phoneCode: string | null;
  readonly defaultLocale: string;
  readonly currencyCode: string | null;
  /** The Module 14 country this one corresponds to (a school's organization country is a Module 14 id). */
  readonly legacyCountryId: string | null;
  readonly isActive: boolean;
  readonly translations: readonly CountryTranslationRecord[];
}
export interface SchemeRecord {
  readonly id: string;
  readonly countryId: string;
  readonly code: string;
  readonly name: string;
  readonly version: string;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly validFrom: string | null;
  readonly validTo: string | null;
}
export interface DivisionTypeTranslationRecord {
  readonly locale: string;
  readonly name: string;
  readonly pluralName: string | null;
}
export interface DivisionTypeRecord {
  readonly id: string;
  readonly schemeId: string;
  readonly code: string;
  readonly level: number;
  readonly isTerminal: boolean;
  readonly isActive: boolean;
  readonly translations: readonly DivisionTypeTranslationRecord[];
}
export interface RuleRecord {
  readonly id: string;
  readonly schemeId: string;
  readonly parentTypeId: string;
  readonly childTypeId: string;
}
export interface UnitTranslationRecord {
  readonly locale: string;
  readonly name: string;
  readonly slug: string | null;
}
export interface UnitRecord {
  readonly id: string;
  readonly countryId: string;
  readonly schemeId: string;
  readonly divisionTypeId: string;
  readonly parentId: string | null;
  readonly code: string | null;
  readonly name: string;
  readonly slug: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly status: 'ACTIVE' | 'INACTIVE';
  readonly translations: readonly UnitTranslationRecord[];
}

/** Response shapes (localized; nothing internal such as the country default key or timestamps leaves). */
export interface CountryDto {
  readonly id: string;
  readonly iso2: string;
  readonly iso3: string;
  readonly name: string;
  readonly nativeName: string | null;
  readonly phoneCode: string | null;
  readonly defaultLocale: string;
  readonly currencyCode: string | null;
}
export interface DivisionTypeSummaryDto {
  readonly id: string;
  readonly code: string;
  /** The REAL translated type name ("محافظة", "Governorate", ...), never a generic "Level N" label. */
  readonly name: string;
  readonly pluralName: string | null;
}
export interface DivisionTypeDto extends DivisionTypeSummaryDto {
  readonly level: number;
  readonly isTerminal: boolean;
  /** Every stored translation (the frontend may show any locale). */
  readonly translations: Readonly<Record<string, { readonly name: string; readonly pluralName: string | null }>>;
}
export interface AdministrativeStructureDto {
  readonly country: { readonly id: string; readonly iso2: string; readonly name: string };
  readonly scheme: { readonly id: string; readonly code: string; readonly name: string; readonly version: string };
  readonly divisionTypes: readonly DivisionTypeDto[];
  readonly rules: readonly { readonly parentTypeId: string; readonly childTypeId: string }[];
  /** Types a root unit can have (no rule lists them as a child). */
  readonly rootDivisionTypeIds: readonly string[];
}
/** A type allowed under a parent, and whether any usable unit of that type actually exists there. */
export interface ChildTypeDto extends DivisionTypeSummaryDto {
  readonly hasUnits: boolean;
}
/**
 * What a client does after the user picks this unit: SELECT_UNIT (usable child units exist: keep selecting from the database) or
 * ENTER_LOCALITY (this is the last formal level: show ONE free-text field for the local name; nothing after it comes from the database).
 */
export type NextStep = 'SELECT_UNIT' | 'ENTER_LOCALITY';
export interface UnitSummaryDto {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
  readonly divisionType: DivisionTypeSummaryDto;
  readonly hasChildren: boolean;
  readonly nextStep: NextStep;
  readonly isTerminal: boolean;
  readonly latitude: number | null;
  readonly longitude: number | null;
}
export interface CountryListDto {
  readonly items: readonly CountryDto[];
}
export interface UnitListDto {
  readonly items: readonly UnitSummaryDto[];
  /** Types allowed at this level and whether each really has units (distinguishes "allowed" from "available"). */
  readonly childTypes: readonly ChildTypeDto[];
}
export interface ChildrenListDto extends UnitListDto {
  readonly parent: { readonly id: string; readonly name: string; readonly divisionType: DivisionTypeSummaryDto };
}
export interface UnitDetailsDto extends UnitSummaryDto {
  readonly slug: string | null;
  readonly country: { readonly id: string; readonly iso2: string; readonly name: string };
  readonly scheme: { readonly id: string; readonly code: string; readonly name: string; readonly version: string };
  readonly parent: { readonly id: string; readonly name: string; readonly divisionType: DivisionTypeSummaryDto } | null;
  /** From the root down to the parent (the geographic context). */
  readonly path: readonly { readonly id: string; readonly name: string; readonly divisionType: DivisionTypeSummaryDto }[];
  readonly allowedChildTypes: readonly ChildTypeDto[];
  readonly status: 'ACTIVE' | 'INACTIVE';
  /** Official identifiers are NOT part of the public contract (none are seeded; they would need an authorized, authenticated read). */
}
/** What other modules (Schools) show for a referenced unit. */
export interface UnitReferenceDto {
  readonly id: string;
  readonly name: string;
  readonly divisionType: DivisionTypeSummaryDto;
  readonly country: { readonly id: string; readonly iso2: string; readonly name: string };
  /** From the root down to the unit itself, so a UI can show "Governorate / Markaz / Village". */
  readonly path: readonly { readonly id: string; readonly name: string; readonly divisionType: DivisionTypeSummaryDto }[];
}
