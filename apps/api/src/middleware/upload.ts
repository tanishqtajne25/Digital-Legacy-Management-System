import path from 'node:path';
import type { RequestHandler } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import multer from 'multer';
import { ValidationError } from '../lib/errors.js';

export const ASSET_ALLOWED_MIME_TYPES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

export const CLAIM_ALLOWED_MIME_TYPES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

/**
 * Creates a memory-buffered single-file upload middleware with hard size cap (SEC-FILE-02).
 */
export function createSingleFileUploadMiddleware(maxUploadMb: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxUploadMb * 1024 * 1024,
      files: 1,
      fields: 10,
    },
  });
  return upload.single('file');
}

export function sanitizeOriginalFileName(rawName: string): string {
  const base = path
    .basename(rawName)
    .replace(/[^\w.\- ()]/g, '_')
    .trim();
  const cleaned = base.length > 0 ? base : 'upload.bin';
  return cleaned.slice(0, 200);
}

/**
 * Verifies magic bytes against declared MIME type and allow-list (SEC-FILE-01).
 */
export async function verifyAllowedUploadFile(
  file: Express.Multer.File | undefined,
  allowedMimeTypes: ReadonlySet<string>,
): Promise<{ readonly buffer: Buffer; readonly mimeType: string; readonly originalName: string }> {
  if (!file || file.buffer.length === 0) {
    throw new ValidationError([{ field: 'file', message: 'A non-empty file is required' }]);
  }

  const declaredMime = file.mimetype.toLowerCase().split(';')[0]?.trim() ?? '';
  if (!allowedMimeTypes.has(declaredMime)) {
    throw new ValidationError([{ field: 'file', message: 'Unsupported file MIME type' }]);
  }

  const detected = await fileTypeFromBuffer(file.buffer);

  if (declaredMime === 'text/plain') {
    if (detected !== undefined || file.buffer.includes(0x00)) {
      throw new ValidationError([
        { field: 'file', message: 'File content does not match text/plain' },
      ]);
    }
    return {
      buffer: file.buffer,
      mimeType: 'text/plain',
      originalName: sanitizeOriginalFileName(file.originalname),
    };
  }

  const isDocxZipMatch =
    declaredMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' &&
    (detected?.mime === declaredMime || detected?.mime === 'application/zip');

  if (!detected || (detected.mime !== declaredMime && !isDocxZipMatch)) {
    throw new ValidationError([
      { field: 'file', message: 'File magic bytes do not match declared Content-Type' },
    ]);
  }

  return {
    buffer: file.buffer,
    mimeType: declaredMime,
    originalName: sanitizeOriginalFileName(file.originalname),
  };
}
