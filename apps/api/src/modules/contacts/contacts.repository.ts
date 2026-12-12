import type { Prisma, PrismaClient, RelationshipKind, TriggerEvent } from '@prisma/client';

export interface ContactDto {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly relationship: RelationshipKind;
  readonly createdAt: string;
}

export interface DesignationDto {
  readonly contactId: string;
  readonly ownerName: string;
  readonly relationship: RelationshipKind;
  readonly createdAt: string;
  readonly grantsSummary: {
    readonly totalGrants: number;
    readonly triggers: readonly TriggerEvent[];
  };
}

export interface AssetGrantDto {
  readonly id: string;
  readonly assetId: string;
  readonly contactId: string;
  readonly contactName: string;
  readonly contactEmail: string;
  readonly relationship: RelationshipKind;
  readonly trigger: TriggerEvent;
  readonly delayDays: number;
  readonly accessDays: number | null;
  readonly createdAt: string;
}

export class ContactsRepository {
  private readonly prisma: PrismaClient;

  public constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  public async listContacts(
    ownerId: string,
    limit: number,
    cursor?: string,
  ): Promise<{ readonly items: readonly ContactDto[]; readonly nextCursor?: string | undefined }> {
    const rows = await this.prisma.contact.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: slice.map((c) => ({
        id: c.id,
        fullName: c.fullName,
        email: c.email,
        relationship: c.relationship,
        createdAt: c.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async findContactById(contactId: string): Promise<{
    readonly id: string;
    readonly ownerId: string;
    readonly fullName: string;
    readonly email: string;
    readonly relationship: RelationshipKind;
    readonly createdAt: Date;
  } | null> {
    return this.prisma.contact.findUnique({ where: { id: contactId } });
  }

  public async findContactByOwnerAndEmail(ownerId: string, email: string): Promise<string | null> {
    const row = await this.prisma.contact.findUnique({
      where: { ownerId_email: { ownerId, email } },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  public async createContact(
    tx: Prisma.TransactionClient,
    input: {
      readonly ownerId: string;
      readonly fullName: string;
      readonly email: string;
      readonly relationship: RelationshipKind;
    },
  ): Promise<ContactDto> {
    const created = await tx.contact.create({ data: input });
    return {
      id: created.id,
      fullName: created.fullName,
      email: created.email,
      relationship: created.relationship,
      createdAt: created.createdAt.toISOString(),
    };
  }

  public async enqueueContactDesignatedNotification(
    tx: Prisma.TransactionClient,
    input: {
      readonly recipientEmail: string;
      readonly ownerName: string;
      readonly relationship: RelationshipKind;
    },
  ): Promise<void> {
    await tx.notification.create({
      data: {
        recipientEmail: input.recipientEmail,
        template: 'CONTACT_DESIGNATED',
        payload: {
          ownerName: input.ownerName,
          relationship: input.relationship,
        },
      },
    });
  }

  public async updateContact(
    tx: Prisma.TransactionClient,
    contactId: string,
    input: {
      readonly fullName?: string | undefined;
      readonly email?: string | undefined;
      readonly relationship?: RelationshipKind | undefined;
    },
  ): Promise<ContactDto> {
    const updated = await tx.contact.update({
      where: { id: contactId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.relationship !== undefined ? { relationship: input.relationship } : {}),
      },
    });
    return {
      id: updated.id,
      fullName: updated.fullName,
      email: updated.email,
      relationship: updated.relationship,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  public async hasClaimsForContact(contactId: string): Promise<boolean> {
    const claim = await this.prisma.claim.findFirst({
      where: { contactId },
      select: { id: true },
    });
    return claim !== null;
  }

  public async deleteContact(tx: Prisma.TransactionClient, contactId: string): Promise<void> {
    await tx.contact.delete({ where: { id: contactId } });
  }

  public async findUserVerificationState(
    userId: string,
  ): Promise<{ readonly email: string; readonly emailVerifiedAt: Date | null } | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerifiedAt: true },
    });
  }

  public async listDesignationsForEmail(
    email: string,
    limit: number,
    cursor?: string,
  ): Promise<{
    readonly items: readonly DesignationDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.prisma.contact.findMany({
      where: { email },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        relationship: true,
        createdAt: true,
        owner: { select: { fullName: true } },
        grants: { select: { trigger: true } },
      },
    });

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: slice.map((c) => {
        const triggers = Array.from(new Set(c.grants.map((g) => g.trigger)));
        return {
          contactId: c.id,
          ownerName: c.owner.fullName,
          relationship: c.relationship,
          createdAt: c.createdAt.toISOString(),
          grantsSummary: {
            totalGrants: c.grants.length,
            triggers,
          },
        };
      }),
      nextCursor: hasMore ? slice.at(-1)?.id : undefined,
    };
  }

  public async findAssetOwner(assetId: string): Promise<string | null> {
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: { ownerId: true },
    });
    return asset?.ownerId ?? null;
  }

