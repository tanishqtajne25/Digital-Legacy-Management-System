import {
  emptyBodySchema,
  paginationQuerySchema,
  releaseFileParamsSchema,
  uuidParamSchema,
} from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import { declareAccess } from '../../middleware/authorize.js';
import { createRateLimitMiddleware } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import type { ReleasesController } from './releases.controller.js';

export function createReleasesRouter(deps: {
  readonly controller: ReleasesController;
  readonly authenticateFull: RequestHandler;
  readonly requireStepUp: RequestHandler;
  readonly revealRateLimiter: RateLimiterAbstract;
}): Router {
  const router = Router();
  const revealLimit = createRateLimitMiddleware({ limiter: deps.revealRateLimiter });

  router.get(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listMyReleases,
  );

  router.post(
    '/:id/reveal',
    declareAccess('AUTH'),
    revealLimit,
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: emptyBodySchema }),
    deps.controller.revealRelease,
  );

  router.get(
    '/:id/files/:fileId',
    declareAccess('AUTH'),
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: releaseFileParamsSchema }),
    deps.controller.downloadReleaseFile,
  );

  return router;
}
