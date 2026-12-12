import type { CreateAssetRequest, PaginationQuery, UpdateAssetRequest } from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { VaultService } from './vault.service.js';

function getMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

export class VaultController {
  private readonly service: VaultService;

  public constructor(service: VaultService) {
    this.service = service;
  }

  public listCategories = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.service.listCategories();
    res.status(200).json({ data });
  };

  public listAssets = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listAssets(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public createAsset = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<CreateAssetRequest>(res);
    const data = await this.service.createAsset(auth, body, getMeta(req));
    res.status(201).json({ data });
  };

  public getAsset = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.getAsset(auth, params.id);
    res.status(200).json({ data });
  };

  public updateAsset = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<UpdateAssetRequest, unknown, { id: string }>(res);
    const data = await this.service.updateAsset(auth, params.id, body, getMeta(req));
    res.status(200).json({ data });
  };

  public deleteAsset = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    await this.service.deleteAsset(auth, params.id, getMeta(req));
    res.status(204).send();
  };

  public revealAsset = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.revealAsset(auth, params.id, getMeta(req));
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ data });
  };

  public uploadFile = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.uploadFile(auth, params.id, req.file, getMeta(req));
    res.status(201).json({ data });
  };

  public downloadFile = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; fileId: string }>(res);
    const file = await this.service.downloadFile(auth, params.id, params.fileId, getMeta(req));
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.originalName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(file.data);
  };

  public deleteFile = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; fileId: string }>(res);
    await this.service.deleteFile(auth, params.id, params.fileId, getMeta(req));
    res.status(204).send();
  };
}
