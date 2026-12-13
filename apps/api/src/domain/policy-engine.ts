export type PolicyTriggerEvent = 'DEATH' | 'INCAPACITY';

export interface PolicyClaimInput {
  readonly id: string;
  readonly contactId: string;
  readonly trigger: PolicyTriggerEvent;
}

export interface PolicyGrantInput {
  readonly id: string;
  readonly contactId: string;
  readonly assetId: string;
  readonly trigger: PolicyTriggerEvent;
  readonly delayDays: number;
  readonly accessDays: number | null;
}

export interface PolicyEvaluationInput {
  readonly claim: PolicyClaimInput;
  readonly grants: readonly PolicyGrantInput[];
  readonly waitingPeriodEndsAt: Date;
}

export interface ReleaseDraft {
  readonly claimId: string;
  readonly assetGrantId: string;
  readonly assetId: string;
  readonly availableFrom: Date;
  readonly expiresAt: Date | null;
}

export interface ReleaseWindowInput {
  readonly availableFrom: Date;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Pure policy engine (§6.3): turns matching owner asset grants into concrete time-bounded releases
 * anchored to the claim's snapshotted waitingPeriodEndsAt timestamp.
 */
export function evaluatePolicyEngine(input: PolicyEvaluationInput): readonly ReleaseDraft[] {
  const baseMs = input.waitingPeriodEndsAt.getTime();
  const drafts: ReleaseDraft[] = [];

  for (const grant of input.grants) {
    if (grant.contactId !== input.claim.contactId || grant.trigger !== input.claim.trigger) {
      continue;
    }

    const delayDays = Math.max(0, grant.delayDays);
    const availableFromMs = baseMs + delayDays * MS_PER_DAY;
    const availableFrom = new Date(availableFromMs);

    const expiresAt =
      grant.accessDays !== null && grant.accessDays > 0
        ? new Date(availableFromMs + grant.accessDays * MS_PER_DAY)
        : null;

    drafts.push({
      claimId: input.claim.id,
      assetGrantId: grant.id,
      assetId: grant.assetId,
      availableFrom,
      expiresAt,
    });
  }

  return drafts;
}

/**
 * Checks whether a materialized release is currently accessible (§6.3):
 * now >= availableFrom AND (expiresAt IS NULL OR now < expiresAt) AND revokedAt IS NULL.
 */
export function isReleaseAccessible(release: ReleaseWindowInput, now: Date): boolean {
  if (release.revokedAt !== null) {
    return false;
  }
  const nowMs = now.getTime();
  if (nowMs < release.availableFrom.getTime()) {
    return false;
  }
  if (release.expiresAt !== null && nowMs >= release.expiresAt.getTime()) {
    return false;
  }
  return true;
}
