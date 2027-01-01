import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DocumentType, VerificationMethod, VerificationResult } from '@prisma/client';
import jsQR from 'jsqr';
import sharp from 'sharp';
import { type Worker as TesseractWorker, createWorker } from 'tesseract.js';
import { z } from 'zod';

type JsQrDecoder = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
) => { readonly data: string } | null;

function resolveJsQr(): JsQrDecoder {
  const candidate = jsQR as unknown;
  if (typeof candidate === 'function') {
    return candidate as JsQrDecoder;
  }
  if (typeof candidate === 'object' && candidate !== null && 'default' in candidate) {
    const inner = candidate.default;
    if (typeof inner === 'function') {
      return inner as JsQrDecoder;
    }
  }
  throw new TypeError('Unable to resolve jsQR decoder function');
}

const decodeQr = resolveJsQr();

export interface TrustedIssuerKey {
  readonly id: string;
  readonly name: string;
  readonly keyAlg: string;
  readonly publicKeyPem: string;
}

export interface DocumentVerificationInput {
  readonly documentBytes: Buffer;
  readonly mimeType: string;
  readonly docType: DocumentType;
  readonly ownerFullName: string;
  readonly trustedIssuers: readonly TrustedIssuerKey[];
  readonly detachedSignatureBase64?: string | undefined;
}

export interface DocumentVerificationOutput {
  readonly method: VerificationMethod;
  readonly result: VerificationResult;
  readonly confidence: number | null;
  readonly issuerId: string | null;
  readonly details: Record<string, unknown>;
}

export interface DocumentVerifier {
  readonly method: VerificationMethod;
  verify(input: DocumentVerificationInput): Promise<DocumentVerificationOutput>;
}

const qrPayloadSchema = z
  .object({
    issuer: z.string().min(1),
    certNo: z.string().min(1),
    name: z.string().min(1),
    date: z.string().min(1),
    signature: z.string().min(1),
  })
  .strict();

function verifyIssuerSignature(
  issuer: TrustedIssuerKey,
  payloadBytes: Buffer,
  signatureBase64: string,
): boolean {
  try {
    const publicKey = createPublicKey(issuer.publicKeyPem);
    const sig = Buffer.from(signatureBase64, 'base64');
    if (issuer.keyAlg === 'ED25519') {
      return cryptoVerify(null, payloadBytes, publicKey, sig);
    }
    if (issuer.keyAlg === 'ECDSA_P256') {
      return cryptoVerify('sha256', payloadBytes, publicKey, sig);
    }
    return false;
  } catch {
    return false;
  }
}

export function buildSignedQrCanonicalPayload(data: {
  readonly issuer: string;
  readonly certNo: string;
  readonly name: string;
  readonly date: string;
}): Buffer {
  return Buffer.from(`${data.issuer}|${data.certNo}|${data.name}|${data.date}`, 'utf8');
}

function computeNameOverlapScore(extractedText: string, ownerFullName: string): number {
  const normalizedText = extractedText.toLowerCase();
  const tokens = ownerFullName
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return 0;
  }
  const matched = tokens.filter((t) => normalizedText.includes(t));
  return Math.round((matched.length / tokens.length) * 1000) / 1000;
}

export type OcrTextExtractor = (bytes: Buffer, mimeType: string) => Promise<string>;

let ocrCacheDirPromise: Promise<string> | null = null;
let sharedOcrWorker: TesseractWorker | null = null;
let ocrQueue: Promise<void> = Promise.resolve();

function getPrivateOcrCacheDir(): Promise<string> {
  if (!ocrCacheDirPromise) {
    const prefix = path.join(os.tmpdir(), 'legacy-ocr-');
    ocrCacheDirPromise = mkdtemp(prefix);
  }
  return ocrCacheDirPromise;
}

function runSerializedOcr<T>(task: () => Promise<T>): Promise<T> {
  const result = ocrQueue.then(task, task);
  ocrQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function getSharedOcrWorker(): Promise<TesseractWorker> {
  if (!sharedOcrWorker) {
    const cachePath = await getPrivateOcrCacheDir();
    // Second argument is Tesseract OCR engine mode (1 = LSTM_ONLY), not worker count.
    // Single shared worker + runSerializedOcr enforces a strict one-worker limit and serializes cache init.
    sharedOcrWorker = await createWorker('eng', 1, { cachePath });
  }
  return sharedOcrWorker;
}

async function resetSharedOcrWorker(): Promise<void> {
  const worker = sharedOcrWorker;
  sharedOcrWorker = null;
  if (worker) {
    await worker.terminate().catch(() => undefined);
  }
}

async function defaultOcrExtractor(bytes: Buffer, mimeType: string): Promise<string> {
  if (mimeType === 'application/pdf') {
    // Lightweight text extraction for PDFs without running Tesseract directly on PDF container bytes
    return bytes.toString('latin1').replace(/[^\x20-\x7E\n]/g, ' ');
  }

  return runSerializedOcr(async () => {
    const worker = await getSharedOcrWorker();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timeout')), 20_000);
      });
      const res = await Promise.race([worker.recognize(bytes), timeoutPromise]);
      return res.data.text;
    } catch (err: unknown) {
      await resetSharedOcrWorker();
      throw err;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  });
}

/**
 * OCR DocumentVerifier strategy (§6.4, SEC-FILE-06: executed only in background worker).
 */
export class OcrDocumentVerifier implements DocumentVerifier {
  public readonly method = 'OCR' as const;
  private readonly extractText: OcrTextExtractor;

