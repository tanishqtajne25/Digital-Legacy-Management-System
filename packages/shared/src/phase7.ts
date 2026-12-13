import { z } from 'zod';
import { paginationQuerySchema } from './common.js';
import { triggerEventSchema } from './phase6.js';

export const claimStatusSchema = z.enum([
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_INFO',
  'WAITING_PERIOD',
  'CONTESTED',
  'RELEASED',
  'REJECTED',
  'WITHDRAWN',
  'EXPIRED',
  'REVOKED',
]);

export const documentTypeSchema = z.enum([
  'DEATH_CERTIFICATE',
  'MEDICAL_CERTIFICATE',
  'COURT_ORDER',
  'CLAIMANT_ID_PROOF',
]);

export const createClaimRequestSchema = z
  .object({
    contactId: z.string().uuid(),
    trigger: triggerEventSchema,
  })
  .strict();

export const claimDocParamsSchema = z
  .object({
    id: z.string().uuid(),
    docId: z.string().uuid(),
  })
  .strict();

export const verifierQueueQuerySchema = paginationQuerySchema.extend({
  status: claimStatusSchema.optional(),
});

export const verifierDecisionNoteSchema = z
  .object({
    decisionNote: z.string().trim().min(5).max(1000),
  })
  .strict();

export const verifierApproveSchema = z
  .object({
    decisionNote: z.string().trim().max(1000).optional(),
  })
  .strict()
  .optional();

export type ClaimStatusDto = z.infer<typeof claimStatusSchema>;
export type DocumentTypeDto = z.infer<typeof documentTypeSchema>;
export type CreateClaimRequest = z.infer<typeof createClaimRequestSchema>;
export type VerifierQueueQuery = z.infer<typeof verifierQueueQuerySchema>;
export type VerifierDecisionNoteRequest = z.infer<typeof verifierDecisionNoteSchema>;
export type VerifierApproveRequest = z.infer<typeof verifierApproveSchema>;
