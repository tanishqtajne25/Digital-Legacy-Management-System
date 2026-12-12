import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildAad } from './aes-gcm.js';
import { EnvKeyWrapper, FakeKeyWrapper, type KeyWrapper } from './key-wrapper.js';

function runKeyWrapperContractTests(name: string, createWrapper: () => KeyWrapper): void {
  describe(`KeyWrapper contract: ${name}`, () => {
    it('wraps and unwraps a 32-byte key with matching AAD', () => {
      const wrapper = createWrapper();
      const dek = randomBytes(32);
      const aad = buildAad('vk', 'user-1', 'user-1');

      const { wrappedKey, kekVersion } = wrapper.wrap(dek, aad);
      const unwrapped = wrapper.unwrap(wrappedKey, aad, kekVersion);
      expect(unwrapped.equals(dek)).toBe(true);
    });

    it('rejects unwrap with wrong AAD or tampered wrapped blob', () => {
      const wrapper = createWrapper();
      const dek = randomBytes(32);
      const aad = buildAad('vk', 'user-1', 'user-1');
      const wrongAad = buildAad('vk', 'user-2', 'user-2');

      const { wrappedKey, kekVersion } = wrapper.wrap(dek, aad);
      expect(() => wrapper.unwrap(wrappedKey, wrongAad, kekVersion)).toThrow();

      const tampered = Buffer.from(wrappedKey);
      tampered.writeUInt8((tampered.at(-1) ?? 0) ^ 0x01, tampered.length - 1);
      expect(() => wrapper.unwrap(tampered, aad, kekVersion)).toThrow();
    });
  });
}

runKeyWrapperContractTests(
  'EnvKeyWrapper',
  () => new EnvKeyWrapper(1, new Map([[1, randomBytes(32)]])),
);
runKeyWrapperContractTests('FakeKeyWrapper', () => new FakeKeyWrapper(1));
