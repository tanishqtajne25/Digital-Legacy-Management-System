import type { PaginationQuery } from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { ReleasesService } from './releases.service.js';

function getMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

export class ReleasesController {
  private readonly service: ReleasesService;

  public constructor(service: ReleasesService) {
    this.service = service;
  }

  public listMyReleases = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listMyReleases(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public revealRelease = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.revealRelease(auth, params.id, getMeta(req));
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ data });
  };

  public downloadReleaseFile = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; fileId: string }>(res);
    const file = await this.service.downloadReleaseFile(
      auth,
      params.id,
      params.fileId,
      getMeta(req),
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.originalName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(file.data);
  };
}
