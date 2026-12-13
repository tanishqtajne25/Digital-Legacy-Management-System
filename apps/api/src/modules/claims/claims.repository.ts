import type {
  ClaimStatus,
  DocumentType,
  NotificationTemplate,
  Prisma,
  PrismaClient,
  TriggerEvent,
  VerificationMethod,
  VerificationResult,
} from '@prisma/client';
import { generateAndSaveEvidencePackage } from '../../jobs/release-lifecycle.job.js';
import type { StorageService } from '../../lib/storage/storage-service.js';

export interface ClaimListItemDto {
  readonly id: string;
  readonly contactId: string;
  readonly trigger: TriggerEvent;
  readonly status: ClaimStatus;
  readonly ownerName: string;
  readonly submittedAt: string | null;
  readonly waitingPeriodEndsAt: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
  readonly createdAt: string;
}

export interface ClaimDocumentDto {
  readonly id: string;
  readonly docType: DocumentType;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly uploadedAt: string;
  readonly hasDuplicateContent: boolean;
  readonly verifications: readonly {
    readonly id: string;
    readonly method: VerificationMethod;
    readonly result: VerificationResult;
    readonly confidence: number | null;
    readonly details: unknown;
    readonly createdAt: string;
  }[];
}

export interface ClaimContextRecord {
  readonly id: string;
  readonly contactId: string;
  readonly contactEmail: string;
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerFullName: string;
  readonly ownerWaitingPeriodDays: number;
  readonly trigger: TriggerEvent;
  readonly status: ClaimStatus;
  readonly submittedAt: Date | null;
  readonly waitingPeriodEndsAt: Date | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
  readonly createdAt: Date;
}

