import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

const booleanFromEnv = z.enum(['true', 'false']).transform((value) => value === 'true');

const base64Key32Bytes = z
  .string()
  .min(1)
  .refine(
    (value) => Buffer.from(value, 'base64').length === 32,
    'KEK must decode from base64 to exactly 32 bytes (256 bits)',
  );

function normalizePem(value: string): string {
  return value.replaceAll('\\n', '\n').trim();
}

const ed25519PrivateKeyPem = z
  .string()
  .min(1)
  .transform(normalizePem)
  .refine((pem) => {
    try {
      const key = createPrivateKey({ key: pem, format: 'pem', type: 'pkcs8' });
      return key.asymmetricKeyType === 'ed25519';
    } catch {
      return false;
    }
  }, 'Must be a valid PKCS#8 Ed25519 private key PEM (generate one instead of using the placeholder)');

const ed25519PublicKeyPem = z
  .string()
  .min(1)
  .transform(normalizePem)
  .refine((pem) => {
    try {
      const key = createPublicKey({ key: pem, format: 'pem', type: 'spki' });
      return key.asymmetricKeyType === 'ed25519';
    } catch {
      return false;
    }
  }, 'Must be a valid SPKI Ed25519 public key PEM (generate one instead of using the placeholder)');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65535),
  WEB_ORIGIN: z.string().url(),
  DATABASE_URL: z.string().url(),
  MIGRATION_DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_PRIVATE_KEY_PEM: ed25519PrivateKeyPem,
  JWT_PUBLIC_KEY_PEM: ed25519PublicKeyPem,
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(600),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90),
  KEK_CURRENT_VERSION: z.coerce.number().int().min(1),
  KEK_V1: base64Key32Bytes,
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  MAIL_FROM: z.string().email(),
  STORAGE_DIR: z.string().min(1),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100),
  TRUST_PROXY: booleanFromEnv,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type AppConfig = z.infer<typeof envSchema>;

/**
 * Validates environment variables at startup (SEC-CONFIG-01: fail fast on missing/invalid config).
 */
export function parseEnv(rawEnv: NodeJS.ProcessEnv): AppConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

/**
 * Loads root .env in non-production environments if present, then validates config.
 */
export function loadConfig(): AppConfig {
  if (process.env['NODE_ENV'] !== 'production') {
    const rootEnvPath = path.resolve(import.meta.dirname, '../../../../.env');
    if (existsSync(rootEnvPath)) {
      loadDotenv({ path: rootEnvPath });
    }
  }
  return parseEnv(process.env);
}
