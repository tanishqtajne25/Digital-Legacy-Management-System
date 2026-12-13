import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import QRCode from 'qrcode';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/env.js';
import { type AppContainer, createContainer } from '../../container.js';
import { processPendingNotifications } from '../../jobs/send-notifications.job.js';
import { processVerifyDocumentJob } from '../../jobs/verify-document.job.js';
import { FakeClock } from '../../lib/clock.js';
import { FakeMailSender } from '../../lib/mail/mail-sender.js';
import {
  OcrDocumentVerifier,
  QrDocumentVerifier,
  SignatureDocumentVerifier,
  buildSignedQrCanonicalPayload,
} from '../../lib/verification/verifiers.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

describe('Phase 7 Claims & Verification (SEC-FILE-06, SEC-RATE-04, SEC-AUTHZ-04)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let mailSender: FakeMailSender;
  let app: ReturnType<typeof createApp>;

  const createdUserIds: string[] = [];
  const createdIssuerIds: string[] = [];
  const createdStorageKeys: string[] = [];
  const enqueuedClaimIds: string[] = [];

  let issuerId = '';
  let issuerName = '';
  let issuerPrivateKeyPem = '';

  let ownerId = '';
  let ownerEmail = '';
  let ownerToken = '';
  let contactId = '';

  let claimantEmail = '';
  let claimantToken = '';

  let otherUserToken = '';
  let unverifiedToken = '';

  let verifierId = '';
  let verifierToken = '';
  let verifierStaleToken = '';
  let verifierAdminToken = '';
  let ownerVerifierToken = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const issuerKeys = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    issuerPrivateKeyPem = issuerKeys.privateKey;
    issuerName = `Synthetic Municipal Registrar ${randomUUID().slice(0, 8)}`;

    clock = new FakeClock(new Date('2026-12-12T15:30:00.000Z'));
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
      STORAGE_DIR: './storage-test-claims',
      MAX_UPLOAD_MB: '10',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'silent',
    });

    container = createContainer(config, {
      clock,
      mailSender,
      globalPoints: 5000,
      authIpPoints: 1000,
      rateLimitPrefix: `rl-claims-${String(Date.now())}`,
      loginAccountPoints: 1000,
      documentVerifiers: [
        new OcrDocumentVerifier(async () =>
          Promise.resolve('DEATH CERTIFICATE\nName: Synthetic Owner\nCertificate No: CERT-1001'),
        ),
        new QrDocumentVerifier(),
        new SignatureDocumentVerifier(),
      ],
      jobEnqueuer: {
        enqueueVerifyDocument(claimId: string): Promise<void> {
          enqueuedClaimIds.push(claimId);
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
      },
    });

    const roles = await container.prisma.role.findMany();
    const roleMap = new Map(roles.map((r) => [r.name, r.id]));
    const userRoleId = roleMap.get('USER');
    const verifierRoleId = roleMap.get('VERIFIER');
    const adminRoleId = roleMap.get('ADMIN');
    if (!userRoleId || !verifierRoleId || !adminRoleId) {
      throw new Error('Missing seeded USER/VERIFIER/ADMIN roles');
    }

    const createActor = async (opts: {
      tag: string;
      roleIds: readonly number[];
      verified?: boolean;
      mfaAgeMs?: number;
      waitingPeriodDays?: number;
    }): Promise<{ userId: string; email: string; token: string }> => {
      const uid = randomUUID();
      const sid = randomUUID();
      const email = `${opts.tag.toLowerCase()}-${uid}@test.example`;
      createdUserIds.push(uid);

      const mfaAt = new Date(clock.now().getTime() - (opts.mfaAgeMs ?? 0));

      await container.prisma.user.create({
        data: {
          id: uid,
          email,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: `Synthetic ${opts.tag}`,
          status: 'ACTIVE',
          waitingPeriodDays: opts.waitingPeriodDays ?? 30,
          emailVerifiedAt: opts.verified === false ? null : clock.now(),
          userRoles: { create: opts.roleIds.map((roleId) => ({ roleId })) },
          sessions: { create: [{ id: sid, mfaAt }] },
        },
      });

      const token = await container.jwtService.signAccessToken({
        userId: uid,
        sessionId: sid,
        amr: ['pwd', 'mfa'],
        now: clock.now(),
      });

      return { userId: uid, email, token };
    };

    const issuerRow = await container.prisma.trustedIssuer.create({
      data: {
        name: issuerName,
        keyAlg: 'ED25519',
        publicKeyPem: issuerKeys.publicKey,
        isActive: true,
      },
    });
    issuerId = issuerRow.id;
    createdIssuerIds.push(issuerId);

    const owner = await createActor({
      tag: 'Owner',
      roleIds: [userRoleId, verifierRoleId],
      waitingPeriodDays: 14,
    });
    ownerId = owner.userId;
    ownerEmail = owner.email;
    ownerToken = owner.token;
    ownerVerifierToken = owner.token;

    const claimant = await createActor({ tag: 'Claimant', roleIds: [userRoleId] });
    claimantEmail = claimant.email;
    claimantToken = claimant.token;

    const other = await createActor({ tag: 'Other', roleIds: [userRoleId] });
    otherUserToken = other.token;

    const unverified = await createActor({
      tag: 'Unverified',
      roleIds: [userRoleId],
      verified: false,
    });
    unverifiedToken = unverified.token;

    const verifier = await createActor({
      tag: 'Verifier',
      roleIds: [userRoleId, verifierRoleId],
      mfaAgeMs: 0,
    });
    verifierId = verifier.userId;
    verifierToken = verifier.token;

    // Fresh stale MFA session for the same verifier user to test +StepUp
    const staleSid = randomUUID();
    const staleMfaAt = new Date(clock.now().getTime() - 10 * 60 * 1000);
    await container.prisma.session.create({
      data: { id: staleSid, userId: verifierId, mfaAt: staleMfaAt },
    });
    verifierStaleToken = await container.jwtService.signAccessToken({
      userId: verifierId,
      sessionId: staleSid,
      amr: ['pwd', 'mfa'],
      now: clock.now(),
    });

    const verifierAdmin = await createActor({
      tag: 'VerifierAdmin',
      roleIds: [userRoleId, verifierRoleId, adminRoleId],
    });
    verifierAdminToken = verifierAdmin.token;

    // Owner creates claimant as a designated BENEFICIARY contact
    const contactRes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Synthetic Beneficiary',
        email: claimantEmail,
        relationship: 'SIBLING',
      });
    expect(contactRes.status).toBe(201);
    contactId = (contactRes.body as { data: { id: string } }).data.id;
  });

  afterAll(async () => {
    for (const key of createdStorageKeys) {
      await container.storageService.delete(key);
    }

    await container.prisma.documentVerification.deleteMany({
      where: { claimDocument: { claim: { contact: { ownerId: { in: createdUserIds } } } } },
    });
    await container.prisma.claimDocument.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.claim.deleteMany({
      where: { contact: { ownerId: { in: createdUserIds } } },
    });
    await container.prisma.notification.deleteMany({
      where: { recipientEmail: { in: [ownerEmail, claimantEmail] } },
    });
    await container.prisma.trustedIssuer.deleteMany({
      where: { id: { in: createdIssuerIds } },
    });
    await container.prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });

    await rm(path.resolve(import.meta.dirname, '../../../../storage-test-claims'), {
      recursive: true,
      force: true,
    });
    await container.close();
  });

  async function makeSignedQrPng(certNo: string): Promise<Buffer> {
    const fields = {
      issuer: issuerName,
      certNo,
      name: 'Synthetic Owner',
      date: '2026-12-01',
    };
    const canonical = buildSignedQrCanonicalPayload(fields);
    const signature = sign(null, canonical, issuerPrivateKeyPem).toString('base64');
    return QRCode.toBuffer(JSON.stringify({ ...fields, signature }), {
      type: 'png',
      width: 240,
    });
  }

  async function makeTamperedQrPng(certNo: string): Promise<Buffer> {
    const fields = {
      issuer: issuerName,
      certNo,
      name: 'Synthetic Owner',
      date: '2026-12-01',
    };
    const canonical = buildSignedQrCanonicalPayload(fields);
    const signature = sign(null, canonical, issuerPrivateKeyPem).toString('base64');
    return QRCode.toBuffer(JSON.stringify({ ...fields, certNo: `${certNo}-TAMPERED`, signature }), {
      type: 'png',
      width: 240,
    });
  }

  it('enforces claimant verified email, prevents foreign claim creation and duplicate open claims', async () => {
    const unverifiedRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${unverifiedToken}`)
      .send({ contactId, trigger: 'DEATH' });
    expect(unverifiedRes.status).toBe(404);

    const foreignRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${otherUserToken}`)
      .send({ contactId, trigger: 'DEATH' });
    expect(foreignRes.status).toBe(404);

    const createdRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger: 'DEATH' });
    expect(createdRes.status).toBe(201);
    const claimId = (createdRes.body as { data: { id: string; status: string } }).data.id;
    expect((createdRes.body as { data: { status: string } }).data.status).toBe('DRAFT');

    // Duplicate open claim on same contact+trigger -> 409
    const dupRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger: 'DEATH' });
    expect(dupRes.status).toBe(409);

    // Submit without docs -> 422
    const emptySubmitRes = await request(app)
      .post(`/api/v1/claims/${claimId}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`);
    expect(emptySubmitRes.status).toBe(422);

    // Withdraw so subsequent tests start cleanly
    const withdrawRes = await request(app)
      .post(`/api/v1/claims/${claimId}/withdraw`)
      .set('Authorization', `Bearer ${claimantToken}`);
    expect(withdrawRes.status).toBe(200);
    expect((withdrawRes.body as { data: { status: string } }).data.status).toBe('WITHDRAWN');

    // Terminal state transition -> 409 CLAIM_INVALID_TRANSITION
    const resubmitWithdrawn = await request(app)
      .post(`/api/v1/claims/${claimId}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`);
    expect(resubmitWithdrawn.status).toBe(409);
    expect((resubmitWithdrawn.body as { code: string }).code).toBe(
      ERROR_CODES.CLAIM_INVALID_TRANSITION,
    );
  });

  it('encrypts claim documents, runs verify-document job with signed QR check, enforces SoD, StepUp & approval', async () => {
    const createRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger: 'DEATH' });
    expect(createRes.status).toBe(201);
    const claimId = (createRes.body as { data: { id: string } }).data.id;

    // Reject forged PNG upload (plain text claiming image/png)
    const forgedRes = await request(app)
      .post(`/api/v1/claims/${claimId}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'DEATH_CERTIFICATE')
      .attach('file', Buffer.from('not-a-real-png', 'utf8'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(forgedRes.status).toBe(422);

    // Upload a signed QR death certificate PNG + delete test
    const validPng = await makeSignedQrPng('CERT-1001');
    const tempUploadRes = await request(app)
      .post(`/api/v1/claims/${claimId}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'COURT_ORDER')
      .attach('file', validPng, { filename: 'temp-order.png', contentType: 'image/png' });
    expect(tempUploadRes.status).toBe(201);
    const tempDocId = (tempUploadRes.body as { data: { id: string } }).data.id;

    const delTempRes = await request(app)
      .delete(`/api/v1/claims/${claimId}/documents/${tempDocId}`)
      .set('Authorization', `Bearer ${claimantToken}`);
    expect(delTempRes.status).toBe(204);

    // Upload real signed QR certificate
    const uploadRes = await request(app)
      .post(`/api/v1/claims/${claimId}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'DEATH_CERTIFICATE')
      .attach('file', validPng, { filename: 'death-cert.png', contentType: 'image/png' });
    expect(uploadRes.status).toBe(201);
    const docId = (uploadRes.body as { data: { id: string } }).data.id;

    // Verify stored file is encrypted (not equal to raw PNG bytes) (SEC-FILE-06)
    const docRow = await container.prisma.claimDocument.findUniqueOrThrow({
      where: { id: docId },
      select: { storageKey: true, wrappedDek: true },
    });
    createdStorageKeys.push(docRow.storageKey);
    const storedBytes = await container.storageService.get(docRow.storageKey);
    expect(Buffer.compare(storedBytes, validPng)).not.toBe(0);

    // Submit claim -> SUBMITTED + job enqueued
    const submitRes = await request(app)
      .post(`/api/v1/claims/${claimId}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`);
    expect(submitRes.status).toBe(200);
    expect((submitRes.body as { data: { status: string } }).data.status).toBe('SUBMITTED');
    expect(enqueuedClaimIds).toContain(claimId);

    // Cannot upload document in SUBMITTED status -> 409 CLAIM_INVALID_TRANSITION
    const lockedUploadRes = await request(app)
      .post(`/api/v1/claims/${claimId}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'CLAIMANT_ID_PROOF')
      .attach('file', validPng, { filename: 'id.png', contentType: 'image/png' });
    expect(lockedUploadRes.status).toBe(409);
    expect((lockedUploadRes.body as { code: string }).code).toBe(
      ERROR_CODES.CLAIM_INVALID_TRANSITION,
    );

    // Run verify-document worker job -> UNDER_REVIEW + verification signals stored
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

    // Running again is idempotent (no-op once UNDER_REVIEW)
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

    // Owner viewing their own claim gets base details without verification internals
    const ownerViewRes = await request(app)
      .get(`/api/v1/claims/${claimId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerViewRes.status).toBe(200);
    expect(
      (ownerViewRes.body as { data: { status: string; documents?: unknown } }).data.status,
    ).toBe('UNDER_REVIEW');
    expect((ownerViewRes.body as { data: { documents?: unknown } }).data.documents).toBeUndefined();

    // SoD: Owner (even holding VERIFIER) and VERIFIER+ADMIN cannot review or decide the claim
    const ownerReviewRes = await request(app)
      .get(`/api/v1/verifier/claims/${claimId}`)
      .set('Authorization', `Bearer ${ownerVerifierToken}`);
    expect(ownerReviewRes.status).toBe(403);

    const adminVerifierReviewRes = await request(app)
      .get(`/api/v1/verifier/claims/${claimId}`)
      .set('Authorization', `Bearer ${verifierAdminToken}`);
    expect(adminVerifierReviewRes.status).toBe(403);

    // Independent verifier sees claim in queue & inspects verification summary
    const queueRes = await request(app)
      .get('/api/v1/verifier/claims')
      .set('Authorization', `Bearer ${verifierToken}`);
    expect(queueRes.status).toBe(200);
    const queueItems = (queueRes.body as { data: Array<{ id: string; status: string }> }).data;
    expect(queueItems.some((c) => c.id === claimId && c.status === 'UNDER_REVIEW')).toBe(true);

    const dossierRes = await request(app)
      .get(`/api/v1/verifier/claims/${claimId}`)
      .set('Authorization', `Bearer ${verifierToken}`);
    expect(dossierRes.status).toBe(200);
    const dossier = (
      dossierRes.body as {
        data: {
          status: string;
          verificationSummary: {
            advisoryOnly: boolean;
            advisoryStatus: string;
            totalDocuments: number;
          };
          documents: Array<{
            id: string;
            verifications: Array<{ id: string; method: string; result: string; details: unknown }>;
          }>;
        };
      }
    ).data;
    expect(dossier.verificationSummary.advisoryOnly).toBe(true);
    expect(dossier.verificationSummary.advisoryStatus).toBe('STRONG_PASS');
    const qrCheck = dossier.documents[0]?.verifications.find((v) => v.method === 'QR');
    expect(qrCheck?.result).toBe('PASS');
    const qrRow = await container.prisma.documentVerification.findUniqueOrThrow({
      where: { id: qrCheck?.id ?? '' },
      select: { issuerId: true },
    });
    expect(qrRow.issuerId).toBe(issuerId);

    // Verifier downloads decrypted document with strict download headers
    const dlRes = await request(app)
      .get(`/api/v1/verifier/claims/${claimId}/documents/${docId}`)
      .set('Authorization', `Bearer ${verifierToken}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-disposition']).toContain('attachment; filename="death-cert.png"');
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(dlRes.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(Buffer.from(dlRes.body as Buffer), validPng)).toBe(0);

    // Approve requires fresh step-up -> stale session gets 401 STEP_UP_REQUIRED
    const staleApproveRes = await request(app)
      .post(`/api/v1/verifier/claims/${claimId}/approve`)
      .set('Authorization', `Bearer ${verifierStaleToken}`)
      .send({ decisionNote: 'Looks authentic' });
    expect(staleApproveRes.status).toBe(401);
    expect((staleApproveRes.body as { code: string }).code).toBe(ERROR_CODES.STEP_UP_REQUIRED);

    // Fresh verifier approves -> WAITING_PERIOD with 14-day owner waitingPeriodDays snapshot
    const approveRes = await request(app)
      .post(`/api/v1/verifier/claims/${claimId}/approve`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: 'Verified QR and registrar signature' });
    expect(approveRes.status).toBe(200);
    const approvedData = (
      approveRes.body as {
        data: { status: string; waitingPeriodEndsAt: string | null };
      }
    ).data;
    expect(approvedData.status).toBe('WAITING_PERIOD');
    expect(approvedData.waitingPeriodEndsAt).toBe(
      new Date(clock.now().getTime() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    );

    // Flush email notifications and verify owner + claimant emails queued cleanly
    await processPendingNotifications({
      prisma: container.prisma,
      mailSender,
      clock: container.clock,
      logger: container.logger,
      webOrigin: container.config.WEB_ORIGIN,
    });
    expect(mailSender.sent.some((m) => m.to === ownerEmail)).toBe(true);
    expect(mailSender.sent.some((m) => m.to === claimantEmail)).toBe(true);

    // Cleanup this claim after resetting status so withdraw/next test can re-use INCAPACITY trigger or clean up
    await container.prisma.claim.update({
      where: { id: claimId },
      data: { status: 'EXPIRED' },
    });
  });

  it('supports NEEDS_INFO resubmit, duplicate content detection, and repeated rejection alerts (SEC-RATE-04)', async () => {
    // Seed 2 already-rejected INCAPACITY claims for owner/claimant so 3rd triggers repeated rejection alert
    const rejectedClaim1 = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger: 'INCAPACITY' });
    expect(rejectedClaim1.status).toBe(201);
    const r1Id = (rejectedClaim1.body as { data: { id: string } }).data.id;

    const tamperedPng = await makeTamperedQrPng('CERT-BAD-1');
    const up1 = await request(app)
      .post(`/api/v1/claims/${r1Id}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'MEDICAL_CERTIFICATE')
      .attach('file', tamperedPng, { filename: 'bad1.png', contentType: 'image/png' });
    expect(up1.status).toBe(201);
    const up1Doc = await container.prisma.claimDocument.findUniqueOrThrow({
      where: { id: (up1.body as { data: { id: string } }).data.id },
      select: { storageKey: true },
    });
    createdStorageKeys.push(up1Doc.storageKey);

    await request(app)
      .post(`/api/v1/claims/${r1Id}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    await processVerifyDocumentJob({
      claimId: r1Id,
      prisma: container.prisma,
      storage: container.storageService,
      keyWrapper: container.keyWrapper,
      verifiers: container.documentVerifiers,
      audit: container.auditLogger,
      clock: container.clock,
      logger: container.logger,
    });

    // Verify tampered QR flagged in dossier
    const badDossierRes = await request(app)
      .get(`/api/v1/verifier/claims/${r1Id}`)
      .set('Authorization', `Bearer ${verifierToken}`);
    expect(badDossierRes.status).toBe(200);
    expect(
      (
        badDossierRes.body as {
          data: { verificationSummary: { advisoryStatus: string } };
        }
      ).data.verificationSummary.advisoryStatus,
    ).toBe('FLAGGED');

    // Reject missing decisionNote -> 422
    const badReject = await request(app)
      .post(`/api/v1/verifier/claims/${r1Id}/reject`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: '' });
    expect(badReject.status).toBe(422);

    // Reject 1st
    await request(app)
      .post(`/api/v1/verifier/claims/${r1Id}/reject`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: 'Tampered QR payload' })
      .expect(200);

    // Create 2nd claim, test request-info -> resubmit with duplicate content hash -> reject 2nd
    const c2Res = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger: 'INCAPACITY' })
      .expect(201);
    const c2Id = (c2Res.body as { data: { id: string } }).data.id;

    // Upload IDENTICAL tamperedPng -> triggers duplicate-document flag across claims!
    const up2 = await request(app)
      .post(`/api/v1/claims/${c2Id}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'MEDICAL_CERTIFICATE')
      .attach('file', tamperedPng, { filename: 'reused.png', contentType: 'image/png' });
    expect(up2.status).toBe(201);
    const up2Doc = await container.prisma.claimDocument.findUniqueOrThrow({
      where: { id: (up2.body as { data: { id: string } }).data.id },
      select: { storageKey: true },
    });
    createdStorageKeys.push(up2Doc.storageKey);

    await request(app)
      .post(`/api/v1/claims/${c2Id}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    await processVerifyDocumentJob({
      claimId: c2Id,
      prisma: container.prisma,
      storage: container.storageService,
      keyWrapper: container.keyWrapper,
      verifiers: container.documentVerifiers,
      audit: container.auditLogger,
      clock: container.clock,
      logger: container.logger,
    });

    // Request info -> NEEDS_INFO
    const reqInfoRes = await request(app)
      .post(`/api/v1/verifier/claims/${c2Id}/request-info`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: 'Please attach clearer physician note' })
      .expect(200);
    expect((reqInfoRes.body as { data: { status: string } }).data.status).toBe('NEEDS_INFO');

    // In NEEDS_INFO, claimant can upload an additional document and resubmit
    const cleanPng = await makeSignedQrPng('CERT-RETRY-2');
    const up2Extra = await request(app)
      .post(`/api/v1/claims/${c2Id}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'CLAIMANT_ID_PROOF')
      .attach('file', cleanPng, { filename: 'id-proof.png', contentType: 'image/png' })
      .expect(201);
    const up2ExtraDoc = await container.prisma.claimDocument.findUniqueOrThrow({
      where: { id: (up2Extra.body as { data: { id: string } }).data.id },
      select: { storageKey: true },
    });
    createdStorageKeys.push(up2ExtraDoc.storageKey);

    await request(app)
      .post(`/api/v1/claims/${c2Id}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    await processVerifyDocumentJob({
      claimId: c2Id,
      prisma: container.prisma,
      storage: container.storageService,
      keyWrapper: container.keyWrapper,
      verifiers: container.documentVerifiers,
      audit: container.auditLogger,
      clock: container.clock,
      logger: container.logger,
    });

    const dupDossier = await request(app)
      .get(`/api/v1/verifier/claims/${c2Id}`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .expect(200);
    expect(
      (
        dupDossier.body as {
          data: { verificationSummary: { duplicateDocuments: number } };
        }
      ).data.verificationSummary.duplicateDocuments,
    ).toBeGreaterThanOrEqual(1);

    await request(app)
      .post(`/api/v1/verifier/claims/${c2Id}/reject`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: 'Duplicate invalid document reused' })
      .expect(200);

    // 3rd rejected claim triggers claim.repeated_rejections_alert
    const c3Res = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${claimantToken}`)
      .send({ contactId, trigger: 'INCAPACITY' })
      .expect(201);
    const c3Id = (c3Res.body as { data: { id: string } }).data.id;
    const up3 = await request(app)
      .post(`/api/v1/claims/${c3Id}/documents`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .field('docType', 'MEDICAL_CERTIFICATE')
      .attach('file', cleanPng, { filename: 'third.png', contentType: 'image/png' })
      .expect(201);
    const up3Doc = await container.prisma.claimDocument.findUniqueOrThrow({
      where: { id: (up3.body as { data: { id: string } }).data.id },
      select: { storageKey: true },
    });
    createdStorageKeys.push(up3Doc.storageKey);

    await request(app)
      .post(`/api/v1/claims/${c3Id}/submit`)
      .set('Authorization', `Bearer ${claimantToken}`)
      .expect(200);
    await processVerifyDocumentJob({
      claimId: c3Id,
      prisma: container.prisma,
      storage: container.storageService,
      keyWrapper: container.keyWrapper,
      verifiers: container.documentVerifiers,
      audit: container.auditLogger,
      clock: container.clock,
      logger: container.logger,
    });

    await request(app)
      .post(`/api/v1/verifier/claims/${c3Id}/reject`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .send({ decisionNote: 'Third fraudulent attempt' })
      .expect(200);

    const alertLog = await container.prisma.auditLog.findFirst({
      where: {
        entityId: ownerId,
        action: 'claim.repeated_rejections_alert',
      },
    });
    expect(alertLog).not.toBeNull();
  });
});
