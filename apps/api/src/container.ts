import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { RateLimiterRedis, type RateLimiterAbstract } from 'rate-limiter-flexible';
import type { AppConfig } from './config/env.js';
import { handleOwnerMfaPresence } from './jobs/release-lifecycle.job.js';
import { PostgresAuditLogger, type AuditLogger } from './lib/audit/audit-logger.js';
import { type Clock, SystemClock } from './lib/clock.js';
import { EnvKeyWrapper, JwtService, type KeyWrapper } from './lib/crypto/index.js';
import { createLogger } from './lib/logger.js';
import { type MailSender, NodemailerMailSender } from './lib/mail/mail-sender.js';
import {
  LocalStorageService,
  type Scanner,
  type StorageService,
  StubMalwareScanner,
} from './lib/storage/storage-service.js';
import {
  type DocumentVerifier,
  OcrDocumentVerifier,
  QrDocumentVerifier,
  SignatureDocumentVerifier,
} from './lib/verification/verifiers.js';
import type { SessionStore } from './middleware/authenticate.js';
import { AdminController } from './modules/admin/admin.controller.js';
import { AdminRepository } from './modules/admin/admin.repository.js';
import { AdminService } from './modules/admin/admin.service.js';
import { AuditController } from './modules/audit/audit.controller.js';
import { AuditRepository } from './modules/audit/audit.repository.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthRepository } from './modules/auth/auth.repository.js';
import { AuthService } from './modules/auth/auth.service.js';
import { RedisSessionStore } from './modules/auth/session-store.js';
import { ClaimsController } from './modules/claims/claims.controller.js';
import { ClaimsRepository } from './modules/claims/claims.repository.js';
import { type ClaimJobEnqueuer, ClaimsService } from './modules/claims/claims.service.js';
import { VerifierClaimsService } from './modules/claims/verifier-claims.service.js';
import { ContactsController } from './modules/contacts/contacts.controller.js';
import { ContactsRepository } from './modules/contacts/contacts.repository.js';
import { ContactsService } from './modules/contacts/contacts.service.js';
import type { ReadinessChecker } from './modules/health/health.routes.js';
import { MfaController } from './modules/mfa/mfa.controller.js';
import { MfaRepository } from './modules/mfa/mfa.repository.js';
import { MfaService } from './modules/mfa/mfa.service.js';
import { ReleasesController } from './modules/releases/releases.controller.js';
import { ReleasesRepository } from './modules/releases/releases.repository.js';
import { ReleasesService } from './modules/releases/releases.service.js';
import { UsersController } from './modules/users/users.controller.js';
import { UsersRepository } from './modules/users/users.repository.js';
import { UsersService } from './modules/users/users.service.js';
import { VaultController } from './modules/vault/vault.controller.js';
import { VaultRepository } from './modules/vault/vault.repository.js';
import { VaultService } from './modules/vault/vault.service.js';

export interface AppContainer {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly prisma: PrismaClient;
  readonly redis: Redis;
  readonly globalRateLimiter: RateLimiterAbstract;
  readonly authIpLimiter: RateLimiterAbstract;
  readonly loginAccountLimiter: RateLimiterAbstract;
  readonly revealRateLimiter: RateLimiterAbstract;
  readonly uploadRateLimiter: RateLimiterAbstract;
  readonly claimSubmitLimiter: RateLimiterAbstract;
  readonly readiness: ReadinessChecker;
  readonly keyWrapper: KeyWrapper;
  readonly jwtService: JwtService;
  readonly auditLogger: AuditLogger;
  readonly mailSender: MailSender;
  readonly storageService: StorageService;
  readonly scanner: Scanner;
  readonly documentVerifiers: readonly DocumentVerifier[];
  readonly sessionStore: SessionStore;
  readonly authController: AuthController;
  readonly mfaController: MfaController;
  readonly usersController: UsersController;
  readonly auditController: AuditController;
  readonly adminController: AdminController;
  readonly vaultController: VaultController;
  readonly contactsController: ContactsController;
  readonly claimsController: ClaimsController;
  readonly releasesController: ReleasesController;
  close(): Promise<void>;
}

/**
 * Composition root (§10.1): the only module that instantiates Prisma, Redis, and infrastructure adapters.
 */
