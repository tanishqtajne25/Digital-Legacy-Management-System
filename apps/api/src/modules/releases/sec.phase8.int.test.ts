import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import { generateSync } from 'otplib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/env.js';
import { type AppContainer, createContainer } from '../../container.js';
import {
  processExpireReleases,
  processWaitingPeriodReleases,
} from '../../jobs/release-lifecycle.job.js';
import { processPendingNotifications } from '../../jobs/send-notifications.job.js';
import { processVerifyDocumentJob } from '../../jobs/verify-document.job.js';
import { FakeClock } from '../../lib/clock.js';
import { hashPassword } from '../../lib/crypto/index.js';
import { FakeMailSender } from '../../lib/mail/mail-sender.js';
import {
  OcrDocumentVerifier,
  QrDocumentVerifier,
  SignatureDocumentVerifier,
} from '../../lib/verification/verifiers.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function extractSecretFromOtpauth(uri: string): string {
  const parsed = new URL(uri);
  const secret = parsed.searchParams.get('secret');
  if (!secret) {
    throw new Error('Missing secret in otpauth URI');
  }
  return secret;
}

describe('Phase 8 Policy Engine, Releases, Jobs & Evidence (§11 DoD)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let mailSender: FakeMailSender;
  let app: ReturnType<typeof createApp>;

  const createdUserIds: string[] = [];
  const createdEmails: string[] = [];
  const createdStorageKeys: string[] = [];

  let ownerId = '';
  let ownerSid = '';
  let ownerEmail = '';
  const ownerPassword = 'cobalt-harbor-lantern-8821';
  let ownerTotpSecret = '';
  let ownerToken = '';

  let claimantId = '';
  let claimantSid = '';
  let claimantEmail = '';
  let claimantToken = '';

  let verifierId = '';
  let verifierSid = '';
  let verifierToken = '';
  let contactId = '';
  let asset1Id = '';
  let asset2Id = '';
  let asset1FileId = '';

  const DAY_MS = 24 * 60 * 60 * 1000;

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    clock = new FakeClock(new Date('2026-12-13T10:00:00.000Z'));
    mailSender = new FakeMailSender();

    const config = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      PORT: '3000',
      WEB_ORIGIN: 'http://localhost:5173',
      DATABASE_URL:
        process.env['TEST_DATABASE_URL'] ??
        'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test?schema=public',
      MIGRATION_DATABASE_URL:
        process.env['TEST_MIGRATION_DATABASE_URL'] ??
        'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test?schema=public',
      REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
      JWT_PRIVATE_KEY_PEM: privateKey,
      JWT_PUBLIC_KEY_PEM: publicKey,
      JWT_ISSUER: 'digital-legacy-platform',
      JWT_AUDIENCE: 'digital-legacy-api',
      ACCESS_TOKEN_TTL_SEC: '600',
      REFRESH_TOKEN_TTL_DAYS: '14',
      KEK_CURRENT_VERSION: '1',
      KEK_V1: Buffer.alloc(32, 9).toString('base64'),
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      MAIL_FROM: 'no-reply@legacy.local',
      STORAGE_DIR: './storage-test-phase8',
      MAX_UPLOAD_MB: '10',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'silent',
    });

    container = createContainer(config, {
      clock,
      mailSender,
      globalPoints: 5000,
      authIpPoints: 1000,
      loginAccountPoints: 1000,
      rateLimitPrefix: `rl-p8-${String(Date.now())}`,
      documentVerifiers: [
        new OcrDocumentVerifier(async () => Promise.resolve('Synthetic Certificate OK')),
        new QrDocumentVerifier(),
        new SignatureDocumentVerifier(),
      ],
      jobEnqueuer: {
        enqueueVerifyDocument(): Promise<void> {
          return Promise.resolve();
        },
      },
    });

    app = createApp({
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

    const roles = await container.prisma.role.findMany();
    const roleMap = new Map(roles.map((r) => [r.name, r.id]));
    const userRoleId = roleMap.get('USER');
    const verifierRoleId = roleMap.get('VERIFIER');
    if (!userRoleId || !verifierRoleId) {
      throw new Error('Missing USER or VERIFIER roles');
    }

    // Create owner with real Argon2id password + enroll real TOTP MFA (provisions VK)
    ownerId = randomUUID();
    ownerEmail = `p8-owner-${ownerId}@test.example`;
    createdUserIds.push(ownerId);
    createdEmails.push(ownerEmail);

    const ownerHash = await hashPassword(ownerPassword);
    const ownerPreSid = randomUUID();
    ownerSid = ownerPreSid;
    await container.prisma.user.create({
      data: {
        id: ownerId,
        email: ownerEmail,
        passwordHash: ownerHash,
        fullName: 'Synthetic Phase8 Owner',
        status: 'ACTIVE',
        waitingPeriodDays: 7,
        emailVerifiedAt: clock.now(),
        userRoles: { create: [{ roleId: userRoleId }] },
        sessions: { create: [{ id: ownerPreSid, mfaAt: null }] },
      },
    });

    const ownerPreToken = await container.jwtService.signAccessToken({
      userId: ownerId,
      sessionId: ownerPreSid,
      amr: ['pwd'],
      now: clock.now(),
    });

    const setupRes = await request(app)
      .post('/api/v1/me/mfa/setup')
      .set('Authorization', `Bearer ${ownerPreToken}`)
      .send({})
      .expect(200);
    ownerTotpSecret = extractSecretFromOtpauth(
      (setupRes.body as { data: { otpauthUri: string } }).data.otpauthUri,
    );

    const enableCode = generateSync({
      secret: ownerTotpSecret,
      epoch: Math.floor(clock.now().getTime() / 1000),
    });
    const enableRes = await request(app)
      .post('/api/v1/me/mfa/enable')
      .set('Authorization', `Bearer ${ownerPreToken}`)
      .send({ code: enableCode })
      .expect(200);
    ownerToken = (enableRes.body as { data: { accessToken: string } }).data.accessToken;

    // Create claimant and verifier actors
    const createSimpleActor = async (tag: string, roleIds: readonly number[]) => {
      const uid = randomUUID();
      const sid = randomUUID();
      const email = `p8-${tag}-${uid}@test.example`;
      createdUserIds.push(uid);
      createdEmails.push(email);
      await container.prisma.user.create({
        data: {
          id: uid,
          email,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: `Synthetic ${tag}`,
          status: 'ACTIVE',
          emailVerifiedAt: clock.now(),
          userRoles: { create: roleIds.map((roleId) => ({ roleId })) },
          sessions: { create: [{ id: sid, mfaAt: clock.now() }] },
        },
      });
      const token = await container.jwtService.signAccessToken({
        userId: uid,
        sessionId: sid,
        amr: ['pwd', 'mfa'],
        now: clock.now(),
      });
      return { uid, sid, email, token };
    };

    const claimant = await createSimpleActor('claimant', [userRoleId]);
    claimantId = claimant.uid;
    claimantSid = claimant.sid;
    claimantEmail = claimant.email;
    claimantToken = claimant.token;

    const verifier = await createSimpleActor('verifier', [userRoleId, verifierRoleId]);
    verifierId = verifier.uid;
    verifierSid = verifier.sid;
    verifierToken = verifier.token;

    // Owner creates two vault assets, attaches a file to asset1, creates contact and grants
    const cat = await container.prisma.assetCategory.findFirstOrThrow();
    const a1Res = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: cat.id,
        name: 'Primary Checking Account',
        secret: { identifier: 'acct-001', notes: 'Bank safe code 9921' },
      })
      .expect(201);
    asset1Id = (a1Res.body as { data: { id: string } }).data.id;

    const uploadAssetFileRes = await request(app)
      .post(`/api/v1/assets/${asset1Id}/files`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', VALID_PNG, { filename: 'bank-key.png', contentType: 'image/png' })
      .expect(201);
    asset1FileId = (uploadAssetFileRes.body as { data: { id: string } }).data.id;
    const afRow = await container.prisma.assetFile.findUniqueOrThrow({
      where: { id: asset1FileId },
      select: { storageKey: true },
    });
    createdStorageKeys.push(afRow.storageKey);

    const a2Res = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: cat.id,
        name: 'Staged Brokerage Account',
        secret: { identifier: 'broker-002', notes: 'Wait 3 days after release' },
      })
      .expect(201);
    asset2Id = (a2Res.body as { data: { id: string } }).data.id;

    const cRes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Phase8 Beneficiary',
        email: claimantEmail,
        relationship: 'SPOUSE',
      })
      .expect(201);
    contactId = (cRes.body as { data: { id: string } }).data.id;

    // DEATH grants (asset1 immediate)
    await request(app)
      .post(`/api/v1/assets/${asset1Id}/grants`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ contactId, trigger: 'DEATH', delayDays: 0 })
      .expect(201);

    // INCAPACITY staged grants: asset1 immediate for 5d, asset2 delayed 2d for 4d (ends day 6)
    await request(app)
      .post(`/api/v1/assets/${asset1Id}/grants`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ contactId, trigger: 'INCAPACITY', delayDays: 0, accessDays: 5 })
      .expect(201);
    await request(app)
      .post(`/api/v1/assets/${asset2Id}/grants`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ contactId, trigger: 'INCAPACITY', delayDays: 2, accessDays: 4 })
      .expect(201);
  });

  afterAll(async () => {
    const pkgs = await container.prisma.evidencePackage.findMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
      select: { storageKey: true },
    });
    for (const p of pkgs) {
      createdStorageKeys.push(p.storageKey);
    }
    const cDocs = await container.prisma.claimDocument.findMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
      select: { storageKey: true },
    });
    for (const d of cDocs) {
      createdStorageKeys.push(d.storageKey);
    }

    for (const key of createdStorageKeys) {
      await container.storageService.delete(key);
    }

    await container.prisma.evidencePackage.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.release.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.documentVerification.deleteMany({
      where: { claimDocument: { claim: { contact: { ownerId: { in: createdUserIds } } } } },
    });
    await container.prisma.claimDocument.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.claim.deleteMany({
      where: { contact: { ownerId: { in: createdUserIds } } },
    });
    await container.prisma.assetGrant.deleteMany({
      where: { contact: { ownerId: { in: createdUserIds } } },
    });
    await container.prisma.notification.deleteMany({
      where: { recipientEmail: { in: createdEmails } },
    });
    await container.prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });

    await rm(path.resolve(import.meta.dirname, '../../../../storage-test-phase8'), {
      recursive: true,
      force: true,
    });
    await container.close();
  });

  async function refreshActorSessionsAndTokens(): Promise<void> {
    const now = clock.now();
    ownerSid = randomUUID();
    claimantSid = randomUUID();
    verifierSid = randomUUID();
    await container.prisma.session.createMany({
      data: [
        { id: ownerSid, userId: ownerId, mfaAt: now },
        { id: claimantSid, userId: claimantId, mfaAt: now },
        { id: verifierSid, userId: verifierId, mfaAt: now },
      ],
    });
    ownerToken = await container.jwtService.signAccessToken({
      userId: ownerId,
      sessionId: ownerSid,
      amr: ['pwd', 'mfa'],
      now,
    });
    claimantToken = await container.jwtService.signAccessToken({
      userId: claimantId,
      sessionId: claimantSid,
      amr: ['pwd', 'mfa'],
      now,
    });
    verifierToken = await container.jwtService.signAccessToken({
      userId: verifierId,
      sessionId: verifierSid,
      amr: ['pwd', 'mfa'],
      now,
    });
  }

  async function submitAndApproveClaim(trigger: 'DEATH' | 'INCAPACITY'): Promise<string> {
    await refreshActorSessionsAndTokens();
    const createRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger })
      .expect(201);
    const claimId = (createRes.body as { data: { id: string } }).data.id;

    await request(app)
      .post(`/api/v1/claims/${claimId}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', trigger === 'DEATH' ? 'DEATH_CERTIFICATE' : 'MEDICAL_CERTIFICATE')
      .attach('file', VALID_PNG, { filename: 'cert.png', contentType: 'image/png' })
      .expect(201);

    await request(app)
      .post(`/api/v1/claims/${claimId}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);

    await processVerifyDocumentJob({
      claimId,
      prisma: container.prisma,
      storage: container.storageService,
      keyWrapper: container.keyWrapper,
      verifiers: container.documentVerifiers,
      audit: container.auditLogger,
      clock: container.clock,
      logger: container.logger,
    });

    await request(app)
      .post(`/api/v1/verifier/claims/${claimId}/approve`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: 'Approved for waiting period' })
      .expect(200);

    return claimId;
  }

  it('(a) death scenario + (e) idempotency: release after waiting period, decrypt secret + file, download evidence PDF', async () => {
    const claimId = await submitAndApproveClaim('DEATH');

    // Before waiting period ends, waiting-period job releases 0 claims
    const earlyCount = await processWaitingPeriodReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });
    expect(earlyCount).toBe(0);

    // Advance clock past 7-day waiting period -> releases created and evidence generated
    clock.advanceByMs(8 * DAY_MS);
    await refreshActorSessionsAndTokens();

    const releasedCount = await processWaitingPeriodReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });
    expect(releasedCount).toBe(1);

    // Running again is idempotent (0 new releases)
    const secondRunCount = await processWaitingPeriodReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });
    expect(secondRunCount).toBe(0);

    // Beneficiary lists releases, reveals secret & downloads encrypted attachment
    const relListRes = await request(app)
      .get('/api/v1/releases')
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    const items = (
      relListRes.body as {
        data: Array<{ id: string; claimId: string; assetName: string; isCurrentlyActive: boolean }>;
      }
    ).data;
    const deathRel = items.find((r) => r.claimId === claimId);
    expect(deathRel?.assetName).toBe('Primary Checking Account');
    expect(deathRel?.isCurrentlyActive).toBe(true);

    // Refresh claimant session on current clock for +StepUp
    await refreshActorSessionsAndTokens();

    const revealRes = await request(app)
      .post(`/api/v1/releases/${deathRel?.id ?? ''}/reveal`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({})
      .expect(200);
    expect(
      (
        revealRes.body as {
          data: { secret: { notes: string }; files: Array<{ id: string }> };
        }
      ).data.secret.notes,
    ).toBe('Bank safe code 9921');

    const dlRes = await request(app)
      .get(`/api/v1/releases/${deathRel?.id ?? ''}/files/${asset1FileId}`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    expect(dlRes.headers['content-disposition']).toContain('attachment; filename="bank-key.png"');
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(dlRes.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(Buffer.from(dlRes.body as Buffer), VALID_PNG)).toBe(0);

    // Evidence PDF download
    const evRes = await request(app)
      .get(`/api/v1/claims/${claimId}/evidence`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    expect(evRes.headers['content-type']).toContain('application/pdf');
    expect(
      Buffer.from(evRes.body as Buffer)
        .subarray(0, 5)
        .toString('utf8'),
    ).toBe('%PDF-');
  });

  it('(c) owner full-MFA login during waiting period auto-contests and manual contest/revoke work', async () => {
    const contestedByLoginId = await submitAndApproveClaim('INCAPACITY');

    // Owner checks /me/claims-against-me
    const againstMeRes = await request(app)
      .get('/api/v1/me/claims-against-me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(
      (againstMeRes.body as { data: Array<{ id: string; status: string }> }).data.some(
        (c) => c.id === contestedByLoginId && c.status === 'WAITING_PERIOD',
      ),
    ).toBe(true);

    // Owner completes a full-MFA login -> auto-contests WAITING_PERIOD claim
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: ownerEmail, password: ownerPassword })
      .expect(200);
    const mfaToken = (loginRes.body as { data: { mfaToken: string } }).data.mfaToken;

    const totpCode = generateSync({
      secret: ownerTotpSecret,
      epoch: Math.floor(clock.now().getTime() / 1000),
    });
    const mfaRes = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken, code: totpCode })
      .expect(200);
    ownerToken = (mfaRes.body as { data: { accessToken: string } }).data.accessToken;

    const autoContestedClaim = await container.prisma.claim.findUniqueOrThrow({
      where: { id: contestedByLoginId },
      select: { status: true },
    });
    expect(autoContestedClaim.status).toBe('CONTESTED');

    // Flush notifications -> claimant & owner notified of contest
    await processPendingNotifications({
      prisma: container.prisma,
      mailSender,
      clock,
      logger: container.logger,
      webOrigin: container.config.WEB_ORIGIN,
    });
    expect(mailSender.sent.some((m) => m.to === claimantEmail)).toBe(true);

    // Now test manual POST /claims/:id/contest (+StepUp)
    const manualContestId = await submitAndApproveClaim('INCAPACITY');
    await request(app)
      .post(`/api/v1/claims/${manualContestId}/contest`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'I am alive and well' })
      .expect(200);
    const cManual = await container.prisma.claim.findUniqueOrThrow({
      where: { id: manualContestId },
      select: { status: true },
    });
    expect(cManual.status).toBe('CONTESTED');
  });

  it('(b) & (d) staged incapacity grants release at different times, expire -> EXPIRED, and revoke ("I\'m back") blocks access', async () => {
    const incClaimId = await submitAndApproveClaim('INCAPACITY');

    // Advance past 7-day waiting period -> RELEASED
    clock.advanceByMs(8 * DAY_MS);
    await refreshActorSessionsAndTokens();
    await processWaitingPeriodReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });

    // At T=0 after release: asset1 (delay 0, 5d) is active; asset2 (delay 2d, 4d) is NOT yet active!
    const listT0 = await request(app)
      .get('/api/v1/releases')
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    const relsT0 = (
      listT0.body as {
        data: Array<{ id: string; claimId: string; assetId: string; isCurrentlyActive: boolean }>;
      }
    ).data.filter((r) => r.claimId === incClaimId);

    const rel1 = relsT0.find((r) => r.assetId === asset1Id);
    const rel2 = relsT0.find((r) => r.assetId === asset2Id);
    expect(rel1?.isCurrentlyActive).toBe(true);
    expect(rel2?.isCurrentlyActive).toBe(false);

    await refreshActorSessionsAndTokens();

    // Reveal rel2 fails (403) before delayDays elapses; rel1 succeeds (200)
    await request(app)
      .post(`/api/v1/releases/${rel2?.id ?? ''}/reveal`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({})
      .expect(403);
    await request(app)
      .post(`/api/v1/releases/${rel1?.id ?? ''}/reveal`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({})
      .expect(200);

    // Advance 3 days -> rel2 (delay 2d..6d) is now active!
    clock.advanceByMs(3 * DAY_MS);
    await refreshActorSessionsAndTokens();
    await container.prisma.session.updateMany({
      where: { userId: claimantId },
      data: { mfaAt: clock.now() },
    });
    const rel2RevealRes = await request(app)
      .post(`/api/v1/releases/${rel2?.id ?? ''}/reveal`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({})
      .expect(200);
    expect((rel2RevealRes.body as { data: { secret: { notes: string } } }).data.secret.notes).toBe(
      'Wait 3 days after release',
    );

    // Advance another 5 days (now T+8d > 6d max expiry) -> expire-releases marks claim EXPIRED
    clock.advanceByMs(5 * DAY_MS);
    await refreshActorSessionsAndTokens();
    const expiredCount = await processExpireReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });
    expect(expiredCount).toBe(1);

    // Second run is idempotent (0)
    expect(
      await processExpireReleases({
        prisma: container.prisma,
        storage: container.storageService,
        audit: container.auditLogger,
        clock,
        logger: container.logger,
      }),
    ).toBe(0);

    // Access denied (403) after expiry
    await refreshActorSessionsAndTokens();
    await request(app)
      .post(`/api/v1/releases/${rel2?.id ?? ''}/reveal`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({})
      .expect(403);

    // Terminal EXPIRED -> manual revoke fails with 409 CLAIM_INVALID_TRANSITION
    const lateRevokeFresh = await request(app)
      .post(`/api/v1/claims/${incClaimId}/revoke`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Too late' });
    expect(lateRevokeFresh.status).toBe(409);
    expect((lateRevokeFresh.body as { code: string }).code).toBe(
      ERROR_CODES.CLAIM_INVALID_TRANSITION,
    );

    // Fresh INCAPACITY claim released -> manual revoke ("I'm back") -> REVOKED + access blocked
    const revokeClaimId = await submitAndApproveClaim('INCAPACITY');
    clock.advanceByMs(8 * DAY_MS);
    await refreshActorSessionsAndTokens();
    await processWaitingPeriodReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });

    await refreshActorSessionsAndTokens();
    const revokeRes = await request(app)
      .post(`/api/v1/claims/${revokeClaimId}/revoke`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: "I'm back and recovered" })
      .expect(200);
    expect((revokeRes.body as { data: { status: string } }).data.status).toBe('REVOKED');

    const revokedList = await request(app)
      .get('/api/v1/releases')
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    const revokedRel = (
      revokedList.body as {
        data: Array<{ id: string; claimId: string; isCurrentlyActive: boolean }>;
      }
    ).data.find((r) => r.claimId === revokeClaimId);
    expect(revokedRel?.isCurrentlyActive).toBe(false);

    // Fresh INCAPACITY claim released -> automatic revoke on owner full-MFA login
    const autoRevokeClaimId = await submitAndApproveClaim('INCAPACITY');
    clock.advanceByMs(8 * DAY_MS);
    await refreshActorSessionsAndTokens();
    await processWaitingPeriodReleases({
      prisma: container.prisma,
      storage: container.storageService,
      audit: container.auditLogger,
      clock,
      logger: container.logger,
    });

    const autoLoginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: ownerEmail, password: ownerPassword })
      .expect(200);
    const autoMfaToken = (autoLoginRes.body as { data: { mfaToken: string } }).data.mfaToken;
    const autoTotpCode = generateSync({
      secret: ownerTotpSecret,
      epoch: Math.floor(clock.now().getTime() / 1000),
    });
    const autoMfaRes = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: autoMfaToken, code: autoTotpCode })
      .expect(200);
    ownerToken = (autoMfaRes.body as { data: { accessToken: string } }).data.accessToken;

    const autoRevokedClaim = await container.prisma.claim.findUniqueOrThrow({
      where: { id: autoRevokeClaimId },
      select: { status: true },
    });
    expect(autoRevokedClaim.status).toBe('REVOKED');
  });
});
