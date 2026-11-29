import type { AdministrativeGeographyService } from '../../application/services/administrative-geography-service';

export type AdministrativeGeographyHandlerService = Pick<AdministrativeGeographyService, 'listCountries' | 'getAdministrativeStructure' | 'listRootUnits' | 'listChildren' | 'getUnit'>;

export interface ListParams {
  readonly locale: string;
  readonly search?: string | undefined;
  readonly divisionTypeId?: string | undefined;
}

const request = (p: ListParams) => ({
  locale: p.locale,
  ...(p.search ? { search: p.search } : {}),
  ...(p.divisionTypeId ? { divisionTypeId: p.divisionTypeId } : {}),
});

/** Framework-free handlers behind the public, read-only administrative geography routes (they only map the validated request to the service). */
export function createAdministrativeGeographyHandlers(getService: () => AdministrativeGeographyHandlerService) {
  return {
    listCountries: (p: ListParams) => getService().listCountries({ locale: p.locale, ...(p.search ? { search: p.search } : {}) }),
    getStructure: (countryId: string, locale: string) => getService().getAdministrativeStructure(countryId, locale),
    listRootUnits: (countryId: string, p: ListParams) => getService().listRootUnits(countryId, request(p)),
    listChildren: (unitId: string, p: ListParams) => getService().listChildren(unitId, request(p)),
    getUnit: (unitId: string, locale: string) => getService().getUnit(unitId, locale),
  };
}
