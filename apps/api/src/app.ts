import cookieParser from 'cookie-parser';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Logger } from 'pino';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import type { AppConfig } from './config/env.js';
import type { Clock } from './lib/clock.js';
import type { JwtService } from './lib/crypto/index.js';
import { createAuthenticateMiddleware, type SessionStore } from './middleware/authenticate.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createHttpLogger } from './middleware/http-logger.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { createRequireCsrfMiddleware } from './middleware/require-csrf.js';
import { requireJsonContentType } from './middleware/require-json.js';
import { createRequireStepUpMiddleware } from './middleware/require-step-up.js';
import { createSecurityMiddleware, noStoreMiddleware } from './middleware/security-headers.js';
import type { AuthController } from './modules/auth/auth.controller.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createHealthRouter, type ReadinessChecker } from './modules/health/health.routes.js';
import type { MfaController } from './modules/mfa/mfa.controller.js';
import { createMfaRouter } from './modules/mfa/mfa.routes.js';
import { createOpenApiRouter } from './openapi/openapi.js';

export interface AuthWiring {
  readonly clock: Clock;
  readonly jwtService: JwtService;
  readonly sessionStore: SessionStore;
  readonly authIpLimiter: RateLimiterAbstract;
  readonly loginAccountLimiter: RateLimiterAbstract;
  readonly authController: AuthController;
  readonly mfaController: MfaController;
}

export interface AppDependencies {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly readiness: ReadinessChecker;
  readonly globalRateLimiter: RateLimiterAbstract;
  readonly authWiring?: AuthWiring | undefined;
  readonly requestTimeoutMs?: number | undefined;
  readonly registerExtraRoutes?: ((apiRouter: express.Router) => void) | undefined;
}

/**
 * Builds the hardened Express 5 application from injected dependencies.
 */
export function createApp(deps: AppDependencies): Express {
  const app = express();
  const timeoutMs = deps.requestTimeoutMs ?? 30_000;

  app.disable('x-powered-by');
  app.set('trust proxy', deps.config.TRUST_PROXY);

  app.use(requestIdMiddleware);
  app.use(...createSecurityMiddleware(deps.config.WEB_ORIGIN));
  app.use(createHttpLogger(deps.logger));

  app.use((req: Request, res: Response, next: NextFunction) => {
    req.setTimeout(timeoutMs);
    res.setTimeout(timeoutMs);
    next();
  });

  app.use(createRateLimitMiddleware({ limiter: deps.globalRateLimiter }));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb', strict: true }));
  app.use(requireJsonContentType);

  if (deps.config.NODE_ENV !== 'production') {
    app.use('/api/docs', createOpenApiRouter());
  }

  const apiV1 = express.Router();
  apiV1.use(noStoreMiddleware);
  apiV1.use('/health', createHealthRouter(deps.readiness));

  if (deps.authWiring) {
    const {
      clock,
      jwtService,
      sessionStore,
      authIpLimiter,
      loginAccountLimiter,
      authController,
      mfaController,
    } = deps.authWiring;

    const authenticateFull = createAuthenticateMiddleware({ jwtService, sessionStore, clock });
    const authenticatePreMfaAllowed = createAuthenticateMiddleware(
      { jwtService, sessionStore, clock },
      { allowPreMfa: true },
    );
    const requireStepUp = createRequireStepUpMiddleware(clock);
    const requireCsrf = createRequireCsrfMiddleware(deps.config.WEB_ORIGIN);

    apiV1.use(
      '/auth',
      createAuthRouter({
        controller: authController,
        authenticateFull,
        authenticatePreMfaAllowed,
        requireStepUp,
        requireCsrf,
        authIpLimiter,
        loginAccountLimiter,
      }),
    );

    apiV1.use(
      '/me',
      createMfaRouter({
        controller: mfaController,
        authenticateFull,
        authenticatePreMfaAllowed,
        requireStepUp,
        ipLimiter: authIpLimiter,
      }),
    );
  }

  if (deps.registerExtraRoutes) {
    deps.registerExtraRoutes(apiV1);
  }

  app.use('/api/v1', apiV1);

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.logger));

  return app;
}
