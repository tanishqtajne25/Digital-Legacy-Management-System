import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/env.js';
import { type AppContainer, createContainer } from '../../container.js';
import { processPendingNotifications } from '../../jobs/send-notifications.job.js';
import { FakeClock } from '../../lib/clock.js';
import { buildAad } from '../../lib/crypto/index.js';
import { FakeMailSender } from '../../lib/mail/mail-sender.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

describe('Phase 6 Contacts, Designations & Grants (SEC-AUTHZ-03, SEC-AUTH-07)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let mailSender: FakeMailSender;
  let app: ReturnType<typeof createApp>;

  const createdUserIds: string[] = [];
  const createdClaimIds: string[] = [];

  let ownerAId = '';
  let ownerAToken = '';
  let ownerBId = '';
  let ownerBToken = '';
  let beneficiaryEmail = '';
  let beneficiaryToken = '';
  let unverifiedToken = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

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
      STORAGE_DIR: './storage',
      MAX_UPLOAD_MB: '10',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'silent',
    });

    container = createContainer(config, {
      clock,
      mailSender,
      authIpPoints: 1000,
      loginAccountPoints: 1000,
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
        authController: container.authController,
        mfaController: container.mfaController,
        usersController: container.usersController,
        auditController: container.auditController,
        adminController: container.adminController,
        vaultController: container.vaultController,
        contactsController: container.contactsController,
      },
    });

    const createActor = async (tag: string, verified: boolean) => {
      const uid = randomUUID();
      const sid = randomUUID();
      const email = `${tag}-${uid}@test.example`;
      createdUserIds.push(uid);

      const wrappedVk = container.keyWrapper.wrap(
        randomBytes(32),
        buildAad('vk', uid, uid),
        container.config.KEK_CURRENT_VERSION,
      );

      await container.prisma.user.create({
        data: {
          id: uid,
          email,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: `Synthetic ${tag}`,
          status: 'ACTIVE',
          emailVerifiedAt: verified ? clock.now() : null,
          userRoles: { create: [{ roleId: 1 }] },
          sessions: { create: [{ id: sid, mfaAt: clock.now() }] },
          userKey: {
            create: {
              wrappedVaultKey: new Uint8Array(wrappedVk.wrappedKey),
              kekVersion: wrappedVk.kekVersion,
            },
          },
        },
      });

      const token = await container.jwtService.signAccessToken({
        userId: uid,
        sessionId: sid,
        amr: ['pwd', 'mfa'],
        now: clock.now(),
      });
      return { uid, email, token };
    };

    const a = await createActor('owner-a', true);
    ownerAId = a.uid;
    ownerAToken = a.token;

    const b = await createActor('owner-b', true);
    ownerBId = b.uid;
    ownerBToken = b.token;

    const ben = await createActor('beneficiary', true);
    beneficiaryEmail = ben.email;
    beneficiaryToken = ben.token;

    const unv = await createActor('unverified', false);
    unverifiedToken = unv.token;
    void ownerAId;
    void ownerBId;
  });

  afterAll(async () => {
    if (createdClaimIds.length > 0) {
      await container.prisma.release.deleteMany({
        where: { claimId: { in: createdClaimIds } },
      });
      await container.prisma.claim.deleteMany({
        where: { id: { in: createdClaimIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await container.prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await container.close();
  });

  it('creates contacts, sends CONTACT_DESIGNATED notification, and matches designations strictly on verified email', async () => {
    const contactRes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        fullName: 'Meera Beneficiary',
        email: beneficiaryEmail,
        relationship: 'SPOUSE',
      });
    expect(contactRes.status).toBe(201);
    const contactId = (contactRes.body as { data: { id: string } }).data.id;

    await processPendingNotifications({
      prisma: container.prisma,
      mailSender,
      clock,
      logger: container.logger,
      webOrigin: container.config.WEB_ORIGIN,
    });
    expect(
      mailSender.sent.some(
        (m) => m.to === beneficiaryEmail && m.subject.includes('digital legacy contact'),
      ),
    ).toBe(true);

    // Unverified email user designated as a contact must NEVER match /me/designations
    const unvUser = await container.prisma.user.findFirstOrThrow({
      where: { emailVerifiedAt: null, id: { in: createdUserIds } },
      select: { email: true },
    });
    await request(app).post('/api/v1/contacts').set('Authorization', `Bearer ${ownerAToken}`).send({
      fullName: 'Unverified Contact',
      email: unvUser.email,
      relationship: 'FRIEND',
    });

    const unvDesignations = await request(app)
      .get('/api/v1/me/designations')
      .set('Authorization', `Bearer ${unverifiedToken}`);
    expect(unvDesignations.status).toBe(200);
    expect((unvDesignations.body as { data: unknown[] }).data).toEqual([]);

    // Foreign contact patch/delete -> 404
    const foreignPatch = await request(app)
      .patch(`/api/v1/contacts/${contactId}`)
      .set('Authorization', `Bearer ${ownerBToken}`)
      .send({ fullName: 'Hijacked' });
    expect(foreignPatch.status).toBe(404);

    // Create asset and DEATH grant for verified beneficiary
    const assetRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ categoryId: 1, name: `Asset-${randomUUID()}`, secret: 'synth-secret' });
    const assetId = (assetRes.body as { data: { id: string } }).data.id;

    const grantRes = await request(app)
      .post(`/api/v1/assets/${assetId}/grants`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ contactId, trigger: 'DEATH', delayDays: 7 });
    expect(grantRes.status).toBe(201);

    const benDesignations = await request(app)
      .get('/api/v1/me/designations')
      .set('Authorization', `Bearer ${beneficiaryToken}`);
    expect(benDesignations.status).toBe(200);
    const items = (
      benDesignations.body as {
        data: { contactId: string; grantsSummary: { totalGrants: number; triggers: string[] } }[];
      }
    ).data;
    expect(items).toHaveLength(1);
    expect(items[0]?.grantsSummary).toEqual({ totalGrants: 1, triggers: ['DEATH'] });
  });

  it('rejects cross-owner grants, requires accessDays for INCAPACITY, enforces step-up on grant delete, and blocks deletion when referenced', async () => {
    const assetARes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ categoryId: 6, name: `AssetA-${randomUUID()}`, secret: 'synth-secret-a' });
    const assetAId = (assetARes.body as { data: { id: string } }).data.id;

    const contactARes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        fullName: 'Guardian A',
        email: `guardian-a-${randomUUID()}@test.example`,
        relationship: 'LEGAL_REP',
      });
    const contactAId = (contactARes.body as { data: { id: string } }).data.id;

    const contactBRes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .send({
        fullName: 'Contact B',
        email: `contact-b-${randomUUID()}@test.example`,
        relationship: 'FRIEND',
      });
    const contactBId = (contactBRes.body as { data: { id: string } }).data.id;

    // Cross-owner grant rejected at service level (404)
    const crossOwnerRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/grants`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ contactId: contactBId, trigger: 'DEATH' });
    expect(crossOwnerRes.status).toBe(404);

    // INCAPACITY without accessDays rejected (422)
    const missingAccessDays = await request(app)
      .post(`/api/v1/assets/${assetAId}/grants`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ contactId: contactAId, trigger: 'INCAPACITY', delayDays: 0 });
    expect(missingAccessDays.status).toBe(422);

    // Valid INCAPACITY grant succeeds
    const incGrantRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/grants`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ contactId: contactAId, trigger: 'INCAPACITY', delayDays: 1, accessDays: 30 });
    expect(incGrantRes.status).toBe(201);
    const incGrantId = (incGrantRes.body as { data: { id: string } }).data.id;

    // Grant referenced by a claim+release cannot be patched, deleted, and its contact cannot be deleted (409)
    const claim = await container.prisma.claim.create({
      data: { contactId: contactAId, trigger: 'INCAPACITY', status: 'RELEASED' },
    });
    createdClaimIds.push(claim.id);
    await container.prisma.release.create({
      data: {
        claimId: claim.id,
        assetGrantId: incGrantId,
        availableFrom: clock.now(),
        expiresAt: new Date(clock.now().getTime() + 30 * 86_400_000),
      },
    });

    const patchReferenced = await request(app)
      .patch(`/api/v1/grants/${incGrantId}`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ accessDays: 45 });
    expect(patchReferenced.status).toBe(409);

    const deleteReferenced = await request(app)
      .delete(`/api/v1/grants/${incGrantId}`)
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(deleteReferenced.status).toBe(409);

    const deleteContactWithClaim = await request(app)
      .delete(`/api/v1/contacts/${contactAId}`)
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(deleteContactWithClaim.status).toBe(409);

    // Step-up check on grant delete (SEC-AUTH-07)
    const deletableGrantRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/grants`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ contactId: contactAId, trigger: 'DEATH', delayDays: 0 });
    const deletableGrantId = (deletableGrantRes.body as { data: { id: string } }).data.id;

    clock.advanceByMs(6 * 60 * 1000);
    const expiredStepUp = await request(app)
      .delete(`/api/v1/grants/${deletableGrantId}`)
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(expiredStepUp.status).toBe(401);
    expect((expiredStepUp.body as { code: string }).code).toBe(ERROR_CODES.STEP_UP_REQUIRED);
  });
});
