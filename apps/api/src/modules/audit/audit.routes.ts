import { adminAuditQuerySchema, auditQuerySchema } from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import { declareAccess, requireRole } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import type { AuditController } from './audit.controller.js';

export function createMyAuditRouter(deps: {
  readonly controller: AuditController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: auditQuerySchema }),
    deps.controller.listMyAudit,
  );

  return router;
}

export function createAdminAuditRouter(deps: {
  readonly controller: AuditController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    '/',
    declareAccess('ADMIN'),
    deps.authenticateFull,
    requireRole('ADMIN'),
    validate({ query: adminAuditQuerySchema }),
    deps.controller.listAdminAudit,
  );

  router.get(
    '/verify',
    declareAccess('ADMIN'),
    deps.authenticateFull,
    requireRole('ADMIN'),
    deps.controller.verifyChain,
  );

  return router;
}
