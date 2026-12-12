import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildAad, decryptAesGcm, encryptAesGcm } from './aes-gcm.js';

describe('AES-256-GCM envelope primitive (SEC-CRYPTO-02, SEC-CRYPTO-05)', () => {
  it('round-trips plaintext with matching key and AAD', () => {
    const key = randomBytes(32);
    const aad = buildAad('mfa_totp', 'user-1', 'user-1');
    const plaintext = Buffer.from('JBSWY3DPEHPK3PXP', 'utf8');

    const blob = encryptAesGcm(key, plaintext, aad);
    expect(blob[0]).toBe(1);
    expect(blob.length).toBe(1 + 12 + plaintext.length + 16);

    const decrypted = decryptAesGcm(key, blob, aad);
    expect(decrypted.equals(plaintext)).toBe(true);
  });

  it('uses a fresh random 96-bit nonce on every encryption', () => {
    const key = randomBytes(32);
    const aad = buildAad('mfa_totp', 'user-1', 'user-1');
    const plaintext = Buffer.from('same-secret', 'utf8');

    const blob1 = encryptAesGcm(key, plaintext, aad);
    const blob2 = encryptAesGcm(key, plaintext, aad);
    expect(blob1.equals(blob2)).toBe(false);
  });

  it('rejects tampered ciphertext/tag, wrong key, and wrong AAD', () => {
    const key = randomBytes(32);
    const wrongKey = randomBytes(32);
    const aad = buildAad('mfa_totp', 'user-1', 'user-1');
    const wrongAad = buildAad('mfa_totp', 'user-2', 'user-2');
    const blob = encryptAesGcm(key, Buffer.from('secret', 'utf8'), aad);

    const tampered = Buffer.from(blob);
    tampered.writeUInt8((tampered.at(-1) ?? 0) ^ 0xff, tampered.length - 1);

    expect(() => decryptAesGcm(key, tampered, aad)).toThrow();
    expect(() => decryptAesGcm(wrongKey, blob, aad)).toThrow();
    expect(() => decryptAesGcm(key, blob, wrongAad)).toThrow();
  });
});
