import type {
  ClaimActionReasonRequest,
  CreateClaimRequest,
  PaginationQuery,
  VerifierApproveRequest,
  VerifierDecisionNoteRequest,
  VerifierQueueQuery,
} from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { ClaimsService } from './claims.service.js';
import type { VerifierClaimsService } from './verifier-claims.service.js';

function getMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

export class ClaimsController {
  private readonly service: ClaimsService;
  private readonly verifierService: VerifierClaimsService;

  public constructor(service: ClaimsService, verifierService: VerifierClaimsService) {
    this.service = service;
    this.verifierService = verifierService;
  }

  public createClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<CreateClaimRequest>(res);
    const data = await this.service.createClaim(auth, body, getMeta(req));
    res.status(201).json({ data });
  };

  public listMyClaims = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listMyClaims(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public getClaim = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.getClaim(auth, params.id);
    res.status(200).json({ data });
  };

  public uploadDocument = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.uploadDocument(
      auth,
      params.id,
      req.body,
      req.file,
      getMeta(req),
    );
    res.status(201).json({ data });
  };

  public deleteDocument = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; docId: string }>(res);
    await this.service.deleteDocument(auth, params.id, params.docId, getMeta(req));
    res.status(204).send();
  };

  public submitClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.submitClaim(auth, params.id, getMeta(req));
    res.status(200).json({ data });
  };

  public withdrawClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.service.withdrawClaim(auth, params.id, getMeta(req));
    res.status(200).json({ data });
  };

  public listVerifierQueue = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, VerifierQueueQuery>(res);
    const result = await this.verifierService.listVerifierQueue(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public getVerifierClaimDetail = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const data = await this.verifierService.getVerifierClaimDetail(auth, params.id);
    res.status(200).json({ data });
  };

  public streamVerifierDocument = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; docId: string }>(res);
    const file = await this.verifierService.streamVerifierDocument(
      auth,
      params.id,
      params.docId,
      getMeta(req),
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.originalName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(file.data);
  };

  public approveClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<VerifierApproveRequest, unknown, { id: string }>(res);
    const data = await this.verifierService.approveClaim(
      auth,
      params.id,
      body?.decisionNote,
      getMeta(req),
    );
    res.status(200).json({ data });
  };

  public rejectClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<VerifierDecisionNoteRequest, unknown, { id: string }>(
      res,
    );
    const data = await this.verifierService.rejectClaim(
      auth,
      params.id,
      body.decisionNote,
      getMeta(req),
    );
    res.status(200).json({ data });
  };

  public requestInfo = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<VerifierDecisionNoteRequest, unknown, { id: string }>(
      res,
    );
    const data = await this.verifierService.requestInfo(
      auth,
      params.id,
      body.decisionNote,
      getMeta(req),
    );
    res.status(200).json({ data });
  };

  public listClaimsAgainstMe = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, PaginationQuery>(res);
    const result = await this.service.listClaimsAgainstMe(auth, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public contestClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<ClaimActionReasonRequest, unknown, { id: string }>(res);
    const data = await this.service.contestClaim(auth, params.id, body?.reason, getMeta(req));
    res.status(200).json({ data });
  };

  public revokeClaim = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<ClaimActionReasonRequest, unknown, { id: string }>(res);
    const data = await this.service.revokeClaim(auth, params.id, body?.reason, getMeta(req));
    res.status(200).json({ data });
  };

  public downloadEvidencePackage = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string }>(res);
    const file = await this.service.downloadEvidencePackage(auth, params.id, getMeta(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(file.pdfBuffer);
  };
}
