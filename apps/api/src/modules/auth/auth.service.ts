import type {
  ChangePasswordRequest,
  LoginMfaRequest,
  LoginRequest,
  RegisterRequest,
  ResetPasswordRequest,
  StepUpRequest,
} from '@legacy/shared';
import type { Prisma } from '@prisma/client';
import type { Redis } from 'ioredis';
import { verifySync } from 'otplib';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import {
  type AuthMethodRef,
  type JwtService,
  type KeyWrapper,
  buildAad,
  constantTimeEqual,
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  hashRecoveryCode,
  validatePasswordPolicy,
  verifyDummyPassword,
  verifyPassword,
} from '../../lib/crypto/index.js';
import { AuthError, BadRequestError, ValidationError } from '../../lib/errors.js';
import type { AuthContext, SessionStore } from '../../middleware/authenticate.js';
import type { AuthRepository } from './auth.repository.js';

const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const MFA_TOKEN_TTL_SEC = 5 * 60;
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface RequestMeta {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export type LoginResult =
  | { readonly mfaRequired: true; readonly mfaToken: string }
  | {
      readonly mfaRequired: false;
      readonly mfaSetupRequired: true;
      readonly accessToken: string;
      readonly refreshTokenRaw: string;
    };

export interface TokenPairResult {
  readonly accessToken: string;
  readonly refreshTokenRaw: string;
}

export interface AuthServiceDeps {
  readonly repo: AuthRepository;
  readonly audit: AuditLogger;
  readonly jwtService: JwtService;
  readonly keyWrapper: KeyWrapper;
  readonly sessionStore: SessionStore;
  readonly redis: Redis;
  readonly clock: Clock;
  readonly kekCurrentVersion: number;
  readonly refreshTokenTtlDays: number;
  readonly onFullMfaLogin?:
    | ((
        tx: Prisma.TransactionClient,
        userId: string,
        email: string,
        now: Date,
        meta: RequestMeta,
      ) => Promise<void>)
    | undefined;
}

function mfaTokenRedisKey(tokenHash: Buffer): string {
  return `mfa:tok:${tokenHash.toString('hex')}`;
}

export class AuthService {
  private readonly deps: AuthServiceDeps;

  public constructor(deps: AuthServiceDeps) {
    this.deps = deps;
  }

  private verifyUserTotpCode(userId: string, secretEnc: Buffer, code: string, now: Date): boolean {
    const secretBuf = this.deps.keyWrapper.unwrap(
      secretEnc,
      buildAad('mfa_totp', userId, userId),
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
    return check.valid;
  }

  private async handleFailedPasswordAttempt(
    user: { readonly id: string; readonly email: string; readonly failedLoginCount: number },
    now: Date,
    meta: RequestMeta,
  ): Promise<never> {
    const nextCount = user.failedLoginCount + 1;
    const shouldLock = nextCount >= MAX_FAILED_LOGINS;
    const lockedUntil = shouldLock ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null;

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.recordFailedLogin(tx, {
        userId: user.id,
        failedLoginCount: shouldLock ? 0 : nextCount,
        lockedUntil,
      });

      await this.deps.audit.record(tx, {
        actorUserId: user.id,
        action: shouldLock ? 'auth.lockout' : 'auth.login.failure',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { failedAttempts: nextCount },
      });

      if (shouldLock) {
        await this.deps.repo.enqueueNotification(tx, {
          recipientEmail: user.email,
          template: 'SECURITY_ALERT',
          payload: { reason: 'Account temporarily locked after repeated failed login attempts' },
        });
      }
    });

    throw new AuthError('Invalid email or password');
  }

  private async issueMfaChallenge(userId: string, meta: RequestMeta): Promise<LoginResult> {
    const mfaToken = generateOpaqueToken();
    await this.deps.redis.set(
      mfaTokenRedisKey(mfaToken.hash),
      JSON.stringify({ userId }),
      'EX',
      MFA_TOKEN_TTL_SEC,
    );

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: userId,
        action: 'auth.login.password_ok',
        entityType: 'user',
        entityId: userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return { mfaRequired: true, mfaToken: mfaToken.raw };
  }

  private async issuePreMfaSession(
    userId: string,
    now: Date,
    meta: RequestMeta,
  ): Promise<LoginResult> {
    const refreshToken = generateOpaqueToken();
    const refreshExpiresAt = new Date(
      now.getTime() + this.deps.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    );

    const { sessionId } = await this.deps.repo.runInTransaction(async (tx) => {
      const created = await this.deps.repo.createSessionWithRefreshToken(tx, {
        userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        mfaAt: null,
        refreshTokenHash: refreshToken.hash,
        refreshExpiresAt,
      });

      await this.deps.audit.record(tx, {
        actorUserId: userId,
        action: 'auth.login.pre_mfa',
        entityType: 'session',
        entityId: created.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      return created;
    });

    const accessToken = await this.deps.jwtService.signAccessToken({
      userId,
      sessionId,
      amr: ['pwd'],
      now,
    });

    return {
      mfaRequired: false,
      mfaSetupRequired: true,
      accessToken,
      refreshTokenRaw: refreshToken.raw,
    };
  }

  private async verifySecondFactorForLogin(
    user: { readonly id: string; readonly mfaSecretEnc: Buffer },
    input: LoginMfaRequest,
    now: Date,
    meta: RequestMeta,
  ): Promise<string | null> {
    if (input.code) {
      if (!this.verifyUserTotpCode(user.id, user.mfaSecretEnc, input.code, now)) {
        await this.deps.repo.runInTransaction(async (tx) => {
          await this.deps.audit.record(tx, {
            actorUserId: user.id,
            action: 'auth.mfa.failure',
            entityType: 'user',
            entityId: user.id,
            ip: meta.ip,
            userAgent: meta.userAgent,
            metadata: { method: 'totp' },
          });
        });
        throw new AuthError('Invalid verification code');
      }
      return null;
    }

    if (input.recoveryCode) {
      const candidateBuf = Buffer.from(hashRecoveryCode(input.recoveryCode), 'hex');
      const unusedCodes = await this.deps.repo.findUnusedRecoveryCodes(user.id);
      const matched = unusedCodes.find((row) =>
        constantTimeEqual(Buffer.from(row.codeHash, 'hex'), candidateBuf),
      );
      if (!matched) {
        await this.deps.repo.runInTransaction(async (tx) => {
          await this.deps.audit.record(tx, {
            actorUserId: user.id,
            action: 'auth.mfa.failure',
            entityType: 'user',
            entityId: user.id,
            ip: meta.ip,
            userAgent: meta.userAgent,
            metadata: { method: 'recovery_code' },
          });
        });
        throw new AuthError('Invalid recovery code');
      }
      return matched.id;
    }

    throw new AuthError('MFA verification code is required');
  }

  private async handleRefreshReuseDetected(
    token: { readonly sessionId: string; readonly userEmail: string; readonly userId: string },
    now: Date,
    meta: RequestMeta,
  ): Promise<never> {
    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.revokeSession(tx, token.sessionId, now);
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: token.userEmail,
        template: 'SECURITY_ALERT',
        payload: { reason: 'Refresh token reuse detected; session revoked' },
      });
      await this.deps.audit.record(tx, {
        actorUserId: token.userId,
        action: 'auth.refresh.reuse_detected',
        entityType: 'session',
        entityId: token.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });
    await this.deps.sessionStore.invalidateSession(token.sessionId);
    throw new AuthError('Refresh token reuse detected; session revoked');
  }

  public async register(
    input: RegisterRequest,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const policyIssue = validatePasswordPolicy(input.password, {
      email: input.email,
      fullName: input.fullName,
    });
    if (policyIssue) {
      throw new ValidationError([{ field: 'body.password', message: policyIssue }]);
    }

    const now = this.deps.clock.now();
    const existing = await this.deps.repo.findUserAuthByEmail(input.email);
    if (existing) {
      // Constant work to mitigate user-enumeration timing (SEC-AUTH-05).
      await hashPassword(input.password);
      return { message: 'If the email is eligible, a verification link has been sent.' };
    }

    const passwordHash = await hashPassword(input.password);
    const verifyToken = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + EMAIL_VERIFY_TTL_MS);

    await this.deps.repo.runInTransaction(async (tx) => {
      const user = await this.deps.repo.createUserWithRole(tx, {
        email: input.email,
        passwordHash,
        fullName: input.fullName,
        phone: input.phone,
      });

      await this.deps.repo.replaceOneTimeToken(tx, {
        userId: user.id,
        purpose: 'EMAIL_VERIFY',
        tokenHash: verifyToken.hash,
        expiresAt,
        now,
      });

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: user.email,
        template: 'EMAIL_VERIFY',
        payload: { token: verifyToken.raw },
      });

      await this.deps.audit.record(tx, {
        actorUserId: user.id,
        action: 'auth.registered',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return { message: 'If the email is eligible, a verification link has been sent.' };
  }

  public async verifyEmail(
    rawToken: string,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const now = this.deps.clock.now();
    const tokenHash = hashOpaqueToken(rawToken);
    const record = await this.deps.repo.findValidOneTimeToken(tokenHash, 'EMAIL_VERIFY', now);
    if (!record) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      const consumed = await this.deps.repo.consumeOneTimeToken(tx, record.id, now);
      if (!consumed) {
        throw new BadRequestError('Invalid or expired verification token');
      }

      await this.deps.repo.activateUserEmail(tx, record.userId, now);
      await this.deps.audit.record(tx, {
        actorUserId: record.userId,
        action: 'auth.email_verified',
        entityType: 'user',
        entityId: record.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return { message: 'Email verified successfully' };
  }

  public async login(input: LoginRequest, meta: RequestMeta): Promise<LoginResult> {
    const now = this.deps.clock.now();
    const user = await this.deps.repo.findUserAuthByEmail(input.email);

    if (!user) {
      await verifyDummyPassword(input.password);
      throw new AuthError('Invalid email or password');
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      await verifyDummyPassword(input.password);
      await this.deps.repo.runInTransaction(async (tx) => {
        await this.deps.audit.record(tx, {
          actorUserId: user.id,
          action: 'auth.login.locked',
          entityType: 'user',
          entityId: user.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
      });
      throw new AuthError('Invalid email or password');
    }

    const validPassword = await verifyPassword(user.passwordHash, input.password);
    if (!validPassword) {
      await this.handleFailedPasswordAttempt(user, now, meta);
    }

    if (user.status !== 'ACTIVE') {
      await this.deps.repo.runInTransaction(async (tx) => {
        await this.deps.audit.record(tx, {
          actorUserId: user.id,
          action: 'auth.login.inactive',
          entityType: 'user',
          entityId: user.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { status: user.status },
        });
      });
      throw new AuthError('Invalid email or password');
    }

    if (user.failedLoginCount > 0 || user.lockedUntil !== null) {
      await this.deps.repo.resetFailedLogin(user.id);
    }

    if (user.mfaEnabledAt !== null) {
      return this.issueMfaChallenge(user.id, meta);
    }

    return this.issuePreMfaSession(user.id, now, meta);
  }

  public async loginMfa(input: LoginMfaRequest, meta: RequestMeta): Promise<TokenPairResult> {
    const now = this.deps.clock.now();
    const mfaHash = hashOpaqueToken(input.mfaToken);
    const redisVal = await this.deps.redis.getdel(mfaTokenRedisKey(mfaHash));
    if (!redisVal) {
      throw new AuthError('Invalid or expired MFA token');
    }

    const parsed = JSON.parse(redisVal) as { userId: string };
    const user = await this.deps.repo.findUserAuthById(parsed.userId);
    if (!user || user.status !== 'ACTIVE' || !user.mfaEnabledAt || !user.mfaSecretEnc) {
      throw new AuthError('Invalid or expired MFA token');
    }

    const consumedRecoveryId = await this.verifySecondFactorForLogin(
      { id: user.id, mfaSecretEnc: user.mfaSecretEnc },
      input,
      now,
      meta,
    );

    const refreshToken = generateOpaqueToken();
    const refreshExpiresAt = new Date(
      now.getTime() + this.deps.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    );

    const { sessionId } = await this.deps.repo.runInTransaction(async (tx) => {
      if (consumedRecoveryId) {
        const consumed = await this.deps.repo.consumeRecoveryCode(tx, consumedRecoveryId, now);
        if (!consumed) {
          throw new AuthError('Invalid recovery code');
        }
      }

      const created = await this.deps.repo.createSessionWithRefreshToken(tx, {
        userId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        mfaAt: now,
        refreshTokenHash: refreshToken.hash,
        refreshExpiresAt,
      });

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: user.email,
        template: 'NEW_LOGIN',
        payload: { ip: meta.ip ?? 'unknown' },
      });

      await this.deps.audit.record(tx, {
        actorUserId: user.id,
        action: 'auth.login.success',
        entityType: 'session',
        entityId: created.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { method: consumedRecoveryId ? 'recovery_code' : 'totp' },
      });

      if (this.deps.onFullMfaLogin) {
        await this.deps.onFullMfaLogin(tx, user.id, user.email, now, meta);
      }

      return created;
    });

    const accessToken = await this.deps.jwtService.signAccessToken({
      userId: user.id,
      sessionId,
      amr: ['pwd', 'mfa'],
      now,
    });

    return { accessToken, refreshTokenRaw: refreshToken.raw };
  }

  public async refresh(refreshTokenRaw: string, meta: RequestMeta): Promise<TokenPairResult> {
    const now = this.deps.clock.now();
    const tokenHash = hashOpaqueToken(refreshTokenRaw);
    const token = await this.deps.repo.findRefreshTokenWithSession(tokenHash);
    if (!token) {
      throw new AuthError('Invalid refresh token');
    }

    if (token.usedAt !== null || token.sessionRevokedAt !== null) {
      await this.handleRefreshReuseDetected(token, now, meta);
    }

    const maxSessionEndMs =
      token.sessionCreatedAt.getTime() + this.deps.refreshTokenTtlDays * 24 * 60 * 60 * 1000;
    if (
      token.expiresAt <= now ||
      now.getTime() >= maxSessionEndMs ||
      token.userStatus !== 'ACTIVE'
    ) {
      throw new AuthError('Refresh token expired');
    }

    const newRefresh = generateOpaqueToken();
    const newExpiresAt = new Date(
      Math.min(
        now.getTime() + this.deps.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
        maxSessionEndMs,
      ),
    );

    const rotated = await this.deps.repo.runInTransaction(async (tx) => {
      const ok = await this.deps.repo.rotateRefreshToken(tx, {
        oldTokenId: token.id,
        sessionId: token.sessionId,
        newTokenHash: newRefresh.hash,
        newExpiresAt,
        now,
      });
      if (!ok) {
        await this.deps.repo.revokeSession(tx, token.sessionId, now);
        await this.deps.audit.record(tx, {
          actorUserId: token.userId,
          action: 'auth.refresh.reuse_detected',
          entityType: 'session',
          entityId: token.sessionId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
        return false;
      }

      await this.deps.audit.record(tx, {
        actorUserId: token.userId,
        action: 'auth.token.refreshed',
        entityType: 'session',
        entityId: token.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return true;
    });

    if (!rotated) {
      await this.deps.sessionStore.invalidateSession(token.sessionId);
      throw new AuthError('Refresh token reuse detected; session revoked');
    }

    const amr: readonly AuthMethodRef[] = token.sessionMfaAt ? ['pwd', 'mfa'] : ['pwd'];
    const accessToken = await this.deps.jwtService.signAccessToken({
      userId: token.userId,
      sessionId: token.sessionId,
      amr,
      now,
    });

    return { accessToken, refreshTokenRaw: newRefresh.raw };
  }

  public async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const now = this.deps.clock.now();
    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.revokeSession(tx, auth.sessionId, now);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'auth.logout',
        entityType: 'session',
        entityId: auth.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });
    await this.deps.sessionStore.invalidateSession(auth.sessionId);
  }

  public async logoutAll(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const now = this.deps.clock.now();
    const revokedIds = await this.deps.repo.runInTransaction(async (tx) => {
      const ids = await this.deps.repo.revokeAllUserSessions(tx, auth.userId, now);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'auth.logout_all',
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { revokedCount: ids.length },
      });
      return ids;
    });
    await this.deps.sessionStore.invalidateUserSessions(revokedIds);
  }

  public async forgotPassword(
    email: string,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const now = this.deps.clock.now();
    const user = await this.deps.repo.findUserAuthByEmail(email);

    if (user && user.status === 'ACTIVE') {
      const resetToken = generateOpaqueToken();
      const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

      await this.deps.repo.runInTransaction(async (tx) => {
        await this.deps.repo.replaceOneTimeToken(tx, {
          userId: user.id,
          purpose: 'PASSWORD_RESET',
          tokenHash: resetToken.hash,
          expiresAt,
          now,
        });

        await this.deps.repo.enqueueNotification(tx, {
          recipientEmail: user.email,
          template: 'PASSWORD_RESET',
          payload: { token: resetToken.raw },
        });

        await this.deps.audit.record(tx, {
          actorUserId: user.id,
          action: 'auth.password_reset_requested',
          entityType: 'user',
          entityId: user.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
      });
    }

    return { message: 'If an account exists for that email, reset instructions have been sent.' };
  }

  public async resetPassword(
    input: ResetPasswordRequest,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const now = this.deps.clock.now();
    const tokenHash = hashOpaqueToken(input.token);
    const tokenRecord = await this.deps.repo.findValidOneTimeToken(
      tokenHash,
      'PASSWORD_RESET',
      now,
    );
    if (!tokenRecord) {
      throw new BadRequestError('Invalid or expired password reset token');
    }

    const policyIssue = validatePasswordPolicy(input.newPassword, {
      email: tokenRecord.email,
      fullName: tokenRecord.fullName,
    });
    if (policyIssue) {
      throw new ValidationError([{ field: 'body.newPassword', message: policyIssue }]);
    }

    const newHash = await hashPassword(input.newPassword);
    const revokedIds = await this.deps.repo.runInTransaction(async (tx) => {
      const consumed = await this.deps.repo.consumeOneTimeToken(tx, tokenRecord.id, now);
      if (!consumed) {
        throw new BadRequestError('Invalid or expired password reset token');
      }

      await this.deps.repo.updatePassword(tx, tokenRecord.userId, newHash);
      const ids = await this.deps.repo.revokeAllUserSessions(tx, tokenRecord.userId, now);

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: tokenRecord.email,
        template: 'SECURITY_ALERT',
        payload: { reason: 'Your password was reset and all sessions were signed out' },
      });

      await this.deps.audit.record(tx, {
        actorUserId: tokenRecord.userId,
        action: 'auth.password_reset',
        entityType: 'user',
        entityId: tokenRecord.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      return ids;
    });

    await this.deps.sessionStore.invalidateUserSessions(revokedIds);
    return { message: 'Password reset successfully' };
  }

  public async changePassword(
    auth: AuthContext,
    input: ChangePasswordRequest,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const now = this.deps.clock.now();
    const user = await this.deps.repo.findUserAuthById(auth.userId);
    if (!user) {
      throw new AuthError('Authentication required');
    }

    const matches = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!matches) {
      throw new AuthError('Current password is incorrect');
    }

    const policyIssue = validatePasswordPolicy(input.newPassword, {
      email: user.email,
      fullName: user.fullName,
    });
    if (policyIssue) {
      throw new ValidationError([{ field: 'body.newPassword', message: policyIssue }]);
    }

    const newHash = await hashPassword(input.newPassword);
    const revokedIds = await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updatePassword(tx, user.id, newHash);
      const ids = await this.deps.repo.revokeAllUserSessions(tx, user.id, now, auth.sessionId);

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: user.email,
        template: 'SECURITY_ALERT',
        payload: { reason: 'Your password was changed and other sessions were signed out' },
      });

      await this.deps.audit.record(tx, {
        actorUserId: user.id,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      return ids;
    });

    await this.deps.sessionStore.invalidateUserSessions(revokedIds);
    return { message: 'Password updated successfully' };
  }

  public async stepUp(
    auth: AuthContext,
    input: StepUpRequest,
    meta: RequestMeta,
  ): Promise<{ readonly message: string }> {
    const now = this.deps.clock.now();
    const user = await this.deps.repo.findUserAuthById(auth.userId);
    if (!user || user.status !== 'ACTIVE') {
      throw new AuthError('Authentication required');
    }

    if (user.mfaEnabledAt && user.mfaSecretEnc) {
      if (!input.code) {
        throw new AuthError('TOTP code is required for step-up authentication');
      }
      if (!this.verifyUserTotpCode(user.id, user.mfaSecretEnc, input.code, now)) {
        throw new AuthError('Invalid verification code');
      }
    } else if (input.password) {
      const ok = await verifyPassword(user.passwordHash, input.password);
      if (!ok) {
        throw new AuthError('Invalid credentials');
      }
    } else {
      throw new AuthError('Step-up verification failed');
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateSessionMfaAt(tx, auth.sessionId, now);
      await this.deps.audit.record(tx, {
        actorUserId: user.id,
        action: 'auth.step_up',
        entityType: 'session',
        entityId: auth.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    await this.deps.sessionStore.invalidateSession(auth.sessionId);
    return { message: 'Step-up verification succeeded' };
  }
}
