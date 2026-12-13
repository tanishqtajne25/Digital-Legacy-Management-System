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
import type { AdminController } from './modules/admin/admin.controller.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import type { AuditController } from './modules/audit/audit.controller.js';
import { createAdminAuditRouter, createMyAuditRouter } from './modules/audit/audit.routes.js';
import type { AuthController } from './modules/auth/auth.controller.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import type { ClaimsController } from './modules/claims/claims.controller.js';
import {
  createClaimsRouter,
  createMeClaimsRouter,
  createVerifierRouter,
} from './modules/claims/claims.routes.js';
import type { ContactsController } from './modules/contacts/contacts.controller.js';
import {
  createAssetGrantsSubRouter,
  createContactsRouter,
  createDesignationsRouter,
  createGrantsRouter,
} from './modules/contacts/contacts.routes.js';
import { createHealthRouter, type ReadinessChecker } from './modules/health/health.routes.js';
import type { MfaController } from './modules/mfa/mfa.controller.js';
import { createMfaRouter } from './modules/mfa/mfa.routes.js';
import type { ReleasesController } from './modules/releases/releases.controller.js';
import { createReleasesRouter } from './modules/releases/releases.routes.js';
import type { UsersController } from './modules/users/users.controller.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import type { VaultController } from './modules/vault/vault.controller.js';
import { createAssetsRouter, createVaultCategoriesRouter } from './modules/vault/vault.routes.js';
import { createOpenApiRouter } from './openapi/openapi.js';

export interface AuthWiring {
  readonly clock: Clock;
  readonly jwtService: JwtService;
  readonly sessionStore: SessionStore;
  readonly authIpLimiter: RateLimiterAbstract;
  readonly loginAccountLimiter: RateLimiterAbstract;
  readonly revealRateLimiter?: RateLimiterAbstract | undefined;
  readonly uploadRateLimiter?: RateLimiterAbstract | undefined;
  readonly claimSubmitLimiter?: RateLimiterAbstract | undefined;
  readonly authController: AuthController;
  readonly mfaController: MfaController;
  readonly usersController?: UsersController | undefined;
  readonly auditController?: AuditController | undefined;
  readonly adminController?: AdminController | undefined;
  readonly vaultController?: VaultController | undefined;
  readonly contactsController?: ContactsController | undefined;
  readonly claimsController?: ClaimsController | undefined;
  readonly releasesController?: ReleasesController | undefined;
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
      revealRateLimiter,
      uploadRateLimiter,
      claimSubmitLimiter,
      authController,
      mfaController,
      usersController,
      auditController,
      adminController,
      vaultController,
      contactsController,
      claimsController,
      releasesController,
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

    if (usersController) {
      apiV1.use('/me', createUsersRouter({ controller: usersController, authenticateFull }));
    }
    if (auditController) {
      apiV1.use('/audit', createMyAuditRouter({ controller: auditController, authenticateFull }));
      apiV1.use(
        '/admin/audit',
        createAdminAuditRouter({ controller: auditController, authenticateFull }),
      );
    }
    if (adminController) {
      apiV1.use(
        '/admin',
        createAdminRouter({ controller: adminController, authenticateFull, requireStepUp }),
      );
    }
    if (vaultController) {
      apiV1.use(
        '/asset-categories',
        createVaultCategoriesRouter({ controller: vaultController, authenticateFull }),
      );
      apiV1.use(
        '/assets',
        createAssetsRouter({
          controller: vaultController,
          authenticateFull,
          requireStepUp,
          revealRateLimiter: revealRateLimiter ?? authIpLimiter,
          uploadRateLimiter: uploadRateLimiter ?? authIpLimiter,
          maxUploadMb: deps.config.MAX_UPLOAD_MB,
        }),
      );
    }
    if (contactsController) {
      apiV1.use(
        '/contacts',
        createContactsRouter({ controller: contactsController, authenticateFull }),
      );
      apiV1.use(
        '/me',
        createDesignationsRouter({ controller: contactsController, authenticateFull }),
      );
      apiV1.use(
        '/assets',
        createAssetGrantsSubRouter({ controller: contactsController, authenticateFull }),
      );
      apiV1.use(
        '/grants',
        createGrantsRouter({ controller: contactsController, authenticateFull, requireStepUp }),
      );
    }
    if (claimsController) {
      apiV1.use('/me', createMeClaimsRouter({ controller: claimsController, authenticateFull }));
      apiV1.use(
        '/claims',
        createClaimsRouter({
          controller: claimsController,
          authenticateFull,
          requireStepUp,
          claimSubmitLimiter: claimSubmitLimiter ?? authIpLimiter,
          uploadRateLimiter: uploadRateLimiter ?? authIpLimiter,
          maxUploadMb: deps.config.MAX_UPLOAD_MB,
        }),
      );
      apiV1.use(
        '/verifier',
        createVerifierRouter({ controller: claimsController, authenticateFull, requireStepUp }),
      );
    }
    if (releasesController) {
      apiV1.use(
        '/releases',
        createReleasesRouter({
          controller: releasesController,
          authenticateFull,
          requireStepUp,
          revealRateLimiter: revealRateLimiter ?? authIpLimiter,
        }),
      );
    }
  }

  if (deps.registerExtraRoutes) {
    deps.registerExtraRoutes(apiV1);
  }

  app.use('/api/v1', apiV1);

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.logger));

  return app;
}
