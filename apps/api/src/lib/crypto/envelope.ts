import { randomBytes } from 'node:crypto';
import {
  AES_256_KEY_BYTES,
  CRYPTO_VERSION_V1,
  buildAad,
  decryptAesGcm,
  encryptAesGcm,
} from './aes-gcm.js';
import type { KeyWrapper } from './key-wrapper.js';

export interface EncryptedEnvelopeResult {
  readonly ciphertext: Buffer;
  readonly wrappedDek: Buffer;
  readonly cryptoVersion: number;
}

/**
 * Encrypts plaintext with a fresh random 256-bit DEK wrapped by the owner's VK (§6.1, SEC-CRYPTO-03).
 */
export function encryptWithUserVaultKey(input: {
  readonly keyWrapper: KeyWrapper;
  readonly wrappedVaultKey: Buffer;
  readonly kekVersion: number;
  readonly ownerId: string;
  readonly entityId: string;
  readonly purpose: string;
  readonly plaintext: Buffer;
}): EncryptedEnvelopeResult {
  const vk = input.keyWrapper.unwrap(
    input.wrappedVaultKey,
    buildAad('vk', input.ownerId, input.ownerId),
    input.kekVersion,
  );
  const dek = randomBytes(AES_256_KEY_BYTES);

  try {
    const payloadAad = buildAad(input.purpose, input.ownerId, input.entityId);
    const dekAad = buildAad('dek', input.ownerId, input.entityId);

    const ciphertext = encryptAesGcm(dek, input.plaintext, payloadAad);
    const wrappedDek = encryptAesGcm(vk, dek, dekAad);

    return {
      ciphertext,
      wrappedDek,
      cryptoVersion: CRYPTO_VERSION_V1,
    };
  } finally {
    vk.fill(0);
    dek.fill(0);
  }
}

/**
 * Decrypts ciphertext via KEK -> VK -> DEK -> payload with strict AAD binding (§6.1).
 */
export function decryptWithUserVaultKey(input: {
  readonly keyWrapper: KeyWrapper;
  readonly wrappedVaultKey: Buffer;
  readonly kekVersion: number;
  readonly wrappedDek: Buffer;
  readonly ciphertext: Buffer;
  readonly ownerId: string;
  readonly entityId: string;
  readonly purpose: string;
}): Buffer {
  const vk = input.keyWrapper.unwrap(
    input.wrappedVaultKey,
    buildAad('vk', input.ownerId, input.ownerId),
    input.kekVersion,
  );

  let dek: Buffer | null = null;
  try {
    const dekAad = buildAad('dek', input.ownerId, input.entityId);
    dek = decryptAesGcm(vk, input.wrappedDek, dekAad);

    const payloadAad = buildAad(input.purpose, input.ownerId, input.entityId);
    return decryptAesGcm(dek, input.ciphertext, payloadAad);
  } finally {
    vk.fill(0);
    if (dek) {
      dek.fill(0);
    }
  }
}

/**
 * Encrypts plaintext with a fresh random DEK wrapped by KEK (for claim documents accessed by verifiers/workers).
 */
export function encryptWithKek(input: {
  readonly keyWrapper: KeyWrapper;
  readonly kekVersion?: number | undefined;
  readonly ownerId: string;
  readonly entityId: string;
  readonly purpose: string;
  readonly plaintext: Buffer;
}): EncryptedEnvelopeResult {
  const dek = randomBytes(AES_256_KEY_BYTES);
  try {
    const payloadAad = buildAad(input.purpose, input.ownerId, input.entityId);
    const dekAad = buildAad(`${input.purpose}_dek`, input.ownerId, input.entityId);
    const ciphertext = encryptAesGcm(dek, input.plaintext, payloadAad);
    const wrapped = input.keyWrapper.wrap(dek, dekAad, input.kekVersion);
    return {
      ciphertext,
      wrappedDek: wrapped.wrappedKey,
      cryptoVersion: wrapped.kekVersion,
    };
  } finally {
    dek.fill(0);
  }
}

export function decryptWithKek(input: {
  readonly keyWrapper: KeyWrapper;
  readonly kekVersion: number;
  readonly wrappedDek: Buffer;
  readonly ciphertext: Buffer;
  readonly ownerId: string;
  readonly entityId: string;
  readonly purpose: string;
}): Buffer {
  const dekAad = buildAad(`${input.purpose}_dek`, input.ownerId, input.entityId);
  const dek = input.keyWrapper.unwrap(input.wrappedDek, dekAad, input.kekVersion);
  try {
    const payloadAad = buildAad(input.purpose, input.ownerId, input.entityId);
    return decryptAesGcm(dek, input.ciphertext, payloadAad);
  } finally {
    dek.fill(0);
  }
}
