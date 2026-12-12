import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Clock } from '../clock.js';

export interface AuditEventInput {
  readonly actorUserId?: string | null | undefined;
  readonly action: string;
  readonly entityType?: string | null | undefined;
  readonly entityId?: string | null | undefined;
  readonly ip?: string | null | undefined;
  readonly userAgent?: string | null | undefined;
  readonly metadata?: Record<string, unknown> | undefined;
}

export interface AuditLogger {
  record(tx: Prisma.TransactionClient, event: AuditEventInput): Promise<void>;
}

const AUDIT_CHAIN_LOCK_ID = 74123981;

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, sortJsonValue(v)] as const);
    return Object.fromEntries(entries);
  }
  return value;
}

export function computeAuditHash(
  prevHash: Buffer,
  row: {
    readonly occurredAt: Date;
    readonly actorUserId: string | null;
    readonly action: string;
    readonly entityType: string | null;
    readonly entityId: string | null;
    readonly ip: string | null;
    readonly userAgent: string | null;
    readonly metadata: Record<string, unknown>;
  },
): Buffer {
  const canonical = JSON.stringify({
    occurredAt: row.occurredAt.toISOString(),
    actorUserId: row.actorUserId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ip: row.ip,
    userAgent: row.userAgent,
    metadata: sortJsonValue(row.metadata),
  });
  return createHash('sha256').update(prevHash).update(canonical, 'utf8').digest();
}

/**
 * Hash-chained append-only AuditLogger serialized via PostgreSQL advisory lock (SEC-LOG-02).
 */
export class PostgresAuditLogger implements AuditLogger {
  private readonly clock: Clock;

  public constructor(clock: Clock) {
    this.clock = clock;
  }

  public async record(tx: Prisma.TransactionClient, event: AuditEventInput): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK_ID})`;

    const latest = await tx.auditLog.findFirst({
      orderBy: { id: 'desc' },
      select: { hash: true },
    });

    const prevHash = latest ? Buffer.from(latest.hash) : Buffer.alloc(32, 0);
    const occurredAt = this.clock.now();
    const metadata = event.metadata ?? {};

    const hash = computeAuditHash(prevHash, {
      occurredAt,
      actorUserId: event.actorUserId ?? null,
      action: event.action,
      entityType: event.entityType ?? null,
      entityId: event.entityId ?? null,
      ip: event.ip ?? null,
      userAgent: event.userAgent ?? null,
      metadata,
    });

    await tx.auditLog.create({
      data: {
        occurredAt,
        actorUserId: event.actorUserId ?? null,
        action: event.action,
        entityType: event.entityType ?? null,
        entityId: event.entityId ?? null,
        ip: event.ip ?? null,
        userAgent: event.userAgent ?? null,
        metadata: sortJsonValue(metadata) as Prisma.InputJsonValue,
        prevHash: new Uint8Array(prevHash),
        hash: new Uint8Array(hash),
      },
    });
  }
}

export class FakeAuditLogger implements AuditLogger {
  public readonly events: AuditEventInput[] = [];

  public async record(_tx: Prisma.TransactionClient, event: AuditEventInput): Promise<void> {
    this.events.push(event);
    await Promise.resolve();
  }
}
