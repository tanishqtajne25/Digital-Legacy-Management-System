import {
  claimActionReasonSchema,
  claimDocParamsSchema,
  createClaimRequestSchema,
  emptyBodySchema,
  paginationQuerySchema,
  uuidParamSchema,
  verifierApproveSchema,
  verifierDecisionNoteSchema,
  verifierQueueQuerySchema,
} from '@legacy/shared';
import { type RequestHandler, Router } from 'express';
import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import { declareAccess, requireRole } from '../../middleware/authorize.js';
import { getAuthContext } from '../../middleware/authenticate.js';
import { createRateLimitMiddleware } from '../../middleware/rate-limit.js';
import { createSingleFileUploadMiddleware } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import type { ClaimsController } from './claims.controller.js';

export function createClaimsRouter(deps: {
  readonly controller: ClaimsController;
  readonly authenticateFull: RequestHandler;
  readonly requireStepUp: RequestHandler;
  readonly claimSubmitLimiter: RateLimiterAbstract;
  readonly uploadRateLimiter: RateLimiterAbstract;
  readonly maxUploadMb: number;
}): Router {
  const router = Router();
  const submitRateLimit = createRateLimitMiddleware({
    limiter: deps.claimSubmitLimiter,
    keyGenerator: (req) => {
      if (req.res?.locals['auth']) {
        return `claim:${getAuthContext(req.res).userId}`;
      }
      return `ip:${req.ip ?? 'unknown'}`;
    },
  });
  const uploadLimit = createRateLimitMiddleware({ limiter: deps.uploadRateLimiter });
  const uploadMiddleware = createSingleFileUploadMiddleware(deps.maxUploadMb);

  router.post(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    submitRateLimit,
    validate({ body: createClaimRequestSchema }),
    deps.controller.createClaim,
  );

  router.get(
    '/',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listMyClaims,
  );

  router.get(
    '/:id',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    deps.controller.getClaim,
  );

  router.post(
    '/:id/documents',
    declareAccess('AUTH'),
    uploadLimit,
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    uploadMiddleware,
    deps.controller.uploadDocument,
  );

  router.delete(
    '/:id/documents/:docId',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: claimDocParamsSchema }),
    deps.controller.deleteDocument,
  );

  router.post(
    '/:id/submit',
    declareAccess('AUTH'),
    deps.authenticateFull,
    submitRateLimit,
    validate({ params: uuidParamSchema, body: emptyBodySchema }),
    deps.controller.submitClaim,
  );

  router.post(
    '/:id/withdraw',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema, body: emptyBodySchema }),
    deps.controller.withdrawClaim,
  );

  router.post(
    '/:id/contest',
    declareAccess('AUTH'),
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: claimActionReasonSchema }),
    deps.controller.contestClaim,
  );

  router.post(
    '/:id/revoke',
    declareAccess('AUTH'),
    deps.authenticateFull,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: claimActionReasonSchema }),
    deps.controller.revokeClaim,
  );

  router.get(
    '/:id/evidence',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ params: uuidParamSchema }),
    deps.controller.downloadEvidencePackage,
  );

  return router;
}

export function createMeClaimsRouter(deps: {
  readonly controller: ClaimsController;
  readonly authenticateFull: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    '/claims-against-me',
    declareAccess('AUTH'),
    deps.authenticateFull,
    validate({ query: paginationQuerySchema }),
    deps.controller.listClaimsAgainstMe,
  );

  return router;
}

export function createVerifierRouter(deps: {
  readonly controller: ClaimsController;
  readonly authenticateFull: RequestHandler;
  readonly requireStepUp: RequestHandler;
}): Router {
  const router = Router();
  const verifierOnly = [declareAccess('VERIFIER'), deps.authenticateFull, requireRole('VERIFIER')];

  router.get(
    '/claims',
    ...verifierOnly,
    validate({ query: verifierQueueQuerySchema }),
    deps.controller.listVerifierQueue,
  );

  router.get(
    '/claims/:id',
    ...verifierOnly,
    validate({ params: uuidParamSchema }),
    deps.controller.getVerifierClaimDetail,
  );

  router.get(
    '/claims/:id/documents/:docId',
    ...verifierOnly,
    validate({ params: claimDocParamsSchema }),
    deps.controller.streamVerifierDocument,
  );

  router.post(
    '/claims/:id/approve',
    ...verifierOnly,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: verifierApproveSchema }),
    deps.controller.approveClaim,
  );

  router.post(
    '/claims/:id/reject',
    ...verifierOnly,
    deps.requireStepUp,
    validate({ params: uuidParamSchema, body: verifierDecisionNoteSchema }),
    deps.controller.rejectClaim,
  );

  router.post(
    '/claims/:id/request-info',
    ...verifierOnly,
    validate({ params: uuidParamSchema, body: verifierDecisionNoteSchema }),
    deps.controller.requestInfo,
  );

  return router;
}
