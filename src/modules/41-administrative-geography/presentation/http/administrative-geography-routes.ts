import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { param } from 'express-validator';
import { parseListQuery, sendSuccess, validate, type ListQuerySpec } from '../../../04-validation-api/public';
import { createAdministrativeGeographyHandlers, type AdministrativeGeographyHandlerService, type ListParams } from './administrative-geography-handlers';

export interface AdministrativeGeographyRouterDeps {
  readonly getService: () => AdministrativeGeographyHandlerService;
}

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

/** Countries: search by name (any translation). NOT paginated: every active country is returned. */
export const COUNTRY_LIST_SPEC: ListQuerySpec = {
  sortable: { name: 'name' },
  defaultSort: [{ key: 'name', direction: 'asc' }],
  search: { maxLength: 100 },
};

/** Units of one level (roots or direct children): search by name (any translation), optional division type filter. NOT paginated: every matching unit is returned. */
export const UNIT_LIST_SPEC: ListQuerySpec = {
  sortable: { name: 'name' },
  defaultSort: [{ key: 'name', direction: 'asc' }],
  filters: { divisionTypeId: { type: 'uuid' } },
  search: { maxLength: 100 },
};

const uuidParam = (name: string) => param(name).isUUID().withMessage('INVALID_VALUE');

function listParams(req: Request, spec: ListQuerySpec): ListParams {
  // These endpoints are NOT paginated: `page` / `pageSize` are not part of the contract and are ignored if a client still sends them.
  const rest: Record<string, unknown> = { ...(req.query as Record<string, unknown>) };
  delete rest.page;
  delete rest.pageSize;
  const q = parseListQuery(rest, spec);
  return { locale: req.locale, search: q.search, divisionTypeId: q.filters.divisionTypeId as string | undefined };
}

/**
 * /countries (PUBLIC, read-only; the same access policy as the Module 14 registration lookups: global reference data, no authentication).
 *   GET /countries                                      the ACTIVE countries (localized, search; not paginated)
 *   GET /countries/:countryId/administrative-structure  the default active scheme, its division types (translated), the parent -> child rules and the root types
 *   GET /countries/:countryId/administrative-units      the root units of the default active scheme (localized, search, type filter; not paginated)
 * Nothing here knows any country: the answers are the database rows. Identifiers and internal columns are not exposed.
 */
export function createCountryRouter(deps: AdministrativeGeographyRouterDeps): Router {
  const router = Router();
  const h = createAdministrativeGeographyHandlers(deps.getService);

  router.get('/', handle(async (req, res) => sendSuccess(res, await h.listCountries(listParams(req, COUNTRY_LIST_SPEC)))));
  router.get('/:countryId/administrative-structure', validate(uuidParam('countryId')), handle(async (req, res) => sendSuccess(res, await h.getStructure(req.params.countryId as string, req.locale))));
  router.get(
    '/:countryId/administrative-units',
    validate(uuidParam('countryId')),
    handle(async (req, res) => sendSuccess(res, await h.listRootUnits(req.params.countryId as string, listParams(req, UNIT_LIST_SPEC)))),
  );
  return router;
}

/**
 * /administrative-units (PUBLIC, read-only).
 *   GET /administrative-units/:unitId           one unit: localized name, country, scheme, division type, parent, path, allowed child types (with `hasUnits`)
 *   GET /administrative-units/:unitId/children  the DIRECT children only (the cascading selector endpoint): type metadata, hasChildren, isTerminal, search; not paginated
 */
export function createAdministrativeUnitRouter(deps: AdministrativeGeographyRouterDeps): Router {
  const router = Router();
  const h = createAdministrativeGeographyHandlers(deps.getService);

  router.get('/:unitId', validate(uuidParam('unitId')), handle(async (req, res) => sendSuccess(res, await h.getUnit(req.params.unitId as string, req.locale))));
  router.get(
    '/:unitId/children',
    validate(uuidParam('unitId')),
    handle(async (req, res) => sendSuccess(res, await h.listChildren(req.params.unitId as string, listParams(req, UNIT_LIST_SPEC)))),
  );
  return router;
}
