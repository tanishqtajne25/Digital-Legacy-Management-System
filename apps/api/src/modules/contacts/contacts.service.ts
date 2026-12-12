import type {
  CreateContactRequest,
  CreateGrantRequest,
  PaginationQuery,
  UpdateContactRequest,
  UpdateGrantRequest,
} from '@legacy/shared';
import { isResourceOwner, isVerifiedEmailMatch } from '../../authz/policies.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type {
  AssetGrantDto,
  ContactDto,
  ContactsRepository,
  DesignationDto,
} from './contacts.repository.js';

export class ContactsService {
  private readonly repo: ContactsRepository;
  private readonly audit: AuditLogger;

  public constructor(deps: { readonly repo: ContactsRepository; readonly audit: AuditLogger }) {
    this.repo = deps.repo;
    this.audit = deps.audit;
  }

  public listContacts(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{ readonly items: readonly ContactDto[]; readonly nextCursor?: string | undefined }> {
    return this.repo.listContacts(auth.userId, query.limit, query.cursor);
  }

  public async createContact(
    auth: AuthContext,
    input: CreateContactRequest,
    meta: RequestMeta,
  ): Promise<ContactDto> {
    if (input.email === auth.email.toLowerCase()) {
      throw new ValidationError([
        { field: 'body.email', message: 'You cannot designate yourself as a contact' },
      ]);
    }

    const existing = await this.repo.findContactByOwnerAndEmail(auth.userId, input.email);
    if (existing) {
      throw new ConflictError('A contact with this email already exists');
    }

    return this.repo.runInTransaction(async (tx) => {
      const created = await this.repo.createContact(tx, {
        ownerId: auth.userId,
        fullName: input.fullName,
        email: input.email,
        relationship: input.relationship,
      });

      await this.repo.enqueueContactDesignatedNotification(tx, {
        recipientEmail: created.email,
        ownerName: auth.fullName,
        relationship: created.relationship,
      });

      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'contact.created',
        entityType: 'contact',
        entityId: created.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { relationship: created.relationship },
      });

      return created;
    });
  }

  public async updateContact(
    auth: AuthContext,
    contactId: string,
    input: UpdateContactRequest,
    meta: RequestMeta,
  ): Promise<ContactDto> {
    const existing = await this.repo.findContactById(contactId);
    if (!existing || !isResourceOwner(auth.userId, existing.ownerId)) {
      throw new NotFoundError('Contact not found');
    }

    if (input.email) {
      if (input.email === auth.email.toLowerCase()) {
        throw new ValidationError([
          { field: 'body.email', message: 'You cannot designate yourself as a contact' },
        ]);
      }
      if (input.email !== existing.email) {
        const dup = await this.repo.findContactByOwnerAndEmail(auth.userId, input.email);
        if (dup) {
          throw new ConflictError('A contact with this email already exists');
        }
      }
    }

    return this.repo.runInTransaction(async (tx) => {
      const updated = await this.repo.updateContact(tx, contactId, input);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'contact.updated',
        entityType: 'contact',
        entityId: contactId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { updatedFields: Object.keys(input) },
      });
      return updated;
    });
  }

  public async deleteContact(
    auth: AuthContext,
    contactId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const existing = await this.repo.findContactById(contactId);
    if (!existing || !isResourceOwner(auth.userId, existing.ownerId)) {
      throw new NotFoundError('Contact not found');
    }

    const hasClaims = await this.repo.hasClaimsForContact(contactId);
    if (hasClaims) {
      throw new ConflictError('Cannot delete a contact with existing claims');
    }

    await this.repo.runInTransaction(async (tx) => {
      await this.repo.deleteContact(tx, contactId);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'contact.deleted',
        entityType: 'contact',
        entityId: contactId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });
  }

  public async listDesignations(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{
    readonly items: readonly DesignationDto[];
    readonly nextCursor?: string | undefined;
  }> {
    const user = await this.repo.findUserVerificationState(auth.userId);
    if (!user || !isVerifiedEmailMatch(user.email, user.emailVerifiedAt, user.email)) {
      return { items: [] };
    }
    return this.repo.listDesignationsForEmail(user.email, query.limit, query.cursor);
  }

  public async listAssetGrants(
    auth: AuthContext,
    assetId: string,
  ): Promise<readonly AssetGrantDto[]> {
    const ownerId = await this.repo.findAssetOwner(assetId);
    if (!ownerId || !isResourceOwner(auth.userId, ownerId)) {
      throw new NotFoundError('Asset not found');
    }
    return this.repo.listGrantsForAsset(assetId);
  }

  public async createAssetGrant(
    auth: AuthContext,
    assetId: string,
    input: CreateGrantRequest,
    meta: RequestMeta,
  ): Promise<AssetGrantDto> {
    const assetOwnerId = await this.repo.findAssetOwner(assetId);
    if (!assetOwnerId || !isResourceOwner(auth.userId, assetOwnerId)) {
      throw new NotFoundError('Asset not found');
    }

    const contact = await this.repo.findContactById(input.contactId);
    if (!contact || !isResourceOwner(auth.userId, contact.ownerId)) {
      throw new NotFoundError('Contact not found');
    }

    if (
      input.trigger === 'INCAPACITY' &&
      (input.accessDays === null || input.accessDays === undefined)
    ) {
      throw new ValidationError([
        { field: 'body.accessDays', message: 'accessDays is required for INCAPACITY trigger' },
      ]);
    }

    const duplicate = await this.repo.findGrantDuplicate(assetId, input.contactId, input.trigger);
    if (duplicate) {
      throw new ConflictError('A grant for this asset, contact, and trigger already exists');
    }

    return this.repo.runInTransaction(async (tx) => {
      const created = await this.repo.createGrant(tx, {
        assetId,
        contactId: input.contactId,
        trigger: input.trigger,
        delayDays: input.delayDays,
        accessDays: input.accessDays ?? null,
      });
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'grant.created',
        entityType: 'asset_grant',
        entityId: created.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { assetId, contactId: input.contactId, trigger: input.trigger },
      });
      return created;
    });
  }

  public async updateGrant(
    auth: AuthContext,
    grantId: string,
    input: UpdateGrantRequest,
    meta: RequestMeta,
  ): Promise<AssetGrantDto> {
    const existing = await this.repo.findGrantWithOwnerAndReleases(grantId);
    if (!existing || !isResourceOwner(auth.userId, existing.assetOwnerId)) {
      throw new NotFoundError('Grant not found');
    }

    if (existing.hasReleases) {
      throw new ConflictError('Cannot modify a grant referenced by an existing release');
    }

    if (existing.trigger === 'INCAPACITY' && input.accessDays === null) {
      throw new ValidationError([
        { field: 'body.accessDays', message: 'INCAPACITY grants require a positive accessDays' },
      ]);
    }

    return this.repo.runInTransaction(async (tx) => {
      const updated = await this.repo.updateGrant(tx, grantId, input);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'grant.updated',
        entityType: 'asset_grant',
        entityId: grantId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { updatedFields: Object.keys(input) },
      });
      return updated;
    });
  }

  public async deleteGrant(auth: AuthContext, grantId: string, meta: RequestMeta): Promise<void> {
    const existing = await this.repo.findGrantWithOwnerAndReleases(grantId);
    if (!existing || !isResourceOwner(auth.userId, existing.assetOwnerId)) {
      throw new NotFoundError('Grant not found');
    }

    if (existing.hasReleases) {
      throw new ConflictError('Cannot delete a grant referenced by an existing release');
    }

    await this.repo.runInTransaction(async (tx) => {
      await this.repo.deleteGrant(tx, grantId);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'grant.deleted',
        entityType: 'asset_grant',
        entityId: grantId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });
  }
}
