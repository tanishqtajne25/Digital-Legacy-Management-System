import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from '@legacy/shared';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  type ClaimStatusValue,
  type ClaimTransitionTrigger,
  evaluateClaimTransition,
} from '../../domain/claim-state-machine.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import { AppError, ForbiddenError } from '../../lib/errors.js';
import { type EvidencePackageData, generateEvidencePdf } from '../../lib/evidence/pdf-generator.js';
import type { StorageService } from '../../lib/storage/storage-service.js';

export function assertClaimTransition(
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

/**
 * Applies CONTESTED status, claimant/owner/admin notifications, and audit entry within one tx.
 * Shared by manual owner contest and automatic owner full-MFA login handling.
 */
export async function applyContestClaimTx(
  tx: Prisma.TransactionClient,
  audit: AuditLogger,
  input: {
    readonly claimId: string;
    readonly claimantEmail: string;
    readonly ownerEmail: string;
    readonly adminEmails: readonly string[];
    readonly actorUserId: string;
    readonly decidedBy?: string | undefined;
    readonly now: Date;
    readonly decisionNote: string;
    readonly claimantReason: string;
    readonly ownerReason: string;
    readonly adminAlertReason: string;
    readonly auditAction: 'claim.contested' | 'claim.auto_contested';
    readonly ip: string | null;
    readonly userAgent: string | null;
    readonly auditMetadata: Record<string, unknown>;
    readonly skipIfStatusChanged?: boolean | undefined;
  },
): Promise<boolean> {
  const updated = await tx.claim.updateMany({
    where: { id: input.claimId, status: 'WAITING_PERIOD' },
    data: {
      status: 'CONTESTED',
      ...(input.decidedBy !== undefined ? { decidedBy: input.decidedBy } : {}),
      decidedAt: input.now,
      decisionNote: input.decisionNote,
    },
  });
  if (updated.count !== 1) {
    if (input.skipIfStatusChanged) {
      return false;
    }
    throw new AppError({
      status: 409,
      title: 'Conflict',
      code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
      detail: 'Claim is no longer in WAITING_PERIOD status',
    });
  }

  await tx.notification.createMany({
    data: [
      {
        recipientEmail: input.claimantEmail,
        template: 'CLAIM_CONTESTED',
        payload: { claimId: input.claimId, reason: input.claimantReason },
      },
      {
        recipientEmail: input.ownerEmail,
        template: 'CLAIM_CONTESTED',
        payload: { claimId: input.claimId, reason: input.ownerReason },
      },
      ...input.adminEmails.map((adminEmail) => ({
        recipientEmail: adminEmail,
        template: 'SECURITY_ALERT' as const,
        payload: { reason: input.adminAlertReason },
      })),
    ],
  });

  await audit.record(tx, {
    actorUserId: input.actorUserId,
    action: input.auditAction,
    entityType: 'claim',
    entityId: input.claimId,
    ip: input.ip,
    userAgent: input.userAgent,
    metadata: input.auditMetadata,
  });
  return true;
}

/**
 * Revokes all active releases, sets claim status REVOKED, notifies parties, and audits in one tx.
 * Shared by manual revoke ("I'm back" / admin) and automatic owner full-MFA login handling.
 */
export async function applyRevokeClaimTx(
  tx: Prisma.TransactionClient,
  audit: AuditLogger,
  input: {
    readonly claimId: string;
    readonly claimantEmail: string;
    readonly ownerEmail: string;
    readonly actorUserId: string;
    readonly decidedBy?: string | undefined;
    readonly now: Date;
    readonly decisionNote: string;
    readonly revokedReleaseReason: string;
    readonly claimantReason: string;
    readonly ownerReason: string;
    readonly auditAction: 'claim.revoked' | 'claim.auto_revoked';
    readonly ip: string | null;
    readonly userAgent: string | null;
    readonly auditMetadata: Record<string, unknown>;
    readonly skipIfStatusChanged?: boolean | undefined;
  },
): Promise<boolean> {
  const updated = await tx.claim.updateMany({
    where: { id: input.claimId, status: 'RELEASED' },
    data: {
      status: 'REVOKED',
      ...(input.decidedBy !== undefined ? { decidedBy: input.decidedBy } : {}),
      decidedAt: input.now,
      decisionNote: input.decisionNote,
    },
  });
  if (updated.count !== 1) {
    if (input.skipIfStatusChanged) {
      return false;
    }
    throw new AppError({
      status: 409,
      title: 'Conflict',
      code: ERROR_CODES.CLAIM_INVALID_TRANSITION,
      detail: 'Claim is no longer in RELEASED status',
    });
  }

  await tx.release.updateMany({
    where: { claimId: input.claimId, revokedAt: null },
    data: {
      revokedAt: input.now,
      revokedReason: input.revokedReleaseReason,
    },
  });

  await tx.notification.createMany({
    data: [
      {
        recipientEmail: input.claimantEmail,
        template: 'RELEASE_REVOKED',
        payload: { claimId: input.claimId, reason: input.claimantReason },
      },
      {
        recipientEmail: input.ownerEmail,
        template: 'RELEASE_REVOKED',
        payload: { claimId: input.claimId, reason: input.ownerReason },
      },
    ],
  });

  await audit.record(tx, {
    actorUserId: input.actorUserId,
    action: input.auditAction,
    entityType: 'claim',
    entityId: input.claimId,
    ip: input.ip,
    userAgent: input.userAgent,
    metadata: input.auditMetadata,
  });
  return true;
}

async function loadEvidenceSnapshot(
  db: PrismaClient | Prisma.TransactionClient,
  claimId: string,
  now: Date,
): Promise<EvidencePackageData> {
  const claim = await db.claim.findUniqueOrThrow({
    where: { id: claimId },
    select: {
      id: true,
      trigger: true,
      status: true,
      createdAt: true,
      submittedAt: true,
      waitingPeriodEndsAt: true,
      decidedAt: true,
      decisionNote: true,
      contact: {
        select: {
          fullName: true,
          email: true,
          owner: { select: { fullName: true, email: true } },
        },
      },
      documents: {
        orderBy: { uploadedAt: 'asc' },
        select: {
          id: true,
          docType: true,
          originalName: true,
          contentSha256: true,
          uploadedAt: true,
          verifications: {
            orderBy: { createdAt: 'asc' },
            select: { method: true, result: true, confidence: true, createdAt: true },
          },
        },
      },
      releases: {
        orderBy: { availableFrom: 'asc' },
        select: {
          id: true,
          availableFrom: true,
          expiresAt: true,
          revokedAt: true,
          revokedReason: true,
          assetGrant: { select: { asset: { select: { name: true } } } },
        },
      },
    },
  });

  const auditRows = await db.auditLog.findMany({
    where: { entityType: 'claim', entityId: claimId },
    orderBy: { id: 'asc' },
    take: 100,
    select: {
      id: true,
      occurredAt: true,
      action: true,
      actorUserId: true,
      prevHash: true,
      hash: true,
    },
  });

  return {
    claim: {
      id: claim.id,
      trigger: claim.trigger,
      status: claim.status,
      ownerName: claim.contact.owner.fullName,
      ownerEmail: claim.contact.owner.email,
      claimantName: claim.contact.fullName,
      claimantEmail: claim.contact.email,
      createdAt: claim.createdAt.toISOString(),
      submittedAt: claim.submittedAt ? claim.submittedAt.toISOString() : null,
      waitingPeriodEndsAt: claim.waitingPeriodEndsAt
        ? claim.waitingPeriodEndsAt.toISOString()
        : null,
      decidedAt: claim.decidedAt ? claim.decidedAt.toISOString() : null,
      decisionNote: claim.decisionNote,
    },
    documents: claim.documents.map((doc) => ({
      id: doc.id,
      docType: doc.docType,
      originalName: doc.originalName,
      sha256Hex: Buffer.from(doc.contentSha256).toString('hex'),
      uploadedAt: doc.uploadedAt.toISOString(),
      verifications: doc.verifications.map((v) => ({
        method: v.method,
        result: v.result,
        confidence: v.confidence !== null ? Number(v.confidence) : null,
        createdAt: v.createdAt.toISOString(),
      })),
    })),
    releases: claim.releases.map((rel) => ({
      id: rel.id,
      assetName: rel.assetGrant.asset.name,
      availableFrom: rel.availableFrom.toISOString(),
      expiresAt: rel.expiresAt ? rel.expiresAt.toISOString() : null,
      revokedAt: rel.revokedAt ? rel.revokedAt.toISOString() : null,
      revokedReason: rel.revokedReason,
    })),
    auditExcerpt: auditRows.map((a) => ({
      id: a.id.toString(),
      occurredAt: a.occurredAt.toISOString(),
      action: a.action,
      actorUserId: a.actorUserId,
      prevHashHex: Buffer.from(a.prevHash).toString('hex'),
      hashHex: Buffer.from(a.hash).toString('hex'),
    })),
    generatedAt: now.toISOString(),
  };
}

/**
 * Generates and persists an official PDF EvidencePackage row + storage blob for a claim (§11 Phase 8).
 */
export async function persistClaimEvidencePackage(deps: {
  readonly db: PrismaClient | Prisma.TransactionClient;
  readonly claimId: string;
  readonly storage: StorageService;
  readonly now: Date;
}): Promise<{ readonly id: string; readonly storageKey: string; readonly sha256: Buffer }> {
  const payload = await loadEvidenceSnapshot(deps.db, deps.claimId, deps.now);
  const { pdfBuffer, sha256 } = await generateEvidencePdf(payload);
  const storageKey = `ev-${randomUUID()}.bin`;
  await deps.storage.put(storageKey, pdfBuffer);

  const created = await deps.db.evidencePackage.create({
    data: {
      claimId: deps.claimId,
      storageKey,
      sha256: new Uint8Array(sha256),
      generatedAt: deps.now,
    },
    select: { id: true, storageKey: true },
  });

  return { id: created.id, storageKey: created.storageKey, sha256 };
}
