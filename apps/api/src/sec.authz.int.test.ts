import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { type AppContainer, createContainer } from './container.js';
import { FakeClock } from './lib/clock.js';
import { FakeMailSender } from './lib/mail/mail-sender.js';
import { type AccessRule, getRouteAccessRule } from './middleware/authorize.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

interface RouterLayer {
  readonly route?: {
    readonly path: string;
    readonly methods: Record<string, boolean>;
    readonly stack: readonly { readonly handle: unknown }[];
  };
  readonly handle?: {
    readonly stack?: readonly RouterLayer[];
  };
  readonly path?: string;
}

function collectMountedRoutes(
  stack: readonly RouterLayer[],
): { readonly path: string; readonly methods: string[]; readonly accessRules: AccessRule[] }[] {
  const routes: {
    readonly path: string;
    readonly methods: string[];
    readonly accessRules: AccessRule[];
  }[] = [];

  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.entries(layer.route.methods)
        .filter(([, enabled]) => enabled)
        .map(([m]) => m.toUpperCase());
      const accessRules = layer.route.stack
        .map((s) => getRouteAccessRule(s.handle))
        .filter((r): r is AccessRule => r !== undefined);
      routes.push({ path: layer.route.path, methods, accessRules });
    } else if (layer.handle?.stack) {
      routes.push(...collectMountedRoutes(layer.handle.stack));
    }
  }

  return routes;
}

