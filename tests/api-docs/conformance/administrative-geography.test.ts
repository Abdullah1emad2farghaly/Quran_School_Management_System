import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerAllErrorMessages } from '../../../src/app/bootstrap/register-error-messages';
import { errorHandler, notFoundHandler } from '../../../src/app/middleware/error-handler.middleware';
import { requestContextMiddleware } from '../../../src/app/middleware/request-context.middleware';
import type { TransactionContext, UnitOfWork } from '../../../src/modules/00-shared-kernel/public';
import {
  AdministrativeGeographyService,
  EGYPT_SEED,
  InMemoryAdministrativeGeographyRepository,
  SeedCountryGeography,
  createAdministrativeUnitRouter,
  createCountryRouter,
} from '../../../src/modules/41-administrative-geography/public';
import { ApiConformance } from '../support/conformance';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';

describe('Module 41 endpoints conform to their OpenAPI documentation (real responses)', () => {
  let api: ApiConformance;
  beforeAll(async () => {
    api = await ApiConformance.create();
  });

  it('countries, structure, root units, children and unit details, anonymous, with documented success and error responses', async () => {
    registerAllErrorMessages();
    const tx = {} as TransactionContext;
    const unitOfWork: UnitOfWork = { run: (work) => work(tx) };
    const clock = { now: () => new Date('2026-11-25T10:00:00Z') };
    const repository = new InMemoryAdministrativeGeographyRepository();
    await new SeedCountryGeography({ repository, unitOfWork, clock }).run(EGYPT_SEED);
    const service = new AdministrativeGeographyService({ repository, clock });
    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json());
    app.use('/api/v1/countries', createCountryRouter({ getService: () => service }));
    app.use('/api/v1/administrative-units', createAdministrativeUnitRouter({ getService: () => service }));
    app.use(notFoundHandler);
    app.use(errorHandler);

    const list = api.conforms(await request(app).get('/api/v1/countries'));
    expect(list.status).toBe(200);
    const countryId = (list.body.data.items as { id: string }[])[0]!.id;
    expect(api.conforms(await request(app).get('/api/v1/countries').set('Accept-Language', 'en').query({ search: 'Egypt' })).status).toBe(200);
    expect(api.conforms(await request(app).get(`/api/v1/countries/${countryId}/administrative-structure`)).status).toBe(200);
    expect(api.conforms(await request(app).get('/api/v1/countries/abc/administrative-structure')).status).toBe(400);
    expect(api.conforms(await request(app).get(`/api/v1/countries/${UNKNOWN}/administrative-structure`)).status).toBe(404);
    const roots = api.conforms(await request(app).get(`/api/v1/countries/${countryId}/administrative-units`));
    expect(roots.status).toBe(200);
    expect(roots.body.data.pagination).toBeUndefined(); // not paginated
    expect(api.conforms(await request(app).get(`/api/v1/countries/${UNKNOWN}/administrative-units`)).status).toBe(404);
    const unitId = (roots.body.data.items as { id: string }[])[0]!.id;
    expect(api.conforms(await request(app).get(`/api/v1/administrative-units/${unitId}`)).status).toBe(200);
    expect(api.conforms(await request(app).get(`/api/v1/administrative-units/${unitId}/children`)).status).toBe(200);
    expect(api.conforms(await request(app).get('/api/v1/administrative-units/abc')).status).toBe(400);
    expect(api.conforms(await request(app).get(`/api/v1/administrative-units/${UNKNOWN}`)).status).toBe(404);
    expect(api.conforms(await request(app).get(`/api/v1/administrative-units/${UNKNOWN}/children`)).status).toBe(404);
  });

  it('exercised every documented operation of Module 41', () => {
    expect(api.operationCount('41')).toBe(5);
    api.assertAllExercised('41');
  });
});
