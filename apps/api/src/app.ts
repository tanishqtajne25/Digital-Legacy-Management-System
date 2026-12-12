import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Logger } from 'pino';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import type { AppConfig } from './config/env.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createHttpLogger } from './middleware/http-logger.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { requireJsonContentType } from './middleware/require-json.js';
import { createSecurityMiddleware, noStoreMiddleware } from './middleware/security-headers.js';
import { createHealthRouter, type ReadinessChecker } from './modules/health/health.routes.js';
import { createOpenApiRouter } from './openapi/openapi.js';

export interface AppDependencies {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly readiness: ReadinessChecker;
  readonly globalRateLimiter: RateLimiterAbstract;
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
  app.use(express.json({ limit: '100kb', strict: true }));
  app.use(requireJsonContentType);

  if (deps.config.NODE_ENV !== 'production') {
    app.use('/api/docs', createOpenApiRouter());
  }

  const apiV1 = express.Router();
  apiV1.use(noStoreMiddleware);
  apiV1.use('/health', createHealthRouter(deps.readiness));

  if (deps.registerExtraRoutes) {
    deps.registerExtraRoutes(apiV1);
  }

  app.use('/api/v1', apiV1);

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.logger));

  return app;
}
