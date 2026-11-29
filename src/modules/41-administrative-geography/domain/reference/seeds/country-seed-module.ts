/**
 * The contract of a COUNTRY SEED MODULE: pure data, no code. A new country is added by writing one file that exports a
 * `CountrySeedModule` and registering it in `seeds/index.ts`; the schema, services, routes and any frontend stay untouched.
 *
 * Rules a seed module must follow (checked by `validateCountrySeed` before anything is written):
 *  - every type code in `rules` and `units` is declared in `divisionTypes`; rules decide which type may sit under which;
 *  - `units` is a TREE written parents-first (children are nested), so a parent always exists before its children;
 *  - nothing is invented: only verified units, codes and identifiers are listed; `identifiers` need a `source`;
 *  - there are no database ids anywhere: rows are matched by natural keys, so a run is idempotent.
 */
export interface SeedTranslation {
  readonly locale: string;
  readonly name: string;
}

export interface SeedDivisionType {
  /** Lowercase letters, digits and underscores (`governorate`, `markaz`, ...). */
  readonly code: string;
  /** Presentation order only; never the source of parent-child relationships. */
  readonly level: number;
  readonly isTerminal: boolean;
  readonly translations: readonly (SeedTranslation & { readonly pluralName?: string })[];
}

export interface SeedUnit {
  /** The canonical stored name (any language); together with the parent and the type it is the natural key. */
  readonly name: string;
  readonly type: string;
  /** An OFFICIAL code, only when verified (never invented). */
  readonly code?: string;
  readonly slug?: string;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly translations?: readonly (SeedTranslation & { readonly slug?: string })[];
  readonly identifiers?: readonly { readonly type: string; readonly value: string; readonly source: string; readonly isPrimary?: boolean }[];
  readonly children?: readonly SeedUnit[];
}

export interface CountrySeedModule {
  /** Registry key (ISO 3166-1 alpha-2). Used only by the registry and the CLI to find the module. */
  readonly iso2: string;
  readonly country: {
    readonly iso3: string;
    readonly phoneCode: string | null;
    readonly defaultLocale: string;
    readonly currencyCode: string | null;
    readonly translations: readonly { readonly locale: string; readonly name: string; readonly nativeName?: string }[];
    /** The name of the matching Module 14 country, to link them (so schools can compare their organization's country). Optional. */
    readonly legacyCountryName?: string;
  };
  readonly scheme: { readonly code: string; readonly name: string; readonly version: string; readonly validFrom?: string; readonly validTo?: string };
  readonly divisionTypes: readonly SeedDivisionType[];
  readonly rules: readonly { readonly parent: string; readonly child: string }[];
  readonly units: readonly SeedUnit[];
}
