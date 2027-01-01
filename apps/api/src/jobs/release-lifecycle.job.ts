import type { Prisma, PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { evaluateClaimTransition } from '../domain/claim-state-machine.js';
import { evaluatePolicyEngine, isReleaseAccessible } from '../domain/policy-engine.js';
import type { AuditLogger } from '../lib/audit/audit-logger.js';
import type { Clock } from '../lib/clock.js';
import type { StorageService } from '../lib/storage/storage-service.js';
import {
  applyContestClaimTx,
  applyRevokeClaimTx,
  persistClaimEvidencePackage,
} from '../modules/claims/claim-transitions.js';

export interface ReleaseLifecycleJobDeps {
  readonly prisma: PrismaClient;
  readonly storage: StorageService;
  readonly audit: AuditLogger;
  readonly clock: Clock;
  readonly logger: Logger;
}

async function lockOwnerClaimsTx(tx: Prisma.TransactionClient, ownerId: string): Promise<void> {
  const lockKey = `claim_owner:${ownerId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
}

async function releaseDueClaim(
  deps: ReleaseLifecycleJobDeps,
  claim: {
    readonly id: string;
    readonly contactId: string;
    readonly trigger: 'DEATH' | 'INCAPACITY';
    readonly waitingPeriodEndsAt: Date;
    readonly contact: {
      readonly email: string;
      readonly ownerId: string;
      readonly owner: { readonly email: string };
    };
  },
  nextStatus: 'RELEASED',
  now: Date,
): Promise<boolean> {
  const grants = await deps.prisma.assetGrant.findMany({
    where: { contactId: claim.contactId, trigger: claim.trigger },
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
    await lockOwnerClaimsTx(tx, claim.contact.ownerId);

    const updated = await tx.claim.updateMany({
      where: { id: claim.id, status: 'WAITING_PERIOD' },
      data: { status: nextStatus },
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
      await persistClaimEvidencePackage({
        db: deps.prisma,
        claimId: claim.id,
        storage: deps.storage,
        now,
      });
    } catch (err: unknown) {
      deps.logger.error({ err, claimId: claim.id }, 'Failed to generate evidence PDF on release');
    }
  }

  return released;
}

/**
 * Repeatable job (`waiting-period`, §10.2): releases WAITING_PERIOD claims once deadline has passed.
 */
export async function processWaitingPeriodReleases(deps: ReleaseLifecycleJobDeps): Promise<number> {
  const now = deps.clock.now();
  const transition = evaluateClaimTransition('WAITING_PERIOD', 'RELEASE', 'SYSTEM');
  if (!transition.ok || transition.nextStatus !== 'RELEASED') {
    return 0;
  }

  const dueClaims = await deps.prisma.claim.findMany({
    where: { status: 'WAITING_PERIOD', waitingPeriodEndsAt: { lte: now } },
    select: {
      id: true,
      contactId: true,
      trigger: true,
      waitingPeriodEndsAt: true,
      contact: { select: { email: true, ownerId: true, owner: { select: { email: true } } } },
    },
  });

  let processed = 0;
  for (const claim of dueClaims) {
    if (!claim.waitingPeriodEndsAt) {
      continue;
    }
    if (
      await releaseDueClaim(
        deps,
        { ...claim, waitingPeriodEndsAt: claim.waitingPeriodEndsAt },
        'RELEASED',
        now,
      )
    ) {
      processed += 1;
    }
  }
  return processed;
}

async function expireReleasedIncapacityClaim(
  deps: ReleaseLifecycleJobDeps,
  claim: {
    readonly id: string;
    readonly contact: { readonly email: string; readonly owner: { readonly email: string } };
    readonly releases: readonly {
      readonly availableFrom: Date;
      readonly expiresAt: Date | null;
      readonly revokedAt: Date | null;
    }[];
  },
  now: Date,
): Promise<boolean> {
  if (claim.releases.length === 0) {
    return false;
  }

  const anyStillActiveOrUpcoming = claim.releases.some(
    (r) =>
      isReleaseAccessible(r, now) ||
      (r.revokedAt === null && r.availableFrom.getTime() > now.getTime()),
  );
  if (anyStillActiveOrUpcoming) {
    return false;
  }

  const didExpire = await deps.prisma.$transaction(async (tx) => {
    const updated = await tx.claim.updateMany({
      where: { id: claim.id, status: 'RELEASED' },
      data: { status: 'EXPIRED' },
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
      await persistClaimEvidencePackage({
        db: deps.prisma,
        claimId: claim.id,
        storage: deps.storage,
        now,
      });
    } catch (err: unknown) {
      deps.logger.error({ err, claimId: claim.id }, 'Failed to refresh evidence PDF on expiry');
    }
  }

  return didExpire;
}

/**
 * Repeatable job (`expire-releases`, §10.2): transitions RELEASED INCAPACITY claims to EXPIRED
 * once every associated release window has elapsed.
 */
export async function processExpireReleases(deps: ReleaseLifecycleJobDeps): Promise<number> {
  const now = deps.clock.now();
  const transition = evaluateClaimTransition('RELEASED', 'EXPIRE', 'SYSTEM');
  if (!transition.ok) {
    return 0;
  }

  const candidates = await deps.prisma.claim.findMany({
    where: { status: 'RELEASED', trigger: 'INCAPACITY' },
    select: {
      id: true,
      contact: { select: { email: true, ownerId: true, owner: { select: { email: true } } } },
      releases: { select: { availableFrom: true, expiresAt: true, revokedAt: true } },
    },
  });

  let expiredCount = 0;
  for (const claim of candidates) {
    if (await expireReleasedIncapacityClaim(deps, claim, now)) {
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
  // Serialize with releaseDueClaim for this owner so a WAITING_PERIOD claim (including DEATH)
  // cannot transition to RELEASED between the query below and applyContestClaimTx.
  await lockOwnerClaimsTx(deps.tx, deps.ownerUserId);

  const waitingClaims = await deps.tx.claim.findMany({
    where: { status: 'WAITING_PERIOD', contact: { ownerId: deps.ownerUserId } },
    select: { id: true, contact: { select: { email: true } } },
  });

  if (waitingClaims.length > 0) {
    const admins = await deps.tx.user.findMany({
      where: { status: 'ACTIVE', userRoles: { some: { role: { name: 'ADMIN' } } } },
      select: { email: true },
    });
    const adminEmails = admins.map((a) => a.email);

    for (const claim of waitingClaims) {
      await applyContestClaimTx(deps.tx, deps.audit, {
        claimId: claim.id,
        claimantEmail: claim.contact.email,
        ownerEmail: deps.ownerEmail,
        adminEmails,
        actorUserId: deps.ownerUserId,
        now: deps.now,
        decisionNote: 'Auto-contested due to owner full-MFA login during waiting period',
        claimantReason: 'Owner authenticated with MFA',
        ownerReason: 'Auto-contested upon your MFA login',
        adminAlertReason: `Claim ${claim.id} auto-contested due to owner full-MFA login during waiting period`,
        auditAction: 'claim.auto_contested',
        ip: deps.ip,
        userAgent: deps.userAgent,
        auditMetadata: { trigger: 'owner_mfa_login' },
        skipIfStatusChanged: true,
      });
    }
  }

  const releasedIncapacity = await deps.tx.claim.findMany({
    where: { status: 'RELEASED', trigger: 'INCAPACITY', contact: { ownerId: deps.ownerUserId } },
    select: { id: true, contact: { select: { email: true } } },
  });

  for (const claim of releasedIncapacity) {
    await applyRevokeClaimTx(deps.tx, deps.audit, {
      claimId: claim.id,
      claimantEmail: claim.contact.email,
      ownerEmail: deps.ownerEmail,
      actorUserId: deps.ownerUserId,
      now: deps.now,
      decisionNote: 'Auto-revoked due to owner full-MFA login',
      revokedReleaseReason: 'Owner completed full-MFA login',
      claimantReason: 'Owner authenticated with MFA',
      ownerReason: 'Incapacity releases revoked on MFA login',
      auditAction: 'claim.auto_revoked',
      ip: deps.ip,
      userAgent: deps.userAgent,
      auditMetadata: { trigger: 'owner_mfa_login' },
      skipIfStatusChanged: true,
    });
  }
}
