import { listQueryParameters, ref, schema as s, publicEndpoint, type ErrorDoc, type ModuleApiDoc } from '../../../04-validation-api/public';
import { COUNTRY_LIST_SPEC, UNIT_LIST_SPEC } from './administrative-geography-routes';

const COUNTRY_ID = '0b6f2f0e-3d4a-4d7e-9a51-6c1f8e2a7b10';
const SCHEME_ID = '5a1c9e44-7b20-4f13-8d6a-2e9b0c7d3f21';
const GOV_TYPE_ID = 'c7d1e8a2-4b95-4a30-b1f6-0d3e5a9c7b42';
const MARKAZ_TYPE_ID = '8e2f4b61-9c07-4d58-a3e1-7b5d0c2f9a63';
const GOV_ID = 'd41a7c93-2e68-4b05-9f1d-3a8c6e0b5f74';
const MARKAZ_ID = '27f9b0d5-6a14-4c82-8e3b-1d7a5c9e0f85';

const PUBLIC = publicEndpoint('Public, read-only reference data (same policy as the registration lookups of Module 14): no authentication. Only ACTIVE records are visible; identifiers and internal columns are never returned.');
const countryNotFound: ErrorDoc = { status: 404, codes: ['ADMINISTRATIVE_COUNTRY_NOT_FOUND', 'ADMINISTRATIVE_SCHEME_NOT_FOUND'], description: 'The country does not exist, or has no active default scheme.' };
const countryInactive: ErrorDoc = { status: 400, codes: ['ADMINISTRATIVE_COUNTRY_INACTIVE'], description: 'The country is not active.' };
const unitNotFound: ErrorDoc = { status: 404, codes: ['ADMINISTRATIVE_UNIT_NOT_FOUND'], description: 'The unit does not exist, is inactive or is outside its validity period (the answer is the same).' };

const typeSummaryExample = { id: GOV_TYPE_ID, code: 'governorate', name: 'محافظة', pluralName: 'محافظات' };
/** These list endpoints are NOT paginated: the shared list parameters without `page` / `pageSize`. */
const listParameters = (spec: Parameters<typeof listQueryParameters>[0]) => listQueryParameters(spec).filter((p) => p.name !== 'page' && p.name !== 'pageSize');
const unitSummaryExample = { id: GOV_ID, code: null, name: 'الجيزة', divisionType: typeSummaryExample, hasChildren: true, nextStep: 'SELECT_UNIT', isTerminal: false, latitude: null, longitude: null };
const countryRef = { id: COUNTRY_ID, iso2: 'EG', name: 'مصر' };
const schemeRef = { id: SCHEME_ID, code: 'default', name: 'Egypt administrative divisions', version: '1' };
const childTypeExample = { id: MARKAZ_TYPE_ID, code: 'markaz', name: 'مركز', pluralName: 'مراكز', hasUnits: true };

