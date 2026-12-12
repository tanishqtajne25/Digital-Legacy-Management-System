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
import { declareAccess } from '../../middleware/authorize.js';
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
    declareAccess('PUBLIC'),
    ipRateLimit,
    validate({ body: registerRequestSchema }),
    deps.controller.register,
  );

  router.post(
    '/verify-email',
    declareAccess('PUBLIC'),
    ipRateLimit,
    validate({ body: verifyEmailRequestSchema }),
    deps.controller.verifyEmail,
  );

  router.post(
    '/login',
    declareAccess('PUBLIC'),
    ipRateLimit,
    accountRateLimit,
    validate({ body: loginRequestSchema }),
    deps.controller.login,
  );

  router.post(
    '/login/mfa',
    declareAccess('PUBLIC'),
    ipRateLimit,
    validate({ body: loginMfaRequestSchema }),
    deps.controller.loginMfa,
  );

  router.post(
    '/refresh',
    declareAccess('COOKIE_PUBLIC'),
    ipRateLimit,
    deps.requireCsrf,
    validate({ body: emptyBodySchema }),
    deps.controller.refresh,
  );

  router.post(
    '/logout',
    declareAccess('AUTH_PRE_MFA'),
    ipRateLimit,
    deps.requireCsrf,
    deps.authenticatePreMfaAllowed,
    validate({ body: emptyBodySchema }),
    deps.controller.logout,
  );

  router.post(
    '/logout-all',
    declareAccess('AUTH_PRE_MFA'),
    ipRateLimit,
    deps.authenticatePreMfaAllowed,
    validate({ body: emptyBodySchema }),
    deps.controller.logoutAll,
  );

  router.post(
    '/forgot-password',
    declareAccess('PUBLIC'),
    ipRateLimit,
    accountRateLimit,
    validate({ body: forgotPasswordRequestSchema }),
    deps.controller.forgotPassword,
  );

  router.post(
    '/reset-password',
    declareAccess('PUBLIC'),
    ipRateLimit,
    validate({ body: resetPasswordRequestSchema }),
    deps.controller.resetPassword,
  );

  router.post(
    '/change-password',
    declareAccess('AUTH'),
    ipRateLimit,
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ body: changePasswordRequestSchema }),
    deps.controller.changePassword,
  );

  router.post(
    '/step-up',
    declareAccess('AUTH'),
    ipRateLimit,
    deps.authenticateFull,
    validate({ body: stepUpRequestSchema }),
    deps.controller.stepUp,
  );

  return router;
}
