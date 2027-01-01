import { randomBytes } from 'node:crypto';
import { ERROR_CODES } from '@legacy/shared';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import {
  AES_256_KEY_BYTES,
  type JwtService,
  type KeyWrapper,
  buildAad,
  generateRecoveryCodes,
} from '../../lib/crypto/index.js';
import {
  AppError,
  AuthError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
} from '../../lib/errors.js';
import type { AuthContext, SessionStore } from '../../middleware/authenticate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { MfaRepository } from './mfa.repository.js';

export interface MfaServiceDeps {
  readonly repo: MfaRepository;
  readonly audit: AuditLogger;
  readonly keyWrapper: KeyWrapper;
  readonly jwtService: JwtService;
  readonly sessionStore: SessionStore;
  readonly clock: Clock;
  readonly kekCurrentVersion: number;
}

export class MfaService {
  private readonly deps: MfaServiceDeps;
  private readonly pendingInvalidations = new Map<string, Set<string>>();

  public constructor(deps: MfaServiceDeps) {
    this.deps = deps;
  }

  private recordPendingInvalidations(userId: string, sessionIds: readonly string[]): void {
    if (sessionIds.length === 0) {
      return;
    }
    const existing = this.pendingInvalidations.get(userId) ?? new Set<string>();
    for (const id of sessionIds) {
      existing.add(id);
    }
    this.pendingInvalidations.set(userId, existing);
  }

  private async flushPendingInvalidations(userId: string): Promise<boolean> {
    const pending = this.pendingInvalidations.get(userId);
    if (!pending || pending.size === 0) {
      return false;
    }
    await this.deps.sessionStore.invalidateUserSessions([...pending]);
    this.pendingInvalidations.delete(userId);
    return true;
  }

  public async setupMfa(
    auth: AuthContext,
    meta: RequestMeta,
  ): Promise<{ readonly otpauthUri: string; readonly qrDataUrl: string }> {
    const existing = await this.deps.repo.findMfaByUserId(auth.userId);
    if (existing?.enabledAt) {
      throw new ConflictError('MFA is already enabled');
    }

    const secret = generateSecret();
    const secretBuf = Buffer.from(secret, 'utf8');
    const wrapped = this.deps.keyWrapper.wrap(
      secretBuf,
      buildAad('mfa_totp', auth.userId, auth.userId),
      this.deps.kekCurrentVersion,
    );
    secretBuf.fill(0);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.upsertPendingMfa(tx, auth.userId, wrapped.wrappedKey);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'mfa.setup_initiated',
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    const otpauthUri = generateURI({
      issuer: 'Digital Legacy Platform',
      label: auth.email,
      secret,
    });
    const qrDataUrl = await QRCode.toDataURL(otpauthUri);
    return { otpauthUri, qrDataUrl };
  }

  public async enableMfa(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<{ readonly accessToken: string; readonly recoveryCodes: readonly string[] }> {
    const now = this.deps.clock.now();
    const existing = await this.deps.repo.findMfaByUserId(auth.userId);
    if (!existing) {
      throw new BadRequestError('MFA setup has not been initiated');
    }
    if (existing.enabledAt) {
      throw new ConflictError('MFA is already enabled');
    }

    const secretBuf = this.deps.keyWrapper.unwrap(
      existing.secretEnc,
      buildAad('mfa_totp', auth.userId, auth.userId),
      this.deps.kekCurrentVersion,
    );
    const totpSecret = secretBuf.toString('utf8');
    secretBuf.fill(0);

    const check = verifySync({
      secret: totpSecret,
      token: code,
      epoch: Math.floor(now.getTime() / 1000),
      epochTolerance: 30,
    });
    if (!check.valid) {
      throw new AuthError('Invalid verification code');
    }

    const vk = randomBytes(AES_256_KEY_BYTES);
    const wrappedVk = this.deps.keyWrapper.wrap(
      vk,
      buildAad('vk', auth.userId, auth.userId),
      this.deps.kekCurrentVersion,
    );
    vk.fill(0);

    const { plainCodes, hashes } = generateRecoveryCodes(10);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.enableMfaAndProvisionKeys(tx, {
        userId: auth.userId,
        sessionId: auth.sessionId,
        now,
        wrappedVaultKey: wrappedVk.wrappedKey,
        kekVersion: wrappedVk.kekVersion,
        recoveryCodeHashes: hashes,
      });

      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'mfa.enabled',
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    await this.deps.sessionStore.invalidateSession(auth.sessionId);

    const accessToken = await this.deps.jwtService.signAccessToken({
      userId: auth.userId,
      sessionId: auth.sessionId,
      amr: ['pwd', 'mfa'],
      now,
    });

    return { accessToken, recoveryCodes: plainCodes };
  }

  public async regenerateRecoveryCodes(
    auth: AuthContext,
    meta: RequestMeta,
  ): Promise<{ readonly recoveryCodes: readonly string[] }> {
    const existing = await this.deps.repo.findMfaByUserId(auth.userId);
    if (!existing?.enabledAt) {
      throw new BadRequestError('MFA is not enabled');
    }

    const { plainCodes, hashes } = generateRecoveryCodes(10);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.replaceRecoveryCodes(tx, auth.userId, hashes);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'mfa.recovery_codes_regenerated',
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return { recoveryCodes: plainCodes };
  }

  public async disableMfa(
    auth: AuthContext,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const flushedPending = await this.flushPendingInvalidations(auth.userId);

    const existing = await this.deps.repo.findMfaByUserId(auth.userId);
    if (!existing?.enabledAt) {
      if (flushedPending) {
        return { message: 'MFA disabled' };
      }
      throw new BadRequestError('MFA is not enabled');
    }

    const now = this.deps.clock.now();
    const affectedSessionIds = await this.deps.repo.runInTransaction(async (tx) => {
      // Serialize with AdminService.grantRole on this user so privileged role grants and MFA deletion
      // cannot interleave.
      await this.deps.repo.lockUserSecurityTx(tx, auth.userId);
      const roles = await this.deps.repo.findUserRolesTx(tx, auth.userId);
      if (roles.includes('VERIFIER') || roles.includes('ADMIN')) {
        throw new ForbiddenError('VERIFIER and ADMIN accounts cannot disable MFA');
      }

      const enabledAt = await this.deps.repo.findMfaEnabledAtTx(tx, auth.userId);
      if (!enabledAt) {
        throw new BadRequestError('MFA is not enabled');
      }

      const ids = await this.deps.repo.deleteMfaForUser(tx, auth.userId, now, auth.sessionId);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'mfa.disabled',
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return ids;
    });

    try {
      await this.deps.sessionStore.invalidateUserSessions(affectedSessionIds);
    } catch {
      this.recordPendingInvalidations(auth.userId, affectedSessionIds);
      throw new AppError({
        status: 503,
        title: 'Service Unavailable',
        code: ERROR_CODES.INTERNAL_ERROR,
        detail: 'MFA was disabled, but session cache invalidation failed. Please retry.',
      });
    }

    return { message: 'MFA disabled' };
  }
}
