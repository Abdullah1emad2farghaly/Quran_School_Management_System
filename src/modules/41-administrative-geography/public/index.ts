// Public contract of Module 41 (Administrative Geography): data-driven administrative hierarchy for any country.
export { AdministrativeGeographyService, type AdministrativeUnitLookup, type AdministrativeGeographyServiceDeps, type UnitListRequest } from '../application/services/administrative-geography-service';
export { SeedCountryGeography, validateCountrySeed, type SeedSummary, type LegacyCountryResolver } from '../application/use-cases/seed-country-geography';
export type { AdministrativeGeographyRepository } from '../application/ports/administrative-geography-repository';
export type * from '../application/dto/administrative-geography-dto';
export { ADMINISTRATIVE_GEOGRAPHY_ERROR_MESSAGES } from '../application/services/administrative-geography-error-messages';
export { AdministrativeGeographyErrorCodes } from '../domain/errors/administrative-geography-errors';
export { COUNTRY_SEED_MODULES, findCountrySeedModule, type CountrySeedModule } from '../domain/reference/seeds';
export { EGYPT_SEED } from '../domain/reference/seeds/egypt';
export { InMemoryAdministrativeGeographyRepository } from '../infrastructure/services/in-memory-administrative-geography-repository';
export { SequelizeAdministrativeGeographyRepository, administrativeSubtreeCte } from '../infrastructure/persistence/sequelize/repositories/sequelize-administrative-geography-repository';
export { createCountryRouter, createAdministrativeUnitRouter } from '../presentation/http/administrative-geography-routes';
export { administrativeCountriesApiDoc, administrativeUnitsApiDoc } from '../presentation/http/administrative-geography.openapi';
