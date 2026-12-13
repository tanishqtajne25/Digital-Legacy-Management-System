export const CLAIM_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_INFO',
  'WAITING_PERIOD',
  'CONTESTED',
  'RELEASED',
  'REJECTED',
  'WITHDRAWN',
  'EXPIRED',
  'REVOKED',
] as const;

export type ClaimStatusValue = (typeof CLAIM_STATUSES)[number];

export const CLAIM_TRIGGERS = [
  'SUBMIT',
  'VERIFY_DONE',
  'REQUEST_INFO',
  'REJECT',
  'APPROVE',
  'CONTEST',
  'RELEASE',
  'EXPIRE',
  'REVOKE',
  'WITHDRAW',
] as const;

export type ClaimTransitionTrigger = (typeof CLAIM_TRIGGERS)[number];

export type ClaimActorKind = 'CLAIMANT' | 'OWNER' | 'VERIFIER' | 'ADMIN' | 'SYSTEM';

export const TERMINAL_CLAIM_STATUSES: ReadonlySet<ClaimStatusValue> = new Set([
  'CONTESTED',
  'REJECTED',
  'WITHDRAWN',
  'EXPIRED',
  'REVOKED',
]);

export interface TransitionRule {
  readonly from: ClaimStatusValue;
  readonly trigger: ClaimTransitionTrigger;
  readonly to: ClaimStatusValue;
  readonly allowedActors: readonly ClaimActorKind[];
}

/**
 * Single source of truth for legal claim transitions (§6.2).
 */
export const CLAIM_TRANSITION_TABLE: readonly TransitionRule[] = [
  { from: 'DRAFT', trigger: 'SUBMIT', to: 'SUBMITTED', allowedActors: ['CLAIMANT'] },
  { from: 'SUBMITTED', trigger: 'VERIFY_DONE', to: 'UNDER_REVIEW', allowedActors: ['SYSTEM'] },
  { from: 'UNDER_REVIEW', trigger: 'REQUEST_INFO', to: 'NEEDS_INFO', allowedActors: ['VERIFIER'] },
  { from: 'NEEDS_INFO', trigger: 'SUBMIT', to: 'SUBMITTED', allowedActors: ['CLAIMANT'] },
  { from: 'UNDER_REVIEW', trigger: 'REJECT', to: 'REJECTED', allowedActors: ['VERIFIER'] },
  { from: 'UNDER_REVIEW', trigger: 'APPROVE', to: 'WAITING_PERIOD', allowedActors: ['VERIFIER'] },
  {
    from: 'WAITING_PERIOD',
    trigger: 'CONTEST',
    to: 'CONTESTED',
    allowedActors: ['OWNER', 'SYSTEM'],
  },
  { from: 'WAITING_PERIOD', trigger: 'RELEASE', to: 'RELEASED', allowedActors: ['SYSTEM'] },
  { from: 'RELEASED', trigger: 'EXPIRE', to: 'EXPIRED', allowedActors: ['SYSTEM'] },
  {
    from: 'RELEASED',
    trigger: 'REVOKE',
    to: 'REVOKED',
    allowedActors: ['OWNER', 'SYSTEM', 'ADMIN'],
  },
  { from: 'DRAFT', trigger: 'WITHDRAW', to: 'WITHDRAWN', allowedActors: ['CLAIMANT'] },
  { from: 'SUBMITTED', trigger: 'WITHDRAW', to: 'WITHDRAWN', allowedActors: ['CLAIMANT'] },
  { from: 'NEEDS_INFO', trigger: 'WITHDRAW', to: 'WITHDRAWN', allowedActors: ['CLAIMANT'] },
];

export type TransitionEvaluation =
  | { readonly ok: true; readonly nextStatus: ClaimStatusValue }
  | {
      readonly ok: false;
      readonly reasonKind: 'INVALID_TRANSITION' | 'ACTOR_NOT_ALLOWED';
      readonly reason: string;
    };

export function isTerminalClaimStatus(status: ClaimStatusValue): boolean {
  return TERMINAL_CLAIM_STATUSES.has(status);
}

export function evaluateClaimTransition(
  from: ClaimStatusValue,
  trigger: ClaimTransitionTrigger,
  actor: ClaimActorKind,
): TransitionEvaluation {
  const rule = CLAIM_TRANSITION_TABLE.find((r) => r.from === from && r.trigger === trigger);
  if (!rule) {
    return {
      ok: false,
      reasonKind: 'INVALID_TRANSITION',
      reason: `Claim transition ${from} -> ${trigger} is not permitted`,
    };
  }

  if (!rule.allowedActors.includes(actor)) {
    return {
      ok: false,
      reasonKind: 'ACTOR_NOT_ALLOWED',
      reason: `Actor ${actor} is not permitted to perform ${trigger} from ${from}`,
    };
  }

  return { ok: true, nextStatus: rule.to };
}
