import type { Prisma, PrismaClient } from '@prisma/client';

export class MfaRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async findMfaByUserId(userId: string): Promise<{
    readonly userId: string;
    readonly secretEnc: Buffer;
    readonly enabledAt: Date | null;
  } | null> {
    const row = await this.prisma.userMfa.findUnique({
      where: { userId },
      select: {
        userId: true,
        secretEnc: true,
        enabledAt: true,
      },
    });
    if (!row) {
      return null;
    }
    return {
      userId: row.userId,
      secretEnc: Buffer.from(row.secretEnc),
      enabledAt: row.enabledAt,
    };
  }

  public async upsertPendingMfa(
    tx: Prisma.TransactionClient,
    userId: string,
    secretEnc: Buffer,
  ): Promise<void> {
    await tx.userMfa.upsert({
      where: { userId },
      update: { secretEnc: new Uint8Array(secretEnc), enabledAt: null },
      create: { userId, secretEnc: new Uint8Array(secretEnc), enabledAt: null },
    });
  }

  public async enableMfaAndProvisionKeys(
    tx: Prisma.TransactionClient,
    input: {
      readonly userId: string;
      readonly sessionId: string;
      readonly now: Date;
      readonly wrappedVaultKey: Buffer;
      readonly kekVersion: number;
      readonly recoveryCodeHashes: readonly string[];
    },
  ): Promise<void> {
    await tx.userMfa.update({
      where: { userId: input.userId },
      data: { enabledAt: input.now },
    });

    const existingKey = await tx.userKey.findUnique({
      where: { userId: input.userId },
      select: { userId: true },
    });
    if (!existingKey) {
      await tx.userKey.create({
        data: {
          userId: input.userId,
          wrappedVaultKey: new Uint8Array(input.wrappedVaultKey),
          kekVersion: input.kekVersion,
        },
      });
    }

    await tx.mfaRecoveryCode.deleteMany({ where: { userId: input.userId } });
    await tx.mfaRecoveryCode.createMany({
      data: input.recoveryCodeHashes.map((codeHash) => ({
        userId: input.userId,
        codeHash,
      })),
    });

    await tx.session.update({
      where: { id: input.sessionId },
      data: { mfaAt: input.now },
    });
  }

  public async replaceRecoveryCodes(
    tx: Prisma.TransactionClient,
    userId: string,
    recoveryCodeHashes: readonly string[],
  ): Promise<void> {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({
      data: recoveryCodeHashes.map((codeHash) => ({
        userId,
        codeHash,
      })),
    });
  }

  public async lockUserSecurityTx(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const lockKey = `user_sec:${userId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
  }

  public async findUserRolesTx(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<readonly string[]> {
    const rows = await tx.userRole.findMany({
      where: { userId },
      select: { role: { select: { name: true } } },
    });
    return rows.map((r) => r.role.name);
  }

  public async findMfaEnabledAtTx(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<Date | null> {
    const row = await tx.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    return row?.enabledAt ?? null;
  }

  public async deleteMfaForUser(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
    currentSessionId: string,
  ): Promise<readonly string[]> {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.userMfa.deleteMany({ where: { userId } });

    const activeSessions = await tx.session.findMany({
      where: { userId, revokedAt: null },
      select: { id: true },
    });
    const sessionIds = activeSessions.map((s) => s.id);
    if (sessionIds.length > 0) {
      await tx.session.updateMany({
        where: { id: { in: sessionIds } },
        data: { mfaAt: null },
      });
      await tx.session.updateMany({
        where: { id: { in: sessionIds, not: currentSessionId }, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    return sessionIds;
  }
}
