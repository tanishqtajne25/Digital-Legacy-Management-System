import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CLAIM_STATUSES,
  CLAIM_TRANSITION_TABLE,
  CLAIM_TRIGGERS,
  type ClaimActorKind,
  evaluateClaimTransition,
  isTerminalClaimStatus,
} from './claim-state-machine.js';
import { summarizeVerifications } from './verification-scoring.js';

const ALL_ACTORS: readonly ClaimActorKind[] = ['CLAIMANT', 'OWNER', 'VERIFIER', 'ADMIN', 'SYSTEM'];

describe('Claim state machine (§6.2)', () => {
  it('permits every legal (from, trigger, actor) edge and rejects every illegal edge', () => {
    const legalKeys = new Set(
      CLAIM_TRANSITION_TABLE.flatMap((r) =>
        r.allowedActors.map((a) => `${r.from}|${r.trigger}|${a}`),
      ),
    );

    for (const from of CLAIM_STATUSES) {
      for (const trigger of CLAIM_TRIGGERS) {
        for (const actor of ALL_ACTORS) {
          const result = evaluateClaimTransition(from, trigger, actor);
          const key = `${from}|${trigger}|${actor}`;
          if (legalKeys.has(key)) {
            expect(result.ok).toBe(true);
          } else {
            expect(result.ok).toBe(false);
          }
        }
      }
    }
  });

  it('property: terminal statuses never allow any transition for any trigger or actor', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CLAIM_STATUSES.filter((s) => isTerminalClaimStatus(s))),
        fc.constantFrom(...CLAIM_TRIGGERS),
        fc.constantFrom(...ALL_ACTORS),
        (status, trigger, actor) => {
          const result = evaluateClaimTransition(status, trigger, actor);
          expect(result.ok).toBe(false);
        },
      ),
    );
  });
});

describe('Verification scoring (§6.4)', () => {
  it('flags failures or duplicate documents and never auto-approves', () => {
    const flaggedDup = summarizeVerifications([
      {
        docId: 'd1',
        hasDuplicateContent: true,
        verifications: [{ method: 'QR', result: 'PASS', confidence: 1 }],
      },
    ]);
    expect(flaggedDup.advisoryOnly).toBe(true);
    expect(flaggedDup.advisoryStatus).toBe('FLAGGED');

    const strongPass = summarizeVerifications([
      {
        docId: 'd1',
        hasDuplicateContent: false,
        verifications: [
          { method: 'QR', result: 'PASS', confidence: 1 },
          { method: 'OCR', result: 'PASS', confidence: 0.85 },
        ],
      },
    ]);
    expect(strongPass.advisoryStatus).toBe('STRONG_PASS');
    expect(strongPass.avgConfidence).toBe(0.925);
  });
});
