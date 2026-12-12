import {
  assetFileParamsSchema,
  createAssetRequestSchema,
  emptyBodySchema,
  paginationQuerySchema,
  updateAssetRequestSchema,
  uuidParamSchema,
} from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import { declareAccess } from '../../middleware/authorize.js';
import { createRateLimitMiddleware } from '../../middleware/rate-limit.js';
import { createSingleFileUploadMiddleware } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import type { VaultController } from './vault.controller.js';

export function createVaultCategoriesRouter(deps: {
  readonly controller: VaultController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();
  router.get('/', declareAccess('AUTH'), deps.authenticateFull, deps.controller.listCategories);
  return router;
}

export function createAssetsRouter(deps: {
  readonly controller: VaultController;
  readonly authenticateFull: RequestHandler;
  readonly requireStepUp: RequestHandler;
  readonly revealRateLimiter: RateLimiterAbstract;
  readonly uploadRateLimiter: RateLimiterAbstract;
  readonly maxUploadMb: number;
}): Router {
  const router = Router();
  const revealLimit = createRateLimitMiddleware({ limiter: deps.revealRateLimiter });
  const uploadLimit = createRateLimitMiddleware({ limiter: deps.uploadRateLimiter });
  const uploadMiddleware = createSingleFileUploadMiddleware(deps.maxUploadMb);

  router.get(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listAssets,
  );

  router.post(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ body: createAssetRequestSchema }),
    deps.controller.createAsset,
  );

  router.get(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    deps.controller.getAsset,
  );

  router.patch(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema, body: updateAssetRequestSchema }),
    deps.controller.updateAsset,
  );

  router.delete(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: uuidParamSchema }),
    deps.controller.deleteAsset,
  );

  router.post(
    '/:id/reveal',
    declareAccess('AUTH'),
    revealLimit,
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: emptyBodySchema }),
    deps.controller.revealAsset,
  );

  router.post(
    '/:id/files',
    declareAccess('AUTH'),
    uploadLimit,
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    uploadMiddleware,
    deps.controller.uploadFile,
  );

  router.get(
    '/:id/files/:fileId',
    declareAccess('AUTH'),
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: assetFileParamsSchema }),
    deps.controller.downloadFile,
  );

  router.delete(
    '/:id/files/:fileId',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: assetFileParamsSchema }),
    deps.controller.deleteFile,
  );

  return router;
}
