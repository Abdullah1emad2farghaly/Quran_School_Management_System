import { UnifiedAddressService } from '../modules/15-unified-address/public';
import { getGeographyService } from './geography';
import { organizationError } from '../modules/13-organization-core/public';
import { getAdministrativeGeographyService } from './administrative-geography';
import { getOrganizationService } from './organization';

let service: UnifiedAddressService | undefined;

/** Inject into other modules' use cases (Parents 17, Excel Import 36), typed as `UnifiedAddressLookup`. */
export function getUnifiedAddressService(): UnifiedAddressService {
  service ??= new UnifiedAddressService({
    geography: getGeographyService(),
    // An organization's country is a Module 41 country; the governorates of parents/students/teachers are still Module 14 nodes, so their
    // country is the Module 14 country linked to it (`administrative_countries.legacy_country_id`, set by the seed).
    organizations: {
      requireOrganizationCountryId: async (organizationId, tx) => {
        const countryId = await getOrganizationService().requireOrganizationCountryId(organizationId, tx);
        const legacy = await getAdministrativeGeographyService().legacyCountryIdOf(countryId, tx);
        if (!legacy) throw organizationError('ORGANIZATION_COUNTRY_NOT_SET');
        return legacy;
      },
    },
  });
  return service;
}

/**
 * The organization lookup for the Module 14 registration lists (`GET /geography/governorates?organizationId=`). An organization's country is a
 * Module 41 country, but those lists are Module 14 governorates, so the country handed to Module 14 is the linked legacy country
 * (`administrative_countries.legacy_country_id`). An organization without that link is reported as not found (it has no governorates to offer).
 */
export function getOrganizationLookupForLegacyGeography() {
  return {
    findSubmissionEligibleById: async (organizationId: string) => {
      const organization = await getOrganizationService().findSubmissionEligibleById(organizationId);
      if (!organization) return undefined;
      const legacy = await getAdministrativeGeographyService().legacyCountryIdOf(organization.countryId);
      return legacy ? { ...organization, countryId: legacy } : undefined;
    },
  };
}
