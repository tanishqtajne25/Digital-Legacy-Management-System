import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const validEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  PORT: '3000',
  WEB_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test',
  MIGRATION_DATABASE_URL:
    'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_PRIVATE_KEY_PEM: privateKey,
  JWT_PUBLIC_KEY_PEM: publicKey,
  JWT_ISSUER: 'digital-legacy-platform',
  JWT_AUDIENCE: 'digital-legacy-api',
  ACCESS_TOKEN_TTL_SEC: '600',
  REFRESH_TOKEN_TTL_DAYS: '14',
  KEK_CURRENT_VERSION: '1',
  KEK_V1: Buffer.alloc(32, 1).toString('base64'),
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_USER: '',
  SMTP_PASS: '',
  MAIL_FROM: 'no-reply@legacy.local',
  STORAGE_DIR: './storage',
  MAX_UPLOAD_MB: '10',
  TRUST_PROXY: 'false',
  LOG_LEVEL: 'info',
};

describe('parseEnv (SEC-CONFIG-01)', () => {
  it('parses a complete valid configuration', () => {
    const config = parseEnv(validEnv);
    expect(config.PORT).toBe(3000);
    expect(config.ACCESS_TOKEN_TTL_SEC).toBe(600);
    expect(config.TRUST_PROXY).toBe(false);
  });

  it('rejects ACCESS_TOKEN_TTL_SEC greater than 600 (SEC-SESS-01)', () => {
    expect(() => parseEnv({ ...validEnv, ACCESS_TOKEN_TTL_SEC: '900' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects KEK_V1 that is not 32 bytes', () => {
    expect(() => parseEnv({ ...validEnv, KEK_V1: 'dG9vLXNob3J0' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('fails fast when required variables are missing', () => {
    const incomplete = { ...validEnv };
    delete incomplete.DATABASE_URL;
    expect(() => parseEnv(incomplete)).toThrow(/DATABASE_URL/);
  });

  it('rejects placeholder or malformed JWT PEM keys at startup', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        JWT_PRIVATE_KEY_PEM: 'REPLACE_WITH_DEV_PRIVATE_KEY_PEM',
      }),
    ).toThrow(/JWT_PRIVATE_KEY_PEM/);
  });

  it('normalizes escaped newlines in JWT PEM keys', () => {
    const escaped = parseEnv({
      ...validEnv,
      JWT_PRIVATE_KEY_PEM: privateKey.replace(/\n/g, '\\n'),
      JWT_PUBLIC_KEY_PEM: publicKey.replace(/\n/g, '\\n'),
    });
    expect(escaped.JWT_PRIVATE_KEY_PEM).toContain('\n');
    expect(escaped.JWT_PUBLIC_KEY_PEM).toContain('\n');
  });
});
