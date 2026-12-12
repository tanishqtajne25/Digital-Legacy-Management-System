import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import { decodeJwt } from 'jose';
import { generateSync } from 'otplib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/env.js';
import { type AppContainer, createContainer } from '../../container.js';
import { processPendingNotifications } from '../../jobs/send-notifications.job.js';
import { FakeClock } from '../../lib/clock.js';
import { hashOpaqueToken } from '../../lib/crypto/index.js';
import { FakeMailSender } from '../../lib/mail/mail-sender.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

function extractRefreshCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const raw = list.find((c) => c.startsWith('__Host-refresh='));
  if (!raw) {
    throw new Error('Missing __Host-refresh cookie in Set-Cookie header');
  }
  return raw.split(';')[0] ?? '';
}

function extractTokenFromMailText(text: string): string {
  const match = /token=([A-Za-z0-9_-]+)/.exec(text);
  if (!match?.[1]) {
    throw new Error(`Could not extract token from email text: ${text}`);
  }
  return decodeURIComponent(match[1]);
}

function bodyData<T>(res: request.Response): T {
  return (res.body as { data: T }).data;
}

function bodyError(res: request.Response): { detail: string; code: string } {
  return res.body as { detail: string; code: string };
}

function extractSecretFromOtpauth(uri: string): string {
  const url = new URL(uri);
  const secret = url.searchParams.get('secret');
  if (!secret) {
    throw new Error(`Missing secret in otpauth URI: ${uri}`);
  }
  return secret;
}