  public constructor(extractText: OcrTextExtractor = defaultOcrExtractor) {
    this.extractText = extractText;
  }

  public async verify(input: DocumentVerificationInput): Promise<DocumentVerificationOutput> {
    try {
      const text = await this.extractText(input.documentBytes, input.mimeType);
      const certMatch =
        /(?:cert(?:ificate)?|reg(?:istration)?)\s*(?:no\.?|#|:)\s*([A-Z0-9/-]{4,32})/i.exec(text);
      const dateMatch = /(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})/.exec(text);
      const confidence = computeNameOverlapScore(text, input.ownerFullName);

      return {
        method: 'OCR',
        result: confidence >= 0.7 ? 'PASS' : 'INCONCLUSIVE',
        confidence,
        issuerId: null,
        details: {
          extractedCertNo: certMatch?.[1] ?? null,
          extractedDate: dateMatch?.[1] ?? null,
          nameOverlapScore: confidence,
          textLength: text.length,
        },
      };
    } catch (err: unknown) {
      return {
        method: 'OCR',
        result: 'INCONCLUSIVE',
        confidence: 0,
        issuerId: null,
        details: { error: err instanceof Error ? err.message : 'OCR failed' },
      };
    }
  }
}

/**
 * Signed-QR DocumentVerifier strategy (§6.4): decodes PNG/JPEG QR and verifies issuer signature.
 */
export class QrDocumentVerifier implements DocumentVerifier {
  public readonly method = 'QR' as const;

  public async verify(input: DocumentVerificationInput): Promise<DocumentVerificationOutput> {
    if (input.mimeType === 'application/pdf') {
      return {
        method: 'QR',
        result: 'INCONCLUSIVE',
        confidence: null,
        issuerId: null,
        details: { reason: 'PDF QR extraction not supported; image QR required' },
      };
    }

    try {
      const { data, info } = await sharp(input.documentBytes)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const decoded = decodeQr(new Uint8ClampedArray(data), info.width, info.height);
      if (!decoded) {
        return {
          method: 'QR',
          result: 'INCONCLUSIVE',
          confidence: null,
          issuerId: null,
          details: { reason: 'No QR code detected in image' },
        };
      }

      const parsedJson: unknown = JSON.parse(decoded.data);
      const parsed = qrPayloadSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return {
          method: 'QR',
          result: 'FAIL',
          confidence: 0,
          issuerId: null,
          details: { reason: 'QR payload does not match expected schema' },
        };
      }

      const issuer = input.trustedIssuers.find((i) => i.name === parsed.data.issuer);
      if (!issuer) {
        return {
          method: 'QR',
          result: 'FAIL',
          confidence: 0,
          issuerId: null,
          details: {
            reason: 'Issuer not found in active trusted-issuer registry',
            issuer: parsed.data.issuer,
          },
        };
      }

      const canonical = buildSignedQrCanonicalPayload(parsed.data);
      const sigOk = verifyIssuerSignature(issuer, canonical, parsed.data.signature);

      return {
        method: 'QR',
        result: sigOk ? 'PASS' : 'FAIL',
        confidence: sigOk ? 1 : 0,
        issuerId: issuer.id,
        details: {
          issuer: issuer.name,
          certNo: parsed.data.certNo,
          name: parsed.data.name,
          date: parsed.data.date,
          signatureValid: sigOk,
        },
      };
    } catch (err: unknown) {
      return {
        method: 'QR',
        result: 'FAIL',
        confidence: 0,
        issuerId: null,
        details: { reason: err instanceof Error ? err.message : 'Invalid QR image or JSON' },
      };
    }
  }
}

/**
 * Detached signature DocumentVerifier strategy (§6.4).
 */
export class SignatureDocumentVerifier implements DocumentVerifier {
  public readonly method = 'SIGNATURE' as const;

  public async verify(input: DocumentVerificationInput): Promise<DocumentVerificationOutput> {
    await Promise.resolve();
    if (!input.detachedSignatureBase64) {
      return {
        method: 'SIGNATURE',
        result: 'INCONCLUSIVE',
        confidence: null,
        issuerId: null,
        details: { reason: 'No detached issuer signature provided' },
      };
    }

    for (const issuer of input.trustedIssuers) {
      if (verifyIssuerSignature(issuer, input.documentBytes, input.detachedSignatureBase64)) {
        return {
          method: 'SIGNATURE',
          result: 'PASS',
          confidence: 1,
          issuerId: issuer.id,
          details: { issuer: issuer.name },
        };
      }
    }

    return {
      method: 'SIGNATURE',
      result: 'FAIL',
      confidence: 0,
      issuerId: null,
      details: { reason: 'Detached signature failed verification against active trusted issuers' },
    };
  }
}

export class FakeDocumentVerifier implements DocumentVerifier {
  public readonly method: VerificationMethod;
  private readonly fixedResult: VerificationResult;

  public constructor(method: VerificationMethod = 'OCR', fixedResult: VerificationResult = 'PASS') {
    this.method = method;
    this.fixedResult = fixedResult;
  }

  public async verify(_input: DocumentVerificationInput): Promise<DocumentVerificationOutput> {
    await Promise.resolve();
    return {
      method: this.method,
      result: this.fixedResult,
      confidence: this.fixedResult === 'PASS' ? 0.95 : null,
      issuerId: null,
      details: { syntheticFake: true },
    };
  }
}
