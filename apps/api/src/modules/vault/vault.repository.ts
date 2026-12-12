import type { Prisma, PrismaClient } from '@prisma/client';

export interface AssetCategoryDto {
  readonly id: number;
  readonly code: string;
  readonly name: string;
}

export interface AssetListItemDto {
  readonly id: string;
  readonly categoryId: number;
  readonly categoryCode: string;
  readonly categoryName: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AssetFileSummaryDto {
  readonly id: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly createdAt: string;
}

export interface AssetDetailDto extends AssetListItemDto {
  readonly files: readonly AssetFileSummaryDto[];
}

export class VaultRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async listCategories(): Promise<readonly AssetCategoryDto[]> {
    return this.prisma.assetCategory.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, code: true, name: true },
    });
  }

  public async findCategoryById(id: number): Promise<AssetCategoryDto | null> {
    return this.prisma.assetCategory.findUnique({
      where: { id },
      select: { id: true, code: true, name: true },
    });
  }

  public async findUserVaultKey(userId: string): Promise<{
    readonly wrappedVaultKey: Buffer;
    readonly kekVersion: number;
  } | null> {
    const row = await this.prisma.userKey.findUnique({
      where: { userId },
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

  public async listAssets(
    ownerId: string,
    limit: number,
    cursor?: string,
  ): Promise<{
    readonly items: readonly AssetListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.asset.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        categoryId: true,
        name: true,
        createdAt: true,
        updatedAt: true,
        category: { select: { code: true, name: true } },
      },
    });

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: slice.map((a) => ({
        id: a.id,
        categoryId: a.categoryId,
        categoryCode: a.category.code,
        categoryName: a.category.name,
        name: a.name,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async findAssetByOwnerAndName(ownerId: string, name: string): Promise<string | null> {
    const row = await this.prisma.asset.findUnique({
      where: { ownerId_name: { ownerId, name } },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  public async findAssetDetail(assetId: string): Promise<
    | (AssetDetailDto & {
        readonly ownerId: string;
      })
    | null
  > {
    const row = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        ownerId: true,
        categoryId: true,
        name: true,
        createdAt: true,
        updatedAt: true,
        category: { select: { code: true, name: true } },
        files: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            originalName: true,
            mimeType: true,
            sizeBytes: true,
            createdAt: true,
          },
        },
      },
    });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      ownerId: row.ownerId,
      categoryId: row.categoryId,
      categoryCode: row.category.code,
      categoryName: row.category.name,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      files: row.files.map((f) => ({
        id: f.id,
        originalName: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes.toString(),
        createdAt: f.createdAt.toISOString(),
      })),
    };
  }

  public async findAssetWithSecret(assetId: string): Promise<{
    readonly id: string;
    readonly ownerId: string;
    readonly ciphertext: Buffer;
    readonly wrappedDek: Buffer;
    readonly cryptoVersion: number;
  } | null> {
    const row = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        ownerId: true,
        secret: {
          select: {
            ciphertext: true,
            wrappedDek: true,
            cryptoVersion: true,
          },
        },
      },
    });
    if (!row?.secret) {
      return null;
    }
    return {
      id: row.id,
      ownerId: row.ownerId,
      ciphertext: Buffer.from(row.secret.ciphertext),
      wrappedDek: Buffer.from(row.secret.wrappedDek),
      cryptoVersion: row.secret.cryptoVersion,
    };
  }

  public async createAssetWithSecret(
    tx: Prisma.TransactionClient,
    input: {
      readonly id: string;
      readonly ownerId: string;
      readonly categoryId: number;
      readonly name: string;
      readonly ciphertext: Buffer;
      readonly wrappedDek: Buffer;
      readonly cryptoVersion: number;
    },
  ): Promise<void> {
    await tx.asset.create({
      data: {
        id: input.id,
        ownerId: input.ownerId,
        categoryId: input.categoryId,
        name: input.name,
        secret: {
          create: {
            ciphertext: new Uint8Array(input.ciphertext),
            wrappedDek: new Uint8Array(input.wrappedDek),
            cryptoVersion: input.cryptoVersion,
          },
        },
      },
    });
  }

  public async updateAsset(
    tx: Prisma.TransactionClient,
    assetId: string,
    input: {
      readonly categoryId?: number | undefined;
      readonly name?: string | undefined;
      readonly secret?:
        | {
            readonly ciphertext: Buffer;
            readonly wrappedDek: Buffer;
            readonly cryptoVersion: number;
          }
        | undefined;
    },
  ): Promise<void> {
    if (input.categoryId !== undefined || input.name !== undefined) {
      await tx.asset.update({
        where: { id: assetId },
        data: {
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
        },
      });
    }
    if (input.secret) {
      await tx.assetSecret.update({
        where: { assetId },
        data: {
          ciphertext: new Uint8Array(input.secret.ciphertext),
          wrappedDek: new Uint8Array(input.secret.wrappedDek),
          cryptoVersion: input.secret.cryptoVersion,
        },
      });
    }
  }

  public async hasActiveReleases(assetId: string, now: Date): Promise<boolean> {
    const active = await this.prisma.release.findFirst({
      where: {
        assetGrant: { assetId },
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { id: true },
    });
    return active !== null;
  }

  public async listAssetFileStorageKeys(assetId: string): Promise<readonly string[]> {
    const rows = await this.prisma.assetFile.findMany({
      where: { assetId },
      select: { storageKey: true },
    });
    return rows.map((r) => r.storageKey);
  }

  public async deleteAsset(tx: Prisma.TransactionClient, assetId: string): Promise<void> {
    await tx.asset.delete({ where: { id: assetId } });
  }

  public async countAssetFiles(assetId: string): Promise<number> {
    return this.prisma.assetFile.count({ where: { assetId } });
  }

  public async createAssetFile(
    tx: Prisma.TransactionClient,
    input: {
      readonly id: string;
      readonly assetId: string;
      readonly originalName: string;
      readonly mimeType: string;
      readonly sizeBytes: bigint;
      readonly storageKey: string;
      readonly ciphertextSha256: Buffer;
      readonly wrappedDek: Buffer;
      readonly cryptoVersion: number;
    },
  ): Promise<AssetFileSummaryDto> {
    const row = await tx.assetFile.create({
      data: {
        id: input.id,
        assetId: input.assetId,
        originalName: input.originalName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey: input.storageKey,
        ciphertextSha256: new Uint8Array(input.ciphertextSha256),
        wrappedDek: new Uint8Array(input.wrappedDek),
        cryptoVersion: input.cryptoVersion,
      },
      select: {
        id: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        createdAt: true,
      },
    });
    return {
      id: row.id,
      originalName: row.originalName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes.toString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async findAssetFile(
    assetId: string,
    fileId: string,
  ): Promise<{
    readonly id: string;
    readonly assetId: string;
    readonly ownerId: string;
    readonly originalName: string;
    readonly mimeType: string;
    readonly storageKey: string;
    readonly ciphertextSha256: Buffer;
    readonly wrappedDek: Buffer;
    readonly cryptoVersion: number;
  } | null> {
    const row = await this.prisma.assetFile.findFirst({
      where: { id: fileId, assetId },
      select: {
        id: true,
        assetId: true,
        originalName: true,
        mimeType: true,
        storageKey: true,
        ciphertextSha256: true,
        wrappedDek: true,
        cryptoVersion: true,
        asset: { select: { ownerId: true } },
      },
    });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      assetId: row.assetId,
      ownerId: row.asset.ownerId,
      originalName: row.originalName,
      mimeType: row.mimeType,
      storageKey: row.storageKey,
      ciphertextSha256: Buffer.from(row.ciphertextSha256),
      wrappedDek: Buffer.from(row.wrappedDek),
      cryptoVersion: row.cryptoVersion,
    };
  }

  public async deleteAssetFile(tx: Prisma.TransactionClient, fileId: string): Promise<void> {
    await tx.assetFile.delete({ where: { id: fileId } });
  }
}
