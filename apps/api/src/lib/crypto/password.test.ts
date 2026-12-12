import { describe, expect, it } from 'vitest';
import { hashPassword, validatePasswordPolicy, verifyPassword } from './password.js';

describe('Password policy & Argon2id hashing (SEC-AUTH-01, SEC-AUTH-02)', () => {
  const ctx = { email: 'aarav.sharma@legacy.example', fullName: 'Aarav Sharma' };

  it('rejects short, weak, or identity-containing passwords', () => {
    expect(validatePasswordPolicy('shortpass', ctx)).toMatch(/at least 12/);
    expect(validatePasswordPolicy('password123456', ctx)).toMatch(/weak/);
    expect(validatePasswordPolicy('my-aarav-passphrase-99', ctx)).toMatch(/name/);
    expect(validatePasswordPolicy('aarav.sharma-secret-phrase', ctx)).toMatch(/email/);
  });

  it('accepts strong passphrases without composition rules', () => {
    expect(validatePasswordPolicy('correct horse battery staple ocean', ctx)).toBeNull();
  });

  it('hashes and verifies with Argon2id', async () => {
    const hash = await hashPassword('amber-lantern-river-9482');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    await expect(verifyPassword(hash, 'amber-lantern-river-9482')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'wrong-password-12345')).resolves.toBe(false);
  });
});