  public async listGrantsForAsset(assetId: string): Promise<readonly AssetGrantDto[]> {
    const rows = await this.prisma.assetGrant.findMany({
      where: { assetId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        assetId: true,
        contactId: true,
        trigger: true,
        delayDays: true,
        accessDays: true,
        createdAt: true,
        contact: { select: { fullName: true, email: true, relationship: true } },
      },
    });

    return rows.map((g) => ({
      id: g.id,
      assetId: g.assetId,
      contactId: g.contactId,
      contactName: g.contact.fullName,
      contactEmail: g.contact.email,
      relationship: g.contact.relationship,
      trigger: g.trigger,
      delayDays: g.delayDays,
      accessDays: g.accessDays,
      createdAt: g.createdAt.toISOString(),
    }));
  }

  public async findGrantDuplicate(
    assetId: string,
    contactId: string,
    trigger: TriggerEvent,
  ): Promise<boolean> {
    const existing = await this.prisma.assetGrant.findUnique({
      where: { assetId_contactId_trigger: { assetId, contactId, trigger } },
      select: { id: true },
    });
    return existing !== null;
  }

  public async createGrant(
    tx: Prisma.TransactionClient,
    input: {
      readonly assetId: string;
      readonly contactId: string;
      readonly trigger: TriggerEvent;
      readonly delayDays: number;
      readonly accessDays: number | null;
    },
  ): Promise<AssetGrantDto> {
    const g = await tx.assetGrant.create({
      data: input,
      select: {
        id: true,
        assetId: true,
        contactId: true,
        trigger: true,
        delayDays: true,
        accessDays: true,
        createdAt: true,
        contact: { select: { fullName: true, email: true, relationship: true } },
      },
    });

    return {
      id: g.id,
      assetId: g.assetId,
      contactId: g.contactId,
      contactName: g.contact.fullName,
      contactEmail: g.contact.email,
      relationship: g.contact.relationship,
      trigger: g.trigger,
      delayDays: g.delayDays,
      accessDays: g.accessDays,
      createdAt: g.createdAt.toISOString(),
    };
  }

  public async findGrantWithOwnerAndReleases(grantId: string): Promise<{
    readonly id: string;
    readonly assetId: string;
    readonly assetOwnerId: string;
    readonly trigger: TriggerEvent;
    readonly hasReleases: boolean;
  } | null> {
    const row = await this.prisma.assetGrant.findUnique({
      where: { id: grantId },
      select: {
        id: true,
        assetId: true,
        trigger: true,
        asset: { select: { ownerId: true } },
        releases: { select: { id: true }, take: 1 },
      },
    });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      assetId: row.assetId,
      assetOwnerId: row.asset.ownerId,
      trigger: row.trigger,
      hasReleases: row.releases.length > 0,
    };
  }

  public async updateGrant(
    tx: Prisma.TransactionClient,
    grantId: string,
    input: {
      readonly delayDays?: number | undefined;
      readonly accessDays?: number | null | undefined;
    },
  ): Promise<AssetGrantDto> {
    const g = await tx.assetGrant.update({
      where: { id: grantId },
      data: {
        ...(input.delayDays !== undefined ? { delayDays: input.delayDays } : {}),
        ...(input.accessDays !== undefined ? { accessDays: input.accessDays } : {}),
      },
      select: {
        id: true,
        assetId: true,
        contactId: true,
        trigger: true,
        delayDays: true,
        accessDays: true,
        createdAt: true,
        contact: { select: { fullName: true, email: true, relationship: true } },
      },
    });

    return {
      id: g.id,
      assetId: g.assetId,
      contactId: g.contactId,
      contactName: g.contact.fullName,
      contactEmail: g.contact.email,
      relationship: g.contact.relationship,
      trigger: g.trigger,
      delayDays: g.delayDays,
      accessDays: g.accessDays,
      createdAt: g.createdAt.toISOString(),
    };
  }

  public async deleteGrant(tx: Prisma.TransactionClient, grantId: string): Promise<void> {
    await tx.assetGrant.delete({ where: { id: grantId } });
  }
}
