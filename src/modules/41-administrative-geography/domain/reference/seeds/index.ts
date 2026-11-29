import type { CountrySeedModule } from './country-seed-module';
import { EGYPT_SEED } from './egypt';

/**
 * The registry of country seed modules. Adding a country = adding its file under `seeds/` and one line here (nothing else changes).
 * The registry is only a lookup table for the seed CLI; no service branches on a country.
 */
export const COUNTRY_SEED_MODULES: readonly CountrySeedModule[] = [EGYPT_SEED];

export function findCountrySeedModule(iso2: string, modules: readonly CountrySeedModule[] = COUNTRY_SEED_MODULES): CountrySeedModule | undefined {
  return modules.find((m) => m.iso2 === iso2.toUpperCase());
}

export type { CountrySeedModule } from './country-seed-module';
