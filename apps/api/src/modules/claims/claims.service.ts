import { createHash, randomUUID } from 'node:crypto';
import {
  type CreateClaimRequest,
  ERROR_CODES,
  type PaginationQuery,
  type VerifierQueueQuery,
  documentTypeSchema,
} from '@legacy/shared';
import type { DocumentType } from '@prisma/client';
import { canActAsClaimVerifier, isVerifiedEmailMatch } from '../../authz/policies.js';
import {
  type ClaimStatusValue,
  type ClaimTransitionTrigger,
  evaluateClaimTransition,
} from '../../domain/claim-state-machine.js';
import {
  type ClaimVerificationSummary,
  summarizeVerifications,
} from '../../domain/verification-scoring.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import {
  type KeyWrapper,
  constantTimeEqual,
  decryptWithKek,
  encryptWithKek,
} from '../../lib/crypto/index.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors.js';
import type { Scanner, StorageService } from '../../lib/storage/storage-service.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { CLAIM_ALLOWED_MIME_TYPES, verifyAllowedUploadFile } from '../../middleware/upload.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type {
  ClaimContextRecord,
  ClaimDocumentDto,
  ClaimListItemDto,
  ClaimsRepository,
} from './claims.repository.js';

const MAX_DOCS_PER_CLAIM = 10;
const REPEATED_REJECTION_ALERT_THRESHOLD = 3;

export interface ClaimJobEnqueuer {
  enqueueVerifyDocument(claimId: string): Promise<void>;
}

export interface ClaimDetailDto {
  readonly id: string;
  readonly contactId: string;
  readonly trigger: string;
  readonly status: string;
  readonly ownerName: string;
  readonly submittedAt: string | null;
  readonly waitingPeriodEndsAt: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
  readonly createdAt: string;
  readonly documents?: readonly ClaimDocumentDto[] | undefined;
  readonly verificationSummary?: ClaimVerificationSummary | undefined;
}

export interface ClaimsServiceDeps {
  readonly repo: ClaimsRepository;
  readonly audit: AuditLogger;
  readonly keyWrapper: KeyWrapper;
  readonly storage: StorageService;
  readonly scanner: Scanner;
  readonly jobEnqueuer: ClaimJobEnqueuer;
  readonly clock: Clock;
  readonly kekCurrentVersion: number;
}

function assertTransition(
  from: ClaimStatusValue,
  trigger: ClaimTransitionTrigger,
  actor: 'CLAIMANT' | 'VERIFIER' | 'OWNER' | 'ADMIN' | 'SYSTEM',
): ClaimStatusValue {
  const res = evaluateClaimTransition(from, trigger, actor);
  if (!res.ok) {
    if (res.reasonKind === 'ACTOR_NOT_ALLOWED') {
      throw new ForbiddenError(res.reason);
    }
    throw new AppError({
      status: 409,
      title: 'Conflict',
      code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
      detail: res.reason,
    });
  }
  return res.nextStatus;
}

export class ClaimsService {
  private readonly deps: ClaimsServiceDeps;

  public constructor(deps: ClaimsServiceDeps) {
    this.deps = deps;
  }

  private async getVerifiedUserEmail(userId: string): Promise<string> {
    const user = await this.deps.repo.findUserVerificationState(userId);
    if (!user || !user.emailVerifiedAt) {
      throw new ForbiddenError('A verified email is required to act as a claimant');
    }
    return user.email.toLowerCase();
  }

  private async requireClaimantContext(
    auth: AuthContext,
    claimId: string,
  ): Promise<ClaimContextRecord> {
    const callerEmail = await this.getVerifiedUserEmail(auth.userId);
    const claim = await this.deps.repo.findClaimContext(claimId);
    if (!claim || claim.contactEmail.toLowerCase() !== callerEmail) {
      throw new NotFoundError('Claim not found');
    }
    return claim;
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

  public async createClaim(
    auth: AuthContext,
    input: CreateClaimRequest,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const user = await this.deps.repo.findUserVerificationState(auth.userId);
    const contact = await this.deps.repo.findContactForClaimant(input.contactId);
    if (
      !user ||
      !contact ||
      !isVerifiedEmailMatch(user.email, user.emailVerifiedAt, contact.email)
    ) {
      throw new NotFoundError('Contact designation not found');
    }

    const alreadyOpen = await this.deps.repo.hasOpenClaim(input.contactId, input.trigger);
    if (alreadyOpen) {
      throw new ConflictError('An open claim already exists for this contact and trigger');
    }

    const created = await this.deps.repo.runInTransaction(async (tx) => {
      const row = await this.deps.repo.createClaim(tx, input.contactId, input.trigger);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.created',
        entityType: 'claim',
        entityId: row.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { contactId: input.contactId, trigger: input.trigger },
      });
      return row;
    });

