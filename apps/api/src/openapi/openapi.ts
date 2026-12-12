import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import {
  accessTokenResponseSchema,
  changePasswordRequestSchema,
  forgotPasswordRequestSchema,
  genericMessageResponseSchema,
  healthStatusSchema,
  loginMfaRequestSchema,
  loginRequestSchema,
  loginResponseSchema,
  mfaEnableRequestSchema,
  mfaEnableResponseSchema,
  mfaSetupResponseSchema,
  problemDetailsSchema,
  recoveryCodesResponseSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  stepUpRequestSchema,
  verifyEmailRequestSchema,
} from '@legacy/shared';
import { Router, type Request, type Response } from 'express';

export function buildOpenApiDocument(): ReturnType<OpenApiGeneratorV31['generateDocument']> {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  registry.register('ProblemDetails', problemDetailsSchema);
  registry.register('HealthStatus', healthStatusSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/live',
    tags: ['Operational'],
    summary: 'Liveness probe',
    responses: {
      200: {
        description: 'API process is up',
        content: { 'application/json': { schema: healthStatusSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/ready',
    tags: ['Operational'],
    summary: 'Readiness probe',
    responses: {
      200: {
        description: 'Database and Redis are reachable',
        content: { 'application/json': { schema: healthStatusSchema } },
      },
      503: {
        description: 'Database or Redis unavailable',
        content: { 'application/problem+json': { schema: problemDetailsSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/register',
    tags: ['Auth'],
    summary: 'Register a new user account (enumeration-safe)',
    request: {
      body: { content: { 'application/json': { schema: registerRequestSchema } } },
    },
    responses: {
      202: {
        description: 'Accepted',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/verify-email',
    tags: ['Auth'],
    summary: 'Verify email with one-time token',
    request: {
      body: { content: { 'application/json': { schema: verifyEmailRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Verified',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/login',
    tags: ['Auth'],
    summary: 'Password authentication step',
    request: {
      body: { content: { 'application/json': { schema: loginRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Returns mfaToken or pre-MFA access token',
        content: { 'application/json': { schema: loginResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/login/mfa',
    tags: ['Auth'],
    summary: 'Complete login with TOTP or recovery code',
    request: {
      body: { content: { 'application/json': { schema: loginMfaRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Access token issued and refresh cookie set',
        content: { 'application/json': { schema: accessTokenResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/refresh',
    tags: ['Auth'],
    summary: 'Rotate refresh token (requires X-Requested-With + Origin)',
    responses: {
      200: {
        description: 'New access token issued',
        content: { 'application/json': { schema: accessTokenResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/logout',
    tags: ['Auth'],
    security: [{ bearerAuth: [] }],
    summary: 'Revoke current session',
    responses: { 204: { description: 'Logged out' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/logout-all',
    tags: ['Auth'],
    security: [{ bearerAuth: [] }],
    summary: 'Revoke all active sessions',
    responses: { 204: { description: 'All sessions revoked' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/forgot-password',
    tags: ['Auth'],
    summary: 'Request password reset email (enumeration-safe)',
    request: {
      body: { content: { 'application/json': { schema: forgotPasswordRequestSchema } } },
    },
    responses: {
      202: {
        description: 'Accepted',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/reset-password',
    tags: ['Auth'],
    summary: 'Reset password with one-time token and revoke all sessions',
    request: {
      body: { content: { 'application/json': { schema: resetPasswordRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Password reset',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/change-password',
    tags: ['Auth'],
    security: [{ bearerAuth: [] }],
    summary: 'Change password (+StepUp) and revoke other sessions',
    request: {
      body: { content: { 'application/json': { schema: changePasswordRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Password changed',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/step-up',
    tags: ['Auth'],
    security: [{ bearerAuth: [] }],
    summary: 'Re-verify TOTP or password for step-up window',
    request: {
      body: { content: { 'application/json': { schema: stepUpRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Step-up verified',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/mfa/setup',
    tags: ['MFA'],
    security: [{ bearerAuth: [] }],
    summary: 'Initiate TOTP MFA setup',
    responses: {
      200: {
        description: 'Returns otpauthUri and qrDataUrl',
        content: { 'application/json': { schema: mfaSetupResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/mfa/enable',
    tags: ['MFA'],
    security: [{ bearerAuth: [] }],
    summary: 'Confirm TOTP code, provision VK, and return 10 recovery codes once',
    request: {
      body: { content: { 'application/json': { schema: mfaEnableRequestSchema } } },
    },
    responses: {
      200: {
        description: 'MFA enabled',
        content: { 'application/json': { schema: mfaEnableResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/mfa/recovery-codes',
    tags: ['MFA'],
    security: [{ bearerAuth: [] }],
    summary: 'Regenerate recovery codes (+StepUp)',
    responses: {
      200: {
        description: 'Recovery codes regenerated',
        content: { 'application/json': { schema: recoveryCodesResponseSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/mfa/disable',
    tags: ['MFA'],
    security: [{ bearerAuth: [] }],
    summary: 'Disable MFA (+StepUp; disallowed for VERIFIER/ADMIN)',
    responses: {
      200: {
        description: 'MFA disabled',
        content: { 'application/json': { schema: genericMessageResponseSchema } },
      },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Secure Digital Legacy Management Platform API',
      version: '0.1.0',
    },
    servers: [{ url: '/' }],
  });
}

export function createOpenApiRouter(): Router {
  const router = Router();
  const spec = buildOpenApiDocument();

  router.get('/', (_req: Request, res: Response) => {
    res.status(200).json(spec);
  });

  router.get('/openapi.json', (_req: Request, res: Response) => {
    res.status(200).json(spec);
  });

  return router;
}
