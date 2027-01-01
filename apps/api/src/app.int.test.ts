import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ERROR_CODES } from '@legacy/shared';
import { config as loadDotenv } from 'dotenv';
import { RateLimiterRedis } from 'rate-limiter-flexible';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { type AppContainer, createContainer } from './container.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

describe('Phase 2 API integration tests (Postgres + Redis)', () => {
  let container: AppContainer;

  beforeAll(() => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const config = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      PORT: '3000',
      WEB_ORIGIN: process.env['WEB_ORIGIN'] ?? 'http://localhost:5173',
      DATABASE_URL:
        process.env['TEST_DATABASE_URL'] ??
        'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test?schema=public',
      MIGRATION_DATABASE_URL:
        process.env['TEST_MIGRATION_DATABASE_URL'] ??
        'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test?schema=public',
      REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
      JWT_PRIVATE_KEY_PEM: privateKey,
      JWT_PUBLIC_KEY_PEM: publicKey,
      JWT_ISSUER: process.env['JWT_ISSUER'] ?? 'digital-legacy-platform',
      JWT_AUDIENCE: process.env['JWT_AUDIENCE'] ?? 'digital-legacy-api',
      ACCESS_TOKEN_TTL_SEC: '600',
      REFRESH_TOKEN_TTL_DAYS: '14',
      KEK_CURRENT_VERSION: '1',
      KEK_V1: process.env['KEK_V1'] ?? Buffer.alloc(32, 1).toString('base64'),
      SMTP_HOST: process.env['SMTP_HOST'] ?? 'localhost',
      SMTP_PORT: process.env['SMTP_PORT'] ?? '1025',
      MAIL_FROM: process.env['MAIL_FROM'] ?? 'no-reply@legacy.local',
      STORAGE_DIR: './storage',
      MAX_UPLOAD_MB: '10',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'silent',
    });

    container = createContainer(config);
  });

  afterAll(async () => {
    await container.close();
  });

  it('reports live and ready against real Postgres and Redis', async () => {
    const app = createApp({
      config: container.config,
      logger: container.logger,
      readiness: container.readiness,
      globalRateLimiter: container.globalRateLimiter,
    });

    const liveRes = await request(app).get('/api/v1/health/live');
    expect(liveRes.status).toBe(200);
    expect(liveRes.body).toEqual({ data: { status: 'ok' } });

    const readyRes = await request(app).get('/api/v1/health/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body).toEqual({ data: { status: 'ok' } });
  });

  it('enforces Redis-backed rate limiting with 429 and Retry-After (SEC-RATE-01)', async () => {
    const keyPrefix = `rl:test:${Date.now()}`;
    const tightLimiter = new RateLimiterRedis({
      storeClient: container.redis,
      keyPrefix,
      points: 2,
      duration: 60,
    });

    const app = createApp({
      config: container.config,
      logger: container.logger,
      readiness: container.readiness,
      globalRateLimiter: tightLimiter,
    });

    const r1 = await request(app).get('/api/v1/health/live');
    const r2 = await request(app).get('/api/v1/health/live');
    const r3 = await request(app).get('/api/v1/health/live');

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers['retry-after']).toBeTruthy();
    expect(r3.headers['content-type']).toContain('application/problem+json');
    expect(r3.body).toMatchObject({
      status: 429,
      code: ERROR_CODES.RATE_LIMITED,
    });
  });
});