describe('Phase 4 Authorisation, Users, Audit Chain & Admin (SEC-AUTHZ-01..06, SEC-LOG-02)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let migratorClient: Client;
  let app: ReturnType<typeof createApp>;

  const createdUserIds: string[] = [];
  const createdIssuerIds: string[] = [];

  let userToken = '';
  let userId = '';
  let userSessionId = '';
  let otherUserSessionId = '';
  let verifierToken = '';
  let adminToken = '';
  let adminId = '';
  let otherAdminId = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    clock = new FakeClock(new Date('2026-12-12T12:00:00.000Z'));

    const migratorUrl =
      process.env['TEST_MIGRATION_DATABASE_URL'] ??
      'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test?schema=public';

    migratorClient = new Client({ connectionString: migratorUrl });
    await migratorClient.connect();

    const config = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      PORT: '3000',
      WEB_ORIGIN: 'http://localhost:5173',
      DATABASE_URL:
        process.env['TEST_DATABASE_URL'] ??
        'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test?schema=public',
      MIGRATION_DATABASE_URL: migratorUrl,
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

    const createTestActor = async (tag: string, roleIds: readonly number[]) => {
      const uid = randomUUID();
      const sid = randomUUID();
      createdUserIds.push(uid);

      await container.prisma.user.create({
        data: {
          id: uid,
          email: `${tag}-${uid}@test.example`,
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
      return { uid, sid, token };
    };

    const u = await createTestActor('user', [1]);
    userId = u.uid;
    userSessionId = u.sid;
    userToken = u.token;

    const other = await createTestActor('other', [1]);
    otherUserSessionId = other.sid;

    const v = await createTestActor('verifier', [1, 2]);
    verifierToken = v.token;

    const a1 = await createTestActor('admin1', [1, 3]);
    adminId = a1.uid;
    adminToken = a1.token;

    const a2 = await createTestActor('admin2', [1, 3]);
    otherAdminId = a2.uid;
  });

  afterAll(async () => {
    if (createdIssuerIds.length > 0) {
      await container.prisma.trustedIssuer.deleteMany({
        where: { id: { in: createdIssuerIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await container.prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await migratorClient.end();
    await container.close();
  });

  it('denies by default: every mounted route declares an explicit access rule (SEC-AUTHZ-01)', () => {
    const router = (app as unknown as { router: { stack: readonly RouterLayer[] } }).router;
    const routes = collectMountedRoutes(router.stack);
    expect(routes.length).toBeGreaterThanOrEqual(28);
    const unannotated = routes.filter((r) => r.accessRules.length === 0);
    expect(unannotated).toEqual([]);
  });

  it('passes the authorisation matrix across unauthenticated, USER, VERIFIER, and ADMIN (SEC-AUTHZ-06)', async () => {
    const matrix: {
      readonly method: 'get' | 'post' | 'patch' | 'delete';
      readonly path: string;
      readonly expected: { unauth: number; user: number; verifier: number; admin: number };
    }[] = [
      {
        method: 'get',
        path: '/api/v1/me',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/me/sessions',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/assets',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/contacts',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/me/designations',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/asset-categories',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/audit',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/admin/audit',
        expected: { unauth: 401, user: 403, verifier: 403, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/admin/audit/verify',
        expected: { unauth: 401, user: 403, verifier: 403, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/admin/users',
        expected: { unauth: 401, user: 403, verifier: 403, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/admin/issuers',
        expected: { unauth: 401, user: 403, verifier: 403, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/claims',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/verifier/claims',
        expected: { unauth: 401, user: 403, verifier: 200, admin: 403 },
      },
      {
        method: 'get',
        path: '/api/v1/me/claims-against-me',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
      {
        method: 'get',
        path: '/api/v1/releases',
        expected: { unauth: 401, user: 200, verifier: 200, admin: 200 },
      },
    ];

    for (const row of matrix) {
      const rUnauth = await request(app)[row.method](row.path);
      expect(rUnauth.status).toBe(row.expected.unauth);

      const rUser = await request(app)
        [row.method](row.path)
        .set('Authorization', `Bearer ${userToken}`);
      expect(rUser.status).toBe(row.expected.user);

      const rVerif = await request(app)
        [row.method](row.path)
        .set('Authorization', `Bearer ${verifierToken}`);
      expect(rVerif.status).toBe(row.expected.verifier);

      const rAdmin = await request(app)
        [row.method](row.path)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(rAdmin.status).toBe(row.expected.admin);
    }
  });

  it('enforces /me profile update, step-up for waitingPeriodDays, and 404 IDOR on foreign session (SEC-AUTHZ-03)', async () => {
    // Foreign session revoke returns 404 (not 403)
    const foreignDelete = await request(app)
      .delete(`/api/v1/me/sessions/${otherUserSessionId}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(foreignDelete.status).toBe(404);

    // Profile name update succeeds without fresh step-up
    const patchName = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ fullName: 'Updated Synthetic User' });
    expect(patchName.status).toBe(200);
    expect((patchName.body as { data: { fullName: string } }).data.fullName).toBe(
      'Updated Synthetic User',
    );

    // Waiting period change fails when step-up window (>5m) expired
    clock.advanceByMs(6 * 60 * 1000);
    const expiredWait = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ waitingPeriodDays: 14 });
    expect(expiredWait.status).toBe(401);
    expect((expiredWait.body as { code: string }).code).toBe(ERROR_CODES.STEP_UP_REQUIRED);

    // Restore clock inside 5m window for remaining step-up tests
    clock.advanceByMs(-6 * 60 * 1000);
    const validWait = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ waitingPeriodDays: 14 });
    expect(validWait.status).toBe(200);
    expect((validWait.body as { data: { waitingPeriodDays: number } }).data.waitingPeriodDays).toBe(
      14,
    );
  });

  it('enforces admin role SoD rules and trusted-issuer validation (SEC-AUTHZ-04)', async () => {
    // Admin cannot lock self
    const selfLock = await request(app)
      .patch(`/api/v1/admin/users/${adminId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'LOCKED' });
    expect(selfLock.status).toBe(403);

    // Granting privileged roles requires active TOTP MFA (SEC-AUTH-03)
    const grantWithoutMfa = await request(app)
      .post(`/api/v1/admin/users/${userId}/roles/VERIFIER`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(grantWithoutMfa.status).toBe(409);

    // Enroll active MFA for target user, then grant & revoke VERIFIER role
    await container.prisma.userMfa.upsert({
      where: { userId },
      update: { enabledAt: clock.now() },
      create: {
        userId,
        secretEnc: new Uint8Array(Buffer.alloc(32, 1)),
        enabledAt: clock.now(),
      },
    });
    const grantRes = await request(app)
      .post(`/api/v1/admin/users/${userId}/roles/VERIFIER`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(grantRes.status).toBe(200);
    expect((grantRes.body as { data: { roles: string[] } }).data.roles).toContain('VERIFIER');

    const revokeRes = await request(app)
      .delete(`/api/v1/admin/users/${userId}/roles/VERIFIER`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(revokeRes.status).toBe(200);

    // Remove otherAdminId's ADMIN role, then test last-admin self-removal rejection
    await container.prisma.userRole.deleteMany({
      where: { roleId: 3, userId: { not: adminId } },
    });

    const lastAdminRevoke = await request(app)
      .delete(`/api/v1/admin/users/${adminId}/roles/ADMIN`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(lastAdminRevoke.status).toBe(409);

    // Re-grant ADMIN to otherAdminId cleanly
    await container.prisma.userRole.upsert({
      where: { userId_roleId: { userId: otherAdminId, roleId: 3 } },
      update: {},
      create: { userId: otherAdminId, roleId: 3 },
    });

    // Trusted-issuer CRUD + invalid PEM check
    const badIssuer = await request(app)
      .post('/api/v1/admin/issuers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `BadIssuer-${randomUUID()}`,
        keyAlg: 'ED25519',
        publicKeyPem: 'not-a-valid-pem-key-payload-at-all-123456',
      });
    expect(badIssuer.status).toBe(422);

    const { publicKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const issuerRes = await request(app)
      .post('/api/v1/admin/issuers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `TestIssuer-${randomUUID()}`,
        keyAlg: 'ED25519',
        publicKeyPem: publicKey,
      });
    expect(issuerRes.status).toBe(201);
    const issuerId = (issuerRes.body as { data: { id: string } }).data.id;
    createdIssuerIds.push(issuerId);

    const patchIssuer = await request(app)
      .patch(`/api/v1/admin/issuers/${issuerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(patchIssuer.status).toBe(200);
    expect((patchIssuer.body as { data: { isActive: boolean } }).data.isActive).toBe(false);
  });

  it('verifies audit hash chain and detects manually tampered row (SEC-LOG-02)', async () => {
    // Ensure a fresh audit entry exists
    await request(app)
      .delete(`/api/v1/me/sessions/${userSessionId}`)
      .set('Authorization', `Bearer ${userToken}`);

    const okVerify = await request(app)
      .get('/api/v1/admin/audit/verify')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(okVerify.status).toBe(200);
    expect((okVerify.body as { data: { valid: boolean; checkedCount: number } }).data.valid).toBe(
      true,
    );

    const latestRow = await container.prisma.auditLog.findFirstOrThrow({
      orderBy: { id: 'desc' },
      select: { id: true, action: true },
    });

    try {
      await migratorClient.query('ALTER TABLE audit_log DISABLE TRIGGER trg_audit_append_only');
      await migratorClient.query('UPDATE audit_log SET action = $1 WHERE id = $2', [
        'tampered.for.test',
        latestRow.id.toString(),
      ]);
      await migratorClient.query('ALTER TABLE audit_log ENABLE TRIGGER trg_audit_append_only');

      const brokenVerify = await request(app)
        .get('/api/v1/admin/audit/verify')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(brokenVerify.status).toBe(200);
      expect(brokenVerify.body).toMatchObject({
        data: {
          valid: false,
          brokenAtId: latestRow.id.toString(),
        },
      });
    } finally {
      await migratorClient.query('ALTER TABLE audit_log DISABLE TRIGGER trg_audit_append_only');
      await migratorClient.query('UPDATE audit_log SET action = $1 WHERE id = $2', [
        latestRow.action,
        latestRow.id.toString(),
      ]);
      await migratorClient.query('ALTER TABLE audit_log ENABLE TRIGGER trg_audit_append_only');
    }
  });
});
