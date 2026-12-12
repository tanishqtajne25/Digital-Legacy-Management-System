import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const CRYPTO_VERSION_V1 = 1;
export const AES_GCM_NONCE_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;
export const AES_256_KEY_BYTES = 32;

const MIN_BLOB_BYTES = 1 + AES_GCM_NONCE_BYTES + AES_GCM_TAG_BYTES;

/**
 * Builds context-binding AAD (`purpose|ownerId|entityId`) per §6.1.
 */
export function buildAad(purpose: string, ownerId: string, entityId: string): Buffer {
  return Buffer.from(`${purpose}|${ownerId}|${entityId}`, 'utf8');
}

/**
 * Encrypts plaintext using AES-256-GCM with layout [version:1][nonce:12][ciphertext:n][tag:16].
 */
export function encryptAesGcm(key: Buffer, plaintext: Buffer, aad: Buffer): Buffer {
  if (key.length !== AES_256_KEY_BYTES) {
    throw new Error('AES-256-GCM key must be exactly 32 bytes');
  }

  const nonce = randomBytes(AES_GCM_NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);

  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const version = Buffer.from([CRYPTO_VERSION_V1]);

  return Buffer.concat([version, nonce, ciphertext, tag]);
}

/**
 * Decrypts AES-256-GCM payload formatted as [version:1][nonce:12][ciphertext:n][tag:16].
 */
export function decryptAesGcm(key: Buffer, blob: Buffer, aad: Buffer): Buffer {
  if (key.length !== AES_256_KEY_BYTES) {
    throw new Error('AES-256-GCM key must be exactly 32 bytes');
  }
  if (blob.length < MIN_BLOB_BYTES) {
    throw new Error('Ciphertext blob is malformed or truncated');
  }

  const version = blob[0];
  if (version !== CRYPTO_VERSION_V1) {
    throw new Error(`Unsupported crypto version: ${String(version)}`);
  }

  const nonceStart = 1;
  const ciphertextStart = nonceStart + AES_GCM_NONCE_BYTES;
  const tagStart = blob.length - AES_GCM_TAG_BYTES;

  const nonce = blob.subarray(nonceStart, ciphertextStart);
  const ciphertext = blob.subarray(ciphertextStart, tagStart);
  const tag = blob.subarray(tagStart);

  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
