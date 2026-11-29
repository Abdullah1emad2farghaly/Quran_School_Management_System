import { SystemClock } from '../modules/00-shared-kernel/public';
import { AdministrativeGeographyService, SeedCountryGeography, SequelizeAdministrativeGeographyRepository } from '../modules/41-administrative-geography/public';
import { getSequelize, getUnitOfWork } from './database';
import { getGeographyService } from './geography';

let repository: SequelizeAdministrativeGeographyRepository | undefined;
let service: AdministrativeGeographyService | undefined;

function getRepository(): SequelizeAdministrativeGeographyRepository {
  repository ??= new SequelizeAdministrativeGeographyRepository(getSequelize());
  return repository;
}

/** Inject into other modules' use cases (read-only: type it as `AdministrativeUnitLookup`). */
export function getAdministrativeGeographyService(): AdministrativeGeographyService {
  service ??= new AdministrativeGeographyService({ repository: getRepository(), clock: new SystemClock() });
  return service;
}

/**
 * Only for the seed CLI (`npm run seed:administrative-geography`). The Module 14 country is found through Module 14's PUBLIC contract
 * (never its tables), so an administrative country can be linked to it.
 */
export function getSeedCountryGeography(): SeedCountryGeography {
  return new SeedCountryGeography({
    repository: getRepository(),
    unitOfWork: getUnitOfWork(),
    clock: new SystemClock(),
    legacyCountries: {
      findCountryIdByName: async (name) => {
        const countries = await getGeographyService().listCountries();
        return countries.find((c) => c.name === name)?.id;
      },
    },
  });
}
