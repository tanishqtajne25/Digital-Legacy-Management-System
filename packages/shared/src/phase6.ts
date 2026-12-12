import { z } from 'zod';
import { normalizedEmailSchema } from './common.js';

export const relationshipKindSchema = z.enum([
  'SPOUSE',
  'CHILD',
  'PARENT',
  'SIBLING',
  'OTHER_RELATIVE',
  'FRIEND',
  'LEGAL_REP',
]);

export const triggerEventSchema = z.enum(['DEATH', 'INCAPACITY']);

export const createContactRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: normalizedEmailSchema,
    relationship: relationshipKindSchema,
  })
  .strict();

export const updateContactRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: normalizedEmailSchema.optional(),
    relationship: relationshipKindSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.fullName !== undefined || data.email !== undefined || data.relationship !== undefined,
    'At least one field must be provided',
  );

export const createGrantRequestSchema = z
  .object({
    contactId: z.string().uuid(),
    trigger: triggerEventSchema,
    delayDays: z.number().int().min(0).max(3650).default(0),
    accessDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.trigger === 'DEATH' || (data.accessDays !== null && data.accessDays !== undefined),
    {
      path: ['accessDays'],
      message: 'accessDays is required for INCAPACITY trigger',
    },
  );

export const updateGrantRequestSchema = z
  .object({
    delayDays: z.number().int().min(0).max(3650).optional(),
    accessDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .strict()
  .refine(
    (data) => data.delayDays !== undefined || data.accessDays !== undefined,
    'At least one field must be provided',
  );

export type RelationshipKindDto = z.infer<typeof relationshipKindSchema>;
export type TriggerEventDto = z.infer<typeof triggerEventSchema>;
export type CreateContactRequest = z.infer<typeof createContactRequestSchema>;
export type UpdateContactRequest = z.infer<typeof updateContactRequestSchema>;
export type CreateGrantRequest = z.infer<typeof createGrantRequestSchema>;
export type UpdateGrantRequest = z.infer<typeof updateGrantRequestSchema>;
