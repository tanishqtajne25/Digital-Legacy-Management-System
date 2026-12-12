import argon2 from 'argon2';
import zxcvbn from 'zxcvbn';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

// Precomputed Argon2id hash used for timing equalization when an email does not exist (SEC-AUTH-05).
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c3ludGhldGljZHVtbXlzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/**
 * Validates password against NIST SP 800-63B rules (SEC-AUTH-02).
 * Returns null if valid, or a descriptive message if rejected.
 */
export function validatePasswordPolicy(
  password: string,
  context: { readonly email: string; readonly fullName: string },
): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${String(MIN_PASSWORD_LENGTH)} characters`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must not exceed ${String(MAX_PASSWORD_LENGTH)} characters`;
  }

  const lowerPassword = password.toLowerCase();
  const normalizedEmail = context.email.trim().toLowerCase();
  const emailLocalPart = normalizedEmail.split('@')[0] ?? '';

  if (emailLocalPart.length >= 3 && lowerPassword.includes(emailLocalPart)) {
    return 'Password must not contain your email address';
  }

  const nameTokens = context.fullName
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length >= 3);

  for (const token of nameTokens) {
    if (lowerPassword.includes(token)) {
      return 'Password must not contain your name';
    }
  }

  const strength = zxcvbn(password, [normalizedEmail, emailLocalPart, ...nameTokens]);
  if (strength.score < 3) {
    return 'Password is too weak or predictable; choose a longer or less common passphrase';
  }

  return null;
}

/**
 * Hashes passwords using Argon2id (>= 64 MiB, t >= 3, p = 1) per SEC-AUTH-01.
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(DUMMY_ARGON2_HASH, password);
}
