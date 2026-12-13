import { z } from 'zod';

export const assetSecretPayloadSchema = z
  .union([
    z.string().min(1).max(32_768),
    z
      .record(
        z.string().min(1).max(64),
        z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()]),
      )
      .refine(
        (obj) => Object.keys(obj).length > 0 && Object.keys(obj).length <= 50,
        'Secret object must contain 1 to 50 fields',
      ),
  ])
  .refine(
    (val) => new TextEncoder().encode(JSON.stringify(val)).byteLength <= 65_536,
    'Secret payload exceeds 64 KB limit',
  );

export const createAssetRequestSchema = z
  .object({
    categoryId: z.number().int().min(1).max(32_767),
    name: z.string().trim().min(1).max(120),
    secret: assetSecretPayloadSchema,
  })
  .strict();

export const updateAssetRequestSchema = z
  .object({
    categoryId: z.number().int().min(1).max(32_767).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    secret: assetSecretPayloadSchema.optional(),
  })
  .strict()
  .refine(
    (data) => data.categoryId !== undefined || data.name !== undefined || data.secret !== undefined,
    'At least one field must be provided',
  );

export const assetFileParamsSchema = z
  .object({
    id: z.string().uuid(),
    fileId: z.string().uuid(),
  })
  .strict();

export type AssetSecretPayload = z.infer<typeof assetSecretPayloadSchema>;
export type CreateAssetRequest = z.infer<typeof createAssetRequestSchema>;
export type UpdateAssetRequest = z.infer<typeof updateAssetRequestSchema>;
