import cors from 'cors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';

/**
 * Configures hardened security headers and exact-origin CORS (SEC-TRANSPORT-01..03).
 */
export function createSecurityMiddleware(webOrigin: string): RequestHandler[] {
  const helmetMiddleware = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    hsts: {
      maxAge: 31_536_000,
      includeSubDomains: true,
    },
    referrerPolicy: { policy: 'no-referrer' },
    xPoweredBy: false,
  });

  const permissionsPolicyMiddleware: RequestHandler = (_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  };

  const corsMiddleware = cors({
    origin: (origin, callback) => {
      if (!origin || origin === webOrigin) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    maxAge: 600,
  });

  return [helmetMiddleware, permissionsPolicyMiddleware, corsMiddleware];
}

/**
 * Sets Cache-Control: no-store on API responses (SEC-TRANSPORT-04).
 */
export function noStoreMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
}
