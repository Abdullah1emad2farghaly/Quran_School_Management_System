import type { Request } from 'express';
import { AppError } from '../../../00-shared-kernel/public';
import type { ActingContext } from '../../application/services/school-management-access';

/**
 * The verified caller of a protected route. `requireAuthentication` always sets `req.auth`; if it is missing the route
 * was mounted without it, which must never end in an anonymous action, so the request is refused.
 */
export function sessionAuthRequired(req: Request): string {
  if (!req.auth) throw new AppError('AUTHENTICATION_REQUIRED', 'UNAUTHENTICATED');
  return req.auth.userId;
}

/** The role and ENTITY the session acts with (from the verified session, never from the request): school operations are validated against them. */
/** `undefined` when the session service has no entity resolver (legacy wiring): no entity narrowing applies then. */
export function actingContextOf(req: Request): ActingContext | undefined {
  if (!req.auth) throw new AppError('AUTHENTICATION_REQUIRED', 'UNAUTHENTICATED');
  return req.auth.activeEntityId === undefined ? undefined : { role: req.auth.activeRole, activeEntityId: req.auth.activeEntityId };
}
