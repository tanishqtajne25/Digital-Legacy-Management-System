import type { AdminAuditQuery, AuditQuery } from '@legacy/shared';
import { computeAuditHash } from '../../lib/audit/audit-logger.js';
import type { AuditRepository, AuditRowDto } from './audit.repository.js';

export interface AuditChainVerificationResult {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly brokenAtId: string | null;
  readonly reason: string | null;
}

export class AuditService {
  private readonly repo: AuditRepository;

  public constructor(repo: AuditRepository) {
    this.repo = repo;
  }

  public async listMyAudit(
    userId: string,
    query: AuditQuery,
  ): Promise<{ readonly items: readonly AuditRowDto[]; readonly nextCursor?: string | undefined }> {
    return this.repo.queryLogs({
      actorUserId: userId,
      limit: query.limit,
      cursor: query.cursor,
      action: query.action,
      entityType: query.entityType,
      entityId: query.entityId,
      from: query.from,
      to: query.to,
    });
  }

  public async listAdminAudit(query: AdminAuditQuery): Promise<{
    readonly items: readonly AuditRowDto[];
    readonly nextCursor?: string | undefined;
  }> {
    return this.repo.queryLogs({
      actorUserId: query.actorUserId,
      limit: query.limit,
      cursor: query.cursor,
      action: query.action,
      entityType: query.entityType,
      entityId: query.entityId,
      from: query.from,
      to: query.to,
    });
  }

  /**
   * Recomputes the entire hash chain from genesis and reports the first broken link (SEC-LOG-02).
   */
  public async verifyChain(): Promise<AuditChainVerificationResult> {
    const batchSize = 500;
    let lastId = BigInt(0);
    let expectedPrevHash = Buffer.alloc(32, 0);
    let checkedCount = 0;

    while (true) {
      const batch = await this.repo.fetchChainBatch(lastId, batchSize);
      if (batch.length === 0) {
        break;
      }

      for (const row of batch) {
        checkedCount += 1;
        const storedPrev = Buffer.from(row.prevHash);
        const storedHash = Buffer.from(row.hash);

        if (!storedPrev.equals(expectedPrevHash)) {
          return {
            valid: false,
            checkedCount,
            brokenAtId: row.id.toString(),
            reason: 'prev_hash mismatch against previous audit row',
          };
        }

        const metadata =
          row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
            ? Object.fromEntries(Object.entries(row.metadata))
            : {};

        const expectedHash = computeAuditHash(expectedPrevHash, {
          occurredAt: row.occurredAt,
          actorUserId: row.actorUserId,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          ip: row.ip,
          userAgent: row.userAgent,
          metadata,
        });

        if (!storedHash.equals(expectedHash)) {
          return {
            valid: false,
            checkedCount,
            brokenAtId: row.id.toString(),
            reason: 'row hash mismatch (row contents tampered)',
          };
        }

        expectedPrevHash = storedHash;
        lastId = row.id;
      }
    }

    return {
      valid: true,
      checkedCount,
      brokenAtId: null,
      reason: null,
    };
  }
}
