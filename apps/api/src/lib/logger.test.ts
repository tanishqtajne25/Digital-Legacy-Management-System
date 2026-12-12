import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

describe('createLogger (SEC-LOG-01)', () => {
  it('redacts sensitive fields and preserves requestId in structured JSON logs', () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk.toString('utf8'));
        callback();
      },
    });

    const logger = createLogger({ level: 'info', destination: stream });
    logger.info(
      {
        requestId: 'req-abc-123',
        password: 'plain-password',
        token: 'plain-token',
        authorization: 'Bearer secret-jwt',
        cookie: '__Host-refresh=xyz',
        secret: 'top-secret',
        ciphertext: '0xdeadbeef',
        secret_enc: 'enc-totp',
        otp: '123456',
        req: {
          headers: {
            authorization: 'Bearer header-jwt',
            cookie: 'session=abc',
          },
        },
        nested: {
          password: 'nested-password',
          secret: 'nested-secret',
        },
      },
      'test log line',
    );

    const output = chunks.join('');
    const parsed = JSON.parse(output) as Record<string, unknown>;
    expect(parsed['requestId']).toBe('req-abc-123');
    expect(parsed['password']).toBe('[REDACTED]');
    expect(parsed['token']).toBe('[REDACTED]');
    expect(parsed['authorization']).toBe('[REDACTED]');
    expect(parsed['cookie']).toBe('[REDACTED]');
    expect(parsed['secret']).toBe('[REDACTED]');
    expect(parsed['ciphertext']).toBe('[REDACTED]');
    expect(parsed['secret_enc']).toBe('[REDACTED]');
    expect(parsed['otp']).toBe('[REDACTED]');
    expect(output).not.toContain('plain-password');
    expect(output).not.toContain('plain-token');
    expect(output).not.toContain('Bearer secret-jwt');
    expect(output).not.toContain('Bearer header-jwt');
    expect(output).not.toContain('nested-password');
    expect(output).not.toContain('123456');
  });
});
