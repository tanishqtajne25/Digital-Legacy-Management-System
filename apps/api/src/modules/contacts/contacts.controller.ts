import type {
  CreateContactRequest,
  CreateGrantRequest,
  PaginationQuery,
  UpdateContactRequest,
  UpdateGrantRequest,
} from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { ContactsService } from './contacts.service.js';

function getMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

export class ContactsController {
  private readonly service: ContactsService;

  public constructor(service: ContactsService) {
    this.service = service;
  }

  public listContacts = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listContacts(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public createContact = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<CreateContactRequest>(res);
    const data = await this.service.createContact(auth, body, getMeta(req));
    res.status(201).json({ data });
  };

  public updateContact = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<UpdateContactRequest, unknown, { id: string }>(res);
    const data = await this.service.updateContact(auth, params.id, body, getMeta(req));
    res.status(200).json({ data });
  };

  public deleteContact = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    await this.service.deleteContact(auth, params.id, getMeta(req));
    res.status(204).send();
  };

  public listDesignations = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listDesignations(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public listAssetGrants = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.listAssetGrants(auth, params.id);
    res.status(200).json({ data });
  };

  public createAssetGrant = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<CreateGrantRequest, unknown, { id: string }>(res);
    const data = await this.service.createAssetGrant(auth, params.id, body, getMeta(req));
    res.status(201).json({ data });
  };

  public updateGrant = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<UpdateGrantRequest, unknown, { id: string }>(res);
    const data = await this.service.updateGrant(auth, params.id, body, getMeta(req));
    res.status(200).json({ data });
  };

  public deleteGrant = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    await this.service.deleteGrant(auth, params.id, getMeta(req));
    res.status(204).send();
  };
}
