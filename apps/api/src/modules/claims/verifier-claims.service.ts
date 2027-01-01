import { ERROR_CODES } from '@legacy/shared';
import type { VerifierQueueQuery } from '@legacy/shared';
import { canActAsClaimVerifier } from '../../authz/policies.js';
import { summarizeVerifications } from '../../domain/verification-scoring.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import { type KeyWrapper, decryptWithKek } from '../../lib/crypto/index.js';
import { AppError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import type { StorageService } from '../../lib/storage/storage-service.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import { assertClaimTransition } from './claim-transitions.js';
import type {
  ClaimContextRecord,
  ClaimListItemDto,
  ClaimsRepository,
} from './claims.repository.js';
import type { ClaimDetailDto } from './claims.service.js';

const REPEATED_REJECTION_ALERT_THRESHOLD = 3;

export interface VerifierClaimsServiceDeps {
  readonly repo: ClaimsRepository;
  readonly audit: AuditLogger;
  readonly keyWrapper: KeyWrapper;
  readonly storage: StorageService;
  readonly clock: Clock;
}

/**
 * Verifier console workflow: queue listing, dossier inspection, decrypted document streaming,
 * and step-up guarded approve/reject/request-info decisions with separation of duties.
 */
export class VerifierClaimsService {
  private readonly deps: VerifierClaimsServiceDeps;

  public constructor(deps: VerifierClaimsServiceDeps) {
    this.deps = deps;
  }

  private async requireVerifierContext(
    auth: AuthContext,
    claimId: string,
  ): Promise<ClaimContextRecord> {
    const claim = await this.deps.repo.findClaimContext(claimId);
    if (!claim) {
      throw new NotFoundError('Claim not found');
    }

    const allowed = canActAsClaimVerifier({
      verifierUserId: auth.userId,
      verifierEmail: auth.email,
      verifierRoles: auth.roles,
      claimOwnerId: claim.ownerId,
      contactEmail: claim.contactEmail,
    });
    if (!allowed) {
      throw new ForbiddenError(
        'Verifier cannot review a claim where they are the owner, claimant, or an admin',
      );
    }

    return claim;
  }

  private async buildVerifierDetailDto(claim: ClaimContextRecord): Promise<ClaimDetailDto> {
    const documents = await this.deps.repo.listClaimDocumentsWithSignals(claim.id);
    return {
      id: claim.id,
      contactId: claim.contactId,
      trigger: claim.trigger,
      status: claim.status,
      ownerName: claim.ownerFullName,
      submittedAt: claim.submittedAt ? claim.submittedAt.toISOString() : null,
      waitingPeriodEndsAt: claim.waitingPeriodEndsAt
        ? claim.waitingPeriodEndsAt.toISOString()
        : null,
      decidedAt: claim.decidedAt ? claim.decidedAt.toISOString() : null,
      decisionNote: claim.decisionNote,
      createdAt: claim.createdAt.toISOString(),
      documents,
      verificationSummary: summarizeVerifications(
        documents.map((d) => ({
          docId: d.id,
          hasDuplicateContent: d.hasDuplicateContent,
          verifications: d.verifications,
        })),
      ),
    };
  }

  private async loadFreshDossier(claimId: string): Promise<ClaimDetailDto> {
    const updated = await this.deps.repo.findClaimContext(claimId);
    if (!updated) {
      throw new NotFoundError('Claim not found');
    }
    return this.buildVerifierDetailDto(updated);
  }

  public async listVerifierQueue(
    auth: AuthContext,
    query: VerifierQueueQuery,
  ): Promise<{
    readonly items: readonly ClaimListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    return this.deps.repo.listVerifierQueue({
      verifierUserId: auth.userId,
      verifierEmail: auth.email,
      status: query.status,
      limit: query.limit,
      cursor: query.cursor,
    });
  }

  public async getVerifierClaimDetail(auth: AuthContext, claimId: string): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    return this.buildVerifierDetailDto(claim);
  }

  public async streamVerifierDocument(
    auth: AuthContext,
    claimId: string,
    docId: string,
    meta: RequestMeta,
  ): Promise<{ readonly originalName: string; readonly mimeType: string; readonly data: Buffer }> {
    await this.requireVerifierContext(auth, claimId);
    const doc = await this.deps.repo.findClaimDocument(claimId, docId);
    if (!doc) {
      throw new NotFoundError('Document not found');
    }

    const ciphertext = await this.deps.storage.get(doc.storageKey);
    const data = decryptWithKek({
      keyWrapper: this.deps.keyWrapper,
      kekVersion: doc.cryptoVersion,
      wrappedDek: doc.wrappedDek,
      ciphertext,
      ownerId: claimId,
      entityId: doc.id,
      purpose: 'claim_doc',
    });

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'verifier.document_viewed',
        entityType: 'claim_document',
        entityId: doc.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { claimId },
      });
    });

    return { originalName: doc.originalName, mimeType: doc.mimeType, data };
  }

  public async approveClaim(
    auth: AuthContext,
    claimId: string,
    decisionNote: string | undefined,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    const nextStatus = assertClaimTransition(claim.status, 'APPROVE', 'VERIFIER');
    const now = this.deps.clock.now();
    const waitingPeriodEndsAt = new Date(
      now.getTime() + claim.ownerWaitingPeriodDays * 24 * 60 * 60 * 1000,
    );
    const docIds = await this.deps.repo.listDocumentIds(claimId);

    await this.deps.repo.runInTransaction(async (tx) => {
      const updated = await this.deps.repo.updateClaimStatus(tx, claimId, claim.status, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote: decisionNote ?? 'Approved by verifier',
        waitingPeriodEndsAt,
      });
      if (!updated) {
        throw new AppError({
          status: 409,
          title: 'Conflict',
          code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
          detail: 'Claim status changed concurrently; please refresh and retry',
        });
      }
      await this.deps.repo.recordManualVerifications(tx, docIds, auth.userId, 'PASS', {
        decision: 'APPROVED',
        ...(decisionNote ? { note: decisionNote } : {}),
      });
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.ownerEmail,
        template: 'WAITING_PERIOD_STARTED_OWNER',
        payload: { claimId, waitingPeriodEndsAt: waitingPeriodEndsAt.toISOString() },
      });
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.contactEmail,
        template: 'CLAIM_UPDATE_CLAIMANT',
        payload: {
          claimId,
          status: nextStatus,
          waitingPeriodEndsAt: waitingPeriodEndsAt.toISOString(),
        },
      });
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.approved',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { waitingPeriodEndsAt: waitingPeriodEndsAt.toISOString() },
      });
    });

    return this.loadFreshDossier(claimId);
  }

  public async rejectClaim(
    auth: AuthContext,
    claimId: string,
    decisionNote: string,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    const nextStatus = assertClaimTransition(claim.status, 'REJECT', 'VERIFIER');
    const now = this.deps.clock.now();
    const docIds = await this.deps.repo.listDocumentIds(claimId);
    const priorRejections = await this.deps.repo.countRejectedClaimsAgainstOwner(claim.ownerId);

    await this.deps.repo.runInTransaction(async (tx) => {
      const updated = await this.deps.repo.updateClaimStatus(tx, claimId, claim.status, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote,
      });
      if (!updated) {
        throw new AppError({
          status: 409,
          title: 'Conflict',
          code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
          detail: 'Claim status changed concurrently; please refresh and retry',
        });
      }
      await this.deps.repo.recordManualVerifications(tx, docIds, auth.userId, 'FAIL', {
        decision: 'REJECTED',
        reason: decisionNote,
      });
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.contactEmail,
        template: 'CLAIM_UPDATE_CLAIMANT',
        payload: { claimId, status: nextStatus, note: decisionNote },
      });
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.ownerEmail,
        template: 'SECURITY_ALERT',
        payload: { reason: 'A claim submitted against your account was rejected by a verifier' },
      });
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.rejected',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { reason: decisionNote },
      });

      // SEC-RATE-04: repeated rejected claims against same owner trigger an escalation audit alert
      if (priorRejections + 1 >= REPEATED_REJECTION_ALERT_THRESHOLD) {
        await this.deps.audit.record(tx, {
          actorUserId: auth.userId,
          action: 'claim.repeated_rejections_alert',
          entityType: 'user',
          entityId: claim.ownerId,
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { rejectedCount: priorRejections + 1, latestClaimId: claimId },
        });
      }
    });

    return this.loadFreshDossier(claimId);
  }

  public async requestInfo(
    auth: AuthContext,
    claimId: string,
    decisionNote: string,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    const nextStatus = assertClaimTransition(claim.status, 'REQUEST_INFO', 'VERIFIER');
    const now = this.deps.clock.now();

    await this.deps.repo.runInTransaction(async (tx) => {
      const updated = await this.deps.repo.updateClaimStatus(tx, claimId, claim.status, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote,
      });
      if (!updated) {
        throw new AppError({
          status: 409,
          title: 'Conflict',
          code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
          detail: 'Claim status changed concurrently; please refresh and retry',
        });
      }
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.contactEmail,
        template: 'CLAIM_UPDATE_CLAIMANT',
        payload: { claimId, status: nextStatus, note: decisionNote },
      });
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.needs_info',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { note: decisionNote },
      });
    });

    return this.loadFreshDossier(claimId);
  }
}
