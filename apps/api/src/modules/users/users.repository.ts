import type { Prisma, PrismaClient } from '@prisma/client';

export interface UserProfileRecord {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly status: string;
  readonly waitingPeriodDays: number;
  readonly emailVerifiedAt: Date | null;
  readonly createdAt: Date;
  readonly roles: readonly string[];
  readonly mfaEnabled: boolean;
}

export interface SessionItemRecord {
  readonly id: string;
  readonly userId: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
  readonly mfaAt: Date | null;
  readonly createdAt: Date;
}

export class UsersRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async findProfileById(userId: string): Promise<UserProfileRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        status: true,
        waitingPeriodDays: true,
        emailVerifiedAt: true,
        createdAt: true,
        userRoles: { select: { role: { select: { name: true } } } },
        mfa: { select: { enabledAt: true } },
      },
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      status: user.status,
      waitingPeriodDays: user.waitingPeriodDays,
      emailVerifiedAt: user.emailVerifiedAt,
      createdAt: user.createdAt,
      roles: user.userRoles.map((r) => r.role.name),
      mfaEnabled: Boolean(user.mfa?.enabledAt),
    };
  }

  public async updateProfile(
    tx: Prisma.TransactionClient,
    userId: string,
    data: {
      readonly fullName?: string | undefined;
      readonly phone?: string | null | undefined;
      readonly waitingPeriodDays?: number | undefined;
    },
  ): Promise<void> {
    await tx.user.update({
      where: { id: userId },
      data: {
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.waitingPeriodDays !== undefined
          ? { waitingPeriodDays: data.waitingPeriodDays }
          : {}),
      },
    });
  }

  public async listActiveSessions(
    userId: string,
    limit: number,
    cursor?: string,
  ): Promise<readonly SessionItemRecord[]> {
    return this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        userId: true,
        userAgent: true,
        ip: true,
        mfaAt: true,
        createdAt: true,
      },
    });
  }

  public async findSessionOwner(sessionId: string): Promise<{
    readonly id: string;
    readonly userId: string;
    readonly revokedAt: Date | null;
  } | null> {
    return this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true, revokedAt: true },
    });
  }

  public async revokeSession(
    tx: Prisma.TransactionClient,
    sessionId: string,
    now: Date,
  ): Promise<void> {
    await tx.session.update({
      where: { id: sessionId },
      data: { revokedAt: now },
    });
  }
}
