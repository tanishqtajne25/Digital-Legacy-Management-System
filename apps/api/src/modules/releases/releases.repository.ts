import type { ClaimStatus, Prisma, PrismaClient, TriggerEvent } from '@prisma/client';

export interface ReleaseListRecord {
  readonly id: string;
  readonly claimId: string;
  readonly trigger: TriggerEvent;
  readonly claimStatus: ClaimStatus;
  readonly ownerName: string;
  readonly assetId: string;
  readonly assetName: string;
  readonly assetCategoryCode: string;
  readonly assetCategoryName: string;
  readonly availableFrom: Date;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
}

export interface ReleaseRevealContextRecord {
  readonly id: string;
  readonly claimId: string;
  readonly claimStatus: ClaimStatus;
  readonly ownerId: string;
  readonly contactEmail: string;
  readonly assetId: string;
  readonly assetName: string;
  readonly assetCategoryName: string;
  readonly availableFrom: Date;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly ciphertext: Buffer;
  readonly wrappedDek: Buffer;
}

export interface ReleaseFileRecord {
  readonly id: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: bigint;
  readonly storageKey: string;
  readonly wrappedDek: Buffer;
}

export class ReleasesRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async findUserVerificationState(userId: string): Promise<{
    readonly id: string;
    readonly email: string;
    readonly emailVerifiedAt: Date | null;
  } | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
  }

  public async listReleasesForEmail(
    normalizedEmail: string,
    limit: number,
    cursor?: string,
  ): Promise<{
    readonly items: readonly ReleaseListRecord[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.release.findMany({
      where: {
        claim: {
          contact: { email: normalizedEmail },
        },
      },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        claimId: true,
        availableFrom: true,
        expiresAt: true,
        revokedAt: true,
        revokedReason: true,
        claim: {
          select: {
            trigger: true,
            status: true,
            contact: {
              select: { owner: { select: { fullName: true } } },
            },
          },
        },
        assetGrant: {
          select: {
            asset: {
              select: {
                id: true,
                name: true,
                category: { select: { code: true, name: true } },
              },
            },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: slice.map((r) => ({
        id: r.id,
        claimId: r.claimId,
        trigger: r.claim.trigger,
        claimStatus: r.claim.status,
        ownerName: r.claim.contact.owner.fullName,
        assetId: r.assetGrant.asset.id,
        assetName: r.assetGrant.asset.name,
        assetCategoryCode: r.assetGrant.asset.category.code,
        assetCategoryName: r.assetGrant.asset.category.name,
        availableFrom: r.availableFrom,
        expiresAt: r.expiresAt,
        revokedAt: r.revokedAt,
        revokedReason: r.revokedReason,
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async findReleaseRevealContext(
    releaseId: string,
  ): Promise<ReleaseRevealContextRecord | null> {
    const row = await this.prisma.release.findUnique({
      where: { id: releaseId },
      select: {
        id: true,
        claimId: true,
        availableFrom: true,
        expiresAt: true,
        revokedAt: true,
        claim: {
          select: {
            status: true,
            contact: { select: { email: true } },
          },
        },
        assetGrant: {
          select: {
            asset: {
              select: {
                id: true,
                ownerId: true,
                name: true,
                category: { select: { name: true } },
                secret: {
                  select: { ciphertext: true, wrappedDek: true },
                },
              },
            },
          },
        },
      },
    });

    if (!row || !row.assetGrant.asset.secret) {
      return null;
    }

    return {
      id: row.id,
      claimId: row.claimId,
      claimStatus: row.claim.status,
      ownerId: row.assetGrant.asset.ownerId,
      contactEmail: row.claim.contact.email,
      assetId: row.assetGrant.asset.id,
      assetName: row.assetGrant.asset.name,
      assetCategoryName: row.assetGrant.asset.category.name,
      availableFrom: row.availableFrom,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      ciphertext: Buffer.from(row.assetGrant.asset.secret.ciphertext),
      wrappedDek: Buffer.from(row.assetGrant.asset.secret.wrappedDek),
    };
  }

  public async findOwnerVaultKey(ownerId: string): Promise<{
    readonly wrappedVaultKey: Buffer;
    readonly kekVersion: number;
  } | null> {
    const row = await this.prisma.userKey.findUnique({
      where: { userId: ownerId },
      select: { wrappedVaultKey: true, kekVersion: true },
    });
    if (!row) {
      return null;
    }
    return {
      wrappedVaultKey: Buffer.from(row.wrappedVaultKey),
      kekVersion: row.kekVersion,
    };
  }

  public async listAssetFilesMetadata(assetId: string): Promise<
    readonly {
      readonly id: string;
      readonly originalName: string;
      readonly mimeType: string;
      readonly sizeBytes: string;
    }[]
  > {
    const rows = await this.prisma.assetFile.findMany({
      where: { assetId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, originalName: true, mimeType: true, sizeBytes: true },
    });
    return rows.map((f) => ({
      id: f.id,
      originalName: f.originalName,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes.toString(),
    }));
  }

  public async findAssetFileForRelease(
    assetId: string,
    fileId: string,
  ): Promise<ReleaseFileRecord | null> {
    const row = await this.prisma.assetFile.findFirst({
      where: { id: fileId, assetId },
      select: {
        id: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        storageKey: true,
        wrappedDek: true,
      },
    });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      originalName: row.originalName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      storageKey: row.storageKey,
      wrappedDek: Buffer.from(row.wrappedDek),
    };
  }
}
