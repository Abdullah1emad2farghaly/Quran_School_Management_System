/**
 * Idempotent seed of administrative geography country modules (Module 41). Safe to re-run. Run `npm run db:migrate` first.
 * Usage: npm run seed:administrative-geography -- [--country EG]
 */
import { closeDatabase } from '../../config/database';
import { getSeedCountryGeography } from '../../config/administrative-geography';
import { defaultMessageCatalog } from '../../modules/03-error-localization/public';
import { registerAllErrorMessages } from '../bootstrap/register-error-messages';
import { EXIT_FAILED } from './bootstrap-main-admin-cli';
import { runSeedAdministrativeGeographyCli } from './seed-administrative-geography-cli';

async function main(): Promise<number> {
  registerAllErrorMessages();
  try {
    return await runSeedAdministrativeGeographyCli({
      args: process.argv.slice(2),
      seeder: getSeedCountryGeography(),
      describeCode: (code) => (defaultMessageCatalog.has(code) ? defaultMessageCatalog.message(code, 'en') : undefined),
      out: (line) => console.log(line),
      err: (line) => console.error(line),
    });
  } finally {
    await closeDatabase();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`Seed failed (${error instanceof Error ? error.name : 'UnknownError'}).`);
    process.exit(EXIT_FAILED);
  },
);
