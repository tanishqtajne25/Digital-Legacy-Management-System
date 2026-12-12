import pino, { type DestinationStream, type Logger } from 'pino';

export const REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  '*.password',
  '*.*.password',
  'passwordHash',
  '*.passwordHash',
  'token',
  '*.token',
  '*.*.token',
  'refreshToken',
  '*.refreshToken',
  'accessToken',
  '*.accessToken',
  'mfaToken',
  '*.mfaToken',
  'authorization',
  '*.authorization',
  'cookie',
  '*.cookie',
  'secret',
  '*.secret',
  '*.*.secret',
  'secretEnc',
  '*.secretEnc',
  'secret_enc',
  '*.secret_enc',
  'ciphertext',
  '*.ciphertext',
  '*.*.ciphertext',
  'wrappedDek',
  '*.wrappedDek',
  'wrappedVaultKey',
  '*.wrappedVaultKey',
  'otp',
  '*.otp',
  '*.*.otp',
];

export interface LoggerOptions {
  readonly level: string;
  readonly destination?: DestinationStream | undefined;
}

/**
 * Creates a structured JSON logger with SEC-LOG-01 secret redaction.
 */
export function createLogger(options: LoggerOptions): Logger {
  const pinoOptions: pino.LoggerOptions = {
    level: options.level,
    redact: {
      paths: [...REDACT_PATHS],
      censor: '[REDACTED]',
    },
    formatters: {
      level: (label) => ({ level: label }),
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions);
}
