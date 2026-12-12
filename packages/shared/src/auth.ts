import { z } from 'zod';
import { normalizedEmailSchema } from './common.js';

export const totpCodeSchema = z.string().regex(/^\d{6}$/, 'Must be a 6-digit code');

export const registerRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1).max(128),
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(5).max(30).optional(),
  })
  .strict();

export const verifyEmailRequestSchema = z
  .object({
    token: z.string().min(16).max(256),
  })
  .strict();

export const loginRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();

export const loginMfaRequestSchema = z
  .object({
    mfaToken: z.string().min(16).max(256),
    code: totpCodeSchema.optional(),
    recoveryCode: z.string().trim().min(8).max(32).optional(),
  })
  .strict()
  .refine(
    (data) => Boolean(data.code) !== Boolean(data.recoveryCode),
    'Provide either a 6-digit TOTP code or a recovery code',
  );

export const forgotPasswordRequestSchema = z
  .object({
    email: normalizedEmailSchema,
  })
  .strict();

export const resetPasswordRequestSchema = z
  .object({
    token: z.string().min(16).max(256),
    newPassword: z.string().min(1).max(128),
  })
  .strict();

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(1).max(128),
  })
  .strict();

export const stepUpRequestSchema = z
  .object({
    code: totpCodeSchema.optional(),
    password: z.string().min(1).max(128).optional(),
  })
  .strict()
  .refine(
    (data) => Boolean(data.code) !== Boolean(data.password),
    'Provide either a 6-digit TOTP code or your password',
  );

export const mfaEnableRequestSchema = z
  .object({
    code: totpCodeSchema,
  })
  .strict();

export const emptyBodySchema = z.object({}).strict().optional();

export const genericMessageResponseSchema = z
  .object({
    data: z
      .object({
        message: z.string(),
      })
      .strict(),
  })
  .strict();

export const accessTokenResponseSchema = z
  .object({
    data: z
      .object({
        accessToken: z.string(),
      })
      .strict(),
  })
  .strict();

export const loginResponseSchema = z
  .object({
    data: z.union([
      z
        .object({
          mfaRequired: z.literal(true),
          mfaToken: z.string(),
        })
        .strict(),
      z
        .object({
          mfaRequired: z.literal(false),
          mfaSetupRequired: z.literal(true),
          accessToken: z.string(),
        })
        .strict(),
    ]),
  })
  .strict();

export const mfaSetupResponseSchema = z
  .object({
    data: z
      .object({
        otpauthUri: z.string(),
        qrDataUrl: z.string(),
      })
      .strict(),
  })
  .strict();

export const recoveryCodesResponseSchema = z
  .object({
    data: z
      .object({
        recoveryCodes: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

export const mfaEnableResponseSchema = z
  .object({
    data: z
      .object({
        accessToken: z.string(),
        recoveryCodes: z.array(z.string()),
      })
      .strict(),
  })
  .strict();

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type LoginMfaRequest = z.infer<typeof loginMfaRequestSchema>;
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export type StepUpRequest = z.infer<typeof stepUpRequestSchema>;
export type MfaEnableRequest = z.infer<typeof mfaEnableRequestSchema>;
