import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { Clock } from '../lib/clock.js';
import { AuditRepository } from '../modules/audit/audit.repository.js';
import { type AuditChainVerificationResult, AuditService } from '../modules/audit/audit.service.js';

export interface MaintenanceJobDeps {
  readonly prisma: PrismaClient;
  readonly clock: Clock;
  readonly logger: Logger;
}

const TOKEN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_SESSION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Daily job (`verify-audit-chain`, §10.2 & SEC-LOG-02):
 * Recomputes the full SHA-256 hash chain from genesis and queues SECURITY_ALERT notifications
 * to all active administrators if any link fails verification.
 */
export async function processVerifyAuditChain(
  deps: MaintenanceJobDeps & {
    readonly verifier?: { verifyChain(): Promise<AuditChainVerificationResult> } | undefined;
  },
): Promise<AuditChainVerificationResult> {
  const verifier = deps.verifier ?? new AuditService(new AuditRepository(deps.prisma));
  const result = await verifier.verifyChain();

  if (!result.valid) {
    deps.logger.error(
      { brokenAtId: result.brokenAtId, reason: result.reason, checkedCount: result.checkedCount },
      'Audit chain verification detected tampering',
    );
    const admins = await deps.prisma.user.findMany({
      where: { status: 'ACTIVE', userRoles: { some: { role: { name: 'ADMIN' } } } },
      select: { email: true },
    });
    if (admins.length > 0) {
      await deps.prisma.notification.createMany({
        data: admins.map((a) => ({
          recipientEmail: a.email,
          template: 'SECURITY_ALERT',
          payload: {
            reason: `Audit log hash chain verification failed at row ${result.brokenAtId ?? 'unknown'}: ${result.reason ?? 'hash mismatch'}`,
          },
        })),
      });
    }
  }

  return result;
}

/**
 * Daily job (`cleanup`, §10.2 & SEC-SESS-04):
 * Purges expired/used one-time tokens, expired refresh tokens, and stale/revoked sessions
 * without touching audit_log rows (which have no FK to sessions).
 */
export async function processCleanupExpiredRecords(deps: MaintenanceJobDeps): Promise<{
  readonly deletedOneTimeTokens: number;
  readonly deletedRefreshTokens: number;
  readonly deletedSessions: number;
}> {
  const now = deps.clock.now();
  const graceCutoff = new Date(now.getTime() - TOKEN_GRACE_MS);
  const staleCutoff = new Date(now.getTime() - STALE_SESSION_MS);

  const ott = await deps.prisma.oneTimeToken.deleteMany({
    where: {
      OR: [{ expiresAt: { lte: now } }, { usedAt: { lte: graceCutoff } }],
    },
  });

  const rt = await deps.prisma.refreshToken.deleteMany({
    where: { expiresAt: { lte: now } },
  });

  const sessions = await deps.prisma.session.deleteMany({
    where: {
      refreshTokens: { none: {} },
      OR: [{ revokedAt: { lte: graceCutoff } }, { createdAt: { lte: staleCutoff } }],
    },
  });

  return {
    deletedOneTimeTokens: ott.count,
    deletedRefreshTokens: rt.count,
    deletedSessions: sessions.count,
  };
}
