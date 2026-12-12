import { SignJWT, importPKCS8, importSPKI, jwtVerify } from 'jose';

type PrivateKeyType = Awaited<ReturnType<typeof importPKCS8>>;
type PublicKeyType = Awaited<ReturnType<typeof importSPKI>>;

export type AuthMethodRef = 'pwd' | 'mfa';

export interface AccessTokenPayload {
  readonly sub: string;
  readonly sid: string;
  readonly amr: readonly AuthMethodRef[];
  readonly iat: number;
  readonly exp: number;
  readonly iss: string;
  readonly aud: string;
}

export interface JwtServiceConfig {
  readonly privateKeyPem: string;
  readonly publicKeyPem: string;
  readonly issuer: string;
  readonly audience: string;
  readonly ttlSeconds: number;
}

const PINNED_ALG = 'EdDSA';

function normalizePem(pem: string): string {
  return pem.replace(/\\n/g, '\n');
}

/**
 * Asymmetric EdDSA access JWT signer/verifier (SEC-SESS-01).
 */
export class JwtService {
  private readonly config: JwtServiceConfig;
  private privateKeyPromise: Promise<PrivateKeyType> | null = null;
  private publicKeyPromise: Promise<PublicKeyType> | null = null;

  public constructor(config: JwtServiceConfig) {
    this.config = config;
  }

  private getPrivateKey(): Promise<PrivateKeyType> {
    if (!this.privateKeyPromise) {
      this.privateKeyPromise = importPKCS8(normalizePem(this.config.privateKeyPem), PINNED_ALG);
    }
    return this.privateKeyPromise;
  }

  private getPublicKey(): Promise<PublicKeyType> {
    if (!this.publicKeyPromise) {
      this.publicKeyPromise = importSPKI(normalizePem(this.config.publicKeyPem), PINNED_ALG);
    }
    return this.publicKeyPromise;
  }

  public async signAccessToken(input: {
    readonly userId: string;
    readonly sessionId: string;
    readonly amr: readonly AuthMethodRef[];
    readonly now: Date;
  }): Promise<string> {
    const privateKey = await this.getPrivateKey();
    const issuedAtSec = Math.floor(input.now.getTime() / 1000);
    const expiresAtSec = issuedAtSec + this.config.ttlSeconds;

    return new SignJWT({
      sid: input.sessionId,
      amr: [...input.amr],
    })
      .setProtectedHeader({ alg: PINNED_ALG, typ: 'JWT' })
      .setSubject(input.userId)
      .setIssuer(this.config.issuer)
      .setAudience(this.config.audience)
      .setIssuedAt(issuedAtSec)
      .setExpirationTime(expiresAtSec)
      .sign(privateKey);
  }

  public async verifyAccessToken(token: string, now: Date): Promise<AccessTokenPayload> {
    const publicKey = await this.getPublicKey();
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: [PINNED_ALG],
      issuer: this.config.issuer,
      audience: this.config.audience,
      currentDate: now,
    });

    if (
      typeof payload.sub !== 'string' ||
      typeof payload['sid'] !== 'string' ||
      !Array.isArray(payload['amr']) ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number'
    ) {
      throw new Error('Access token missing required claims');
    }

    const amr = payload['amr'].filter(
      (item): item is AuthMethodRef => item === 'pwd' || item === 'mfa',
    );
    if (amr.length === 0) {
      throw new Error('Access token has invalid amr claim');
    }

    return {
      sub: payload.sub,
      sid: payload['sid'],
      amr,
      iat: payload.iat,
      exp: payload.exp,
      iss: this.config.issuer,
      aud: this.config.audience,
    };
  }
}
