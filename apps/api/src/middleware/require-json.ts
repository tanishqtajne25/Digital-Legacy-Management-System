import type { NextFunction, Request, Response } from 'express';
import { UnsupportedMediaTypeError } from '../lib/errors.js';

const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);
const MULTIPART_ROUTE_RE = /^\/api\/v1\/(?:assets|claims)\/[0-9a-f-]{36}\/(?:files|documents)$/i;

/**
 * Enforces application/json Content-Type on JSON mutation endpoints (§8.1),
 * allowing multipart/form-data strictly on designated upload routes.
 */
export function requireJsonContentType(req: Request, _res: Response, next: NextFunction): void {
  if (!METHODS_WITH_BODY.has(req.method)) {
    next();
    return;
  }

  if (req.method === 'POST' && MULTIPART_ROUTE_RE.test(req.path) && req.is('multipart/form-data')) {
    next();
    return;
  }

  const contentLength = req.header('content-length');
  const hasTransferEncoding = Boolean(req.header('transfer-encoding'));
  if (
    (contentLength === '0' || !contentLength) &&
    !hasTransferEncoding &&
    !req.header('content-type')
  ) {
    next();
    return;
  }

  if (!req.is('application/json')) {
    next(new UnsupportedMediaTypeError('Content-Type must be application/json'));
    return;
  }

  next();
}