    return this.getClaim(auth, created.id);
  }

  public async listMyClaims(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{
    readonly items: readonly ClaimListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const email = await this.getVerifiedUserEmail(auth.userId);
    return this.deps.repo.listClaimsForClaimant(email, query.limit, query.cursor);
  }

  public async getClaim(auth: AuthContext, claimId: string): Promise<ClaimDetailDto> {
    const claim = await this.deps.repo.findClaimContext(claimId);
    if (!claim) {
      throw new NotFoundError('Claim not found');
    }

    const user = await this.deps.repo.findUserVerificationState(auth.userId);
    const isClaimant = Boolean(
      user && isVerifiedEmailMatch(user.email, user.emailVerifiedAt, claim.contactEmail),
    );
    const isOwner = claim.ownerId === auth.userId;
    const isAdmin = auth.roles.includes('ADMIN');
    const isVerifier = canActAsClaimVerifier({
      verifierUserId: auth.userId,
      verifierEmail: auth.email,
      verifierRoles: auth.roles,
      claimOwnerId: claim.ownerId,
      contactEmail: claim.contactEmail,
    });

    if (!isClaimant && !isOwner && !isAdmin && !isVerifier) {
      throw new NotFoundError('Claim not found');
    }

    const base: ClaimDetailDto = {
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
    };

    if (isOwner && !isClaimant && !isAdmin && !isVerifier) {
      return base;
    }

    const documents = await this.deps.repo.listClaimDocumentsWithSignals(claim.id);
    return {
      ...base,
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

  public async uploadDocument(
    auth: AuthContext,
    claimId: string,
    rawBody: unknown,
    rawFile: Express.Multer.File | undefined,
    meta: RequestMeta,
  ): Promise<{
    readonly id: string;
    readonly docType: DocumentType;
    readonly originalName: string;
  }> {
    const claim = await this.requireClaimantContext(auth, claimId);
    if (claim.status !== 'DRAFT' && claim.status !== 'NEEDS_INFO') {
      throw new AppError({
        status: 409,
        title: 'Conflict',
        code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
        detail: 'Documents can only be uploaded while claim is in DRAFT or NEEDS_INFO status',
      });
    }

    const bodyParsed = documentTypeSchema.safeParse(
      (rawBody as Record<string, unknown> | undefined)?.['docType'],
    );
    if (!bodyParsed.success) {
      throw new ValidationError([{ field: 'body.docType', message: 'Valid docType is required' }]);
    }

    const existingCount = await this.deps.repo.countClaimDocuments(claimId);
    if (existingCount >= MAX_DOCS_PER_CLAIM) {
      throw new ConflictError(`Maximum ${String(MAX_DOCS_PER_CLAIM)} documents per claim reached`);
    }

    const verified = await verifyAllowedUploadFile(rawFile, CLAIM_ALLOWED_MIME_TYPES);
    const scan = await this.deps.scanner.scan(verified.buffer, verified.mimeType);
    if (!scan.clean) {
      throw new ValidationError([
        { field: 'file', message: scan.reason ?? 'Document failed security scan' },
      ]);
    }

    const docId = randomUUID();
    const storageKey = `${randomUUID()}.bin`;
    const contentSha256 = createHash('sha256').update(verified.buffer).digest();

    const encrypted = encryptWithKek({
      keyWrapper: this.deps.keyWrapper,
      kekVersion: this.deps.kekCurrentVersion,
      ownerId: claimId,
      entityId: docId,
      purpose: 'claim_doc',
      plaintext: verified.buffer,
    });

    await this.deps.storage.put(storageKey, encrypted.ciphertext);

    try {
      return await this.deps.repo.runInTransaction(async (tx) => {
        const created = await this.deps.repo.createClaimDocument(tx, {
          id: docId,
          claimId,
          docType: bodyParsed.data,
          originalName: verified.originalName,
          mimeType: verified.mimeType,
          sizeBytes: BigInt(verified.buffer.length),
          storageKey,
          contentSha256,
          wrappedDek: encrypted.wrappedDek,
          cryptoVersion: encrypted.cryptoVersion,
        });

        await this.deps.audit.record(tx, {
          actorUserId: auth.userId,
          action: 'claim.document_uploaded',
          entityType: 'claim_document',
          entityId: docId,
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { claimId, docType: bodyParsed.data },
        });

        return created;
      });
    } catch (err: unknown) {
      await this.deps.storage.delete(storageKey);
      throw err;
    }
  }

  public async deleteDocument(
    auth: AuthContext,
    claimId: string,
    docId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const claim = await this.requireClaimantContext(auth, claimId);
    if (claim.status !== 'DRAFT' && claim.status !== 'NEEDS_INFO') {
      throw new AppError({
        status: 409,
        title: 'Conflict',
        code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
        detail: 'Documents can only be removed in DRAFT or NEEDS_INFO status',
      });
    }

    const doc = await this.deps.repo.findClaimDocument(claimId, docId);
    if (!doc) {
      throw new NotFoundError('Document not found');
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.deleteClaimDocument(tx, docId);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.document_deleted',
        entityType: 'claim_document',
        entityId: docId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { claimId },
      });
    });

    await this.deps.storage.delete(doc.storageKey);
  }

  public async submitClaim(
    auth: AuthContext,
    claimId: string,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireClaimantContext(auth, claimId);
    const nextStatus = assertTransition(claim.status, 'SUBMIT', 'CLAIMANT');

    const docCount = await this.deps.repo.countClaimDocuments(claimId);
    if (docCount < 1) {
      throw new ValidationError([
        {
          field: 'documents',
          message: 'At least 1 supporting document is required before submitting',
        },
      ]);
    }

    const now = this.deps.clock.now();
    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateClaimStatus(tx, claimId, {
        status: nextStatus,
        submittedAt: now,
      });

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.ownerEmail,
        template: 'CLAIM_SUBMITTED_OWNER',
        payload: { claimId, trigger: claim.trigger },
      });

      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.submitted',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { trigger: claim.trigger, documentCount: docCount },
      });
    });

    await this.deps.jobEnqueuer.enqueueVerifyDocument(claimId);
    return this.getClaim(auth, claimId);
  }

  public async withdrawClaim(
    auth: AuthContext,
    claimId: string,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireClaimantContext(auth, claimId);
    const nextStatus = assertTransition(claim.status, 'WITHDRAW', 'CLAIMANT');

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateClaimStatus(tx, claimId, { status: nextStatus });
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.withdrawn',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    return this.getClaim(auth, claimId);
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
    await this.requireVerifierContext(auth, claimId);
    return this.getClaim(auth, claimId);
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

    return {
      originalName: doc.originalName,
      mimeType: doc.mimeType,
      data,
    };
  }

  public async approveClaim(
    auth: AuthContext,
    claimId: string,
    decisionNote: string | undefined,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    const nextStatus = assertTransition(claim.status, 'APPROVE', 'VERIFIER');
    const now = this.deps.clock.now();
    const waitingPeriodEndsAt = new Date(
      now.getTime() + claim.ownerWaitingPeriodDays * 24 * 60 * 60 * 1000,
    );
    const docIds = await this.deps.repo.listDocumentIds(claimId);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.recordManualVerifications(tx, docIds, auth.userId, 'PASS', {
        decision: 'APPROVED',
        ...(decisionNote ? { note: decisionNote } : {}),
      });

      await this.deps.repo.updateClaimStatus(tx, claimId, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote: decisionNote ?? 'Approved by verifier',
        waitingPeriodEndsAt,
      });

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.ownerEmail,
        template: 'WAITING_PERIOD_STARTED_OWNER',
        payload: {
          claimId,
          waitingPeriodEndsAt: waitingPeriodEndsAt.toISOString(),
        },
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

    return this.getClaim(auth, claimId);
  }

  public async rejectClaim(
    auth: AuthContext,
    claimId: string,
    decisionNote: string,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    const nextStatus = assertTransition(claim.status, 'REJECT', 'VERIFIER');
    const now = this.deps.clock.now();
    const docIds = await this.deps.repo.listDocumentIds(claimId);
    const priorRejections = await this.deps.repo.countRejectedClaimsAgainstOwner(claim.ownerId);

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.recordManualVerifications(tx, docIds, auth.userId, 'FAIL', {
        decision: 'REJECTED',
        reason: decisionNote,
      });

      await this.deps.repo.updateClaimStatus(tx, claimId, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote,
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

    return this.getClaim(auth, claimId);
  }

  public async requestInfo(
    auth: AuthContext,
    claimId: string,
    decisionNote: string,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.requireVerifierContext(auth, claimId);
    const nextStatus = assertTransition(claim.status, 'REQUEST_INFO', 'VERIFIER');
    const now = this.deps.clock.now();

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateClaimStatus(tx, claimId, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote,
      });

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

    return this.getClaim(auth, claimId);
  }

  public async listClaimsAgainstMe(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{
    readonly items: readonly ClaimListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    return this.deps.repo.listClaimsAgainstOwner(auth.userId, query.limit, query.cursor);
  }

  public async contestClaim(
    auth: AuthContext,
    claimId: string,
    reason: string | undefined,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.deps.repo.findClaimContext(claimId);
    if (!claim || claim.ownerId !== auth.userId) {
      throw new NotFoundError('Claim not found');
    }

    const nextStatus = assertTransition(claim.status, 'CONTEST', 'OWNER');
    const now = this.deps.clock.now();
    const note = reason ?? 'Contested by owner during waiting period';
    const adminEmails = await this.deps.repo.listActiveAdminEmails();

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateClaimStatus(tx, claimId, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote: note,
      });

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.contactEmail,
        template: 'CLAIM_CONTESTED',
        payload: { claimId, reason: note },
      });
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.ownerEmail,
        template: 'CLAIM_CONTESTED',
        payload: { claimId, reason: note },
      });
      for (const adminEmail of adminEmails) {
        await this.deps.repo.enqueueNotification(tx, {
          recipientEmail: adminEmail,
          template: 'SECURITY_ALERT',
          payload: { reason: `Owner contested claim ${claimId}: ${note}` },
        });
      }

      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.contested',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { reason: note },
      });
    });

    await this.deps.repo.createEvidencePackageForClaim(claimId, this.deps.storage, now);
    return this.getClaim(auth, claimId);
  }

  public async revokeClaim(
    auth: AuthContext,
    claimId: string,
    reason: string | undefined,
    meta: RequestMeta,
  ): Promise<ClaimDetailDto> {
    const claim = await this.deps.repo.findClaimContext(claimId);
    const isOwner = Boolean(claim && claim.ownerId === auth.userId);
    const isAdmin = auth.roles.includes('ADMIN');
    if (!claim || (!isOwner && !isAdmin)) {
      throw new NotFoundError('Claim not found');
    }

    const actor = isOwner ? 'OWNER' : 'ADMIN';
    if (actor === 'OWNER' && claim.trigger !== 'INCAPACITY') {
      throw new ForbiddenError('Owners may only revoke active incapacity releases');
    }

    const nextStatus = assertTransition(claim.status, 'REVOKE', actor);
    const now = this.deps.clock.now();
    const note = reason ?? (isOwner ? 'Owner confirmed recovery' : 'Revoked by administrator');

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.revokeClaimReleases(tx, claimId, now, note);
      await this.deps.repo.updateClaimStatus(tx, claimId, {
        status: nextStatus,
        decidedBy: auth.userId,
        decidedAt: now,
        decisionNote: note,
      });

      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.contactEmail,
        template: 'RELEASE_REVOKED',
        payload: { claimId, reason: note },
      });
      await this.deps.repo.enqueueNotification(tx, {
        recipientEmail: claim.ownerEmail,
        template: 'RELEASE_REVOKED',
        payload: { claimId, reason: note },
      });

      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'claim.revoked',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { actor, reason: note },
      });
    });

    await this.deps.repo.createEvidencePackageForClaim(claimId, this.deps.storage, now);
    return this.getClaim(auth, claimId);
  }

  public async downloadEvidencePackage(
    auth: AuthContext,
    claimId: string,
    meta: RequestMeta,
  ): Promise<{ readonly filename: string; readonly pdfBuffer: Buffer }> {
    const claim = await this.deps.repo.findClaimContext(claimId);
    if (!claim) {
      throw new NotFoundError('Claim not found');
    }

    const user = await this.deps.repo.findUserVerificationState(auth.userId);
    const isClaimant = Boolean(
      user && isVerifiedEmailMatch(user.email, user.emailVerifiedAt, claim.contactEmail),
    );
    const isOwner = claim.ownerId === auth.userId;
    const isAdmin = auth.roles.includes('ADMIN');
    const isVerifier = canActAsClaimVerifier({
      verifierUserId: auth.userId,
      verifierEmail: auth.email,
      verifierRoles: auth.roles,
      claimOwnerId: claim.ownerId,
      contactEmail: claim.contactEmail,
    });

    if (!isClaimant && !isOwner && !isAdmin && !isVerifier) {
      throw new NotFoundError('Claim not found');
    }

    let pkg = await this.deps.repo.findLatestEvidencePackage(claimId);
    if (!pkg) {
      const eligible =
        claim.status === 'RELEASED' ||
        claim.status === 'CONTESTED' ||
        claim.status === 'EXPIRED' ||
        claim.status === 'REVOKED' ||
        claim.status === 'REJECTED';
      if (!eligible) {
        throw new NotFoundError('Evidence package not yet generated');
      }
      pkg = await this.deps.repo.createEvidencePackageForClaim(
        claimId,
        this.deps.storage,
        this.deps.clock.now(),
      );
    }

    const pdfBuffer = await this.deps.storage.get(pkg.storageKey);
    const actualHash = createHash('sha256').update(pdfBuffer).digest();
    if (!constantTimeEqual(actualHash, pkg.sha256)) {
      throw new ConflictError('Evidence package integrity check failed');
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'evidence.downloaded',
        entityType: 'claim',
        entityId: claimId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { evidencePackageId: pkg.id },
      });
    });

    return { filename: `evidence-${claimId}.pdf`, pdfBuffer };
  }
}
