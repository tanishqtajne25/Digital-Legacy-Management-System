import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/env.js';
import { type AppContainer, createContainer } from '../../container.js';
import { FakeClock } from '../../lib/clock.js';
import { buildAad } from '../../lib/crypto/index.js';
import { FakeMailSender } from '../../lib/mail/mail-sender.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

describe('Phase 5 Vault Cryptography & File Security (SEC-CRYPTO-*, SEC-FILE-01..05, SEC-AUTHZ-03)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let storageDir: string;
  let app: ReturnType<typeof createApp>;

  const createdUserIds: string[] = [];
  let ownerId = '';
  let ownerToken = '';
  let otherToken = '';

  beforeAll(async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    clock = new FakeClock(new Date('2026-12-12T15:00:00.000Z'));
    storageDir = await mkdtemp(path.join(os.tmpdir(), 'legacy-vault-int-'));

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
      STORAGE_DIR: storageDir,
      MAX_UPLOAD_MB: '1',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'silent',
    });

    container = createContainer(config, {
      clock,
      mailSender: new FakeMailSender(),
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
      },
    });

    const createVaultUser = async (tag: string) => {
      const uid = randomUUID();
      const sid = randomUUID();
      createdUserIds.push(uid);

      const wrappedVk = container.keyWrapper.wrap(
        randomBytes(32),
        buildAad('vk', uid, uid),
        container.config.KEK_CURRENT_VERSION,
      );

      await container.prisma.user.create({
        data: {
          id: uid,
          email: `${tag}-${uid}@test.example`,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: `Synthetic ${tag}`,
          status: 'ACTIVE',
          emailVerifiedAt: clock.now(),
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
      return { uid, token };
    };

    const owner = await createVaultUser('vault-owner');
    ownerId = owner.uid;
    ownerToken = owner.token;

    const other = await createVaultUser('vault-other');
    otherToken = other.token;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await container.prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await container.close();
    await rm(storageDir, { recursive: true, force: true });
  });

  it('encrypts/reveals assets, hides foreign assets (404), and leaves zero plaintext in DB/disk (SEC-CRYPTO-06)', async () => {
    const secretMarker = 'SYNTHETIC-SECRET-MARKER-994182';
    const fileMarker = 'SYNTHETIC-FILE-CONTENT-MARKER-77321';

    const catRes = await request(app)
      .get('/api/v1/asset-categories')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(catRes.status).toBe(200);
    expect((catRes.body as { data: unknown[] }).data.length).toBe(10);

    // Create asset
    const createRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: 1,
        name: 'Demo Vault Record',
        secret: { accountCode: secretMarker, notes: 'Synthetic test notes' },
      });
    expect(createRes.status).toBe(201);
    const assetId = (createRes.body as { data: { id: string } }).data.id;
    expect(JSON.stringify(createRes.body)).not.toContain(secretMarker);

    // List & Get never include secret
    const listRes = await request(app)
      .get('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listRes.status).toBe(200);
    expect(JSON.stringify(listRes.body)).not.toContain(secretMarker);

    const getRes = await request(app)
      .get(`/api/v1/assets/${assetId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getRes.status).toBe(200);
    expect(JSON.stringify(getRes.body)).not.toContain(secretMarker);

    // Foreign user gets 404 (SEC-AUTHZ-03)
    const foreignGet = await request(app)
      .get(`/api/v1/assets/${assetId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(foreignGet.status).toBe(404);

    const foreignReveal = await request(app)
      .post(`/api/v1/assets/${assetId}/reveal`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({});
    expect(foreignReveal.status).toBe(404);

    // Upload a valid plain-text file
    const uploadRes = await request(app)
      .post(`/api/v1/assets/${assetId}/files`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', Buffer.from(fileMarker, 'utf8'), {
        filename: '../../evil-path-notes.txt',
        contentType: 'text/plain',
      });
    expect(uploadRes.status).toBe(201);
    const fileId = (uploadRes.body as { data: { id: string; originalName: string } }).data.id;
    expect((uploadRes.body as { data: { originalName: string } }).data.originalName).toBe(
      'evil-path-notes.txt',
    );

    // DB-dump & disk-dump check (SEC-CRYPTO-06): zero plaintext secret or file content anywhere!
    const secretRow = await container.prisma.assetSecret.findUniqueOrThrow({ where: { assetId } });
    expect(Buffer.from(secretRow.ciphertext).toString('utf8')).not.toContain(secretMarker);
    expect(Buffer.from(secretRow.wrappedDek).toString('utf8')).not.toContain(secretMarker);

    const auditRows = await container.prisma.auditLog.findMany({
      where: { actorUserId: ownerId },
    });
    const serializedAudit = JSON.stringify(auditRows, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    );
    expect(serializedAudit).not.toContain(secretMarker);
    expect(serializedAudit).not.toContain(fileMarker);

    // eslint-disable-next-line security/detect-non-literal-fs-filename -- reading temp test storage directory
    const storedFiles = await readdir(storageDir);
    expect(storedFiles.length).toBeGreaterThanOrEqual(1);
    for (const f of storedFiles) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- reading temp test storage directory contents
      const diskBytes = await readFile(path.join(storageDir, f));
      expect(diskBytes.toString('utf8')).not.toContain(fileMarker);
    }

    // Reveal (+StepUp) works and is audited
    const revealRes = await request(app)
      .post(`/api/v1/assets/${assetId}/reveal`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(revealRes.status).toBe(200);
    expect(revealRes.headers['cache-control']).toBe('no-store');
    expect(
      (revealRes.body as { data: { secret: { accountCode: string } } }).data.secret.accountCode,
    ).toBe(secretMarker);

    // Update re-encrypts with a fresh DEK and nonce
    const patchRes = await request(app)
      .patch(`/api/v1/assets/${assetId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ secret: { accountCode: 'UPDATED-SECRET-2' } });
    expect(patchRes.status).toBe(200);
    const updatedSecretRow = await container.prisma.assetSecret.findUniqueOrThrow({
      where: { assetId },
    });
    expect(Buffer.from(updatedSecretRow.wrappedDek).equals(Buffer.from(secretRow.wrappedDek))).toBe(
      false,
    );

    // Download decrypted file (+StepUp) with attachment + nosniff + no-store
    const downloadRes = await request(app)
      .get(`/api/v1/assets/${assetId}/files/${fileId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['content-disposition']).toContain('attachment');
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
    expect(downloadRes.headers['cache-control']).toBe('no-store');
    expect(downloadRes.text).toBe(fileMarker);

    // Foreign download returns 404
    const foreignDownload = await request(app)
      .get(`/api/v1/assets/${assetId}/files/${fileId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(foreignDownload.status).toBe(404);

    // Expired step-up blocks reveal and delete
    clock.advanceByMs(6 * 60 * 1000);
    const expiredReveal = await request(app)
      .post(`/api/v1/assets/${assetId}/reveal`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(expiredReveal.status).toBe(401);
    expect((expiredReveal.body as { code: string }).code).toBe(ERROR_CODES.STEP_UP_REQUIRED);

    // Restore clock & delete file + asset
    clock.advanceByMs(-6 * 60 * 1000);
    const delFile = await request(app)
      .delete(`/api/v1/assets/${assetId}/files/${fileId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delFile.status).toBe(204);

    const delAsset = await request(app)
      .delete(`/api/v1/assets/${assetId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delAsset.status).toBe(204);
  });

  it('rejects magic-byte spoofing, EICAR malware uploads, and oversized files (SEC-FILE-01..05)', async () => {
    const createRes = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: 6,
        name: 'Upload Validation Asset',
        secret: 'synthetic-secret',
      });
    const assetId = (createRes.body as { data: { id: string } }).data.id;

    // 1. PNG magic bytes pretending to be application/pdf -> 422
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const spoofed = await request(app)
      .post(`/api/v1/assets/${assetId}/files`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', pngHeader, { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(spoofed.status).toBe(422);

    // 2. EICAR test virus inside text/plain -> 422
    const eicar = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
      'latin1',
    );
    const malware = await request(app)
      .post(`/api/v1/assets/${assetId}/files`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', eicar, { filename: 'eicar.txt', contentType: 'text/plain' });
    expect(malware.status).toBe(422);

    // 3. Oversized upload (> 1 MB configured in test) -> 413
    const tooBig = Buffer.alloc(1024 * 1024 + 512, 0x41);
    const bigRes = await request(app)
      .post(`/api/v1/assets/${assetId}/files`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', tooBig, { filename: 'huge.txt', contentType: 'text/plain' });
    expect(bigRes.status).toBe(413);
  });
});
