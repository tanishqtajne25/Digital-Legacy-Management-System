import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export interface OpaqueToken {
  readonly raw: string;
  readonly hash: Buffer;
}

/**
 * Generates a 256-bit random opaque token and its SHA-256 hash (SEC-AUTH-06, SEC-SESS-02).
 */
export function generateOpaqueToken(): OpaqueToken {
  const raw = randomBytes(32).toString('base64url');
  return {
    raw,
    hash: hashOpaqueToken(raw),
  };
}

export function hashOpaqueToken(raw: string): Buffer {
  return createHash('sha256').update(raw, 'utf8').digest();
}

export function constantTimeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function formatRecoveryCode(bytes: Buffer): string {
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    const byte = bytes.at(i) ?? 0;
    chars += RECOVERY_CODE_ALPHABET.charAt(byte % RECOVERY_CODE_ALPHABET.length);
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code), 'utf8').digest('hex');
}

/**
 * Generates 10 single-use recovery codes and their SHA-256 hashes (SEC-AUTH-03).
 */
export function generateRecoveryCodes(count = 10): {
  readonly plainCodes: readonly string[];
  readonly hashes: readonly string[];
} {
  const plainCodes: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const code = formatRecoveryCode(randomBytes(12));
    plainCodes.push(code);
    hashes.push(hashRecoveryCode(code));
  }

  return { plainCodes, hashes };
}