describe('Phase 3 Authentication & Session Security (SEC-AUTH-*, SEC-SESS-*)', () => {
  let container: AppContainer;
  let clock: FakeClock;
  let mailSender: FakeMailSender;
  let app: ReturnType<typeof createApp>;
  const createdEmails: string[] = [];

  beforeAll(() => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    clock = new FakeClock(new Date('2026-12-12T10:00:00.000Z'));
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
      authIpPoints: 500,
      loginAccountPoints: 500,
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
      },
    });
  });

  beforeEach(() => {
    mailSender.sent.length = 0;
  });

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await container.prisma.user.deleteMany({
        where: { email: { in: createdEmails } },
      });
    }
    await container.close();
  });

  async function registerAndVerifyUser(email: string, password: string, fullName = 'Test Owner') {
    createdEmails.push(email);
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password, fullName });
    expect(regRes.status).toBe(202);

    await processPendingNotifications({
      prisma: container.prisma,
      mailSender,
      clock,
      logger: container.logger,
      webOrigin: container.config.WEB_ORIGIN,
    });

    const mail = mailSender.sent.find((m) => m.to === email && m.subject.includes('Verify'));
    if (!mail) {
      throw new Error('Verification email was not sent');
    }
    const rawToken = extractTokenFromMailText(mail.text);

    // SEC-AUTH-06: plaintext verify token must never be stored in DB
    const userRow = await container.prisma.user.findUniqueOrThrow({ where: { email } });
    const ottRow = await container.prisma.oneTimeToken.findFirstOrThrow({
      where: { userId: userRow.id, purpose: 'EMAIL_VERIFY', usedAt: null },
    });
    expect(Buffer.from(ottRow.tokenHash).equals(hashOpaqueToken(rawToken))).toBe(true);

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });
    expect(verifyRes.status).toBe(200);

    // Single-use: second verify fails
    const replayVerify = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: rawToken });
    expect(replayVerify.status).toBe(400);

    return { userId: userRow.id };
  }

  it('completes register -> verify -> pre-MFA login -> MFA enroll (VK + recovery codes) -> MFA login', async () => {
    const email = `mfa-flow-${randomUUID()}@test.example`;
    const password = 'amber-lantern-river-9482';
    const { userId } = await registerAndVerifyUser(email, password);

    // Pre-MFA login
    const preLogin = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(preLogin.status).toBe(200);
    const preLoginData = bodyData<{
      mfaRequired: false;
      mfaSetupRequired: true;
      accessToken: string;
    }>(preLogin);
    expect(preLoginData).toMatchObject({
      mfaRequired: false,
      mfaSetupRequired: true,
    });
    const preToken = preLoginData.accessToken;

    // Pre-MFA token blocked on full-auth routes
    const blockedStepUp = await request(app)
      .post('/api/v1/auth/step-up')
      .set('Authorization', `Bearer ${preToken}`)
      .send({ password });
    expect(blockedStepUp.status).toBe(401);
    expect(bodyError(blockedStepUp).code).toBe(ERROR_CODES.MFA_REQUIRED);

    // Setup MFA
    const setupRes = await request(app)
      .post('/api/v1/me/mfa/setup')
      .set('Authorization', `Bearer ${preToken}`)
      .send({});
    expect(setupRes.status).toBe(200);
    const otpauthUri = bodyData<{ otpauthUri: string }>(setupRes).otpauthUri;
    const totpSecret = extractSecretFromOtpauth(otpauthUri);

    // SEC-CRYPTO-06: encrypted TOTP secret in user_mfa must not contain plaintext secret
    const mfaRow = await container.prisma.userMfa.findUniqueOrThrow({ where: { userId } });
    expect(Buffer.from(mfaRow.secretEnc).toString('utf8')).not.toContain(totpSecret);

    // Enable MFA
    const firstCode = generateSync({
      secret: totpSecret,
      epoch: Math.floor(clock.now().getTime() / 1000),
    });
    const enableRes = await request(app)
      .post('/api/v1/me/mfa/enable')
      .set('Authorization', `Bearer ${preToken}`)
      .send({ code: firstCode });
    expect(enableRes.status).toBe(200);
    const enableData = bodyData<{ accessToken: string; recoveryCodes: string[] }>(enableRes);
    expect(enableData.recoveryCodes).toHaveLength(10);

    // §6.1: Vault Key provisioned on MFA enable
    const userKey = await container.prisma.userKey.findUnique({ where: { userId } });
    expect(userKey).not.toBeNull();

    // Subsequent login requires MFA token
    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(loginRes.status).toBe(200);
    const loginData = bodyData<{ mfaRequired: true; mfaToken: string }>(loginRes);
    expect(loginData.mfaRequired).toBe(true);
    const mfaToken = loginData.mfaToken;

    const code2 = generateSync({
      secret: totpSecret,
      epoch: Math.floor(clock.now().getTime() / 1000),
    });
    const mfaRes = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken, code: code2 });
    expect(mfaRes.status).toBe(200);
    const accessToken = bodyData<{ accessToken: string }>(mfaRes).accessToken;
    const setCookieHeader = mfaRes.headers['set-cookie'];
    expect(JSON.stringify(setCookieHeader)).toContain('__Host-refresh=');
    expect(JSON.stringify(setCookieHeader)).toContain('HttpOnly');
    expect(JSON.stringify(setCookieHeader)).toContain('SameSite=Strict');

    // SEC-SESS-01: JWT claims have no PII
    const claims = decodeJwt(accessToken);
    expect(claims['sub']).toBe(userId);
    expect(claims['email']).toBeUndefined();
    expect(claims['amr']).toEqual(['pwd', 'mfa']);

    // SEC-SESS-05: mfaToken is single-use
    const replayMfa = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken, code: code2 });
    expect(replayMfa.status).toBe(401);

    // Recovery code works once then fails
    const loginForRec = await request(app).post('/api/v1/auth/login').send({ email, password });
    const recoveryCode = enableData.recoveryCodes[0] ?? '';
    const recRes = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({
        mfaToken: bodyData<{ mfaToken: string }>(loginForRec).mfaToken,
        recoveryCode,
      });
    expect(recRes.status).toBe(200);

    const loginForRec2 = await request(app).post('/api/v1/auth/login').send({ email, password });
    const recReplay = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({
        mfaToken: bodyData<{ mfaToken: string }>(loginForRec2).mfaToken,
        recoveryCode,
      });
    expect(recReplay.status).toBe(401);
  });

  it('prevents user enumeration on register, login, and forgot-password (SEC-AUTH-05)', async () => {
    const email = `enum-${randomUUID()}@test.example`;
    const password = 'silver-horizon-forest-7183';
    await registerAndVerifyUser(email, password);

    const dupReg = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'Duplicate Name' });
    expect(dupReg.status).toBe(202);

    const knownBad = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong-password-long-123' });
    const unknownBad = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: `missing-${randomUUID()}@test.example`, password: 'wrong-password-long-123' });

    expect(knownBad.status).toBe(401);
    expect(unknownBad.status).toBe(401);
    expect(bodyError(knownBad).detail).toBe(bodyError(unknownBad).detail);
    expect(bodyError(knownBad).code).toBe(bodyError(unknownBad).code);

    const forgotKnown = await request(app).post('/api/v1/auth/forgot-password').send({ email });
    const forgotUnknown = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: `missing-${randomUUID()}@test.example` });
    expect(forgotKnown.status).toBe(202);
    expect(forgotUnknown.status).toBe(202);
    expect(forgotKnown.body).toEqual(forgotUnknown.body);
  });

  it('locks account after 5 failed logins and unlocks after 15 minutes (SEC-AUTH-04)', async () => {
    const email = `lockout-${randomUUID()}@test.example`;
    const password = 'cobalt-mountain-breeze-5291';
    const { userId } = await registerAndVerifyUser(email, password);

    for (let i = 0; i < 5; i += 1) {
      const failRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: 'not-the-right-password' });
      expect(failRes.status).toBe(401);
    }

    // Even correct password is rejected while locked
    const duringLock = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(duringLock.status).toBe(401);

    const lockoutAudit = await container.prisma.auditLog.findFirst({
      where: { actorUserId: userId, action: 'auth.lockout' },
    });
    expect(lockoutAudit).not.toBeNull();

    // Advance clock past 15-minute lockout
    clock.advanceByMs(16 * 60 * 1000);
    const afterUnlock = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(afterUnlock.status).toBe(200);
  });

  it('rotates refresh tokens, revokes session on reuse, and enforces CSRF checks (SEC-SESS-02, SEC-SESS-03)', async () => {
    const email = `refresh-${randomUUID()}@test.example`;
    const password = 'cedar-valley-thunder-3829';
    await registerAndVerifyUser(email, password);

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    const cookie1 = extractRefreshCookie(loginRes.headers['set-cookie']);

    // Missing CSRF header/Origin rejected
    const missingCsrf = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie1);
    expect(missingCsrf.status).toBe(403);

    const badOrigin = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://evil.example');
    expect(badOrigin.status).toBe(403);

    // Valid rotation
    const refresh1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', container.config.WEB_ORIGIN);
    expect(refresh1.status).toBe(200);
    const cookie2 = extractRefreshCookie(refresh1.headers['set-cookie']);
    const accessToken2 = bodyData<{ accessToken: string }>(refresh1).accessToken;
    expect(cookie2).not.toBe(cookie1);

    // Reuse of cookie1 revokes the entire session
    const reuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', container.config.WEB_ORIGIN);
    expect(reuseRes.status).toBe(401);

    // cookie2 and accessToken2 are now revoked too
    const refreshAfterRevoke = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie2)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', container.config.WEB_ORIGIN);
    expect(refreshAfterRevoke.status).toBe(401);

    const accessAfterRevoke = await request(app)
      .post('/api/v1/me/mfa/setup')
      .set('Authorization', `Bearer ${accessToken2}`)
      .send({});
    expect(accessAfterRevoke.status).toBe(401);
  });

  it('revokes all sessions on reset-password and enforces step-up on change-password and MFA disable (SEC-AUTH-07, SEC-AUTH-08)', async () => {
    const email = `reset-${randomUUID()}@test.example`;
    const password = 'granite-harbor-willow-6104';
    const newPassword = 'emerald-falcon-canyon-8472';
    const { userId } = await registerAndVerifyUser(email, password);

    const preLogin = await request(app).post('/api/v1/auth/login').send({ email, password });
    const preToken = bodyData<{ accessToken: string }>(preLogin).accessToken;
    const setupRes = await request(app)
      .post('/api/v1/me/mfa/setup')
      .set('Authorization', `Bearer ${preToken}`)
      .send({});
    const secret = extractSecretFromOtpauth(bodyData<{ otpauthUri: string }>(setupRes).otpauthUri);
    const code = generateSync({ secret, epoch: Math.floor(clock.now().getTime() / 1000) });
    await request(app)
      .post('/api/v1/me/mfa/enable')
      .set('Authorization', `Bearer ${preToken}`)
      .send({ code });

    // Forgot + reset password revokes active sessions
    await request(app).post('/api/v1/auth/forgot-password').send({ email });
    mailSender.sent.length = 0;
    await processPendingNotifications({
      prisma: container.prisma,
      mailSender,
      clock,
      logger: container.logger,
      webOrigin: container.config.WEB_ORIGIN,
    });
    const resetMail = mailSender.sent.find(
      (m) => m.to === email && m.subject.includes('Password reset'),
    );
    if (!resetMail) {
      throw new Error('Password reset email not sent');
    }
    const resetToken = extractTokenFromMailText(resetMail.text);

    const resetRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: resetToken, newPassword });
    expect(resetRes.status).toBe(200);

    // Old session revoked
    const oldSessionUse = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${preToken}`)
      .send({});
    expect(oldSessionUse.status).toBe(401);

    // Login with new password + MFA
    const login2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: newPassword });
    const code2 = generateSync({ secret, epoch: Math.floor(clock.now().getTime() / 1000) });
    const mfa2 = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ mfaToken: bodyData<{ mfaToken: string }>(login2).mfaToken, code: code2 });
    const fullToken = bodyData<{ accessToken: string }>(mfa2).accessToken;

    // Advance 6 minutes -> step-up window expired
    clock.advanceByMs(6 * 60 * 1000);
    const expiredStepUp = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${fullToken}`)
      .send({ currentPassword: newPassword, newPassword: 'velvet-compass-glacier-1920' });
    expect(expiredStepUp.status).toBe(401);
    expect(bodyError(expiredStepUp).code).toBe(ERROR_CODES.STEP_UP_REQUIRED);

    // Re-verify TOTP via step-up
    const code3 = generateSync({ secret, epoch: Math.floor(clock.now().getTime() / 1000) });
    const stepUpRes = await request(app)
      .post('/api/v1/auth/step-up')
      .set('Authorization', `Bearer ${fullToken}`)
      .send({ code: code3 });
    expect(stepUpRes.status).toBe(200);

    // Disable MFA disallowed for VERIFIER/ADMIN (§8.2)
    await container.prisma.userRole.create({ data: { userId, roleId: 2 } });
    await container.sessionStore.invalidateSession((decodeJwt(fullToken)['sid'] as string) ?? '');
    const verifierDisable = await request(app)
      .post('/api/v1/me/mfa/disable')
      .set('Authorization', `Bearer ${fullToken}`)
      .send({});
    expect(verifierDisable.status).toBe(403);
  });
});
