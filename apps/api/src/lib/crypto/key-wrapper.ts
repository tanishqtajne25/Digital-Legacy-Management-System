import { AES_256_KEY_BYTES, decryptAesGcm, encryptAesGcm } from './aes-gcm.js';

export interface WrappedKeyResult {
  readonly wrappedKey: Buffer;
  readonly kekVersion: number;
}

export interface KeyWrapper {
  wrap(key: Buffer, aad: Buffer, kekVersion?: number): WrappedKeyResult;
  unwrap(wrappedKey: Buffer, aad: Buffer, kekVersion: number): Buffer;
  rewrap(
    wrappedKey: Buffer,
    aad: Buffer,
    oldKekVersion: number,
    newKekVersion?: number,
  ): WrappedKeyResult;
}

/**
 * Env-KEK KeyWrapper implementation (§6.1, SEC-CRYPTO-03).
 */
export class EnvKeyWrapper implements KeyWrapper {
  private readonly keks: ReadonlyMap<number, Buffer>;
  private readonly currentVersion: number;

  public constructor(currentVersion: number, keks: ReadonlyMap<number, Buffer>) {
    if (!keks.has(currentVersion)) {
      throw new Error(`Missing KEK for current version ${String(currentVersion)}`);
    }
    for (const [version, kek] of keks) {
      if (kek.length !== AES_256_KEY_BYTES) {
        throw new Error(`KEK version ${String(version)} must be 32 bytes`);
      }
    }
    this.currentVersion = currentVersion;
    this.keks = keks;
  }

  public wrap(key: Buffer, aad: Buffer, kekVersion = this.currentVersion): WrappedKeyResult {
    const kek = this.keks.get(kekVersion);
    if (!kek) {
      throw new Error(`Unknown KEK version ${String(kekVersion)}`);
    }
    return {
      wrappedKey: encryptAesGcm(kek, key, aad),
      kekVersion,
    };
  }

  public unwrap(wrappedKey: Buffer, aad: Buffer, kekVersion: number): Buffer {
    const kek = this.keks.get(kekVersion);
    if (!kek) {
      throw new Error(`Unknown KEK version ${String(kekVersion)}`);
    }
    return decryptAesGcm(kek, wrappedKey, aad);
  }

  public rewrap(
    wrappedKey: Buffer,
    aad: Buffer,
    oldKekVersion: number,
    newKekVersion = this.currentVersion,
  ): WrappedKeyResult {
    const plainKey = this.unwrap(wrappedKey, aad, oldKekVersion);
    try {
      return this.wrap(plainKey, aad, newKekVersion);
    } finally {
      plainKey.fill(0);
    }
  }
}

/**
 * Deterministic test fake implementing the KeyWrapper contract.
 */
export class FakeKeyWrapper implements KeyWrapper {
  private readonly keks = new Map<number, Buffer>();
  private readonly currentVersion: number;

  public constructor(currentVersion = 1) {
    this.currentVersion = currentVersion;
    this.keks.set(1, Buffer.alloc(AES_256_KEY_BYTES, 0x42));
    this.keks.set(2, Buffer.alloc(AES_256_KEY_BYTES, 0x43));
  }

  public wrap(key: Buffer, aad: Buffer, kekVersion = this.currentVersion): WrappedKeyResult {
    const kek = this.keks.get(kekVersion);
    if (!kek) {
      throw new Error(`Unknown KEK version ${String(kekVersion)}`);
    }
    return { wrappedKey: encryptAesGcm(kek, key, aad), kekVersion };
  }

  public unwrap(wrappedKey: Buffer, aad: Buffer, kekVersion: number): Buffer {
    const kek = this.keks.get(kekVersion);
    if (!kek) {
      throw new Error(`Unknown KEK version ${String(kekVersion)}`);
    }
    return decryptAesGcm(kek, wrappedKey, aad);
  }

  public rewrap(
    wrappedKey: Buffer,
    aad: Buffer,
    oldKekVersion: number,
    newKekVersion = this.currentVersion,
  ): WrappedKeyResult {
    const plainKey = this.unwrap(wrappedKey, aad, oldKekVersion);
    try {
      return this.wrap(plainKey, aad, newKekVersion);
    } finally {
      plainKey.fill(0);
    }
  }
}
