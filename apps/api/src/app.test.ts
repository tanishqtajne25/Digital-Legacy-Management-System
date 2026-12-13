import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { ERROR_CODES } from '@legacy/shared';
import type { Request, Response } from 'express';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from './app.js';
import type { AppConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { getValidated, validate } from './middleware/validate.js';
import type { ReadinessChecker } from './modules/health/health.routes.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    WEB_ORIGIN: 'http://localhost:5173',
    DATABASE_URL: 'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test',
    MIGRATION_DATABASE_URL:
      'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test',
    REDIS_URL: 'redis://localhost:6379',
    JWT_PRIVATE_KEY_PEM: 'synthetic-private-pem',
    JWT_PUBLIC_KEY_PEM: 'synthetic-public-pem',
    JWT_ISSUER: 'digital-legacy-platform',
    JWT_AUDIENCE: 'digital-legacy-api',
    ACCESS_TOKEN_TTL_SEC: 600,
    REFRESH_TOKEN_TTL_DAYS: 14,
    KEK_CURRENT_VERSION: 1,
    KEK_V1: Buffer.alloc(32, 1).toString('base64'),
    SMTP_HOST: 'localhost',
    SMTP_PORT: 1025,
    SMTP_USER: '',
    SMTP_PASS: '',
    MAIL_FROM: 'no-reply@legacy.local',
    STORAGE_DIR: './storage',
    MAX_UPLOAD_MB: 10,
    TRUST_PROXY: false,
    LOG_LEVEL: 'silent',
    ...overrides,
  };
}

function makeTestApp(options: {
  config?: Partial<AppConfig>;
  readiness?: ReadinessChecker;
  logChunks?: string[];
}) {
  const destination = options.logChunks
    ? new Writable({
        write(chunk: Buffer, _enc, cb) {
          options.logChunks?.push(chunk.toString('utf8'));
          cb();
        },
      })
    : undefined;

  const logger = createLogger({
    level: options.logChunks ? 'info' : 'silent',
    destination,
  });

  const echoSchema = z
    .object({
      name: z.string().min(2).max(50),
    })
    .strict();

  return createApp({
    config: makeConfig(options.config),
    logger,
    globalRateLimiter: new RateLimiterMemory({ points: 100, duration: 60 }),
    readiness: options.readiness ?? {
      checkDatabase: async () => Promise.resolve(),
      checkRedis: async () => Promise.resolve(),
    },
    registerExtraRoutes: (apiV1) => {
      apiV1.post(
        '/test-validate',
        validate({ body: echoSchema }),
        (_req: Request, res: Response) => {
          const validated = getValidated<{ name: string }>(res);
          res.status(200).json({ data: validated.body });
        },
      );

      apiV1.get('/test-boom', () => {
        throw new Error('sensitive internal sql detail SELECT * FROM users');
      });
    },
  });
}

