import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { createApp } from '../../apps/api/src/app.js';
import { parseEnv } from '../../apps/api/src/config/env.js';
import { type AppContainer, createContainer } from '../../apps/api/src/container.js';
import {
  processExpireReleases,
  processWaitingPeriodReleases,
} from '../../apps/api/src/jobs/release-lifecycle.job.js';
import { processPendingNotifications } from '../../apps/api/src/jobs/send-notifications.job.js';
import { processVerifyDocumentJob } from '../../apps/api/src/jobs/verify-document.job.js';
import { FakeMailSender } from '../../apps/api/src/lib/mail/mail-sender.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

async function main(): Promise<void> {
  const storageDir = path.join(os.tmpdir(), `legacy-e2e-${randomUUID()}`);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- isolated temp dir created under os.tmpdir()
  await mkdir(storageDir, { recursive: true });

  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const dbUrl =
    process.env['E2E_DATABASE_URL'] ??
    process.env['DATABASE_URL'] ??
    'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test?schema=public';
  const migrationUrl =
    process.env['MIGRATION_DATABASE_URL'] ??
    'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test?schema=public';

  const config = parseEnv({
    NODE_ENV: 'test',
    PORT: '3100',
    WEB_ORIGIN: 'http://localhost:4173',
    DATABASE_URL: dbUrl,
    MIGRATION_DATABASE_URL: migrationUrl,
    REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    JWT_PRIVATE_KEY_PEM: privateKey,
    JWT_PUBLIC_KEY_PEM: publicKey,
    JWT_ISSUER: 'digital-legacy-e2e',
    JWT_AUDIENCE: 'digital-legacy-api',
    ACCESS_TOKEN_TTL_SEC: '600',
    REFRESH_TOKEN_TTL_DAYS: '14',
    KEK_CURRENT_VERSION: '1',
    KEK_V1: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    SMTP_USER: '',
    SMTP_PASS: '',
    MAIL_FROM: 'e2e@legacy.example',
    STORAGE_DIR: storageDir,
    MAX_UPLOAD_MB: '10',
    TRUST_PROXY: 'false',
    LOG_LEVEL: 'warn',
  });

  const mailSender = new FakeMailSender();
  const enqueuedClaimIds: string[] = [];

  const container: AppContainer = createContainer(config, {
    mailSender,
    rateLimitPrefix: `e2e-${randomUUID().slice(0, 8)}`,
    globalPoints: 1000,
    authIpPoints: 500,
    loginAccountPoints: 500,
    jobEnqueuer: {
      enqueueVerifyDocument: (claimId: string) => {
        enqueuedClaimIds.push(claimId);
        return Promise.resolve();
      },
    },
  });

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

  const apiServer = app.listen(3100, () => {
    console.info('[e2e] API listening on :3100');
  });

  // Loopback-only control server for deterministic worker/time/mail test orchestration
  const controlServer = createServer((req, res) => {
    void (async () => {
      try {
        const url = req.url ?? '/';

        if (req.method === 'GET' && url === '/emails') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ emails: mailSender.sent }));
          return;
        }

        if (req.method === 'POST' && url === '/jobs/run') {
          while (enqueuedClaimIds.length > 0) {
            const claimId = enqueuedClaimIds.shift();
            if (claimId) {
              await processVerifyDocumentJob({
                prisma: container.prisma,
                keyWrapper: container.keyWrapper,
                storage: container.storageService,
                verifiers: container.documentVerifiers,
                audit: container.auditLogger,
                clock: container.clock,
                logger: container.logger,
                claimId,
              });
            }
          }
          const notifications = await processPendingNotifications({
            prisma: container.prisma,
            mailSender,
            clock: container.clock,
            logger: container.logger,
            webOrigin: config.WEB_ORIGIN,
          });
          const released = await processWaitingPeriodReleases({
            prisma: container.prisma,
            storage: container.storageService,
            audit: container.auditLogger,
            clock: container.clock,
            logger: container.logger,
          });
          const expired = await processExpireReleases({
            prisma: container.prisma,
            storage: container.storageService,
            audit: container.auditLogger,
            clock: container.clock,
            logger: container.logger,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ notifications, released, expired }));
          return;
        }

        const fastForwardMatch = /^\/claims\/([^/]+)\/fast-forward-wait$/.exec(url);
        if (req.method === 'POST' && fastForwardMatch?.[1]) {
          await container.prisma.claim.update({
            where: { id: fastForwardMatch[1] },
            data: { waitingPeriodEndsAt: new Date(Date.now() - 60_000) },
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        const grantRoleMatch = /^\/users\/grant-role$/.exec(url);
        if (req.method === 'POST' && grantRoleMatch) {
          let body = '';
          for await (const chunk of req) {
            body += String(chunk);
          }
          const parsed = JSON.parse(body) as { email: string; role: 'VERIFIER' | 'ADMIN' };
          const user = await container.prisma.user.findUniqueOrThrow({
            where: { email: parsed.email.toLowerCase() },
          });
          const roleRow = await container.prisma.role.findUniqueOrThrow({
            where: { name: parsed.role },
          });
          await container.prisma.userRole.upsert({
            where: { userId_roleId: { userId: user.id, roleId: roleRow.id } },
            update: {},
            create: { userId: user.id, roleId: roleRow.id },
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ userId: user.id }));
          return;
        }

        const expireRelMatch = /^\/releases\/([^/]+)\/expire-now$/.exec(url);
        if (req.method === 'POST' && expireRelMatch?.[1]) {
          await container.prisma.release.update({
            where: { id: expireRelMatch[1] },
            data: { expiresAt: new Date(Date.now() - 60_000) },
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        res.writeHead(404);
        res.end('Not found');
      } catch (err: unknown) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'E2E error' }));
      }
    })();
  });

  controlServer.listen(3101, '127.0.0.1', () => {
    console.info('[e2e] Control endpoint listening on :3101');
  });

  const shutdown = (): void => {
    controlServer.close();
    apiServer.close(() => {
      void container
        .close()
        .then(() => rm(storageDir, { recursive: true, force: true }))
        .finally(() => process.exit(0));
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
