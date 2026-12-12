import type { RoleName } from '@legacy/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { hasAnyRole } from '../authz/policies.js';
import { ForbiddenError } from '../lib/errors.js';
import { getAuthContext } from './authenticate.js';

export type AccessRule =
  'PUBLIC' | 'COOKIE_PUBLIC' | 'AUTH_PRE_MFA' | 'AUTH' | 'VERIFIER' | 'ADMIN';

const routeAccessMap = new WeakMap<object, AccessRule>();

export function getRouteAccessRule(handler: unknown): AccessRule | undefined {
  if (typeof handler === 'function' || (typeof handler === 'object' && handler !== null)) {
    return routeAccessMap.get(handler);
  }
  return undefined;
}

/**
 * Declares an explicit access rule on a route so the router-walk test enforces deny-by-default (SEC-AUTHZ-01).
 */
export function declareAccess(rule: AccessRule): RequestHandler {
  const handler: RequestHandler = (_req: Request, res: Response, next: NextFunction) => {
    res.locals['accessRule'] = rule;
    next();
  };
  routeAccessMap.set(handler, rule);
  return handler;
}

/**
 * Enforces RBAC role membership on authenticated routes (SEC-AUTHZ-02).
 */
export function requireRole(...allowedRoles: readonly RoleName[]): RequestHandler {
  const handler: RequestHandler = (_req: Request, res: Response, next: NextFunction) => {
    const auth = getAuthContext(res);
    if (!hasAnyRole(auth.roles, allowedRoles)) {
      next(new ForbiddenError('Insufficient role permissions'));
      return;
    }
    next();
  };
  const rule: AccessRule = allowedRoles.includes('ADMIN')
    ? 'ADMIN'
    : allowedRoles.includes('VERIFIER')
      ? 'VERIFIER'
      : 'AUTH';
  routeAccessMap.set(handler, rule);
  return handler;
}
