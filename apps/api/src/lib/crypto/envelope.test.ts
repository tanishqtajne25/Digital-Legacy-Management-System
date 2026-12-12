import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildAad } from './aes-gcm.js';
import { decryptWithUserVaultKey, encryptWithUserVaultKey } from './envelope.js';
import { EnvKeyWrapper } from './key-wrapper.js';

describe('Envelope encryption KEK -> VK -> DEK (SEC-CRYPTO-03, SEC-CRYPTO-05)', () => {
  const kekV1 = randomBytes(32);
  const kekV2 = randomBytes(32);
  const keyWrapper = new EnvKeyWrapper(
    1,
    new Map([
      [1, kekV1],
      [2, kekV2],
    ]),
  );

  const ownerId = 'owner-uuid-1';
  const assetId = 'asset-uuid-1';
  const vkPlain = randomBytes(32);
  const { wrappedKey: wrappedVaultKey, kekVersion } = keyWrapper.wrap(
    vkPlain,
    buildAad('vk', ownerId, ownerId),
    1,
  );

  it('round-trips payload and uses a unique DEK per encryption', () => {
    const plaintext = Buffer.from(JSON.stringify({ account: 'SYNTH-9981' }), 'utf8');

    const enc1 = encryptWithUserVaultKey({
      keyWrapper,
      wrappedVaultKey,
      kekVersion,
      ownerId,
      entityId: assetId,
      purpose: 'asset_secret',
      plaintext,
    });
    const enc2 = encryptWithUserVaultKey({
      keyWrapper,
      wrappedVaultKey,
      kekVersion,
      ownerId,
      entityId: assetId,
      purpose: 'asset_secret',
      plaintext,
    });

    expect(enc1.wrappedDek.equals(enc2.wrappedDek)).toBe(false);
    expect(enc1.ciphertext.equals(enc2.ciphertext)).toBe(false);

    const decrypted = decryptWithUserVaultKey({
      keyWrapper,
      wrappedVaultKey,
      kekVersion,
      wrappedDek: enc1.wrappedDek,
      ciphertext: enc1.ciphertext,
      ownerId,
      entityId: assetId,
      purpose: 'asset_secret',
    });
    expect(decrypted.equals(plaintext)).toBe(true);
  });

  it('rejects tampered ciphertext, wrong AAD (moved row/owner), and wrong VK', () => {
    const plaintext = Buffer.from('synthetic-vault-secret', 'utf8');
    const enc = encryptWithUserVaultKey({
      keyWrapper,
      wrappedVaultKey,
      kekVersion,
      ownerId,
      entityId: assetId,
      purpose: 'asset_secret',
      plaintext,
    });

    const tampered = Buffer.from(enc.ciphertext);
    tampered.writeUInt8((tampered.at(-1) ?? 0) ^ 0xff, tampered.length - 1);

    expect(() =>
      decryptWithUserVaultKey({
        keyWrapper,
        wrappedVaultKey,
        kekVersion,
        wrappedDek: enc.wrappedDek,
        ciphertext: tampered,
        ownerId,
        entityId: assetId,
        purpose: 'asset_secret',
      }),
    ).toThrow();

    // Moving ciphertext/wrappedDek to another entity or owner fails AAD verification
    expect(() =>
      decryptWithUserVaultKey({
        keyWrapper,
        wrappedVaultKey,
        kekVersion,
        wrappedDek: enc.wrappedDek,
        ciphertext: enc.ciphertext,
        ownerId,
        entityId: 'asset-uuid-2',
        purpose: 'asset_secret',
      }),
    ).toThrow();

    // Wrong VK fails unwrap
    const otherOwnerVk = keyWrapper.wrap(
      randomBytes(32),
      buildAad('vk', ownerId, ownerId),
      1,
    ).wrappedKey;
    expect(() =>
      decryptWithUserVaultKey({
        keyWrapper,
        wrappedVaultKey: otherOwnerVk,
        kekVersion: 1,
        wrappedDek: enc.wrappedDek,
        ciphertext: enc.ciphertext,
        ownerId,
        entityId: assetId,
        purpose: 'asset_secret',
      }),
    ).toThrow();
  });

  it('supports KEK rotation via rewrap without re-encrypting DEKs or payloads', () => {
    const plaintext = Buffer.from('rotate-kek-secret', 'utf8');
    const enc = encryptWithUserVaultKey({
      keyWrapper,
      wrappedVaultKey,
      kekVersion: 1,
      ownerId,
      entityId: assetId,
      purpose: 'asset_secret',
      plaintext,
    });

    const rotated = keyWrapper.rewrap(wrappedVaultKey, buildAad('vk', ownerId, ownerId), 1, 2);
    expect(rotated.kekVersion).toBe(2);

    const decrypted = decryptWithUserVaultKey({
      keyWrapper,
      wrappedVaultKey: rotated.wrappedKey,
      kekVersion: rotated.kekVersion,
      wrappedDek: enc.wrappedDek,
      ciphertext: enc.ciphertext,
      ownerId,
      entityId: assetId,
      purpose: 'asset_secret',
    });
    expect(decrypted.equals(plaintext)).toBe(true);
  });
});
