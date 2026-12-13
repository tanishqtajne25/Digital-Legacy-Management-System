import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluatePolicyEngine, isReleaseAccessible } from './policy-engine.js';

describe('Policy engine (§6.3)', () => {
  const waitingEnd = new Date('2026-12-20T00:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  it('filters matching grants, applies staged delayDays, and sets time-boxed expiresAt', () => {
    const drafts = evaluatePolicyEngine({
      claim: { id: 'claim-1', contactId: 'contact-1', trigger: 'INCAPACITY' },
      waitingPeriodEndsAt: waitingEnd,
      grants: [
        {
          id: 'grant-immediate',
          contactId: 'contact-1',
          assetId: 'asset-1',
          trigger: 'INCAPACITY',
          delayDays: 0,
          accessDays: 30,
        },
        {
          id: 'grant-staged',
          contactId: 'contact-1',
          assetId: 'asset-2',
          trigger: 'INCAPACITY',
          delayDays: 7,
          accessDays: 14,
        },
        {
          id: 'grant-wrong-trigger',
          contactId: 'contact-1',
          assetId: 'asset-3',
          trigger: 'DEATH',
          delayDays: 0,
          accessDays: null,
        },
        {
          id: 'grant-wrong-contact',
          contactId: 'contact-2',
          assetId: 'asset-4',
          trigger: 'INCAPACITY',
          delayDays: 0,
          accessDays: 10,
        },
      ],
    });

    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toEqual({
      claimId: 'claim-1',
      assetGrantId: 'grant-immediate',
      assetId: 'asset-1',
      availableFrom: waitingEnd,
      expiresAt: new Date(waitingEnd.getTime() + 30 * dayMs),
    });
    expect(drafts[1]).toEqual({
      claimId: 'claim-1',
      assetGrantId: 'grant-staged',
      assetId: 'asset-2',
      availableFrom: new Date(waitingEnd.getTime() + 7 * dayMs),
      expiresAt: new Date(waitingEnd.getTime() + 21 * dayMs),
    });
  });

  it('enforces exact release window boundaries and revocation', () => {
    const start = new Date('2026-12-20T00:00:00.000Z');
    const end = new Date('2026-12-30T00:00:00.000Z');

    expect(
      isReleaseAccessible(
        { availableFrom: start, expiresAt: end, revokedAt: null },
        new Date(start.getTime() - 1),
      ),
    ).toBe(false);
    expect(
      isReleaseAccessible({ availableFrom: start, expiresAt: end, revokedAt: null }, start),
    ).toBe(true);
    expect(
      isReleaseAccessible(
        { availableFrom: start, expiresAt: end, revokedAt: null },
        new Date(end.getTime() - 1),
      ),
    ).toBe(true);
    expect(
      isReleaseAccessible({ availableFrom: start, expiresAt: end, revokedAt: null }, end),
    ).toBe(false);
    expect(
      isReleaseAccessible({ availableFrom: start, expiresAt: end, revokedAt: start }, start),
    ).toBe(false);
  });

  it('satisfies invariants across arbitrary grants (property test)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.uuid(),
            contactId: fc.constantFrom('contact-a', 'contact-b'),
            assetId: fc.uuid(),
            trigger: fc.constantFrom('DEATH' as const, 'INCAPACITY' as const),
            delayDays: fc.integer({ min: 0, max: 365 }),
            accessDays: fc.option(fc.integer({ min: 1, max: 3650 }), { nil: null }),
          }),
          { maxLength: 15 },
        ),
        (grants) => {
          const drafts = evaluatePolicyEngine({
            claim: { id: 'c-1', contactId: 'contact-a', trigger: 'DEATH' },
            waitingPeriodEndsAt: waitingEnd,
            grants,
          });
          for (const draft of drafts) {
            expect(draft.availableFrom.getTime()).toBeGreaterThanOrEqual(waitingEnd.getTime());
            if (draft.expiresAt !== null) {
              expect(draft.expiresAt.getTime()).toBeGreaterThan(draft.availableFrom.getTime());
            }
          }
        },
      ),
    );
  });
});
