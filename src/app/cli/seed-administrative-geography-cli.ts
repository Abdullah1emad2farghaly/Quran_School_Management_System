import { AppError } from '../../modules/00-shared-kernel/public';
import { COUNTRY_SEED_MODULES, findCountrySeedModule, type CountrySeedModule, type SeedSummary } from '../../modules/41-administrative-geography/public';
import { EXIT_FAILED, EXIT_OK } from './bootstrap-main-admin-cli';

export interface SeedAdministrativeGeographyCliDeps {
  readonly args: readonly string[];
  readonly seeder: { run(seed: CountrySeedModule): Promise<SeedSummary> };
  readonly modules?: readonly CountrySeedModule[];
  readonly describeCode?: (code: string) => string | undefined;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * `npm run seed:administrative-geography -- [--country EG]` (no flag = every registered country seed module).
 * Idempotent, non-destructive, no prompts. Exit codes: 0 ok, 1 failed (the failing country's transaction is rolled back).
 */
export async function runSeedAdministrativeGeographyCli(deps: SeedAdministrativeGeographyCliDeps): Promise<number> {
  const modules = deps.modules ?? COUNTRY_SEED_MODULES;
  const flag = deps.args.indexOf('--country');
  let selected: readonly CountrySeedModule[] = modules;
  if (flag >= 0) {
    const iso2 = deps.args[flag + 1] ?? '';
    const found = findCountrySeedModule(iso2, modules);
    if (!found) {
      deps.err(`No country seed module is registered for "${iso2}". Registered: ${modules.map((m) => m.iso2).join(', ') || 'none'}.`);
      return EXIT_FAILED;
    }
    selected = [found];
  } else if (deps.args.length > 0) {
    deps.err('Usage: seed:administrative-geography [--country ISO2]');
    return EXIT_FAILED;
  }
  try {
    for (const seed of selected) {
      const r = await deps.seeder.run(seed);
      deps.out(
        `${r.iso2}: country ${r.countryCreated ? 'created' : 'already existed'}; scheme ${r.schemeCreated ? 'created' : 'already existed'}; ` +
          `${r.divisionTypesCreated} division types, ${r.rulesCreated} rules, ${r.unitsCreated} units created (${r.unitsAlreadyPresent} units already present); ` +
          `${r.translationsCreated} translations, ${r.identifiersCreated} identifiers.`,
      );
    }
    deps.out('Only verified data in each seed module is loaded; see docs/ADMINISTRATIVE-GEOGRAPHY.md for the exact coverage and known gaps.');
    return EXIT_OK;
  } catch (error) {
    if (error instanceof AppError) {
      const text = deps.describeCode?.(error.code);
      deps.err(`Administrative geography was not seeded (the failing country changed nothing). [${error.code}]${text ? ` ${text}` : ''}`);
    } else {
      deps.err(`Administrative geography was not seeded. Unexpected error (${error instanceof Error ? error.name : 'UnknownError'}); check that npm run db:migrate has been run.`);
    }
    return EXIT_FAILED;
  }
}
