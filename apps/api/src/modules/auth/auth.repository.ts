import type {
  NotificationTemplate,
  Prisma,
  PrismaClient,
  TokenPurpose,
  UserStatus,
} from '@prisma/client';

export interface UserAuthRecord {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly passwordHash: string;
  readonly status: UserStatus;
  readonly failedLoginCount: number;
  readonly lockedUntil: Date | null;
  readonly mfaEnabledAt: Date | null;
  readonly mfaSecretEnc: Buffer | null;
}

export class AuthRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async findUserAuthByEmail(email: string): Promise<UserAuthRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        fullName: true,
        passwordHash: true,
        status: true,
        failedLoginCount: true,
        lockedUntil: true,
        mfa: {
          select: {
            enabledAt: true,
            secretEnc: true,
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      passwordHash: user.passwordHash,
      status: user.status,
      failedLoginCount: user.failedLoginCount,
      lockedUntil: user.lockedUntil,
      mfaEnabledAt: user.mfa?.enabledAt ?? null,
      mfaSecretEnc: user.mfa ? Buffer.from(user.mfa.secretEnc) : null,
    };
  }

  public async findUserAuthById(userId: string): Promise<UserAuthRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        passwordHash: true,
        status: true,
        failedLoginCount: true,
        lockedUntil: true,
        mfa: {
          select: {
            enabledAt: true,
            secretEnc: true,
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      passwordHash: user.passwordHash,
      status: user.status,
      failedLoginCount: user.failedLoginCount,
      lockedUntil: user.lockedUntil,
      mfaEnabledAt: user.mfa?.enabledAt ?? null,
      mfaSecretEnc: user.mfa ? Buffer.from(user.mfa.secretEnc) : null,
    };
  }

  public async createUserWithRole(
    tx: Prisma.TransactionClient,
    input: {
      readonly email: string;
      readonly passwordHash: string;
      readonly fullName: string;
      readonly phone?: string | undefined;
      readonly emailVerifiedAt: Date;
    },
  ): Promise<{ readonly id: string; readonly email: string }> {
    const created = await tx.user.create({
      data: {
        email: input.email,
        passwordHash: input.passwordHash,
        fullName: input.fullName,
        phone: input.phone ?? null,
        status: 'ACTIVE',
        emailVerifiedAt: input.emailVerifiedAt,
        userRoles: {
          create: [{ roleId: 1 }],
        },
      },
      select: { id: true, email: true },
    });
    return created;
  }

  public async replaceOneTimeToken(
    tx: Prisma.TransactionClient,
    input: {
      readonly userId: string;
      readonly purpose: TokenPurpose;
      readonly tokenHash: Buffer;
      readonly expiresAt: Date;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.oneTimeToken.updateMany({
      where: { userId: input.userId, purpose: input.purpose, usedAt: null },
      data: { usedAt: input.now },
    });
    await tx.oneTimeToken.create({
      data: {
        userId: input.userId,
        purpose: input.purpose,
        tokenHash: new Uint8Array(input.tokenHash),
        expiresAt: input.expiresAt,
      },
    });
  }

  public async findValidOneTimeToken(
    tokenHash: Buffer,
    purpose: TokenPurpose,
    now: Date,
  ): Promise<{
    readonly id: string;
    readonly userId: string;
    readonly email: string;
    readonly fullName: string;
    readonly userStatus: UserStatus;
  } | null> {
    const token = await this.prisma.oneTimeToken.findFirst({
      where: {
        tokenHash: new Uint8Array(tokenHash),
        purpose,
        usedAt: null,
        expiresAt: { gt: now },
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            email: true,
            fullName: true,
            status: true,
          },
        },
      },
    });

    if (!token) {
      return null;
    }

    return {
      id: token.id,
      userId: token.userId,
      email: token.user.email,
      fullName: token.user.fullName,
      userStatus: token.user.status,
    };
  }

  public async consumeOneTimeToken(
    tx: Prisma.TransactionClient,
    tokenId: string,
    now: Date,
  ): Promise<boolean> {
    const result = await tx.oneTimeToken.updateMany({
      where: { id: tokenId, usedAt: null },
      data: { usedAt: now },
    });
    return result.count === 1;
  }

  public async activateUserEmail(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
  ): Promise<void> {
    await tx.user.update({
      where: { id: userId },
      data: {
        emailVerifiedAt: now,
        status: 'ACTIVE',
      },
    });
  }

  public async recordFailedLoginAttempt(
    tx: Prisma.TransactionClient,
    input: {
      readonly userId: string;
      readonly maxFailedLogins: number;
      readonly lockedUntil: Date;
    },
  ): Promise<{ readonly failedAttempts: number; readonly locked: boolean }> {
    const updated = await tx.user.update({
      where: { id: input.userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (updated.failedLoginCount >= input.maxFailedLogins) {
      await tx.user.update({
        where: { id: input.userId },
        data: { failedLoginCount: 0, lockedUntil: input.lockedUntil },
      });
      return { failedAttempts: updated.failedLoginCount, locked: true };
    }
    return { failedAttempts: updated.failedLoginCount, locked: false };
  }

  public async resetFailedLogin(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
  }

  public async createSessionWithRefreshToken(
    tx: Prisma.TransactionClient,
    input: {
      readonly userId: string;
      readonly ip: string | null;
      readonly userAgent: string | null;
      readonly mfaAt: Date | null;
      readonly refreshTokenHash: Buffer;
      readonly refreshExpiresAt: Date;
    },
  ): Promise<{ readonly sessionId: string }> {
    const session = await tx.session.create({
      data: {
        userId: input.userId,
        ip: input.ip,
        userAgent: input.userAgent,
        mfaAt: input.mfaAt,
        refreshTokens: {
          create: [
            {
              tokenHash: new Uint8Array(input.refreshTokenHash),
              expiresAt: input.refreshExpiresAt,
            },
          ],
        },
      },
      select: { id: true },
    });

    return { sessionId: session.id };
  }

  public async findUnusedRecoveryCodes(
    userId: string,
  ): Promise<readonly { readonly id: string; readonly codeHash: string }[]> {
    return this.prisma.mfaRecoveryCode.findMany({
      where: { userId, usedAt: null },
      select: { id: true, codeHash: true },
    });
  }

  public async consumeRecoveryCode(
    tx: Prisma.TransactionClient,
    codeId: string,
    now: Date,
  ): Promise<boolean> {
    const res = await tx.mfaRecoveryCode.updateMany({
      where: { id: codeId, usedAt: null },
      data: { usedAt: now },
    });
    return res.count === 1;
  }

  public async findRefreshTokenWithSession(tokenHash: Buffer): Promise<{
    readonly id: string;
    readonly sessionId: string;
    readonly expiresAt: Date;
    readonly usedAt: Date | null;
    readonly sessionCreatedAt: Date;
    readonly sessionRevokedAt: Date | null;
    readonly sessionMfaAt: Date | null;
    readonly userId: string;
    readonly userEmail: string;
    readonly userStatus: UserStatus;
    readonly userMfaEnabledAt: Date | null;
  } | null> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: new Uint8Array(tokenHash) },
      select: {
        id: true,
        sessionId: true,
        expiresAt: true,
        usedAt: true,
        session: {
          select: {
            createdAt: true,
            revokedAt: true,
            mfaAt: true,
            userId: true,
            user: {
              select: {
                email: true,
                status: true,
                mfa: {
                  select: {
                    enabledAt: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      sessionId: row.sessionId,
      expiresAt: row.expiresAt,
      usedAt: row.usedAt,
      sessionCreatedAt: row.session.createdAt,
      sessionRevokedAt: row.session.revokedAt,
      sessionMfaAt: row.session.mfaAt,
      userId: row.session.userId,
      userEmail: row.session.user.email,
      userStatus: row.session.user.status,
      userMfaEnabledAt: row.session.user.mfa?.enabledAt ?? null,
    };
  }

  public async rotateRefreshToken(
    tx: Prisma.TransactionClient,
    input: {
      readonly oldTokenId: string;
      readonly sessionId: string;
      readonly newTokenHash: Buffer;
      readonly newExpiresAt: Date;
      readonly now: Date;
    },
  ): Promise<
    | { readonly ok: false }
    | {
        readonly ok: true;
        readonly sessionMfaAt: Date | null;
        readonly userMfaEnabledAt: Date | null;
      }
  > {
    const updated = await tx.refreshToken.updateMany({
      where: {
        id: input.oldTokenId,
        usedAt: null,
        session: { revokedAt: null },
      },
      data: { usedAt: input.now },
    });
    if (updated.count !== 1) {
      return { ok: false };
    }

    const session = await tx.session.findUnique({
      where: { id: input.sessionId },
      select: {
        revokedAt: true,
        mfaAt: true,
        user: {
          select: {
            mfa: { select: { enabledAt: true } },
          },
        },
      },
    });
    if (!session || session.revokedAt !== null) {
      return { ok: false };
    }

    await tx.refreshToken.create({
      data: {
        sessionId: input.sessionId,
        tokenHash: new Uint8Array(input.newTokenHash),
        expiresAt: input.newExpiresAt,
      },
    });
    return {
      ok: true,
      sessionMfaAt: session.mfaAt,
      userMfaEnabledAt: session.user.mfa?.enabledAt ?? null,
    };
  }

  public async revokeSession(
    tx: Prisma.TransactionClient,
    sessionId: string,
    now: Date,
  ): Promise<void> {
    await tx.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  public async revokeAllUserSessions(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
    exceptSessionId?: string,
  ): Promise<readonly string[]> {
    const active = await tx.session.findMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      select: { id: true },
    });

    if (active.length === 0) {
      return [];
    }

    const ids = active.map((s) => s.id);
    await tx.session.updateMany({
      where: { id: { in: ids }, revokedAt: null },
      data: { revokedAt: now },
    });
    return ids;
  }

  public async updatePassword(
    tx: Prisma.TransactionClient,
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
  }

  public async updateSessionMfaAt(
    tx: Prisma.TransactionClient,
    sessionId: string,
    now: Date,
  ): Promise<void> {
    await tx.session.update({
      where: { id: sessionId },
      data: { mfaAt: now },
    });
  }

  public async enqueueNotification(
    tx: Prisma.TransactionClient,
    input: {
      readonly recipientEmail: string;
      readonly template: NotificationTemplate;
      readonly payload: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.notification.create({
      data: {
        recipientEmail: input.recipientEmail,
        template: input.template,
        payload: input.payload as Prisma.InputJsonValue,
      },
    });
  }
}
