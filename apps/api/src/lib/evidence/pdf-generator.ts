import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';

export interface EvidencePackageData {
  readonly claim: {
    readonly id: string;
    readonly trigger: string;
    readonly status: string;
    readonly ownerName: string;
    readonly ownerEmail: string;
    readonly claimantName: string;
    readonly claimantEmail: string;
    readonly createdAt: string;
    readonly submittedAt: string | null;
    readonly waitingPeriodEndsAt: string | null;
    readonly decidedAt: string | null;
    readonly decisionNote: string | null;
  };
  readonly documents: readonly {
    readonly id: string;
    readonly docType: string;
    readonly originalName: string;
    readonly sha256Hex: string;
    readonly uploadedAt: string;
    readonly verifications: readonly {
      readonly method: string;
      readonly result: string;
      readonly confidence: number | null;
      readonly createdAt: string;
    }[];
  }[];
  readonly releases: readonly {
    readonly id: string;
    readonly assetName: string;
    readonly availableFrom: string;
    readonly expiresAt: string | null;
    readonly revokedAt: string | null;
    readonly revokedReason: string | null;
  }[];
  readonly auditExcerpt: readonly {
    readonly id: string;
    readonly occurredAt: string;
    readonly action: string;
    readonly actorUserId: string | null;
    readonly prevHashHex: string;
    readonly hashHex: string;
  }[];
  readonly generatedAt: string;
}

/**
 * Generates an official, self-contained legal evidence-package PDF (§11 Phase 8)
 * summarising the claim, verified documents + hashes, release records, and audit hash-chain excerpt.
 */
export async function generateEvidencePdf(
  data: EvidencePackageData,
): Promise<{ readonly pdfBuffer: Buffer; readonly sha256: Buffer }> {
  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const chunks: Buffer[] = [];

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', (err: Error) => {
      reject(err);
    });

    doc.fontSize(16).text('Digital Legacy Platform — Legal Evidence Package', { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`Generated At (UTC): ${data.generatedAt}`);
    doc.moveDown(1);

    doc.fontSize(13).text('1. Claim Summary');
    doc.fontSize(10);
    doc.text(`Claim ID: ${data.claim.id}`);
    doc.text(`Trigger Event: ${data.claim.trigger}`);
    doc.text(`Current Status: ${data.claim.status}`);
    doc.text(`Owner: ${data.claim.ownerName} (${data.claim.ownerEmail})`);
    doc.text(`Claimant Contact: ${data.claim.claimantName} (${data.claim.claimantEmail})`);
    doc.text(`Created At: ${data.claim.createdAt}`);
    doc.text(`Submitted At: ${data.claim.submittedAt ?? 'N/A'}`);
    doc.text(`Waiting Period Ends At: ${data.claim.waitingPeriodEndsAt ?? 'N/A'}`);
    doc.text(`Decided At: ${data.claim.decidedAt ?? 'N/A'}`);
    if (data.claim.decisionNote) {
      doc.text(`Decision Note: ${data.claim.decisionNote}`);
    }
    doc.moveDown(1);

    doc.fontSize(13).text('2. Verification Documents & Hashes');
    doc.fontSize(10);
    if (data.documents.length === 0) {
      doc.text('No supporting documents attached.');
    } else {
      for (const item of data.documents) {
        doc.text(
          `- [${item.docType}] ${item.originalName} (id=${item.id}, uploaded=${item.uploadedAt})`,
        );
        doc.text(`  SHA-256: ${item.sha256Hex}`);
        for (const v of item.verifications) {
          const conf = v.confidence !== null ? `, confidence=${String(v.confidence)}` : '';
          doc.text(`  * ${v.method}: ${v.result}${conf} at ${v.createdAt}`);
        }
      }
    }
    doc.moveDown(1);

    doc.fontSize(13).text('3. Release Records');
    doc.fontSize(10);
    if (data.releases.length === 0) {
      doc.text('No releases generated for this claim.');
    } else {
      for (const rel of data.releases) {
        doc.text(`- Asset: ${rel.assetName} (releaseId=${rel.id})`);
        doc.text(`  Window: ${rel.availableFrom} -> ${rel.expiresAt ?? 'No expiry (Death grant)'}`);
        if (rel.revokedAt) {
          doc.text(`  Revoked At: ${rel.revokedAt} (${rel.revokedReason ?? 'Revoked'})`);
        }
      }
    }
    doc.moveDown(1);

    doc.fontSize(13).text('4. Audit Trail Excerpt (Hash-Chained)');
    doc.fontSize(9);
    if (data.auditExcerpt.length === 0) {
      doc.text('No audit records captured.');
    } else {
      for (const row of data.auditExcerpt) {
        doc.text(
          `#${row.id} [${row.occurredAt}] ${row.action} actor=${row.actorUserId ?? 'system'}`,
        );
        doc.text(`  prev=${row.prevHashHex}`);
        doc.text(`  hash=${row.hashHex}`);
      }
    }

    doc.end();
  });

  const sha256 = createHash('sha256').update(pdfBuffer).digest();
  return { pdfBuffer, sha256 };
}
