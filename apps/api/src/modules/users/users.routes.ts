import { paginationQuerySchema, updateMeRequestSchema, uuidParamSchema } from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import { declareAccess } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import type { UsersController } from './users.controller.js';

export function createUsersRouter(deps: {
  readonly controller: UsersController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get('/', declareAccess('AUTH'), deps.authenticateFull, deps.controller.getMe);

  router.patch(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ body: updateMeRequestSchema }),
    deps.controller.updateMe,
  );

  router.get(
    '/sessions',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listSessions,
  );

  router.delete(
    '/sessions/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    deps.controller.revokeSession,
  );

  return router;
}
