import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import {
  accessTokenResponseSchema,
  adminAuditQuerySchema,
  adminIssuersQuerySchema,
  adminUsersQuerySchema,
  assetFileParamsSchema,
  auditQuerySchema,
  changePasswordRequestSchema,
  claimActionReasonSchema,
  claimDocParamsSchema,
  createAssetRequestSchema,
  createClaimRequestSchema,
  createContactRequestSchema,
  createGrantRequestSchema,
  createTrustedIssuerSchema,
  forgotPasswordRequestSchema,
  genericMessageResponseSchema,
  healthStatusSchema,
  loginMfaRequestSchema,
  loginRequestSchema,
  loginResponseSchema,
  mfaEnableRequestSchema,
  mfaEnableResponseSchema,
  mfaSetupResponseSchema,
  paginationQuerySchema,
  problemDetailsSchema,
  recoveryCodesResponseSchema,
  registerRequestSchema,
  releaseFileParamsSchema,
  resetPasswordRequestSchema,
  stepUpRequestSchema,
  updateAdminUserStatusSchema,
  updateAssetRequestSchema,
  updateContactRequestSchema,
  updateGrantRequestSchema,
  updateMeRequestSchema,
  updateTrustedIssuerSchema,
  userRoleParamsSchema,
  uuidParamSchema,
  verifierApproveSchema,
  verifierDecisionNoteSchema,
  verifierQueueQuerySchema,
  verifyEmailRequestSchema,
} from '@legacy/shared';
import { Router, type Request, type Response } from 'express';
import { declareAccess } from '../middleware/authorize.js';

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

  const phase4Paths = [
    { method: 'get' as const, path: '/api/v1/me', tag: 'Users', summary: 'Get current profile' },
    {
      method: 'patch' as const,
      path: '/api/v1/me',
      tag: 'Users',
      summary: 'Update profile (+StepUp for waitingPeriodDays)',
      body: updateMeRequestSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/me/sessions',
      tag: 'Users',
      summary: 'List active sessions',
      query: paginationQuerySchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/me/sessions/{id}',
      tag: 'Users',
      summary: 'Revoke owned session',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/audit',
      tag: 'Audit',
      summary: 'List own audit activity',
      query: auditQuerySchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/admin/audit',
      tag: 'Admin',
      summary: 'List all audit logs',
      query: adminAuditQuerySchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/admin/audit/verify',
      tag: 'Admin',
      summary: 'Verify audit hash chain',
    },
    {
      method: 'get' as const,
      path: '/api/v1/admin/users',
      tag: 'Admin',
      summary: 'List users',
      query: adminUsersQuerySchema,
    },
    {
      method: 'patch' as const,
      path: '/api/v1/admin/users/{id}/status',
      tag: 'Admin',
      summary: 'Update user status (+StepUp)',
      params: uuidParamSchema,
      body: updateAdminUserStatusSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/admin/users/{id}/roles/{role}',
      tag: 'Admin',
      summary: 'Grant role (+StepUp)',
      params: userRoleParamsSchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/admin/users/{id}/roles/{role}',
      tag: 'Admin',
      summary: 'Revoke role (+StepUp)',
      params: userRoleParamsSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/admin/issuers',
      tag: 'Admin',
      summary: 'List trusted issuers',
      query: adminIssuersQuerySchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/admin/issuers',
      tag: 'Admin',
      summary: 'Create trusted issuer (+StepUp)',
      body: createTrustedIssuerSchema,
    },
    {
      method: 'patch' as const,
      path: '/api/v1/admin/issuers/{id}',
      tag: 'Admin',
      summary: 'Update trusted issuer (+StepUp)',
      params: uuidParamSchema,
      body: updateTrustedIssuerSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/asset-categories',
      tag: 'Vault',
      summary: 'List asset categories',
    },
    {
      method: 'get' as const,
      path: '/api/v1/assets',
      tag: 'Vault',
      summary: 'List owned assets (no secrets)',
      query: paginationQuerySchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/assets',
      tag: 'Vault',
      summary: 'Create encrypted asset',
      body: createAssetRequestSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/assets/{id}',
      tag: 'Vault',
      summary: 'Get asset metadata and files',
      params: uuidParamSchema,
    },
    {
      method: 'patch' as const,
      path: '/api/v1/assets/{id}',
      tag: 'Vault',
      summary: 'Update asset and re-encrypt secret',
      params: uuidParamSchema,
      body: updateAssetRequestSchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/assets/{id}',
      tag: 'Vault',
      summary: 'Delete asset (+StepUp)',
      params: uuidParamSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/assets/{id}/reveal',
      tag: 'Vault',
      summary: 'Reveal decrypted secret (+StepUp)',
      params: uuidParamSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/assets/{id}/files',
      tag: 'Vault',
      summary: 'Upload encrypted attachment',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/assets/{id}/files/{fileId}',
      tag: 'Vault',
      summary: 'Download decrypted attachment (+StepUp)',
      params: assetFileParamsSchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/assets/{id}/files/{fileId}',
      tag: 'Vault',
      summary: 'Delete attachment',
      params: assetFileParamsSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/contacts',
      tag: 'Contacts',
      summary: 'List contacts',
      query: paginationQuerySchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/contacts',
      tag: 'Contacts',
      summary: 'Create contact and notify',
      body: createContactRequestSchema,
    },
    {
      method: 'patch' as const,
      path: '/api/v1/contacts/{id}',
      tag: 'Contacts',
      summary: 'Update contact',
      params: uuidParamSchema,
      body: updateContactRequestSchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/contacts/{id}',
      tag: 'Contacts',
      summary: 'Delete contact (blocked if claims exist)',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/me/designations',
      tag: 'Contacts',
      summary: 'List designations for verified email',
      query: paginationQuerySchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/assets/{id}/grants',
      tag: 'Grants',
      summary: 'List asset grants',
      params: uuidParamSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/assets/{id}/grants',
      tag: 'Grants',
      summary: 'Create asset release grant',
      params: uuidParamSchema,
      body: createGrantRequestSchema,
    },
    {
      method: 'patch' as const,
      path: '/api/v1/grants/{id}',
      tag: 'Grants',
      summary: 'Update asset grant',
      params: uuidParamSchema,
      body: updateGrantRequestSchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/grants/{id}',
      tag: 'Grants',
      summary: 'Delete asset grant (+StepUp)',
      params: uuidParamSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/claims',
      tag: 'Claims',
      summary: 'Create claim in DRAFT status',
      body: createClaimRequestSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/claims',
      tag: 'Claims',
      summary: 'List claims filed by current user',
      query: paginationQuerySchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/claims/{id}',
      tag: 'Claims',
      summary: 'Get claim detail',
      params: uuidParamSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/claims/{id}/documents',
      tag: 'Claims',
      summary: 'Upload encrypted verification document',
      params: uuidParamSchema,
    },
    {
      method: 'delete' as const,
      path: '/api/v1/claims/{id}/documents/{docId}',
      tag: 'Claims',
      summary: 'Delete verification document (DRAFT/NEEDS_INFO)',
      params: claimDocParamsSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/claims/{id}/submit',
      tag: 'Claims',
      summary: 'Submit claim for automated verification',
      params: uuidParamSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/claims/{id}/withdraw',
      tag: 'Claims',
      summary: 'Withdraw claim',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/verifier/claims',
      tag: 'Verifier',
      summary: 'List claims in verification queue',
      query: verifierQueueQuerySchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/verifier/claims/{id}',
      tag: 'Verifier',
      summary: 'Get full claim dossier for verifier',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/verifier/claims/{id}/documents/{docId}',
      tag: 'Verifier',
      summary: 'Download decrypted claim document for verifier',
      params: claimDocParamsSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/verifier/claims/{id}/approve',
      tag: 'Verifier',
      summary: 'Approve claim into WAITING_PERIOD (+StepUp)',
      params: uuidParamSchema,
      body: verifierApproveSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/verifier/claims/{id}/reject',
      tag: 'Verifier',
      summary: 'Reject claim (+StepUp)',
      params: uuidParamSchema,
      body: verifierDecisionNoteSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/verifier/claims/{id}/request-info',
      tag: 'Verifier',
      summary: 'Request more information from claimant',
      params: uuidParamSchema,
      body: verifierDecisionNoteSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/me/claims-against-me',
      tag: 'Claims',
      summary: 'List claims filed against caller account',
      query: paginationQuerySchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/claims/{id}/contest',
      tag: 'Claims',
      summary: 'Contest claim during WAITING_PERIOD (+StepUp)',
      params: uuidParamSchema,
      body: claimActionReasonSchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/claims/{id}/revoke',
      tag: 'Claims',
      summary: 'Revoke active incapacity releases (+StepUp)',
      params: uuidParamSchema,
      body: claimActionReasonSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/claims/{id}/evidence',
      tag: 'Claims',
      summary: 'Download official claim evidence PDF',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/releases',
      tag: 'Releases',
      summary: 'List released assets for caller verified email',
      query: paginationQuerySchema,
    },
    {
      method: 'post' as const,
      path: '/api/v1/releases/{id}/reveal',
      tag: 'Releases',
      summary: 'Decrypt and reveal released asset payload (+StepUp)',
      params: uuidParamSchema,
    },
    {
      method: 'get' as const,
      path: '/api/v1/releases/{id}/files/{fileId}',
      tag: 'Releases',
      summary: 'Download decrypted released attachment (+StepUp)',
      params: releaseFileParamsSchema,
    },
  ];

  for (const item of phase4Paths) {
    registry.registerPath({
      method: item.method,
      path: item.path,
      tags: [item.tag],
      security: [{ bearerAuth: [] }],
      summary: item.summary,
      request: {
        ...(item.params ? { params: item.params } : {}),
        ...(item.query ? { query: item.query } : {}),
        ...(item.body ? { body: { content: { 'application/json': { schema: item.body } } } } : {}),
      },
      responses: {
        200: { description: 'Success' },
      },
    });
  }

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

  router.get('/', declareAccess('PUBLIC'), (_req: Request, res: Response) => {
    res.status(200).json(spec);
  });

  router.get('/openapi.json', declareAccess('PUBLIC'), (_req: Request, res: Response) => {
    res.status(200).json(spec);
  });

  return router;
}