export class ClaimsRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async findUserVerificationState(
    userId: string,
  ): Promise<{ readonly email: string; readonly emailVerifiedAt: Date | null } | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerifiedAt: true },
    });
  }

  public async findContactForClaimant(contactId: string): Promise<{
    readonly id: string;
    readonly email: string;
    readonly ownerId: string;
  } | null> {
    return this.prisma.contact.findUnique({
      where: { id: contactId },
      select: { id: true, email: true, ownerId: true },
    });
  }

  public async hasOpenClaim(contactId: string, trigger: TriggerEvent): Promise<boolean> {
    const existing = await this.prisma.claim.findFirst({
      where: {
        contactId,
        trigger,
        status: {
          in: ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFO', 'WAITING_PERIOD', 'RELEASED'],
        },
      },
      select: { id: true },
    });
    return existing !== null;
  }

  public async createClaim(
    tx: Prisma.TransactionClient,
    contactId: string,
    trigger: TriggerEvent,
  ): Promise<{ readonly id: string; readonly createdAt: Date }> {
    return tx.claim.create({
      data: { contactId, trigger, status: 'DRAFT' },
      select: { id: true, createdAt: true },
    });
  }

  public async findClaimContext(claimId: string): Promise<ClaimContextRecord | null> {
    const row = await this.prisma.claim.findUnique({
      where: { id: claimId },
      select: {
        id: true,
        contactId: true,
        trigger: true,
        status: true,
        submittedAt: true,
        waitingPeriodEndsAt: true,
        decidedAt: true,
        decisionNote: true,
        createdAt: true,
        contact: {
          select: {
            email: true,
            ownerId: true,
            owner: {
              select: {
                email: true,
                fullName: true,
                waitingPeriodDays: true,
              },
            },
          },
        },
      },
    });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      contactId: row.contactId,
      contactEmail: row.contact.email,
      ownerId: row.contact.ownerId,
      ownerEmail: row.contact.owner.email,
      ownerFullName: row.contact.owner.fullName,
      ownerWaitingPeriodDays: row.contact.owner.waitingPeriodDays,
      trigger: row.trigger,
      status: row.status,
      submittedAt: row.submittedAt,
      waitingPeriodEndsAt: row.waitingPeriodEndsAt,
      decidedAt: row.decidedAt,
      decisionNote: row.decisionNote,
      createdAt: row.createdAt,
    };
  }

  public async listClaimsForClaimant(
    claimantEmail: string,
    limit: number,
    cursor?: string,
  ): Promise<{
    readonly items: readonly ClaimListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.claim.findMany({
      where: { contact: { email: claimantEmail } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        contactId: true,
        trigger: true,
        status: true,
        submittedAt: true,
        waitingPeriodEndsAt: true,
        decidedAt: true,
        decisionNote: true,
        createdAt: true,
        contact: { select: { owner: { select: { fullName: true } } } },
      },
    });

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: slice.map((c) => ({
        id: c.id,
        contactId: c.contactId,
        trigger: c.trigger,
        status: c.status,
        ownerName: c.contact.owner.fullName,
        submittedAt: c.submittedAt ? c.submittedAt.toISOString() : null,
        waitingPeriodEndsAt: c.waitingPeriodEndsAt ? c.waitingPeriodEndsAt.toISOString() : null,
        decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
        decisionNote: c.decisionNote,
        createdAt: c.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async listVerifierQueue(filter: {
    readonly verifierUserId: string;
    readonly verifierEmail: string;
    readonly status?: ClaimStatus | undefined;
    readonly limit: number;
    readonly cursor?: string | undefined;
  }): Promise<{
    readonly items: readonly ClaimListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.claim.findMany({
      where: {
        ...(filter.status
          ? { status: filter.status }
          : { status: { in: ['UNDER_REVIEW', 'SUBMITTED', 'NEEDS_INFO'] } }),
        contact: {
          ownerId: { not: filter.verifierUserId },
          email: { not: filter.verifierEmail.toLowerCase() },
        },
      },
      orderBy: [{ status: 'asc' }, { submittedAt: 'asc' }, { id: 'asc' }],
      take: filter.limit + 1,
      ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        contactId: true,
        trigger: true,
        status: true,
        submittedAt: true,
        waitingPeriodEndsAt: true,
        decidedAt: true,
        decisionNote: true,
        createdAt: true,
        contact: { select: { owner: { select: { fullName: true } } } },
      },
    });

    // Ensure UNDER_REVIEW always comes first when no explicit status filter is passed
    const sorted = filter.status
      ? rows
      : [...rows].sort((a, b) => {
          if (a.status === 'UNDER_REVIEW' && b.status !== 'UNDER_REVIEW') return -1;
          if (b.status === 'UNDER_REVIEW' && a.status !== 'UNDER_REVIEW') return 1;
          return a.createdAt.getTime() - b.createdAt.getTime();
        });

    const hasMore = sorted.length > filter.limit;
    const slice = hasMore ? sorted.slice(0, filter.limit) : sorted;

    return {
      items: slice.map((c) => ({
        id: c.id,
        contactId: c.contactId,
        trigger: c.trigger,
        status: c.status,
        ownerName: c.contact.owner.fullName,
        submittedAt: c.submittedAt ? c.submittedAt.toISOString() : null,
        waitingPeriodEndsAt: c.waitingPeriodEndsAt ? c.waitingPeriodEndsAt.toISOString() : null,
        decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
        decisionNote: c.decisionNote,
        createdAt: c.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async listClaimDocumentsWithSignals(
    claimId: string,
  ): Promise<readonly ClaimDocumentDto[]> {
    const docs = await this.prisma.claimDocument.findMany({
      where: { claimId },
      orderBy: { uploadedAt: 'asc' },
      select: {
        id: true,
        docType: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        contentSha256: true,
        uploadedAt: true,
        verifications: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            method: true,
            result: true,
            confidence: true,
            details: true,
            createdAt: true,
          },
        },
      },
    });

    const result: ClaimDocumentDto[] = [];
    for (const d of docs) {
      const duplicate = await this.prisma.claimDocument.findFirst({
        where: {
          contentSha256: d.contentSha256,
          claimId: { not: claimId },
        },
        select: { id: true },
      });

      result.push({
        id: d.id,
        docType: d.docType,
        originalName: d.originalName,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes.toString(),
        uploadedAt: d.uploadedAt.toISOString(),
        hasDuplicateContent: duplicate !== null,
        verifications: d.verifications.map((v) => ({
          id: v.id,
          method: v.method,
          result: v.result,
          confidence: v.confidence !== null ? Number(v.confidence) : null,
          details: v.details,
          createdAt: v.createdAt.toISOString(),
        })),
      });
    }

    return result;
  }

  public async countClaimDocuments(claimId: string): Promise<number> {
    return this.prisma.claimDocument.count({ where: { claimId } });
  }

  public async createClaimDocument(
    tx: Prisma.TransactionClient,
    input: {
      readonly id: string;
      readonly claimId: string;
      readonly docType: DocumentType;
      readonly originalName: string;
      readonly mimeType: string;
      readonly sizeBytes: bigint;
      readonly storageKey: string;
      readonly contentSha256: Buffer;
      readonly wrappedDek: Buffer;
      readonly cryptoVersion: number;
    },
  ): Promise<{
    readonly id: string;
    readonly docType: DocumentType;
    readonly originalName: string;
  }> {
    return tx.claimDocument.create({
      data: {
        id: input.id,
        claimId: input.claimId,
        docType: input.docType,
        originalName: input.originalName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey: input.storageKey,
        contentSha256: new Uint8Array(input.contentSha256),
        wrappedDek: new Uint8Array(input.wrappedDek),
        cryptoVersion: input.cryptoVersion,
      },
      select: { id: true, docType: true, originalName: true },
    });
  }

  public async findClaimDocument(
    claimId: string,
    docId: string,
  ): Promise<{
    readonly id: string;
    readonly claimId: string;
    readonly originalName: string;
    readonly mimeType: string;
    readonly storageKey: string;
    readonly wrappedDek: Buffer;
    readonly cryptoVersion: number;
  } | null> {
    const row = await this.prisma.claimDocument.findFirst({
      where: { id: docId, claimId },
      select: {
        id: true,
        claimId: true,
        originalName: true,
        mimeType: true,
        storageKey: true,
        wrappedDek: true,
        cryptoVersion: true,
      },
    });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      claimId: row.claimId,
      originalName: row.originalName,
      mimeType: row.mimeType,
      storageKey: row.storageKey,
      wrappedDek: Buffer.from(row.wrappedDek),
      cryptoVersion: row.cryptoVersion,
    };
  }

  public async deleteClaimDocument(tx: Prisma.TransactionClient, docId: string): Promise<void> {
    await tx.claimDocument.delete({ where: { id: docId } });
  }

  public async listDocumentIds(claimId: string): Promise<readonly string[]> {
    const rows = await this.prisma.claimDocument.findMany({
      where: { claimId },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  public async updateClaimStatus(
    tx: Prisma.TransactionClient,
    claimId: string,
    data: {
      readonly status: ClaimStatus;
      readonly submittedAt?: Date | undefined;
      readonly decidedBy?: string | undefined;
      readonly decidedAt?: Date | undefined;
      readonly decisionNote?: string | undefined;
      readonly waitingPeriodEndsAt?: Date | undefined;
    },
  ): Promise<void> {
    const updateData: Prisma.ClaimUncheckedUpdateInput = {
      status: data.status,
      ...(data.submittedAt !== undefined ? { submittedAt: data.submittedAt } : {}),
      ...(data.decidedBy !== undefined ? { decidedBy: data.decidedBy } : {}),
      ...(data.decidedAt !== undefined ? { decidedAt: data.decidedAt } : {}),
      ...(data.decisionNote !== undefined ? { decisionNote: data.decisionNote } : {}),
      ...(data.waitingPeriodEndsAt !== undefined
        ? { waitingPeriodEndsAt: data.waitingPeriodEndsAt }
        : {}),
    };
    await tx.claim.update({
      where: { id: claimId },
      data: updateData,
    });
  }

  public async recordManualVerifications(
    tx: Prisma.TransactionClient,
    docIds: readonly string[],
    verifierUserId: string,
    result: VerificationResult,
    details: Record<string, unknown>,
  ): Promise<void> {
    if (docIds.length === 0) {
      return;
    }
    await tx.documentVerification.createMany({
      data: docIds.map((claimDocumentId) => ({
        claimDocumentId,
        method: 'MANUAL',
        result,
        verifiedBy: verifierUserId,
        details: details as Prisma.InputJsonValue,
      })),
    });
  }

  public async countRejectedClaimsAgainstOwner(ownerId: string): Promise<number> {
    return this.prisma.claim.count({
      where: {
        status: 'REJECTED',
        contact: { ownerId },
      },
    });
  }

  public async enqueueNotification(
    tx: Prisma.TransactionClient,
    input: {
      readonly recipientEmail: string;
      readonly template: NotificationTemplate;
      readonly payload: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.notification.create({
      data: {
        recipientEmail: input.recipientEmail,
        template: input.template,
        payload: input.payload as Prisma.InputJsonValue,
      },
    });
  }

  public async listClaimsAgainstOwner(
    ownerId: string,
    limit: number,
    cursor?: string,
  ): Promise<{
    readonly items: readonly ClaimListItemDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.claim.findMany({
      where: { contact: { ownerId } },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        contactId: true,
        trigger: true,
        status: true,
        submittedAt: true,
        waitingPeriodEndsAt: true,
        decidedAt: true,
        decisionNote: true,
        createdAt: true,
        contact: {
          select: {
            fullName: true,
            owner: { select: { fullName: true } },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: slice.map((c) => ({
        id: c.id,
        contactId: c.contactId,
        trigger: c.trigger,
        status: c.status,
        ownerName: c.contact.owner.fullName,
        submittedAt: c.submittedAt ? c.submittedAt.toISOString() : null,
        waitingPeriodEndsAt: c.waitingPeriodEndsAt ? c.waitingPeriodEndsAt.toISOString() : null,
        decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
        decisionNote: c.decisionNote,
        createdAt: c.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async listActiveAdminEmails(): Promise<readonly string[]> {
    const rows = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { name: 'ADMIN' } } },
      },
      select: { email: true },
    });
    return rows.map((r) => r.email);
  }

  public async revokeClaimReleases(
    tx: Prisma.TransactionClient,
    claimId: string,
    revokedAt: Date,
    revokedReason: string,
  ): Promise<void> {
    await tx.release.updateMany({
      where: { claimId, revokedAt: null },
      data: { revokedAt, revokedReason },
    });
  }

  public async findLatestEvidencePackage(claimId: string): Promise<{
    readonly id: string;
    readonly storageKey: string;
    readonly sha256: Buffer;
  } | null> {
    const row = await this.prisma.evidencePackage.findFirst({
      where: { claimId },
      orderBy: { generatedAt: 'desc' },
      select: { id: true, storageKey: true, sha256: true },
    });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      storageKey: row.storageKey,
      sha256: Buffer.from(row.sha256),
    };
  }

  public async createEvidencePackageForClaim(
    claimId: string,
    storage: StorageService,
    now: Date,
  ): Promise<{ readonly id: string; readonly storageKey: string; readonly sha256: Buffer }> {
    return generateAndSaveEvidencePackage({
      db: this.prisma,
      claimId,
      storage,
      now,
    });
  }
}
