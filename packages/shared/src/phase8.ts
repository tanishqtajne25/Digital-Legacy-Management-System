import { z } from 'zod';

export const claimActionReasonSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000).optional(),
  })
  .strict()
  .optional();

export const releaseFileParamsSchema = z
  .object({
    id: z.string().uuid(),
    fileId: z.string().uuid(),
  })
  .strict();

export type ClaimActionReasonRequest = z.infer<typeof claimActionReasonSchema>;
export type ReleaseFileParams = z.infer<typeof releaseFileParamsSchema>;
