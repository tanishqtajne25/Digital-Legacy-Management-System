import type { AssetSecretPayload, PaginationQuery } from '@legacy/shared';
import { isVerifiedEmailMatch } from '../../authz/policies.js';
import { isReleaseAccessible } from '../../domain/policy-engine.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import { type KeyWrapper, decryptWithUserVaultKey } from '../../lib/crypto/index.js';
import { ForbiddenError, NotFoundError } from '../../lib/errors.js';
import type { StorageService } from '../../lib/storage/storage-service.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { ReleaseRevealContextRecord, ReleasesRepository } from './releases.repository.js';

export interface ReleaseListDto {
  readonly id: string;
  readonly claimId: string;
  readonly trigger: string;
  readonly claimStatus: string;
  readonly ownerName: string;
  readonly assetId: string;
  readonly assetName: string;
  readonly assetCategoryCode: string;
  readonly assetCategoryName: string;
  readonly availableFrom: string;
  readonly expiresAt: string | null;
  readonly revokedAt: string | null;
  readonly revokedReason: string | null;
  readonly isCurrentlyActive: boolean;
}

export interface ReleasesServiceDeps {
  readonly repo: ReleasesRepository;
  readonly audit: AuditLogger;
  readonly keyWrapper: KeyWrapper;
  readonly storage: StorageService;
  readonly clock: Clock;
}

export class ReleasesService {
  private readonly deps: ReleasesServiceDeps;

  public constructor(deps: ReleasesServiceDeps) {
    this.deps = deps;
  }

  private async getVerifiedEmail(userId: string): Promise<string> {
    const user = await this.deps.repo.findUserVerificationState(userId);
    if (!user || !user.emailVerifiedAt) {
      throw new ForbiddenError('A verified email is required to access releases');
    }
    return user.email.toLowerCase();
  }

  private async requireActiveReleaseForClaimant(
    auth: AuthContext,
    releaseId: string,
  ): Promise<ReleaseRevealContextRecord> {
    const user = await this.deps.repo.findUserVerificationState(auth.userId);
    const release = await this.deps.repo.findReleaseRevealContext(releaseId);
    if (
      !user ||
      !release ||
      !isVerifiedEmailMatch(user.email, user.emailVerifiedAt, release.contactEmail)
    ) {
      throw new NotFoundError('Release not found');
    }

    const now = this.deps.clock.now();
    if (release.claimStatus !== 'RELEASED' || !isReleaseAccessible(release, now)) {
      throw new ForbiddenError('Release is not currently active');
    }

    return release;
  }

  public async listMyReleases(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{
    readonly items: readonly ReleaseListDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const email = await this.getVerifiedEmail(auth.userId);
    const now = this.deps.clock.now();
    const res = await this.deps.repo.listReleasesForEmail(email, query.limit, query.cursor);

    return {
      items: res.items.map((r) => ({
        id: r.id,
        claimId: r.claimId,
        trigger: r.trigger,
        claimStatus: r.claimStatus,
        ownerName: r.ownerName,
        assetId: r.assetId,
        assetName: r.assetName,
        assetCategoryCode: r.assetCategoryCode,
        assetCategoryName: r.assetCategoryName,
        availableFrom: r.availableFrom.toISOString(),
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
        revokedReason: r.revokedReason,
        isCurrentlyActive: r.claimStatus === 'RELEASED' && isReleaseAccessible(r, now),
      })),
      nextCursor: res.nextCursor,
    };
  }

  public async revealRelease(
    auth: AuthContext,
    releaseId: string,
    meta: RequestMeta,
  ): Promise<{
    readonly releaseId: string;
    readonly assetId: string;
    readonly assetName: string;
    readonly assetCategoryName: string;
    readonly secret: AssetSecretPayload;
    readonly files: readonly {
      readonly id: string;
      readonly originalName: string;
      readonly mimeType: string;
      readonly sizeBytes: string;
    }[];
  }> {
    const release = await this.requireActiveReleaseForClaimant(auth, releaseId);
    const ownerKey = await this.deps.repo.findOwnerVaultKey(release.ownerId);
    if (!ownerKey) {
      throw new ForbiddenError('Owner vault key unavailable');
    }

    const decrypted = decryptWithUserVaultKey({
      keyWrapper: this.deps.keyWrapper,
      wrappedVaultKey: ownerKey.wrappedVaultKey,
      kekVersion: ownerKey.kekVersion,
      wrappedDek: release.wrappedDek,
      ciphertext: release.ciphertext,
      ownerId: release.ownerId,
      entityId: release.assetId,
      purpose: 'asset_secret',
    });

    const secret = JSON.parse(decrypted.toString('utf8')) as AssetSecretPayload;
    decrypted.fill(0);

    const files = await this.deps.repo.listAssetFilesMetadata(release.assetId);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'release.accessed',
        entityType: 'release',
        entityId: release.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { assetId: release.assetId, claimId: release.claimId },
      });
    });

    return {
      releaseId: release.id,
      assetId: release.assetId,
      assetName: release.assetName,
      assetCategoryName: release.assetCategoryName,
      secret,
      files,
    };
  }

  public async downloadReleaseFile(
    auth: AuthContext,
    releaseId: string,
    fileId: string,
    meta: RequestMeta,
  ): Promise<{ readonly originalName: string; readonly mimeType: string; readonly data: Buffer }> {
    const release = await this.requireActiveReleaseForClaimant(auth, releaseId);
    const file = await this.deps.repo.findAssetFileForRelease(release.assetId, fileId);
    if (!file) {
      throw new NotFoundError('File not found');
    }

    const ownerKey = await this.deps.repo.findOwnerVaultKey(release.ownerId);
    if (!ownerKey) {
      throw new ForbiddenError('Owner vault key unavailable');
    }

    const ciphertext = await this.deps.storage.get(file.storageKey);
    const data = decryptWithUserVaultKey({
      keyWrapper: this.deps.keyWrapper,
      wrappedVaultKey: ownerKey.wrappedVaultKey,
      kekVersion: ownerKey.kekVersion,
      wrappedDek: file.wrappedDek,
      ciphertext,
      ownerId: release.ownerId,
      entityId: file.id,
      purpose: 'asset_file',
    });

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'release.accessed',
        entityType: 'release',
        entityId: release.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { assetId: release.assetId, claimId: release.claimId, fileId: file.id },
      });
    });

    return {
      originalName: file.originalName,
      mimeType: file.mimeType,
      data,
    };
  }
}
