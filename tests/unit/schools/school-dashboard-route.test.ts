import { describe, expect, it } from 'vitest';
import type { Request, RequestHandler } from 'express';
import { SchoolPermissions, createSchoolRouter, type SchoolHandlerService } from '../../../src/modules/16-schools/public';
import type { RequirePermission } from '../../../src/modules/12-authorization-engine/public';

/** 0.76.0: registration of `GET /schools/:id/dashboard` (mounted only when the composition root provides the dashboard service). */
function fakeGuard() {
  const guards = new Map<RequestHandler, { permission: string; target?: (req: Request) => { type: string; id: string } }>();
  const requirePermission = ((permission: string, options?: { target?: (req: Request) => { type: string; id: string } }) => {
    const handler: RequestHandler = () => undefined;
    guards.set(handler, { permission, ...(options?.target ? { target: options.target } : {}) });
    return handler;
  }) as unknown as RequirePermission;
  return { requirePermission, guards };
}

function routesOf(router: unknown) {
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack?: { handle: unknown }[] } };
  return (router as { stack: Layer[] }).stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      key: `${Object.keys(layer.route!.methods).find((m) => layer.route!.methods[m])!.toUpperCase()} ${layer.route!.path}`,
      handlers: (layer.route!.stack ?? []).map((l) => l.handle as RequestHandler),
    }));
}

describe('GET /schools/:id/dashboard registration', () => {
  const auth: RequestHandler = () => undefined;
  const pass: RequestHandler = () => undefined;
  const build = (withDashboard: boolean) => {
    const { requirePermission, guards } = fakeGuard();
    const router = createSchoolRouter({
      getService: () => ({}) as SchoolHandlerService,
      requireAuthentication: auth,
      requirePermission,
      publicSubmissionLimit: pass,
      ...(withDashboard ? { getDashboard: () => ({ dashboardOf: async () => ({}) as never }) } : {}),
    });
    return { routes: routesOf(router), guards };
  };

  it('is mounted only when the dashboard service is provided (the existing inventory is unchanged otherwise)', () => {
    expect(build(false).routes.map((r) => r.key)).not.toContain('GET /:id/dashboard');
    expect(build(true).routes.map((r) => r.key)).toContain('GET /:id/dashboard');
    expect(build(true).routes).toHaveLength(build(false).routes.length + 1);
  });

  it('authenticates first, then guards with schools.school.read on the school OF THE PATH (never a body or query value)', () => {
    const { routes, guards } = build(true);
    const handlers = routes.find((r) => r.key === 'GET /:id/dashboard')!.handlers;
    expect(handlers[0]).toBe(auth);
    const guard = handlers.map((h) => guards.get(h)).find((g) => g !== undefined)!;
    expect(guard.permission).toBe(SchoolPermissions.READ);
    const req = { params: { id: 's9' }, body: { schoolId: 'EVIL' }, query: { schoolId: 'EVIL' } } as unknown as Request;
    expect(guard.target!(req)).toEqual({ type: 'SCHOOL', id: 's9' });
    // the guard runs before the handler (it is not the last function of the route)
    expect(handlers.indexOf(handlers.find((h) => guards.has(h))!)).toBeLessThan(handlers.length - 1);
  });
});