export function createContainer(
  config: AppConfig,
  overrides?: {
    readonly clock?: Clock | undefined;
    readonly mailSender?: MailSender | undefined;
    readonly globalPoints?: number | undefined;
    readonly authIpPoints?: number | undefined;
    readonly loginAccountPoints?: number | undefined;
    readonly rateLimitPrefix?: string | undefined;
    readonly documentVerifiers?: readonly DocumentVerifier[] | undefined;
    readonly jobEnqueuer?: ClaimJobEnqueuer | undefined;
  },
): AppContainer {
  const logger = createLogger({ level: config.LOG_LEVEL });
  const clock = overrides?.clock ?? new SystemClock();

  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: config.DATABASE_URL,
      },
    },
  });

  const redis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  const rlPrefix = overrides?.rateLimitPrefix ?? 'rl';

  const globalRateLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${rlPrefix}:global`,
    points: overrides?.globalPoints ?? 200,
    duration: 60,
  });

  const authIpLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${rlPrefix}:auth:ip`,
    points: overrides?.authIpPoints ?? 30,
    duration: 60,
  });

  const loginAccountLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${rlPrefix}:auth:acct`,
    points: overrides?.loginAccountPoints ?? 20,
    duration: 900,
  });

  const revealRateLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${rlPrefix}:vault:reveal`,
    points: 30,
    duration: 60,
  });

  const uploadRateLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${rlPrefix}:vault:upload`,
    points: 20,
    duration: 60,
  });

  const claimSubmitLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${rlPrefix}:claims:submit`,
    points: 20,
    duration: 86_400,
  });

  const readiness: ReadinessChecker = {
    async checkDatabase(): Promise<void> {
      await prisma.$queryRaw`SELECT 1`;
    },
    async checkRedis(): Promise<void> {
      const pong = await redis.ping();
      if (pong !== 'PONG') {
        throw new Error('Unexpected Redis PING response');
      }
    },
  };

  const keks = new Map<number, Buffer>([[1, Buffer.from(config.KEK_V1, 'base64')]]);
  const keyWrapper = new EnvKeyWrapper(config.KEK_CURRENT_VERSION, keks);

  const jwtService = new JwtService({
    privateKeyPem: config.JWT_PRIVATE_KEY_PEM,
    publicKeyPem: config.JWT_PUBLIC_KEY_PEM,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    ttlSeconds: config.ACCESS_TOKEN_TTL_SEC,
  });

  const auditLogger = new PostgresAuditLogger(clock);
  const mailSender =
    overrides?.mailSender ??
    new NodemailerMailSender({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      user: config.SMTP_USER,
      pass: config.SMTP_PASS,
      from: config.MAIL_FROM,
    });

  const sessionStore = new RedisSessionStore(prisma, redis);

  const authRepo = new AuthRepository(prisma);
  const authService = new AuthService({
    repo: authRepo,
    audit: auditLogger,
    jwtService,
    keyWrapper,
    sessionStore,
    redis,
    clock,
    kekCurrentVersion: config.KEK_CURRENT_VERSION,
    refreshTokenTtlDays: config.REFRESH_TOKEN_TTL_DAYS,
    onFullMfaLogin: async (tx, userId, email, now, meta) => {
      await handleOwnerMfaPresence({
        tx,
        ownerUserId: userId,
        ownerEmail: email,
        now,
        audit: auditLogger,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    },
  });
  const authController = new AuthController(authService, config.REFRESH_TOKEN_TTL_DAYS);

  const mfaRepo = new MfaRepository(prisma);
  const mfaService = new MfaService({
    repo: mfaRepo,
    audit: auditLogger,
    keyWrapper,
    jwtService,
    sessionStore,
    clock,
    kekCurrentVersion: config.KEK_CURRENT_VERSION,
  });
  const mfaController = new MfaController(mfaService);

  const usersRepo = new UsersRepository(prisma);
  const usersService = new UsersService({
    repo: usersRepo,
    audit: auditLogger,
    sessionStore,
    clock,
  });
  const usersController = new UsersController(usersService);

  const auditRepo = new AuditRepository(prisma);
  const auditService = new AuditService(auditRepo);
  const auditController = new AuditController(auditService);

  const adminRepo = new AdminRepository(prisma);
  const adminService = new AdminService({
    repo: adminRepo,
    audit: auditLogger,
    sessionStore,
    clock,
  });
  const adminController = new AdminController(adminService);

  const storageService = new LocalStorageService(config.STORAGE_DIR);
  const scanner = new StubMalwareScanner();
  const vaultRepo = new VaultRepository(prisma);
  const vaultService = new VaultService({
    repo: vaultRepo,
    audit: auditLogger,
    keyWrapper,
    storage: storageService,
    scanner,
    clock,
  });
  const vaultController = new VaultController(vaultService);

  const contactsRepo = new ContactsRepository(prisma);
  const contactsService = new ContactsService({ repo: contactsRepo, audit: auditLogger });
  const contactsController = new ContactsController(contactsService);

  const documentVerifiers: readonly DocumentVerifier[] = overrides?.documentVerifiers ?? [
    new OcrDocumentVerifier(),
    new QrDocumentVerifier(),
    new SignatureDocumentVerifier(),
  ];

  const jobQueue = overrides?.jobEnqueuer
    ? null
    : new Queue('legacy-jobs', { connection: { url: config.REDIS_URL } });

  const jobEnqueuer: ClaimJobEnqueuer = overrides?.jobEnqueuer ?? {
    async enqueueVerifyDocument(claimId: string): Promise<void> {
      await jobQueue?.add('verify-document', { claimId });
    },
  };

  const claimsRepo = new ClaimsRepository(prisma);
  const claimsService = new ClaimsService({
    repo: claimsRepo,
    audit: auditLogger,
    keyWrapper,
    storage: storageService,
    scanner,
    jobEnqueuer,
    clock,
    kekCurrentVersion: config.KEK_CURRENT_VERSION,
  });
  const verifierClaimsService = new VerifierClaimsService({
    repo: claimsRepo,
    audit: auditLogger,
    keyWrapper,
    storage: storageService,
    clock,
  });
  const claimsController = new ClaimsController(claimsService, verifierClaimsService);

  const releasesRepo = new ReleasesRepository(prisma);
  const releasesService = new ReleasesService({
    repo: releasesRepo,
    audit: auditLogger,
    keyWrapper,
    storage: storageService,
    clock,
  });
  const releasesController = new ReleasesController(releasesService);

  return {
    config,
    logger,
    clock,
    prisma,
    redis,
    globalRateLimiter,
    authIpLimiter,
    loginAccountLimiter,
    revealRateLimiter,
    uploadRateLimiter,
    claimSubmitLimiter,
    readiness,
    keyWrapper,
    jwtService,
    auditLogger,
    mailSender,
    storageService,
    scanner,
    documentVerifiers,
    sessionStore,
    authController,
    mfaController,
    usersController,
    auditController,
    adminController,
    vaultController,
    contactsController,
    claimsController,
    releasesController,
    async close(): Promise<void> {
      if (jobQueue) {
        await jobQueue.close();
      }
      await prisma.$disconnect();
      await redis.quit();
    },
  };
}
