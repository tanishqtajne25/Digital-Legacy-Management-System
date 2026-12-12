import type { PaginationQuery, UpdateMeRequest } from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { UsersService } from './users.service.js';

export class UsersController {
  private readonly service: UsersService;

  public constructor(service: UsersService) {
    this.service = service;
  }

  public getMe = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const data = await this.service.getProfile(auth.userId);
    res.status(200).json({ data });
  };

  public updateMe = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<UpdateMeRequest>(res);
    const data = await this.service.updateProfile(auth, body, {
      ip: req.ip ?? null,
      userAgent: req.header('user-agent') ?? null,
    });
    res.status(200).json({ data });
  };

  public listSessions = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listSessions(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public revokeSession = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    await this.service.revokeSession(auth, params.id, {
      ip: req.ip ?? null,
      userAgent: req.header('user-agent') ?? null,
    });
    res.status(204).send();
  };
}
