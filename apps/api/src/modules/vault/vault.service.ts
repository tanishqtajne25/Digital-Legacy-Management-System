import { createHash, randomUUID } from 'node:crypto';
import type {
  AssetSecretPayload,
  CreateAssetRequest,
  PaginationQuery,
  UpdateAssetRequest,
} from '@legacy/shared';
import { isResourceOwner } from '../../authz/policies.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import {
  type KeyWrapper,
  constantTimeEqual,
  decryptWithUserVaultKey,
  encryptWithUserVaultKey,
} from '../../lib/crypto/index.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type { Scanner, StorageService } from '../../lib/storage/storage-service.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ASSET_ALLOWED_MIME_TYPES, verifyAllowedUploadFile } from '../../middleware/upload.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type {
  AssetCategoryDto,
  AssetDetailDto,
  AssetFileSummaryDto,
  AssetListItemDto,
  VaultRepository,
} from './vault.repository.js';

const MAX_FILES_PER_ASSET = 20;

export interface VaultServiceDeps {
  readonly repo: VaultRepository;
  readonly audit: AuditLogger;
  readonly keyWrapper: KeyWrapper;
  readonly storage: StorageService;
  readonly scanner: Scanner;
  readonly clock: Clock;
}

export class VaultService {
  private readonly deps: VaultServiceDeps;

  public constructor(deps: VaultServiceDeps) {
    this.deps = deps;
  }

  public listCategories(): Promise<readonly AssetCategoryDto[]> {
    return this.deps.repo.listCategories();
  }