const schemas = {
  AdminGeoTypeSummary: s.object(
    { id: s.uuid(), code: s.string({ example: 'governorate' }), name: s.string({ description: 'The REAL translated division type name (never a generic level label).' }), pluralName: s.string({ nullable: true }) },
    ['id', 'code', 'name', 'pluralName'],
  ),
  AdminGeoChildType: s.object(
    { id: s.uuid(), code: s.string(), name: s.string(), pluralName: s.string({ nullable: true }), hasUnits: s.boolean({ description: 'true when usable units of this type really exist here; false when the type is only ALLOWED by the rules.' }) },
    ['id', 'code', 'name', 'pluralName', 'hasUnits'],
  ),
  AdminGeoCountry: s.object(
    { id: s.uuid(), iso2: s.string(), iso3: s.string(), name: s.string(), nativeName: s.string({ nullable: true }), phoneCode: s.string({ nullable: true }), defaultLocale: s.string(), currencyCode: s.string({ nullable: true }) },
    ['id', 'iso2', 'iso3', 'name', 'nativeName', 'phoneCode', 'defaultLocale', 'currencyCode'],
  ),
  AdminGeoCountryList: s.object({ items: s.array(ref('AdminGeoCountry')) }, ['items']),
  AdminGeoDivisionType: s.object(
    {
      id: s.uuid(),
      code: s.string(),
      name: s.string(),
      pluralName: s.string({ nullable: true }),
      level: s.integer({ description: 'Presentation order only; never the source of parent-child relationships (the rules are).' }),
      isTerminal: s.boolean(),
      translations: { type: 'object', additionalProperties: s.object({ name: s.string(), pluralName: s.string({ nullable: true }) }, ['name', 'pluralName']) },
    },
    ['id', 'code', 'name', 'pluralName', 'level', 'isTerminal', 'translations'],
  ),
  AdminGeoStructure: s.object(
    {
      country: s.object({ id: s.uuid(), iso2: s.string(), name: s.string() }, ['id', 'iso2', 'name']),
      scheme: s.object({ id: s.uuid(), code: s.string(), name: s.string(), version: s.string() }, ['id', 'code', 'name', 'version']),
      divisionTypes: s.array(ref('AdminGeoDivisionType')),
      rules: s.array(s.object({ parentTypeId: s.uuid(), childTypeId: s.uuid() }, ['parentTypeId', 'childTypeId'])),
      rootDivisionTypeIds: s.array(s.uuid(), { description: 'Types a root unit can have (no rule lists them as a child).' }),
    },
    ['country', 'scheme', 'divisionTypes', 'rules', 'rootDivisionTypeIds'],
  ),
  AdminGeoUnit: s.object(
    {
      id: s.uuid(),
      code: s.string({ nullable: true }),
      name: s.string({ description: 'Localized (requested locale, then country default, ar, en, canonical name).' }),
      divisionType: ref('AdminGeoTypeSummary'),
      hasChildren: s.boolean(),
      nextStep: s.string({ enum: ['SELECT_UNIT', 'ENTER_LOCALITY'], description: 'What the client does after this unit is chosen: keep selecting child units from the database (SELECT_UNIT), or show the single free-text locality field because this is the last formal level (ENTER_LOCALITY).' }),
      isTerminal: s.boolean(),
      latitude: s.number({ nullable: true }),
      longitude: s.number({ nullable: true }),
    },
    ['id', 'code', 'name', 'divisionType', 'hasChildren', 'nextStep', 'isTerminal', 'latitude', 'longitude'],
  ),
  AdminGeoUnitList: s.object({ items: s.array(ref('AdminGeoUnit')), childTypes: s.array(ref('AdminGeoChildType')) }, ['items', 'childTypes']),
  AdminGeoChildrenList: s.object(
    {
      parent: s.object({ id: s.uuid(), name: s.string(), divisionType: ref('AdminGeoTypeSummary') }, ['id', 'name', 'divisionType']),
      items: s.array(ref('AdminGeoUnit')),
      childTypes: s.array(ref('AdminGeoChildType')),
    },
    ['parent', 'items', 'childTypes'],
  ),
  AdminGeoUnitDetails: s.object(
    {
      id: s.uuid(),
      code: s.string({ nullable: true }),
      name: s.string(),
      slug: s.string({ nullable: true }),
      divisionType: ref('AdminGeoTypeSummary'),
      hasChildren: s.boolean(),
      nextStep: s.string({ enum: ['SELECT_UNIT', 'ENTER_LOCALITY'], description: 'What the client does after this unit is chosen: keep selecting child units from the database (SELECT_UNIT), or show the single free-text locality field because this is the last formal level (ENTER_LOCALITY).' }),
      isTerminal: s.boolean(),
      latitude: s.number({ nullable: true }),
      longitude: s.number({ nullable: true }),
      country: s.object({ id: s.uuid(), iso2: s.string(), name: s.string() }, ['id', 'iso2', 'name']),
      scheme: s.object({ id: s.uuid(), code: s.string(), name: s.string(), version: s.string() }, ['id', 'code', 'name', 'version']),
      parent: { oneOf: [s.object({ id: s.uuid(), name: s.string(), divisionType: ref('AdminGeoTypeSummary') }, ['id', 'name', 'divisionType']), { type: 'object', nullable: true, enum: [null] }] },
      path: s.array(s.object({ id: s.uuid(), name: s.string(), divisionType: ref('AdminGeoTypeSummary') }, ['id', 'name', 'divisionType']), { description: 'From the root down to the parent.' }),
      allowedChildTypes: s.array(ref('AdminGeoChildType')),
      status: s.string({ enum: ['ACTIVE', 'INACTIVE'] }),
    },
    ['id', 'code', 'name', 'slug', 'divisionType', 'hasChildren', 'nextStep', 'isTerminal', 'latitude', 'longitude', 'country', 'scheme', 'parent', 'path', 'allowedChildTypes', 'status'],
  ),
} as const;

const countryIdParam = { countryId: { description: 'Administrative country id (UUID).', example: COUNTRY_ID } };
const unitIdParam = { unitId: { description: 'Administrative unit id (UUID).', example: GOV_ID } };
const LOCALE_NOTE = ' Names are localized with the request locale (Accept-Language), falling back to the country default locale, then ar, then en.';

