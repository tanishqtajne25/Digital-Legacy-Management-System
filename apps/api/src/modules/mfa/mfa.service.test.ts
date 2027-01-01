import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import { FakeClock } from '../../lib/clock.js';
import type { JwtService, KeyWrapper } from '../../lib/crypto/index.js';
import type { AuthContext, SessionStore } from '../../middleware/authenticate.js';
import type { MfaRepository } from './mfa.repository.js';
import { MfaService } from './mfa.service.js';

describe('MfaService.disableMfa recovery', () => {
  it('retains affected session IDs when Redis invalidation fails and finishes cleanly on retry', async () => {
    let mfaEnabled: Date | null = new Date('2027-01-01T10:00:00.000Z');
    const clock = new FakeClock(new Date('2027-01-01T12:00:00.000Z'));
    const invalidateUserSessions = vi
      .fn<(ids: readonly string[]) => Promise<void>>()
      .mockRejectedValueOnce(new Error('Redis temporarily unavailable'))
      .mockResolvedValueOnce(undefined);

    const repo = {
      findMfaByUserId: () =>
        Promise.resolve(
          mfaEnabled ? { userId: 'u-1', secretEnc: Buffer.alloc(16), enabledAt: mfaEnabled } : null,
        ),
      runInTransaction: (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        fn({} as Prisma.TransactionClient),
      lockUserSecurityTx: () => Promise.resolve(),
      findUserRolesTx: () => Promise.resolve(['USER']),
      findMfaEnabledAtTx: () => Promise.resolve(mfaEnabled),
      deleteMfaForUser: () => {
        mfaEnabled = null;
        return Promise.resolve(['s-1', 's-2']);
      },
    } as unknown as MfaRepository;

    const audit: AuditLogger = { record: () => Promise.resolve() };
    const sessionStore = {
      getActiveSession: () => Promise.resolve(null),
      invalidateSession: () => Promise.resolve(),
      invalidateUserSessions,
    } satisfies SessionStore;

    const service = new MfaService({
      repo,
      audit,
      keyWrapper: {} as KeyWrapper,
      jwtService: {} as JwtService,
      sessionStore,
      clock,
      kekCurrentVersion: 1,
    });

    const auth: AuthContext = {
      userId: 'u-1',
      sessionId: 's-1',
      amr: ['pwd', 'mfa'],
      mfaCompleted: true,
      mfaAt: clock.now(),
      roles: ['USER'],
      email: 'user@test.example',
      fullName: 'Test User',
    };

    await expect(service.disableMfa(auth, { ip: null, userAgent: null })).rejects.toMatchObject({
      status: 503,
    });
    expect(invalidateUserSessions).toHaveBeenCalledWith(['s-1', 's-2']);

    // Retry after Redis recovers: MFA row is already deleted, but pending invalidations still drain and return 200.
    const retryRes = await service.disableMfa(auth, { ip: null, userAgent: null });
    expect(retryRes).toEqual({ message: 'MFA disabled' });
    expect(invalidateUserSessions).toHaveBeenCalledTimes(2);
    expect(invalidateUserSessions).toHaveBeenLastCalledWith(['s-1', 's-2']);
  });
});
