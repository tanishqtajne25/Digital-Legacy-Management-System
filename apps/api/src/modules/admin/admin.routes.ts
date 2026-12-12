import {
  adminIssuersQuerySchema,
  adminUsersQuerySchema,
  createTrustedIssuerSchema,
  emptyBodySchema,
  updateAdminUserStatusSchema,
  updateTrustedIssuerSchema,
  userRoleParamsSchema,
  uuidParamSchema,
} from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import { declareAccess, requireRole } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import type { AdminController } from './admin.controller.js';

export function createAdminRouter(deps: {
  readonly controller: AdminController;
  readonly authenticateFull: RequestHandler;
  readonly requireStepUp: RequestHandler;
}): Router {
  const router = Router();
  const adminOnly = [declareAccess('ADMIN'), deps.authenticateFull, requireRole('ADMIN')];

  router.get(
    '/users',
    ...adminOnly,
    validate({ query: adminUsersQuerySchema }),
    deps.controller.listUsers,
  );

  router.patch(
    '/users/:id/status',
    ...adminOnly,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: updateAdminUserStatusSchema }),
    deps.controller.updateUserStatus,
  );

  router.post(
    '/users/:id/roles/:role',
    ...adminOnly,
    deps.requireStepUp,
    validate({ params: userRoleParamsSchema, body: emptyBodySchema }),
    deps.controller.grantRole,
  );

  router.delete(
    '/users/:id/roles/:role',
    ...adminOnly,
    deps.requireStepUp,
    validate({ params: userRoleParamsSchema }),
    deps.controller.revokeRole,
  );

  router.get(
    '/issuers',
    ...adminOnly,
    validate({ query: adminIssuersQuerySchema }),
    deps.controller.listIssuers,
  );

  router.post(
    '/issuers',
    ...adminOnly,
    deps.requireStepUp,
    validate({ body: createTrustedIssuerSchema }),
    deps.controller.createIssuer,
  );

  router.patch(
    '/issuers/:id',
    ...adminOnly,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: updateTrustedIssuerSchema }),
    deps.controller.updateIssuer,
  );

  return router;
}
