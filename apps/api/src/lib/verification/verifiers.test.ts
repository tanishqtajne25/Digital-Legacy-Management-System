import { generateKeyPairSync, sign } from 'node:crypto';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  type DocumentVerifier,
  FakeDocumentVerifier,
  OcrDocumentVerifier,
  QrDocumentVerifier,
  SignatureDocumentVerifier,
  buildSignedQrCanonicalPayload,
} from './verifiers.js';

function runVerifierContractTests(name: string, createVerifier: () => DocumentVerifier): void {
  describe(`DocumentVerifier contract: ${name}`, () => {
    it('returns a valid DocumentVerificationOutput shape without throwing', async () => {
      const verifier = createVerifier();
      const output = await verifier.verify({
        documentBytes: Buffer.from('non-image-sample', 'utf8'),
        mimeType: 'application/pdf',
        docType: 'DEATH_CERTIFICATE',
        ownerFullName: 'Aarav Demo Owner',
        trustedIssuers: [],
      });
      expect(output.method).toBe(verifier.method);
      expect(['PASS', 'FAIL', 'INCONCLUSIVE']).toContain(output.result);
    });
  });
}

runVerifierContractTests('FakeDocumentVerifier', () => new FakeDocumentVerifier('OCR', 'PASS'));
runVerifierContractTests(
  'OcrDocumentVerifier',
  () =>
    new OcrDocumentVerifier(async () =>
      Promise.resolve('Certificate No: CERT-101 Aarav Demo Owner 2026-12-01'),
    ),
);
runVerifierContractTests('QrDocumentVerifier', () => new QrDocumentVerifier());
runVerifierContractTests('SignatureDocumentVerifier', () => new SignatureDocumentVerifier());

describe('QrDocumentVerifier signed QR verification (Phase 7 DoD)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const issuer = {
    id: 'issuer-uuid-1',
    name: 'Synthetic Municipal Registrar',
    keyAlg: 'ED25519',
    publicKeyPem: publicKey,
  };

  it('passes valid signed QR from trusted issuer and fails tampered payload', async () => {
    const verifier = new QrDocumentVerifier();
    const fields = {
      issuer: issuer.name,
      certNo: 'DC-2026-0042',
      name: 'Aarav Demo Owner',
      date: '2026-12-01',
    };
    const canonical = buildSignedQrCanonicalPayload(fields);
    const signature = sign(null, canonical, privateKey).toString('base64');

    const validQrPng = await QRCode.toBuffer(JSON.stringify({ ...fields, signature }), {
      type: 'png',
      width: 240,
    });
    const validRes = await verifier.verify({
      documentBytes: validQrPng,
      mimeType: 'image/png',
      docType: 'DEATH_CERTIFICATE',
      ownerFullName: 'Aarav Demo Owner',
      trustedIssuers: [issuer],
    });
    expect(validRes.result).toBe('PASS');
    expect(validRes.issuerId).toBe(issuer.id);

    // Tamper certNo in QR payload while keeping old signature -> must FAIL
    const tamperedQrPng = await QRCode.toBuffer(
      JSON.stringify({ ...fields, certNo: 'DC-2026-9999', signature }),
      { type: 'png', width: 240 },
    );
    const tamperedRes = await verifier.verify({
      documentBytes: tamperedQrPng,
      mimeType: 'image/png',
      docType: 'DEATH_CERTIFICATE',
      ownerFullName: 'Aarav Demo Owner',
      trustedIssuers: [issuer],
    });
    expect(tamperedRes.result).toBe('FAIL');

    // Blank image with no QR -> INCONCLUSIVE
    const blankPng = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const noQrRes = await verifier.verify({
      documentBytes: blankPng,
      mimeType: 'image/png',
      docType: 'DEATH_CERTIFICATE',
      ownerFullName: 'Aarav Demo Owner',
      trustedIssuers: [issuer],
    });
    expect(noQrRes.result).toBe('INCONCLUSIVE');
  });
});