describe('Phase 2 API skeleton unit tests', () => {
  it('sets hardened security headers and correlation ID on every response (SEC-TRANSPORT-*)', async () => {
    const app = makeTestApp({});
    const res = await request(app).get('/api/v1/health/live');

    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['permissions-policy']).toContain('camera=()');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('enforces exact-origin CORS allow-list (SEC-TRANSPORT-03)', async () => {
    const app = makeTestApp({});

    const allowed = await request(app)
      .get('/api/v1/health/live')
      .set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await request(app)
      .get('/api/v1/health/live')
      .set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns RFC 9457 problem+json 404 on unknown routes', async () => {
    const app = makeTestApp({});
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({
      status: 404,
      code: ERROR_CODES.NOT_FOUND,
      requestId: res.headers['x-request-id'],
    });
  });

  it('rejects malformed JSON (400), oversized body (413), and non-JSON Content-Type (415)', async () => {
    const app = makeTestApp({});

    const malformed = await request(app)
      .post('/api/v1/test-validate')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(malformed.status).toBe(400);
    expect(malformed.headers['content-type']).toContain('application/problem+json');
    expect(malformed.body).toMatchObject({ code: ERROR_CODES.BAD_REQUEST });

    const oversized = await request(app)
      .post('/api/v1/test-validate')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'a'.repeat(110 * 1024) }));
    expect(oversized.status).toBe(413);
    expect(oversized.headers['content-type']).toContain('application/problem+json');
    expect(oversized.body).toMatchObject({ code: ERROR_CODES.PAYLOAD_TOO_LARGE });

    const wrongType = await request(app)
      .post('/api/v1/test-validate')
      .set('Content-Type', 'text/plain')
      .send('name=alice');
    expect(wrongType.status).toBe(415);
    expect(wrongType.headers['content-type']).toContain('application/problem+json');
    expect(wrongType.body).toMatchObject({ code: ERROR_CODES.UNSUPPORTED_MEDIA_TYPE });
  });

  it('rejects unknown fields and invalid payloads via Zod validate middleware (SEC-INPUT-01)', async () => {
    const app = makeTestApp({});

    const unknownField = await request(app)
      .post('/api/v1/test-validate')
      .send({ name: 'Alice', extraField: true });
    expect(unknownField.status).toBe(422);
    expect(unknownField.headers['content-type']).toContain('application/problem+json');
    expect(unknownField.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });

    const valid = await request(app).post('/api/v1/test-validate').send({ name: 'Alice' });
    expect(valid.status).toBe(200);
    expect(valid.body).toEqual({ data: { name: 'Alice' } });
  });

  it('does not leak internal details on unhandled 500 or 503 readiness failures (SEC-LOG-04)', async () => {
    const app = makeTestApp({
      readiness: {
        checkDatabase: async () => Promise.reject(new Error('pg version 16.15 secret connection')),
        checkRedis: async () => Promise.resolve(),
      },
    });

    const boom = await request(app).get('/api/v1/test-boom');
    expect(boom.status).toBe(500);
    expect(boom.headers['content-type']).toContain('application/problem+json');
    expect(JSON.stringify(boom.body)).not.toContain('SELECT * FROM users');

    const ready = await request(app).get('/api/v1/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.headers['content-type']).toContain('application/problem+json');
    expect(JSON.stringify(ready.body)).not.toContain('16.15');
  });

  it('serves OpenAPI 3.1 spec only in non-production environments', async () => {
    const devApp = makeTestApp({ config: { NODE_ENV: 'development' } });
    const devRes = await request(devApp).get('/api/docs/openapi.json');
    expect(devRes.status).toBe(200);
    expect(devRes.body).toMatchObject({
      openapi: '3.1.0',
    });

    const prodApp = makeTestApp({ config: { NODE_ENV: 'production' } });
    const prodRes = await request(prodApp).get('/api/docs/openapi.json');
    expect(prodRes.status).toBe(404);
  });

  it('includes requestId and redacts Authorization/Cookie headers in HTTP logs (SEC-LOG-01)', async () => {
    const logChunks: string[] = [];
    const app = makeTestApp({ logChunks });

    const res = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'req-custom-123456')
      .set('Authorization', 'Bearer super-secret-jwt')
      .set('Cookie', '__Host-refresh=secret-cookie');

    expect(res.status).toBe(200);
    const logs = logChunks.join('');
    expect(logs).toContain('req-custom-123456');
    expect(logs).not.toContain('super-secret-jwt');
    expect(logs).not.toContain('secret-cookie');
  });

  it('enforces CSP-compatible web HTML and disabled production sourcemaps (SEC-WEB-02)', () => {
    const html = readFileSync(path.resolve(import.meta.dirname, '../../web/index.html'), 'utf8');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son\w+=/i);

    const viteCfg = readFileSync(
      path.resolve(import.meta.dirname, '../../web/vite.config.ts'),
      'utf8',
    );
    expect(viteCfg).toContain('sourcemap: false');
  });
});
