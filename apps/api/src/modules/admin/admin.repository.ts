import type { Prisma, PrismaClient, UserStatus } from '@prisma/client';

export interface AdminUserListItem {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly status: UserStatus;
  readonly emailVerifiedAt: Date | null;
  readonly createdAt: Date;
  readonly roles: readonly string[];
}

export interface TrustedIssuerDto {
  readonly id: string;
  readonly name: string;
  readonly keyAlg: string;
  readonly publicKeyPem: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
}

const ROLE_IDS: Readonly<Record<'USER' | 'VERIFIER' | 'ADMIN', number>> = {
  USER: 1,
  VERIFIER: 2,
  ADMIN: 3,
};

export class AdminRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async listUsers(filter: {
    readonly status?: UserStatus | undefined;
    readonly q?: string | undefined;
    readonly limit: number;
    readonly cursor?: string | undefined;
  }): Promise<{
    readonly items: readonly AdminUserListItem[];
    readonly nextCursor?: string | undefined;
  }> {
    const where: Prisma.UserWhereInput = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.q
        ? {
            OR: [
              { email: { contains: filter.q.toLowerCase() } },
              { fullName: { contains: filter.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.user.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit + 1,
      ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        email: true,
        fullName: true,
        status: true,
        emailVerifiedAt: true,
        createdAt: true,
        userRoles: { select: { role: { select: { name: true } } } },
      },
    });

    const hasMore = rows.length > filter.limit;
    const slice = hasMore ? rows.slice(0, filter.limit) : rows;

    return {
      items: slice.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        status: u.status,
        emailVerifiedAt: u.emailVerifiedAt,
        createdAt: u.createdAt,
        roles: u.userRoles.map((ur) => ur.role.name),
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async findUserSummaryById(userId: string): Promise<AdminUserListItem | null> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        status: true,
        emailVerifiedAt: true,
        createdAt: true,
        userRoles: { select: { role: { select: { name: true } } } },
      },
    });
    if (!u) {
      return null;
    }
    return {
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      status: u.status,
      emailVerifiedAt: u.emailVerifiedAt,
      createdAt: u.createdAt,
      roles: u.userRoles.map((ur) => ur.role.name),
    };
  }

  public async lockUserSecurityTx(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const lockKey = `user_sec:${userId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
  }

  public async hasActiveMfaTx(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
    const mfa = await tx.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    return mfa?.enabledAt !== null && mfa?.enabledAt !== undefined;
  }

  public async hasActiveMfa(userId: string): Promise<boolean> {
    const mfa = await this.prisma.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    return mfa?.enabledAt !== null && mfa?.enabledAt !== undefined;
  }

  public async updateUserStatus(
    tx: Prisma.TransactionClient,
    userId: string,
    status: UserStatus,
  ): Promise<void> {
    await tx.user.update({
      where: { id: userId },
      data: { status },
    });
  }

  public async revokeActiveSessions(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
  ): Promise<readonly string[]> {
    const active = await tx.session.findMany({
      where: { userId, revokedAt: null },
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

  public async findActiveSessionIds(userId: string): Promise<readonly string[]> {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  public async countActiveAdmins(): Promise<number> {
    return this.prisma.userRole.count({
      where: {
        roleId: ROLE_IDS.ADMIN,
        user: { status: 'ACTIVE' },
      },
    });
  }

  public async grantRole(
    tx: Prisma.TransactionClient,
    userId: string,
    role: 'VERIFIER' | 'ADMIN',
  ): Promise<void> {
    const roleId = role === 'ADMIN' ? ROLE_IDS.ADMIN : ROLE_IDS.VERIFIER;
    await tx.userRole.upsert({
      where: { userId_roleId: { userId, roleId } },
      update: {},
      create: { userId, roleId },
    });
  }

  public async revokeRole(
    tx: Prisma.TransactionClient,
    userId: string,
    role: 'VERIFIER' | 'ADMIN',
  ): Promise<void> {
    const roleId = role === 'ADMIN' ? ROLE_IDS.ADMIN : ROLE_IDS.VERIFIER;
    await tx.userRole.deleteMany({
      where: { userId, roleId },
    });
  }

  public async listIssuers(filter: {
    readonly isActive?: boolean | undefined;
    readonly limit: number;
    readonly cursor?: string | undefined;
  }): Promise<{
    readonly items: readonly TrustedIssuerDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.trustedIssuer.findMany({
      where: filter.isActive !== undefined ? { isActive: filter.isActive } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit + 1,
      ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > filter.limit;
    const slice = hasMore ? rows.slice(0, filter.limit) : rows;
    return {
      items: slice,
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async findIssuerById(id: string): Promise<TrustedIssuerDto | null> {
    return this.prisma.trustedIssuer.findUnique({ where: { id } });
  }

  public async findIssuerByName(name: string): Promise<TrustedIssuerDto | null> {
    return this.prisma.trustedIssuer.findUnique({ where: { name } });
  }

  public async createIssuer(
    tx: Prisma.TransactionClient,
    input: {
      readonly name: string;
      readonly keyAlg: string;
      readonly publicKeyPem: string;
      readonly isActive: boolean;
    },
  ): Promise<TrustedIssuerDto> {
    return tx.trustedIssuer.create({ data: input });
  }

  public async updateIssuer(
    tx: Prisma.TransactionClient,
    id: string,
    input: {
      readonly name?: string | undefined;
      readonly keyAlg?: string | undefined;
      readonly publicKeyPem?: string | undefined;
      readonly isActive?: boolean | undefined;
    },
  ): Promise<TrustedIssuerDto> {
    return tx.trustedIssuer.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.keyAlg !== undefined ? { keyAlg: input.keyAlg } : {}),
        ...(input.publicKeyPem !== undefined ? { publicKeyPem: input.publicKeyPem } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
  }
}
