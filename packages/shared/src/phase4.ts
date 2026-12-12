import { z } from 'zod';
import { paginationQuerySchema } from './common.js';

export const roleNameSchema = z.enum(['USER', 'VERIFIER', 'ADMIN']);
export type RoleName = z.infer<typeof roleNameSchema>;

export const userStatusSchema = z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'LOCKED', 'DISABLED']);
export type UserStatusDto = z.infer<typeof userStatusSchema>;

export const adminMutableUserStatusSchema = z.enum(['ACTIVE', 'LOCKED', 'DISABLED']);

export const issuerKeyAlgSchema = z.enum(['ED25519', 'ECDSA_P256']);

export const uuidParamSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

export const userRoleParamsSchema = z
  .object({
    id: z.string().uuid(),
    role: z.enum(['VERIFIER', 'ADMIN']),
  })
  .strict();

export const updateMeRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(5).max(30).nullable().optional(),
    waitingPeriodDays: z.number().int().min(3).max(30).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.fullName !== undefined ||
      data.phone !== undefined ||
      data.waitingPeriodDays !== undefined,
    'At least one field must be provided',
  );

export const updateAdminUserStatusSchema = z
  .object({
    status: adminMutableUserStatusSchema,
  })
  .strict();

export const createTrustedIssuerSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    keyAlg: issuerKeyAlgSchema,
    publicKeyPem: z.string().trim().min(32).max(4096),
    isActive: z.boolean().optional(),
  })
  .strict();

export const updateTrustedIssuerSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    keyAlg: issuerKeyAlgSchema.optional(),
    publicKeyPem: z.string().trim().min(32).max(4096).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.keyAlg !== undefined ||
      data.publicKeyPem !== undefined ||
      data.isActive !== undefined,
    'At least one field must be provided',
  );

export const auditQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().regex(/^\d+$/).optional(),
    action: z.string().trim().min(1).max(100).optional(),
    entityType: z.string().trim().min(1).max(60).optional(),
    entityId: z.string().uuid().optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .strict();

export const adminAuditQuerySchema = auditQuerySchema.extend({
  actorUserId: z.string().uuid().optional(),
});

export const adminUsersQuerySchema = paginationQuerySchema.extend({
  status: userStatusSchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export const adminIssuersQuerySchema = paginationQuerySchema.extend({
  isActive: z.enum(['true', 'false']).optional(),
});

export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>;
export type UpdateAdminUserStatusRequest = z.infer<typeof updateAdminUserStatusSchema>;
export type CreateTrustedIssuerRequest = z.infer<typeof createTrustedIssuerSchema>;
export type UpdateTrustedIssuerRequest = z.infer<typeof updateTrustedIssuerSchema>;
export type AuditQuery = z.infer<typeof auditQuerySchema>;
export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>;
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type AdminIssuersQuery = z.infer<typeof adminIssuersQuerySchema>;
