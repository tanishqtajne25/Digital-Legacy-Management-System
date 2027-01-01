import { ERROR_CODES } from '@legacy/shared';
import type { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import { AppError, ForbiddenError } from '../../lib/errors.js';
import {
  applyContestClaimTx,
  applyRevokeClaimTx,
  assertClaimTransition,
} from './claim-transitions.js';

describe('Claim transition & side-effect helpers', () => {
  it('throws 403 ForbiddenError when actor is disallowed and 409 CLAIM_INVALID_TRANSITION on illegal move', () => {
    expect(assertClaimTransition('WAITING_PERIOD', 'CONTEST', 'OWNER')).toBe('CONTESTED');

    expect(() => assertClaimTransition('WAITING_PERIOD', 'CONTEST', 'CLAIMANT')).toThrow(
      ForbiddenError,
    );

    try {
      assertClaimTransition('EXPIRED', 'REVOKE', 'OWNER');
      expect.unreachable('Expected AppError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).status).toBe(409);
      expect((err as AppError).code).toBe(ERROR_CODES.CLAIM_INVALID_TRANSITION);
    }
  });

  it('applyContestClaimTx updates status, queues claimant/owner/admin emails, and records audit', async () => {
    const updates: unknown[] = [];
    const notifications: unknown[] = [];
    const audits: unknown[] = [];

    const fakeTx = {
      claim: {
        updateMany: (args: unknown) => {
          updates.push(args);
          return Promise.resolve({ count: 1 });
        },
      },
      notification: {
        createMany: (args: { data: unknown[] }) => {
          notifications.push(...args.data);
          return Promise.resolve();
        },
      },
    } as unknown as Prisma.TransactionClient;

    const fakeAudit: AuditLogger = {
      record: (_tx, entry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    };

    const now = new Date('2026-12-13T10:00:00.000Z');
    const applied = await applyContestClaimTx(fakeTx, fakeAudit, {
      claimId: 'claim-1',
      claimantEmail: 'claimant@test.example',
      ownerEmail: 'owner@test.example',
      adminEmails: ['admin@test.example'],
      actorUserId: 'owner-1',
      now,
      decisionNote: 'Owner contested',
      claimantReason: 'Owner contested',
      ownerReason: 'Owner contested',
      adminAlertReason: 'Alert',
      auditAction: 'claim.contested',
      ip: '127.0.0.1',
      userAgent: 'vitest',
      auditMetadata: { source: 'test' },
    });

    expect(applied).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ where: { id: 'claim-1', status: 'WAITING_PERIOD' } });
    expect(notifications).toHaveLength(3);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'claim.contested', entityId: 'claim-1' });
  });

  it('applyRevokeClaimTx revokes active releases, sets REVOKED, queues emails, and records audit', async () => {
    const releaseUpdates: unknown[] = [];
    const claimUpdates: unknown[] = [];
    const notifications: unknown[] = [];
    const audits: unknown[] = [];

    const fakeTx = {
      release: {
        updateMany: (args: unknown) => {
          releaseUpdates.push(args);
          return Promise.resolve({ count: 1 });
        },
      },
      claim: {
        updateMany: (args: unknown) => {
          claimUpdates.push(args);
          return Promise.resolve({ count: 1 });
        },
      },
      notification: {
        createMany: (args: { data: unknown[] }) => {
          notifications.push(...args.data);
          return Promise.resolve();
        },
      },
    } as unknown as Prisma.TransactionClient;

    const fakeAudit: AuditLogger = {
      record: (_tx, entry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    };

    const now = new Date('2026-12-13T10:00:00.000Z');
    const applied = await applyRevokeClaimTx(fakeTx, fakeAudit, {
      claimId: 'claim-2',
      claimantEmail: 'claimant@test.example',
      ownerEmail: 'owner@test.example',
      actorUserId: 'owner-1',
      now,
      decisionNote: 'Owner MFA login',
      revokedReleaseReason: 'Owner MFA login',
      claimantReason: 'Revoked',
      ownerReason: 'Revoked',
      auditAction: 'claim.auto_revoked',
      ip: null,
      userAgent: null,
      auditMetadata: { trigger: 'owner_mfa_login' },
    });

    expect(applied).toBe(true);
    expect(releaseUpdates).toHaveLength(1);
    expect(claimUpdates).toHaveLength(1);
    expect(claimUpdates[0]).toMatchObject({ where: { id: 'claim-2', status: 'RELEASED' } });
    expect(notifications).toHaveLength(2);
    expect(audits[0]).toMatchObject({ action: 'claim.auto_revoked', entityId: 'claim-2' });
  });

  it('guards contest/revoke against concurrent status changes (TOCTOU)', async () => {
    const notifications: unknown[] = [];
    const releaseUpdates: unknown[] = [];
    const audits: unknown[] = [];

    const fakeTx = {
      claim: {
        updateMany: () => Promise.resolve({ count: 0 }),
      },
      release: {
        updateMany: (args: unknown) => {
          releaseUpdates.push(args);
          return Promise.resolve({ count: 0 });
        },
      },
      notification: {
        createMany: (args: { data: unknown[] }) => {
          notifications.push(...args.data);
          return Promise.resolve();
        },
      },
    } as unknown as Prisma.TransactionClient;

    const fakeAudit: AuditLogger = {
      record: (_tx, entry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    };

    const now = new Date('2026-12-13T10:00:00.000Z');
    await expect(
      applyContestClaimTx(fakeTx, fakeAudit, {
        claimId: 'claim-race',
        claimantEmail: 'c@test.example',
        ownerEmail: 'o@test.example',
        adminEmails: [],
        actorUserId: 'owner-1',
        now,
        decisionNote: 'Late contest',
        claimantReason: 'Late contest',
        ownerReason: 'Late contest',
        adminAlertReason: 'Alert',
        auditAction: 'claim.contested',
        ip: null,
        userAgent: null,
        auditMetadata: {},
      }),
    ).rejects.toMatchObject({ status: 409, code: ERROR_CODES.CLAIM_INVALID_TRANSITION });

    const skipped = await applyRevokeClaimTx(fakeTx, fakeAudit, {
      claimId: 'claim-race',
      claimantEmail: 'c@test.example',
      ownerEmail: 'o@test.example',
      actorUserId: 'owner-1',
      now,
      decisionNote: 'Auto revoke',
      revokedReleaseReason: 'Auto revoke',
      claimantReason: 'Auto revoke',
      ownerReason: 'Auto revoke',
      auditAction: 'claim.auto_revoked',
      ip: null,
      userAgent: null,
      auditMetadata: {},
      skipIfStatusChanged: true,
    });

    expect(skipped).toBe(false);
    expect(releaseUpdates).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });
});
