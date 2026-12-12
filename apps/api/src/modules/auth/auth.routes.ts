import {
  changePasswordRequestSchema,
  emptyBodySchema,
  forgotPasswordRequestSchema,
  loginMfaRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  stepUpRequestSchema,
  verifyEmailRequestSchema,
} from '@legacy/shared';
import { type Request, type RequestHandler, Router } from 'express';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import { createRateLimitMiddleware } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import type { AuthController } from './auth.controller.js';

export interface AuthRouterDeps {
  readonly controller: AuthController;
  readonly authenticateFull: RequestHandler;
  readonly authenticatePreMfaAllowed: RequestHandler;
  readonly requireStepUp: RequestHandler;
  readonly requireCsrf: RequestHandler;
  readonly authIpLimiter: RateLimiterAbstract;
  readonly loginAccountLimiter: RateLimiterAbstract;
}

function getEmailRateKey(req: Request): string {
  const body = req.body as Record<string, unknown> | undefined;
  const email = typeof body?.['email'] === 'string' ? body['email'].trim().toLowerCase() : '';
  return email.length > 0 ? `acct:${email}` : `ip:${req.ip ?? 'unknown'}`;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const ipRateLimit = createRateLimitMiddleware({ limiter: deps.authIpLimiter });
  const accountRateLimit = createRateLimitMiddleware({
    limiter: deps.loginAccountLimiter,
    keyGenerator: getEmailRateKey,
  });

  router.post(
    '/register',
    ipRateLimit,
    validate({ body: registerRequestSchema }),
    deps.controller.register,
  );

  router.post(
    '/verify-email',
    ipRateLimit,
    validate({ body: verifyEmailRequestSchema }),
    deps.controller.verifyEmail,
  );

  router.post(
    '/login',
    ipRateLimit,
    accountRateLimit,
    validate({ body: loginRequestSchema }),
    deps.controller.login,
  );

  router.post(
    '/login/mfa',
    ipRateLimit,
    validate({ body: loginMfaRequestSchema }),
    deps.controller.loginMfa,
  );

  router.post(
    '/refresh',
    ipRateLimit,
    deps.requireCsrf,
    validate({ body: emptyBodySchema }),
    deps.controller.refresh,
  );

  router.post(
    '/logout',
    ipRateLimit,
    deps.requireCsrf,
    deps.authenticatePreMfaAllowed,
    validate({ body: emptyBodySchema }),
    deps.controller.logout,
  );

  router.post(
    '/logout-all',
    ipRateLimit,
    deps.authenticatePreMfaAllowed,
    validate({ body: emptyBodySchema }),
    deps.controller.logoutAll,
  );

  router.post(
    '/forgot-password',
    ipRateLimit,
    accountRateLimit,
    validate({ body: forgotPasswordRequestSchema }),
    deps.controller.forgotPassword,
  );

  router.post(
    '/reset-password',
    ipRateLimit,
    validate({ body: resetPasswordRequestSchema }),
    deps.controller.resetPassword,
  );

  router.post(
    '/change-password',
    ipRateLimit,
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ body: changePasswordRequestSchema }),
    deps.controller.changePassword,
  );

  router.post(
    '/step-up',
    ipRateLimit,
    deps.authenticateFull,
    validate({ body: stepUpRequestSchema }),
    deps.controller.stepUp,
  );

  return router;
}
