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

  public async deleteMfaForUser(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.userMfa.deleteMany({ where: { userId } });
  }
}
