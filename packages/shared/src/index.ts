import { z } from 'zod';
import './common.js';

export {
  ERROR_CODES,
  normalizedEmailSchema,
  paginationQuerySchema,
  type ErrorCode,
  type PaginationQuery,
} from './common.js';

export const problemFieldErrorSchema = z
  .object({
    field: z.string(),
    message: z.string(),
  })
  .strict();

export const problemDetailsSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int().min(400).max(599),
    detail: z.string(),
    code: z.string(),
    requestId: z.string(),
    errors: z.array(problemFieldErrorSchema).optional(),
  })
  .strict();

export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const healthStatusSchema = z
  .object({
    data: z
      .object({
        status: z.literal('ok'),
      })
      .strict(),
  })
  .strict();

export type HealthStatusDto = z.infer<typeof healthStatusSchema>;

export * from './auth.js';
export * from './phase4.js';
export * from './phase5.js';
export * from './phase6.js';
export * from './phase7.js';
export * from './phase8.js';
