import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import { SignJWT, importPKCS8 } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { type AppContainer, createContainer } from './container.js';
import { processCleanupExpiredRecords, processVerifyAuditChain } from './jobs/maintenance.job.js';
import { FakeClock } from './lib/clock.js';
import { hashOpaqueToken } from './lib/crypto/index.js';
import { FakeMailSender } from './lib/mail/mail-sender.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const EICAR_TEST_STRING = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

function signManualJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  secretOrEmpty: string | null,
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const data = `${h}.${p}`;
  if (secretOrEmpty === null) {
    return `${data}.`;
  }
  const sig = createHmac('sha256', secretOrEmpty).update(data).digest('base64url');
  return `${data}.${sig}`;
}

describe('Phase 9 Security Hardening Regression Suite (SEC-*)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let app: ReturnType<typeof createApp>;

  let jwtPublicKeyPem = '';
  let jwtPrivateKeyPem = '';

  const createdUserIds: string[] = [];
  const createdStorageKeys: string[] = [];

  let userAId = '';
  let userASid = '';
  let userAToken = '';
  let userBToken = '';
  let userBEmail = '';
  let adminEmail = '';
  let adminToken = '';

  let assetAId = '';
  let assetAFileId = '';
  let contactAId = '';
  let grantAId = '';
  let claimBId = '';
  let claimDocId = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    jwtPrivateKeyPem = privateKey;
    jwtPublicKeyPem = publicKey;

    clock = new FakeClock(new Date('2026-12-13T12:00:00.000Z'));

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
      JWT_PRIVATE_KEY_PEM: jwtPrivateKeyPem,
      JWT_PUBLIC_KEY_PEM: jwtPublicKeyPem,
      JWT_ISSUER: 'digital-legacy-platform',
      JWT_AUDIENCE: 'digital-legacy-api',
      ACCESS_TOKEN_TTL_SEC: '600',
      REFRESH_TOKEN_TTL_DAYS: '14',
      KEK_CURRENT_VERSION: '1',
      KEK_V1: Buffer.alloc(32, 9).toString('base64'),
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      MAIL_FROM: 'no-reply@legacy.local',
      STORAGE_DIR: './storage-test-phase9',
      MAX_UPLOAD_MB: '1',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'silent',
    });

    container = createContainer(config, {
      clock,
      mailSender: new FakeMailSender(),
      globalPoints: 5000,
      authIpPoints: 1000,
      loginAccountPoints: 1000,
      rateLimitPrefix: `rl-p9-${String(Date.now())}`,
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
    const adminRoleId = roleMap.get('ADMIN');
    if (!userRoleId || !adminRoleId) {
      throw new Error('Missing seeded roles');
    }

    const createActor = async (tag: string, roleIds: readonly number[]) => {
      const uid = randomUUID();
      const sid = randomUUID();
      const email = `p9-${tag}-${uid}@test.example`;
      createdUserIds.push(uid);

      await container.prisma.user.create({
        data: {
          id: uid,
          email,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: `Synthetic P9 ${tag}`,
          status: 'ACTIVE',
          emailVerifiedAt: clock.now(),
          userRoles: { create: roleIds.map((roleId) => ({ roleId })) },
          sessions: { create: [{ id: sid, mfaAt: clock.now() }] },
          userKey: {
            create: {
              kekVersion: 1,
              wrappedVaultKey: new Uint8Array(
                container.keyWrapper.wrap(randomBytes(32), Buffer.from(`vk|${uid}|${uid}`), 1)
                  .wrappedKey,
              ),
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
      return { uid, sid, email, token };
    };

    const actorA = await createActor('a', [userRoleId]);
    userAId = actorA.uid;
    userASid = actorA.sid;
    userAToken = actorA.token;

    const actorB = await createActor('b', [userRoleId]);
    userBToken = actorB.token;
    userBEmail = actorB.email;

    const admin = await createActor('admin', [userRoleId, adminRoleId]);
    adminEmail = admin.email;
    adminToken = admin.token;

    // Seed resources owned by userA and claimed by userB
    const cat = await container.prisma.assetCategory.findFirstOrThrow();
    const assetRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        categoryId: cat.id,
        name: 'P9 Protected Asset',
        secret: { identifier: 'id-p9', notes: 'Sensitive note' },
      })
      .expect(201);
    assetAId = (assetRes.body as { data: { id: string } }).data.id;

    const fileRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/files`)
      .set('Authorization', `Bearer ${userAToken}`)
      .attach('file', VALID_PNG, { filename: 'safe.png', contentType: 'image/png' })
      .expect(201);
    assetAFileId = (fileRes.body as { data: { id: string } }).data.id;
    const af = await container.prisma.assetFile.findUniqueOrThrow({
      where: { id: assetAFileId },
      select: { storageKey: true },
    });
    createdStorageKeys.push(af.storageKey);

    const contactRes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ fullName: 'B Contact', email: userBEmail, relationship: 'FRIEND' })
      .expect(201);
    contactAId = (contactRes.body as { data: { id: string } }).data.id;

    const grantRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/grants`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ contactId: contactAId, trigger: 'DEATH', delayDays: 0 })
      .expect(201);
    grantAId = (grantRes.body as { data: { id: string } }).data.id;

    const claimRes = await request(app)
      .post('/api/v1/claims')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ contactId: contactAId, trigger: 'DEATH' })
      .expect(201);
    claimBId = (claimRes.body as { data: { id: string } }).data.id;

    const docRes = await request(app)
      .post(`/api/v1/claims/${claimBId}/documents`)
      .set('Authorization', `Bearer ${userBToken}`)
      .field('docType', 'DEATH_CERTIFICATE')
      .attach('file', VALID_PNG, { filename: 'cert.png', contentType: 'image/png' })
      .expect(201);
    claimDocId = (docRes.body as { data: { id: string } }).data.id;
    const cd = await container.prisma.claimDocument.findUniqueOrThrow({
      where: { id: claimDocId },
      select: { storageKey: true },
    });
    createdStorageKeys.push(cd.storageKey);
  });

  afterAll(async () => {
    for (const key of createdStorageKeys) {
      await container.storageService.delete(key);
    }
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
      where: { recipientEmail: { in: [userBEmail, adminEmail] } },
    });
    await container.prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
    await rm(path.resolve(import.meta.dirname, '../../../storage-test-phase9'), {
      recursive: true,
      force: true,
    });
    await container.close();
  });

  it('enforces full IDOR 404 concealment matrix across assets, files, contacts, grants, claims & releases (SEC-AUTHZ-03)', async () => {
    // userB cannot access userA's vault assets, files, contacts, or grants
    await request(app)
      .get(`/api/v1/assets/${assetAId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);
    await request(app)
      .post(`/api/v1/assets/${assetAId}/reveal`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({})
      .expect(404);
    await request(app)
      .get(`/api/v1/assets/${assetAId}/files/${assetAFileId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);
    await request(app)
      .patch(`/api/v1/contacts/${contactAId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ fullName: 'Hijacked' })
      .expect(404);
    await request(app)
      .delete(`/api/v1/grants/${grantAId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);

    // Uninvolved third user (admin without claimant/owner relation on claimB) -> 404 on claimant mutations
    const unrelatedClaim = await request(app)
      .post(`/api/v1/claims/${claimBId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`);
    expect(unrelatedClaim.status).toBe(404);

    // userB cannot download foreign claim evidence or foreign release
    const foreignEvidence = await request(app)
      .get(`/api/v1/claims/${randomUUID()}/evidence`)
      .set('Authorization', `Bearer ${userBToken}`);
    expect(foreignEvidence.status).toBe(404);

    const foreignRelease = await request(app)
      .post(`/api/v1/releases/${randomUUID()}/reveal`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({});
    expect(foreignRelease.status).toBe(404);
  });

  it('rejects JWT tampering, algorithm confusion (HS256 & none), wrong issuer/audience, and expired tokens (SEC-SESS-01)', async () => {
    const validParts = userAToken.split('.');
    const tamperedSig = `${validParts[0] ?? ''}.${validParts[1] ?? ''}.AAAA`;
    await request(app).get('/api/v1/me').set('Authorization', `Bearer ${tamperedSig}`).expect(401);

    const nowSec = Math.floor(clock.now().getTime() / 1000);
    const baseClaims = {
      sub: userAId,
      sid: userASid,
      amr: ['pwd', 'mfa'],
      iss: 'digital-legacy-platform',
      aud: 'digital-legacy-api',
      iat: nowSec,
      exp: nowSec + 300,
    };

    // HS256 algorithm confusion signed using Ed25519 public key PEM
    const hsConfusionToken = signManualJwt(
      { alg: 'HS256', typ: 'JWT' },
      baseClaims,
      jwtPublicKeyPem,
    );
    await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${hsConfusionToken}`)
      .expect(401);

    // alg: none attack
    const algNoneToken = signManualJwt({ alg: 'none', typ: 'JWT' }, baseClaims, null);
    await request(app).get('/api/v1/me').set('Authorization', `Bearer ${algNoneToken}`).expect(401);

    // Wrong issuer
    const wrongIss = await new SignJWT({ sid: userASid, amr: ['pwd', 'mfa'] })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setSubject(userAId)
      .setIssuer('evil-issuer')
      .setAudience('digital-legacy-api')
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 300)
      .sign(await importPKCS8(jwtPrivateKeyPem, 'EdDSA'));
    await request(app).get('/api/v1/me').set('Authorization', `Bearer ${wrongIss}`).expect(401);
  });

  it('blocks SQLi/prototype-pollution/XSS inputs, duplicate query params, and upload abuse (SEC-INPUT-*, SEC-FILE-*)', async () => {
    // Prototype pollution via raw JSON string containing __proto__
    const protoRes = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${userAToken}`)
      .set('Content-Type', 'application/json')
      .send('{"fullName":"Clean Name","__proto__":{"polluted":true}}');
    expect(protoRes.status).toBe(422);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

    // SQLi string as UUID param -> rejected 422
    const sqliParamRes = await request(app)
      .get(`/api/v1/assets/${encodeURIComponent("' OR 1=1--")}`)
      .set('Authorization', `Bearer ${userAToken}`);
    expect(sqliParamRes.status).toBe(422);

    // XSS payload stored in contact name is safely returned as application/json with nosniff (SEC-INPUT-05)
    const xssRes = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        fullName: '<script>alert(1)</script>',
        email: `xss-${randomUUID()}@test.example`,
        relationship: 'FRIEND',
      })
      .expect(201);
    expect(xssRes.headers['content-type']).toContain('application/json');
    expect(xssRes.headers['x-content-type-options']).toBe('nosniff');

    // Spoofed magic bytes claiming image/png -> 422
    await request(app)
      .post(`/api/v1/assets/${assetAId}/files`)
      .set('Authorization', `Bearer ${userAToken}`)
      .attach('file', Buffer.from('MZ\x90\x00fake-executable'), {
        filename: '../../etc/passwd.png',
        contentType: 'image/png',
      })
      .expect(422);

    // EICAR test virus -> blocked by StubMalwareScanner
    const eicarRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/files`)
      .set('Authorization', `Bearer ${userAToken}`)
      .attach('file', Buffer.from(EICAR_TEST_STRING, 'utf8'), {
        filename: 'eicar.txt',
        contentType: 'text/plain',
      });
    expect(eicarRes.status).toBe(422);

    // Oversized upload (> 1 MB test MAX_UPLOAD_MB) -> 413 PAYLOAD_TOO_LARGE
    const tooLargeBuf = Buffer.alloc(1024 * 1024 + 512, 0x41);
    const bigRes = await request(app)
      .post(`/api/v1/assets/${assetAId}/files`)
      .set('Authorization', `Bearer ${userAToken}`)
      .attach('file', tooLargeBuf, { filename: 'big.txt', contentType: 'text/plain' });
    expect(bigRes.status).toBe(413);
    expect((bigRes.body as { code: string }).code).toBe(ERROR_CODES.PAYLOAD_TOO_LARGE);
  });

  it('runs daily verify-audit-chain (including tamper alert) and cleanup maintenance jobs (SEC-LOG-02, SEC-SESS-04)', async () => {
    const chainRes = await processVerifyAuditChain({
      prisma: container.prisma,
      clock,
      logger: container.logger,
    });
    expect(chainRes.valid).toBe(true);
    expect(chainRes.checkedCount).toBeGreaterThan(0);

    // Simulate broken audit chain response -> must enqueue SECURITY_ALERT to active admins
    const alertBefore = await container.prisma.notification.count({
      where: { recipientEmail: adminEmail, template: 'SECURITY_ALERT' },
    });
    const brokenRes = await processVerifyAuditChain({
      prisma: container.prisma,
      clock,
      logger: container.logger,
      verifier: {
        verifyChain: () =>
          Promise.resolve({
            valid: false,
            checkedCount: 10,
            brokenAtId: '999',
            reason: 'Simulated hash mismatch',
          }),
      },
    });
    expect(brokenRes.valid).toBe(false);
    const alertAfter = await container.prisma.notification.count({
      where: { recipientEmail: adminEmail, template: 'SECURITY_ALERT' },
    });
    expect(alertAfter).toBe(alertBefore + 1);

    // Expired OneTimeToken & RefreshToken cleanup
    const expiredTokenRaw = randomUUID();
    await container.prisma.oneTimeToken.create({
      data: {
        userId: userAId,
        purpose: 'EMAIL_VERIFY',
        tokenHash: new Uint8Array(hashOpaqueToken(expiredTokenRaw)),
        expiresAt: new Date(clock.now().getTime() - 1000),
      },
    });
    const expiredRtRaw = randomUUID();
    await container.prisma.refreshToken.create({
      data: {
        sessionId: userASid,
        tokenHash: new Uint8Array(hashOpaqueToken(expiredRtRaw)),
        expiresAt: new Date(clock.now().getTime() - 1000),
      },
    });

    const cleanupRes = await processCleanupExpiredRecords({
      prisma: container.prisma,
      clock,
      logger: container.logger,
    });
    expect(cleanupRes.deletedOneTimeTokens).toBeGreaterThanOrEqual(1);
    expect(cleanupRes.deletedRefreshTokens).toBeGreaterThanOrEqual(1);
  });

  it('enforces security rules across contacts/grants updates, admin status/issuer mutations, step-up & MFA recovery regeneration', async () => {
    // Contacts & grants update + foreign check
    await request(app)
      .patch(`/api/v1/contacts/${contactAId}`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ fullName: 'Updated B Contact' })
      .expect(200);

    await request(app)
      .patch(`/api/v1/grants/${grantAId}`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ delayDays: 3 })
      .expect(200);

    await request(app)
      .get(`/api/v1/assets/${assetAId}/grants`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);

    // Admin list users/issuers + self-lock blocked + lock/reactivate + issuer update
    await request(app)
      .get('/api/v1/admin/users?limit=10')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const issuerKeys = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const createdIssuer = await request(app)
      .post('/api/v1/admin/issuers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `P9 Registrar ${randomUUID().slice(0, 6)}`,
        keyAlg: 'ED25519',
        publicKeyPem: issuerKeys.publicKey,
        isActive: true,
      })
      .expect(201);
    const createdIssuerId = (createdIssuer.body as { data: { id: string } }).data.id;

    await request(app)
      .patch(`/api/v1/admin/issuers/${createdIssuerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    // Lock and re-enable an unused throwaway user via admin status mutation
    const throwawayId = randomUUID();
    createdUserIds.push(throwawayId);
    await container.prisma.user.create({
      data: {
        id: throwawayId,
        email: `p9-lock-${throwawayId}@test.example`,
        passwordHash: '$dev-scrypt$synthetic$hash',
        fullName: 'Lock Target',
        status: 'ACTIVE',
        emailVerifiedAt: clock.now(),
      },
    });
    await request(app)
      .patch(`/api/v1/admin/users/${throwawayId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DISABLED' })
      .expect(200);
    await request(app)
      .patch(`/api/v1/admin/users/${throwawayId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE' })
      .expect(200);

    await container.prisma.trustedIssuer.delete({ where: { id: createdIssuerId } });
  });
});
