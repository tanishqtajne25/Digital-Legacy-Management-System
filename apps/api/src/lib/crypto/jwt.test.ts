import { generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { JwtService } from './jwt.js';

describe('JwtService (SEC-SESS-01)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const service = new JwtService({
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    issuer: 'digital-legacy-platform',
    audience: 'digital-legacy-api',
    ttlSeconds: 600,
  });

  it('signs and verifies EdDSA access tokens with minimal claims', async () => {
    const now = new Date('2026-12-12T10:00:00.000Z');
    const token = await service.signAccessToken({
      userId: 'user-1',
      sessionId: 'sess-1',
      amr: ['pwd', 'mfa'],
      now,
    });

    const verified = await service.verifyAccessToken(token, now);
    expect(verified).toMatchObject({
      sub: 'user-1',
      sid: 'sess-1',
      amr: ['pwd', 'mfa'],
      iss: 'digital-legacy-platform',
      aud: 'digital-legacy-api',
    });
  });

  it('rejects expired tokens and HS256 algorithm confusion attacks', async () => {
    const issuedAt = new Date('2026-12-12T10:00:00.000Z');
    const token = await service.signAccessToken({
      userId: 'user-1',
      sessionId: 'sess-1',
      amr: ['pwd', 'mfa'],
      now: issuedAt,
    });

    const afterExpiry = new Date(issuedAt.getTime() + 601_000);
    await expect(service.verifyAccessToken(token, afterExpiry)).rejects.toThrow();

    const forgedHs256 = await new SignJWT({ sid: 'sess-1', amr: ['pwd', 'mfa'] })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer('digital-legacy-platform')
      .setAudience('digital-legacy-api')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(Buffer.from(publicKey, 'utf8'));

    await expect(service.verifyAccessToken(forgedHs256, issuedAt)).rejects.toThrow();
  });
});