/** GET /countries... */
export const administrativeCountriesApiDoc: ModuleApiDoc = {
  moduleId: '41',
  mountPath: '/countries',
  tag: { name: 'Administrative Geography', description: 'Data-driven administrative hierarchy of any country (schemes, translated division types, parent-child rules, units). Public, read-only.' },
  schemas,
  operations: [
    {
      method: 'get',
      path: '/',
      operationId: 'listAdministrativeCountries',
      summary: 'List the active countries',
      description: `Active countries with localized names, searchable by name in any language. Not paginated: every active country is returned.${LOCALE_NOTE}`,
      authorization: PUBLIC,
      query: listParameters(COUNTRY_LIST_SPEC),
      success: { status: 200, description: 'The countries.', data: ref('AdminGeoCountryList'), example: { items: [{ id: COUNTRY_ID, iso2: 'EG', iso3: 'EGY', name: 'مصر', nativeName: 'مصر', phoneCode: '+20', defaultLocale: 'ar', currencyCode: 'EGP' }] } },
    },
    {
      method: 'get',
      path: '/:countryId/administrative-structure',
      operationId: 'getAdministrativeStructure',
      summary: "Get a country's administrative structure",
      description: `The default active scheme of the country, its translated division types, the allowed parent -> child type rules and the root types: everything a frontend needs to build a dynamic cascading selector. The response is the database configuration; nothing is hardcoded per country.${LOCALE_NOTE}`,
      authorization: PUBLIC,
      pathParams: countryIdParam,
      success: {
        status: 200,
        description: 'The structure.',
        data: ref('AdminGeoStructure'),
        example: {
          country: countryRef,
          scheme: schemeRef,
          divisionTypes: [
            { ...typeSummaryExample, level: 1, isTerminal: false, translations: { ar: { name: 'محافظة', pluralName: 'محافظات' }, en: { name: 'Governorate', pluralName: 'Governorates' } } },
            { id: MARKAZ_TYPE_ID, code: 'markaz', name: 'مركز', pluralName: 'مراكز', level: 2, isTerminal: false, translations: { ar: { name: 'مركز', pluralName: 'مراكز' }, en: { name: 'Markaz', pluralName: 'Markaz units' } } },
          ],
          rules: [{ parentTypeId: GOV_TYPE_ID, childTypeId: MARKAZ_TYPE_ID }],
          rootDivisionTypeIds: [GOV_TYPE_ID],
        },
      },
      errors: [countryNotFound, countryInactive],
    },
    {
      method: 'get',
      path: '/:countryId/administrative-units',
      operationId: 'listRootAdministrativeUnits',
      summary: 'List the root administrative units of a country',
      description: `Root units (no parent) of the country's default active scheme, with their real division type, hasChildren, search, optional filter[divisionTypeId]. Not paginated: every matching root unit is returned. \`childTypes\` lists the root types and whether each really has units.${LOCALE_NOTE}`,
      authorization: PUBLIC,
      pathParams: countryIdParam,
      query: listParameters(UNIT_LIST_SPEC),
      success: { status: 200, description: 'The root units.', data: ref('AdminGeoUnitList'), example: { items: [unitSummaryExample], childTypes: [{ ...typeSummaryExample, hasUnits: true }] } },
      errors: [countryNotFound, countryInactive],
    },
  ],
};

/** GET /administrative-units... */
export const administrativeUnitsApiDoc: ModuleApiDoc = {
  moduleId: '41',
  mountPath: '/administrative-units',
  tag: { name: 'Administrative Geography', description: 'Data-driven administrative hierarchy of any country (schemes, translated division types, parent-child rules, units). Public, read-only.' },
  operations: [
    {
      method: 'get',
      path: '/:unitId',
      operationId: 'getAdministrativeUnit',
      summary: 'Get one administrative unit',
      description: `The unit with its localized name, country, scheme, real division type, parent, path from the root, whether it has children and its ALLOWED child types (each flagged \`hasUnits\`). Inactive units answer 404.${LOCALE_NOTE}`,
      authorization: PUBLIC,
      pathParams: unitIdParam,
      success: {
        status: 200,
        description: 'The unit.',
        data: ref('AdminGeoUnitDetails'),
        example: { ...unitSummaryExample, slug: null, country: countryRef, scheme: schemeRef, parent: null, path: [], allowedChildTypes: [childTypeExample], status: 'ACTIVE' },
      },
      errors: [unitNotFound],
    },
    {
      method: 'get',
      path: '/:unitId/children',
      operationId: 'listAdministrativeUnitChildren',
      summary: 'List the direct children of a unit (cascading selector)',
      description: `Direct children only (never the whole subtree), each with its real division type, \`hasChildren\` and \`isTerminal\`. \`childTypes\` distinguishes the types the rules ALLOW under the parent from those that really have units (\`hasUnits\`). A frontend stops adding selectors when \`items\` is empty / hasChildren is false.${LOCALE_NOTE}`,
      authorization: PUBLIC,
      pathParams: unitIdParam,
      query: listParameters(UNIT_LIST_SPEC),
      success: {
        status: 200,
        description: 'The direct children.',
        data: ref('AdminGeoChildrenList'),
        example: {
          parent: { id: GOV_ID, name: 'الجيزة', divisionType: typeSummaryExample },
          items: [{ id: MARKAZ_ID, code: null, name: 'أوسيم', divisionType: { id: MARKAZ_TYPE_ID, code: 'markaz', name: 'مركز', pluralName: 'مراكز' }, hasChildren: true, nextStep: 'SELECT_UNIT', isTerminal: false, latitude: null, longitude: null }],
          childTypes: [childTypeExample],
        },
      },
      errors: [unitNotFound],
    },
  ],
};
