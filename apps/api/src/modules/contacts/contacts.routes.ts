import {
  createContactRequestSchema,
  createGrantRequestSchema,
  paginationQuerySchema,
  updateContactRequestSchema,
  updateGrantRequestSchema,
  uuidParamSchema,
} from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import { declareAccess } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import type { ContactsController } from './contacts.controller.js';

export function createContactsRouter(deps: {
  readonly controller: ContactsController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listContacts,
  );

  router.post(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ body: createContactRequestSchema }),
    deps.controller.createContact,
  );

  router.patch(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema, body: updateContactRequestSchema }),
    deps.controller.updateContact,
  );

  router.delete(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    deps.controller.deleteContact,
  );

  return router;
}

export function createDesignationsRouter(deps: {
  readonly controller: ContactsController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    '/designations',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listDesignations,
  );

  return router;
}

export function createAssetGrantsSubRouter(deps: {
  readonly controller: ContactsController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    '/:id/grants',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    deps.controller.listAssetGrants,
  );

  router.post(
    '/:id/grants',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema, body: createGrantRequestSchema }),
    deps.controller.createAssetGrant,
  );

  return router;
}

export function createGrantsRouter(deps: {
  readonly controller: ContactsController;
  readonly authenticateFull: RequestHandler;
  readonly requireStepUp: RequestHandler;
}): Router {
  const router = Router();

  router.patch(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema, body: updateGrantRequestSchema }),
    deps.controller.updateGrant,
  );

  router.delete(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: uuidParamSchema }),
    deps.controller.deleteGrant,
  );

  return router;
}
