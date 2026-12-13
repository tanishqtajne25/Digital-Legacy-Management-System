import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { evaluateClaimTransition } from '../domain/claim-state-machine.js';
import { evaluatePolicyEngine, isReleaseAccessible } from '../domain/policy-engine.js';
import type { AuditLogger } from '../lib/audit/audit-logger.js';
import type { Clock } from '../lib/clock.js';
import { type EvidencePackageData, generateEvidencePdf } from '../lib/evidence/pdf-generator.js';
import type { StorageService } from '../lib/storage/storage-service.js';

export interface ReleaseLifecycleJobDeps {
  readonly prisma: PrismaClient;
  readonly storage: StorageService;
  readonly audit: AuditLogger;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Generates and persists an official PDF EvidencePackage row + storage blob for a claim (§11 Phase 8).
 */
export async function generateAndSaveEvidencePackage(deps: {
  readonly db: PrismaClient | Prisma.TransactionClient;
  readonly claimId: string;
  readonly storage: StorageService;
  readonly now: Date;
}): Promise<{ readonly id: string; readonly storageKey: string; readonly sha256: Buffer }> {
  const claim = await deps.db.claim.findUniqueOrThrow({
    where: { id: deps.claimId },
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

  const auditRows = await deps.db.auditLog.findMany({
    where: { entityType: 'claim', entityId: deps.claimId },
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

  const payload: EvidencePackageData = {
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
    generatedAt: deps.now.toISOString(),
  };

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

/**
 * Repeatable job (`waiting-period`, §10.2): releases WAITING_PERIOD claims once deadline has passed.
 * Idempotent: status guard + skipDuplicates + claim-level locking.
 */
export async function processWaitingPeriodReleases(deps: ReleaseLifecycleJobDeps): Promise<number> {
  const now = deps.clock.now();
  const dueClaims = await deps.prisma.claim.findMany({
    where: {
      status: 'WAITING_PERIOD',
      waitingPeriodEndsAt: { lte: now },
    },
    select: {
      id: true,
      contactId: true,
      trigger: true,
      waitingPeriodEndsAt: true,
      contact: {
        select: {
          email: true,
          owner: { select: { email: true } },
        },
      },
    },
  });

  let processed = 0;

  for (const claim of dueClaims) {
    if (!claim.waitingPeriodEndsAt) {
      continue;
    }

    const transition = evaluateClaimTransition('WAITING_PERIOD', 'RELEASE', 'SYSTEM');
    if (!transition.ok) {
      continue;
    }

    const grants = await deps.prisma.assetGrant.findMany({
      where: {
        contactId: claim.contactId,
        trigger: claim.trigger,
      },
      select: {
        id: true,
        contactId: true,
        assetId: true,
        trigger: true,
        delayDays: true,
        accessDays: true,
      },
    });

    const drafts = evaluatePolicyEngine({
      claim: { id: claim.id, contactId: claim.contactId, trigger: claim.trigger },
      grants,
      waitingPeriodEndsAt: claim.waitingPeriodEndsAt,
    });

    const released = await deps.prisma.$transaction(async (tx) => {
      const updated = await tx.claim.updateMany({
        where: { id: claim.id, status: 'WAITING_PERIOD' },
        data: { status: transition.nextStatus },
      });
      if (updated.count === 0) {
        return false;
      }

      if (drafts.length > 0) {
        await tx.release.createMany({
          data: drafts.map((d) => ({
            claimId: d.claimId,
            assetGrantId: d.assetGrantId,
            availableFrom: d.availableFrom,
            expiresAt: d.expiresAt,
          })),
          skipDuplicates: true,
        });
      }

      await tx.notification.createMany({
        data: [
          {
            recipientEmail: claim.contact.email,
            template: 'RELEASE_AVAILABLE',
            payload: { claimId: claim.id, releaseCount: drafts.length },
          },
          {
            recipientEmail: claim.contact.owner.email,
            template: 'RELEASE_AVAILABLE',
            payload: { claimId: claim.id, releaseCount: drafts.length },
          },
        ],
      });

      await deps.audit.record(tx, {
        actorUserId: null,
        action: 'claim.released',
        entityType: 'claim',
        entityId: claim.id,
        metadata: { releaseCount: drafts.length },
      });

      return true;
    });

    if (released) {
      try {
        await generateAndSaveEvidencePackage({
          db: deps.prisma,
          claimId: claim.id,
          storage: deps.storage,
          now,
        });
      } catch (err: unknown) {
        deps.logger.error({ err, claimId: claim.id }, 'Failed to generate evidence PDF on release');
      }
      processed += 1;
    }
  }

  return processed;
}

/**
 * Repeatable job (`expire-releases`, §10.2): transitions RELEASED INCAPACITY claims to EXPIRED
 * once every associated release window has elapsed.
 */
export async function processExpireReleases(deps: ReleaseLifecycleJobDeps): Promise<number> {
  const now = deps.clock.now();
  const candidates = await deps.prisma.claim.findMany({
    where: {
      status: 'RELEASED',
      trigger: 'INCAPACITY',
    },
    select: {
      id: true,
      contact: {
        select: {
          email: true,
          owner: { select: { email: true } },
        },
      },
      releases: {
        select: { availableFrom: true, expiresAt: true, revokedAt: true },
      },
    },
  });

  let expiredCount = 0;

  for (const claim of candidates) {
    if (claim.releases.length === 0) {
      continue;
    }

    const anyStillActiveOrUpcoming = claim.releases.some(
      (r) =>
        isReleaseAccessible(r, now) ||
        (r.revokedAt === null && r.availableFrom.getTime() > now.getTime()),
    );
    if (anyStillActiveOrUpcoming) {
      continue;
    }

    const transition = evaluateClaimTransition('RELEASED', 'EXPIRE', 'SYSTEM');
    if (!transition.ok) {
      continue;
    }

    const didExpire = await deps.prisma.$transaction(async (tx) => {
      const updated = await tx.claim.updateMany({
        where: { id: claim.id, status: 'RELEASED' },
        data: { status: transition.nextStatus },
      });
      if (updated.count === 0) {
        return false;
      }

      await tx.notification.createMany({
        data: [
          {
            recipientEmail: claim.contact.email,
            template: 'RELEASE_REVOKED',
            payload: { claimId: claim.id, reason: 'Incapacity release window expired' },
          },
          {
            recipientEmail: claim.contact.owner.email,
            template: 'RELEASE_REVOKED',
            payload: { claimId: claim.id, reason: 'Incapacity release window expired' },
          },
        ],
      });

      await deps.audit.record(tx, {
        actorUserId: null,
        action: 'claim.expired',
        entityType: 'claim',
        entityId: claim.id,
        metadata: { releaseCount: claim.releases.length },
      });

      return true;
    });

    if (didExpire) {
      try {
        await generateAndSaveEvidencePackage({
          db: deps.prisma,
          claimId: claim.id,
          storage: deps.storage,
          now,
        });
      } catch (err: unknown) {
        deps.logger.error({ err, claimId: claim.id }, 'Failed to refresh evidence PDF on expiry');
      }
      expiredCount += 1;
    }
  }

  return expiredCount;
}

/**
 * Owner MFA login presence hook (§6.2 & §11 Phase 8):
 * 1) Any WAITING_PERIOD claim against this owner is auto-contested -> CONTESTED.
 * 2) Any RELEASED INCAPACITY claim against this owner is auto-revoked -> REVOKED.
 */
export async function handleOwnerMfaPresence(deps: {
  readonly tx: Prisma.TransactionClient;
  readonly ownerUserId: string;
  readonly ownerEmail: string;
  readonly now: Date;
  readonly audit: AuditLogger;
  readonly ip: string | null;
  readonly userAgent: string | null;
}): Promise<void> {
  const waitingClaims = await deps.tx.claim.findMany({
    where: {
      status: 'WAITING_PERIOD',
      contact: { ownerId: deps.ownerUserId },
    },
    select: {
      id: true,
      contact: { select: { email: true } },
    },
  });

  if (waitingClaims.length > 0) {
    const admins = await deps.tx.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { name: 'ADMIN' } } },
      },
      select: { email: true },
    });

    for (const claim of waitingClaims) {
      await deps.tx.claim.update({
        where: { id: claim.id },
        data: {
          status: 'CONTESTED',
          decidedAt: deps.now,
          decisionNote: 'Auto-contested due to owner full-MFA login during waiting period',
        },
      });

      await deps.tx.notification.createMany({
        data: [
          {
            recipientEmail: claim.contact.email,
            template: 'CLAIM_CONTESTED',
            payload: { claimId: claim.id, reason: 'Owner authenticated with MFA' },
          },
          {
            recipientEmail: deps.ownerEmail,
            template: 'CLAIM_CONTESTED',
            payload: { claimId: claim.id, reason: 'Auto-contested upon your MFA login' },
          },
          ...admins.map((admin) => ({
            recipientEmail: admin.email,
            template: 'SECURITY_ALERT' as const,
            payload: {
              reason: `Claim ${claim.id} auto-contested due to owner full-MFA login during waiting period`,
            },
          })),
        ],
      });

      await deps.audit.record(deps.tx, {
        actorUserId: deps.ownerUserId,
        action: 'claim.auto_contested',
        entityType: 'claim',
        entityId: claim.id,
        ip: deps.ip,
        userAgent: deps.userAgent,
        metadata: { trigger: 'owner_mfa_login' },
      });
    }
  }

  const releasedIncapacity = await deps.tx.claim.findMany({
    where: {
      status: 'RELEASED',
      trigger: 'INCAPACITY',
      contact: { ownerId: deps.ownerUserId },
    },
    select: {
      id: true,
      contact: { select: { email: true } },
    },
  });

  for (const claim of releasedIncapacity) {
    await deps.tx.claim.update({
      where: { id: claim.id },
      data: {
        status: 'REVOKED',
        decidedAt: deps.now,
        decisionNote: 'Auto-revoked due to owner full-MFA login',
      },
    });

    await deps.tx.release.updateMany({
      where: { claimId: claim.id, revokedAt: null },
      data: {
        revokedAt: deps.now,
        revokedReason: 'Owner completed full-MFA login',
      },
    });

    await deps.tx.notification.createMany({
      data: [
        {
          recipientEmail: claim.contact.email,
          template: 'RELEASE_REVOKED',
          payload: { claimId: claim.id, reason: 'Owner authenticated with MFA' },
        },
        {
          recipientEmail: deps.ownerEmail,
          template: 'RELEASE_REVOKED',
          payload: { claimId: claim.id, reason: 'Incapacity releases revoked on MFA login' },
        },
      ],
    });

    await deps.audit.record(deps.tx, {
      actorUserId: deps.ownerUserId,
      action: 'claim.auto_revoked',
      entityType: 'claim',
      entityId: claim.id,
      ip: deps.ip,
      userAgent: deps.userAgent,
      metadata: { trigger: 'owner_mfa_login' },
    });
  }
}