  public listAssets(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{
    readonly items: readonly AssetListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    return this.deps.repo.listAssets(auth.userId, query.limit, query.cursor);
  }

  public async getAsset(auth: AuthContext, assetId: string): Promise<AssetDetailDto> {
    const asset = await this.deps.repo.findAssetDetail(assetId);
    if (!asset || !isResourceOwner(auth.userId, asset.ownerId)) {
      throw new NotFoundError('Asset not found');
    }
    const { ownerId: _ownerId, ...dto } = asset;
    return dto;
  }

  public async createAsset(
    auth: AuthContext,
    input: CreateAssetRequest,
    meta: RequestMeta,
  ): Promise<AssetDetailDto> {
    const userKey = await this.deps.repo.findUserVaultKey(auth.userId);
    if (!userKey) {
      throw new ForbiddenError('MFA must be enabled to provision a vault key');
    }

    const category = await this.deps.repo.findCategoryById(input.categoryId);
    if (!category) {
      throw new ValidationError([{ field: 'body.categoryId', message: 'Invalid asset category' }]);
    }

    const duplicate = await this.deps.repo.findAssetByOwnerAndName(auth.userId, input.name);
    if (duplicate) {
      throw new ConflictError('An asset with this name already exists');
    }

    const assetId = randomUUID();
    const plaintext = Buffer.from(JSON.stringify(input.secret), 'utf8');
    const encrypted = encryptWithUserVaultKey({
      keyWrapper: this.deps.keyWrapper,
      wrappedVaultKey: userKey.wrappedVaultKey,
      kekVersion: userKey.kekVersion,
      ownerId: auth.userId,
      entityId: assetId,
      purpose: 'asset_secret',
      plaintext,
    });
    plaintext.fill(0);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.createAssetWithSecret(tx, {
        id: assetId,
        ownerId: auth.userId,
        categoryId: input.categoryId,
        name: input.name,
        ciphertext: encrypted.ciphertext,
        wrappedDek: encrypted.wrappedDek,
        cryptoVersion: encrypted.cryptoVersion,
      });

      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'asset.created',
        entityType: 'asset',
        entityId: assetId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { categoryCode: category.code },
      });
    });

    return this.getAsset(auth, assetId);
  }

  public async updateAsset(
    auth: AuthContext,
    assetId: string,
    input: UpdateAssetRequest,
    meta: RequestMeta,
  ): Promise<AssetDetailDto> {
    const existing = await this.deps.repo.findAssetDetail(assetId);
    if (!existing || !isResourceOwner(auth.userId, existing.ownerId)) {
      throw new NotFoundError('Asset not found');
    }

    if (input.categoryId !== undefined) {
      const cat = await this.deps.repo.findCategoryById(input.categoryId);
      if (!cat) {
        throw new ValidationError([
          { field: 'body.categoryId', message: 'Invalid asset category' },
        ]);
      }
    }

    if (input.name && input.name !== existing.name) {
      const dup = await this.deps.repo.findAssetByOwnerAndName(auth.userId, input.name);
      if (dup) {
        throw new ConflictError('An asset with this name already exists');
      }
    }

    let encryptedSecret:
      | { readonly ciphertext: Buffer; readonly wrappedDek: Buffer; readonly cryptoVersion: number }
      | undefined;

    if (input.secret !== undefined) {
      const userKey = await this.deps.repo.findUserVaultKey(auth.userId);
      if (!userKey) {
        throw new ForbiddenError('Vault key not found');
      }
      const plaintext = Buffer.from(JSON.stringify(input.secret), 'utf8');
      encryptedSecret = encryptWithUserVaultKey({
        keyWrapper: this.deps.keyWrapper,
        wrappedVaultKey: userKey.wrappedVaultKey,
        kekVersion: userKey.kekVersion,
        ownerId: auth.userId,
        entityId: assetId,
        purpose: 'asset_secret',
        plaintext,
      });
      plaintext.fill(0);
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateAsset(tx, assetId, {
        categoryId: input.categoryId,
        name: input.name,
        secret: encryptedSecret,
      });

      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'asset.updated',
        entityType: 'asset',
        entityId: assetId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { updatedFields: Object.keys(input) },
      });
    });

    return this.getAsset(auth, assetId);
  }

  public async revealAsset(
    auth: AuthContext,
    assetId: string,
    meta: RequestMeta,
  ): Promise<{ readonly id: string; readonly secret: AssetSecretPayload }> {
    const asset = await this.deps.repo.findAssetWithSecret(assetId);
    if (!asset || !isResourceOwner(auth.userId, asset.ownerId)) {
      throw new NotFoundError('Asset not found');
    }

    const userKey = await this.deps.repo.findUserVaultKey(auth.userId);
    if (!userKey) {
      throw new ForbiddenError('Vault key not found');
    }

    const decrypted = decryptWithUserVaultKey({
      keyWrapper: this.deps.keyWrapper,
      wrappedVaultKey: userKey.wrappedVaultKey,
      kekVersion: userKey.kekVersion,
      wrappedDek: asset.wrappedDek,
      ciphertext: asset.ciphertext,
      ownerId: auth.userId,
      entityId: assetId,
      purpose: 'asset_secret',
    });

    const parsed = JSON.parse(decrypted.toString('utf8')) as AssetSecretPayload;
    decrypted.fill(0);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'asset.secret.revealed',
        entityType: 'asset',
        entityId: assetId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return { id: assetId, secret: parsed };
  }

  public async deleteAsset(auth: AuthContext, assetId: string, meta: RequestMeta): Promise<void> {
    const existing = await this.deps.repo.findAssetDetail(assetId);
    if (!existing || !isResourceOwner(auth.userId, existing.ownerId)) {
      throw new NotFoundError('Asset not found');
    }

    const activeRelease = await this.deps.repo.hasActiveReleases(assetId, this.deps.clock.now());
    if (activeRelease) {
      throw new ConflictError('Cannot delete an asset with active releases');
    }

    const storageKeys = await this.deps.repo.listAssetFileStorageKeys(assetId);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.deleteAsset(tx, assetId);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'asset.deleted',
        entityType: 'asset',
        entityId: assetId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    for (const key of storageKeys) {
      await this.deps.storage.delete(key);
    }
  }

  public async uploadFile(
    auth: AuthContext,
    assetId: string,
    rawFile: Express.Multer.File | undefined,
    meta: RequestMeta,
  ): Promise<AssetFileSummaryDto> {
    const existing = await this.deps.repo.findAssetDetail(assetId);
    if (!existing || !isResourceOwner(auth.userId, existing.ownerId)) {
      throw new NotFoundError('Asset not found');
    }

    const fileCount = await this.deps.repo.countAssetFiles(assetId);
    if (fileCount >= MAX_FILES_PER_ASSET) {
      throw new ConflictError(`Maximum ${String(MAX_FILES_PER_ASSET)} files per asset reached`);
    }

    const userKey = await this.deps.repo.findUserVaultKey(auth.userId);
    if (!userKey) {
      throw new ForbiddenError('Vault key not found');
    }

    const verified = await verifyAllowedUploadFile(rawFile, ASSET_ALLOWED_MIME_TYPES);
    const scanResult = await this.deps.scanner.scan(verified.buffer, verified.mimeType);
    if (!scanResult.clean) {
      throw new ValidationError([
        { field: 'file', message: scanResult.reason ?? 'File failed security scan' },
      ]);
    }

    const fileId = randomUUID();
    const storageKey = `${randomUUID()}.bin`;
    const encrypted = encryptWithUserVaultKey({
      keyWrapper: this.deps.keyWrapper,
      wrappedVaultKey: userKey.wrappedVaultKey,
      kekVersion: userKey.kekVersion,
      ownerId: auth.userId,
      entityId: fileId,
      purpose: 'asset_file',
      plaintext: verified.buffer,
    });
    const ciphertextSha256 = createHash('sha256').update(encrypted.ciphertext).digest();

    await this.deps.storage.put(storageKey, encrypted.ciphertext);

    try {
      return await this.deps.repo.runInTransaction(async (tx) => {
        const created = await this.deps.repo.createAssetFile(tx, {
          id: fileId,
          assetId,
          originalName: verified.originalName,
          mimeType: verified.mimeType,
          sizeBytes: BigInt(verified.buffer.length),
          storageKey,
          ciphertextSha256,
          wrappedDek: encrypted.wrappedDek,
          cryptoVersion: encrypted.cryptoVersion,
        });

        await this.deps.audit.record(tx, {
          actorUserId: auth.userId,
          action: 'asset.file.uploaded',
          entityType: 'asset_file',
          entityId: fileId,
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { assetId, mimeType: verified.mimeType, sizeBytes: verified.buffer.length },
        });

        return created;
      });
    } catch (err: unknown) {
      await this.deps.storage.delete(storageKey);
      throw err;
    }
  }

  public async downloadFile(
    auth: AuthContext,
    assetId: string,
    fileId: string,
    meta: RequestMeta,
  ): Promise<{ readonly originalName: string; readonly mimeType: string; readonly data: Buffer }> {
    const file = await this.deps.repo.findAssetFile(assetId, fileId);
    if (!file || !isResourceOwner(auth.userId, file.ownerId)) {
      throw new NotFoundError('File not found');
    }

    const userKey = await this.deps.repo.findUserVaultKey(auth.userId);
    if (!userKey) {
      throw new ForbiddenError('Vault key not found');
    }

    const ciphertext = await this.deps.storage.get(file.storageKey);
    const actualSha = createHash('sha256').update(ciphertext).digest();
    if (!constantTimeEqual(actualSha, file.ciphertextSha256)) {
      throw new Error('Stored ciphertext integrity check failed');
    }

    const data = decryptWithUserVaultKey({
      keyWrapper: this.deps.keyWrapper,
      wrappedVaultKey: userKey.wrappedVaultKey,
      kekVersion: userKey.kekVersion,
      wrappedDek: file.wrappedDek,
      ciphertext,
      ownerId: auth.userId,
      entityId: fileId,
      purpose: 'asset_file',
    });

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'asset.file.downloaded',
        entityType: 'asset_file',
        entityId: fileId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { assetId },
      });
    });

    return {
      originalName: file.originalName,
      mimeType: file.mimeType,
      data,
    };
  }

  public async deleteFile(
    auth: AuthContext,
    assetId: string,
    fileId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const file = await this.deps.repo.findAssetFile(assetId, fileId);
    if (!file || !isResourceOwner(auth.userId, file.ownerId)) {
      throw new NotFoundError('File not found');
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.deleteAssetFile(tx, fileId);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'asset.file.deleted',
        entityType: 'asset_file',
        entityId: fileId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { assetId },
      });
    });

    await this.deps.storage.delete(file.storageKey);
  }
}
