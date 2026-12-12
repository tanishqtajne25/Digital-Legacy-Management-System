import type { Prisma, PrismaClient } from '@prisma/client';

export interface AuditFilter {
  readonly actorUserId?: string | undefined;
  readonly action?: string | undefined;
  readonly entityType?: string | undefined;
  readonly entityId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

export interface AuditRowDto {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorUserId: string | null;
  readonly action: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly metadata: unknown;
}

export interface AuditChainRow {
  readonly id: bigint;
  readonly occurredAt: Date;
  readonly actorUserId: string | null;
  readonly action: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly metadata: Prisma.JsonValue;
  readonly prevHash: Uint8Array;
  readonly hash: Uint8Array;
}

export class AuditRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public async queryLogs(filter: AuditFilter): Promise<{
    readonly items: readonly AuditRowDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const occurredAtFilter: Prisma.DateTimeFilter = {};
    if (filter.from) {
      occurredAtFilter.gte = new Date(filter.from);
    }
    if (filter.to) {
      occurredAtFilter.lte = new Date(filter.to);
    }

    const where: Prisma.AuditLogWhereInput = {
      ...(filter.actorUserId ? { actorUserId: filter.actorUserId } : {}),
      ...(filter.action ? { action: filter.action } : {}),
      ...(filter.entityType ? { entityType: filter.entityType } : {}),
      ...(filter.entityId ? { entityId: filter.entityId } : {}),
      ...(filter.from || filter.to ? { occurredAt: occurredAtFilter } : {}),
      ...(filter.cursor ? { id: { lt: BigInt(filter.cursor) } } : {}),
    };

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { id: 'desc' },
      take: filter.limit + 1,
    });

    const hasMore = rows.length > filter.limit;
    const slice = hasMore ? rows.slice(0, filter.limit) : rows;
    const last = slice.at(-1);

    return {
      items: slice.map((r) => ({
        id: r.id.toString(),
        occurredAt: r.occurredAt.toISOString(),
        actorUserId: r.actorUserId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        ip: r.ip,
        userAgent: r.userAgent,
        metadata: r.metadata,
      })),
      nextCursor: hasMore && last ? last.id.toString() : undefined,
    };
  }

  public async fetchChainBatch(afterId: bigint, take: number): Promise<readonly AuditChainRow[]> {
    return this.prisma.auditLog.findMany({
      where: { id: { gt: afterId } },
      orderBy: { id: 'asc' },
      take,
    });
  }
}
