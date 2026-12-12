import { emptyBodySchema, mfaEnableRequestSchema } from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import { declareAccess } from '../../middleware/authorize.js';
import { createRateLimitMiddleware } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import type { MfaController } from './mfa.controller.js';

export interface MfaRouterDeps {
  readonly controller: MfaController;
  readonly authenticateFull: RequestHandler;
  readonly authenticatePreMfaAllowed: RequestHandler;
  readonly requireStepUp: RequestHandler;
  readonly ipLimiter: RateLimiterAbstract;
}

export function createMfaRouter(deps: MfaRouterDeps): Router {
  const router = Router();
  const rateLimit = createRateLimitMiddleware({ limiter: deps.ipLimiter });

  router.post(
    '/mfa/setup',
    declareAccess('AUTH_PRE_MFA'),
    rateLimit,
    deps.authenticatePreMfaAllowed,
    validate({ body: emptyBodySchema }),
    deps.controller.setup,
  );

  router.post(
    '/mfa/enable',
    declareAccess('AUTH_PRE_MFA'),
    rateLimit,
    deps.authenticatePreMfaAllowed,
    validate({ body: mfaEnableRequestSchema }),
    deps.controller.enable,
  );

  router.post(
    '/mfa/recovery-codes',
    declareAccess('AUTH'),
    rateLimit,
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ body: emptyBodySchema }),
    deps.controller.regenerateRecoveryCodes,
  );

  router.post(
    '/mfa/disable',
    declareAccess('AUTH'),
    rateLimit,
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ body: emptyBodySchema }),
    deps.controller.disable,
  );

  return router;
}
