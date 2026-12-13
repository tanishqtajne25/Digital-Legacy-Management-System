import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createContainer } from './container.js';

function startServer(): void {
  const config = loadConfig();
  const container = createContainer(config);
  const app = createApp({
    config: container.config,
    logger: container.logger,
    readiness: container.readiness,
    globalRateLimiter: container.globalRateLimiter,
    authWiring: {
      clock: container.clock,
      jwtService: container.jwtService,
      sessionStore: container.sessionStore,
      authIpLimiter: container.authIpLimiter,
      loginAccountLimiter: container.loginAccountLimiter,
      revealRateLimiter: container.revealRateLimiter,
      uploadRateLimiter: container.uploadRateLimiter,
      claimSubmitLimiter: container.claimSubmitLimiter,
      authController: container.authController,
      mfaController: container.mfaController,
      usersController: container.usersController,
      auditController: container.auditController,
      adminController: container.adminController,
      vaultController: container.vaultController,
      contactsController: container.contactsController,
      claimsController: container.claimsController,
      releasesController: container.releasesController,
    },
  });

  const server = app.listen(config.PORT, () => {
    container.logger.info({ port: config.PORT, env: config.NODE_ENV }, 'API server listening');
  });

  const shutdown = (signal: string): void => {
    container.logger.info({ signal }, 'Shutting down API server');
    server.close((closeErr) => {
      if (closeErr) {
        container.logger.error({ err: closeErr }, 'Error closing HTTP server');
      }
      container
        .close()
        .then(() => process.exit(closeErr ? 1 : 0))
        .catch((err: unknown) => {
          container.logger.error({ err }, 'Error closing container resources');
          process.exit(1);
        });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('uncaughtException', (err: Error) => {
    container.logger.fatal({ err }, 'Uncaught exception; exiting');
    process.exit(1);
  });

  process.on('unhandledRejection', (reason: unknown) => {
    container.logger.fatal({ err: reason }, 'Unhandled rejection; exiting');
    process.exit(1);
  });
}

startServer();
