import type { Prisma, PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { evaluateClaimTransition } from '../domain/claim-state-machine.js';
import type { AuditLogger } from '../lib/audit/audit-logger.js';
import type { Clock } from '../lib/clock.js';
import { type KeyWrapper, decryptWithKek } from '../lib/crypto/index.js';
import type { StorageService } from '../lib/storage/storage-service.js';
import type { DocumentVerifier } from '../lib/verification/verifiers.js';

export interface VerifyDocumentJobDeps {
  readonly claimId: string;
  readonly prisma: PrismaClient;
  readonly storage: StorageService;
  readonly keyWrapper: KeyWrapper;
  readonly verifiers: readonly DocumentVerifier[];
  readonly audit: AuditLogger;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Background worker job (`verify-document`, §6.4 & §10.2, SEC-FILE-06):
 * decrypts claim documents, runs all DocumentVerifier strategies, stores results, and advances SUBMITTED -> UNDER_REVIEW.
 */
export async function processVerifyDocumentJob(deps: VerifyDocumentJobDeps): Promise<void> {
  const claim = await deps.prisma.claim.findUnique({
    where: { id: deps.claimId },
    select: {
      id: true,
      status: true,
      contact: {
        select: {
          owner: { select: { fullName: true } },
        },
      },
      documents: {
        select: {
          id: true,
          docType: true,
          mimeType: true,
          storageKey: true,
          wrappedDek: true,
          cryptoVersion: true,
        },
      },
    },
  });

  if (!claim || claim.status !== 'SUBMITTED') {
    return;
  }

  const transition = evaluateClaimTransition('SUBMITTED', 'VERIFY_DONE', 'SYSTEM');
  if (!transition.ok) {
    return;
  }

  const activeIssuers = await deps.prisma.trustedIssuer.findMany({
    where: { isActive: true },
    select: { id: true, name: true, keyAlg: true, publicKeyPem: true },
  });

  const verificationRows: {
    readonly claimDocumentId: string;
    readonly method: 'OCR' | 'QR' | 'SIGNATURE';
    readonly result: 'PASS' | 'FAIL' | 'INCONCLUSIVE';
    readonly confidence: number | null;
    readonly issuerId: string | null;
    readonly details: Prisma.InputJsonValue;
  }[] = [];

  for (const doc of claim.documents) {
    try {
      const ciphertext = await deps.storage.get(doc.storageKey);
      const plaintext = decryptWithKek({
        keyWrapper: deps.keyWrapper,
        kekVersion: doc.cryptoVersion,
        wrappedDek: Buffer.from(doc.wrappedDek),
        ciphertext,
        ownerId: claim.id,
        entityId: doc.id,
        purpose: 'claim_doc',
      });

      for (const verifier of deps.verifiers) {
        if (
          verifier.method !== 'OCR' &&
          verifier.method !== 'QR' &&
          verifier.method !== 'SIGNATURE'
        ) {
          continue;
        }
        const res = await verifier.verify({
          documentBytes: plaintext,
          mimeType: doc.mimeType,
          docType: doc.docType,
          ownerFullName: claim.contact.owner.fullName,
          trustedIssuers: activeIssuers,
        });
        verificationRows.push({
          claimDocumentId: doc.id,
          method: verifier.method,
          result: res.result,
          confidence: res.confidence,
          issuerId: res.issuerId,
          details: res.details as Prisma.InputJsonValue,
        });
      }

      plaintext.fill(0);
    } catch (err: unknown) {
      deps.logger.error({ claimId: claim.id, docId: doc.id, err }, 'Document verification failed');
    }
  }

  await deps.prisma.$transaction(async (tx) => {
    const updated = await tx.claim.updateMany({
      where: { id: claim.id, status: 'SUBMITTED' },
      data: { status: transition.nextStatus },
    });
    if (updated.count !== 1) {
      return;
    }

    if (verificationRows.length > 0) {
      await tx.documentVerification.createMany({
        data: verificationRows.map((v) => ({
          claimDocumentId: v.claimDocumentId,
          method: v.method,
          result: v.result,
          confidence: v.confidence,
          issuerId: v.issuerId,
          details: v.details,
          verifiedBy: null,
        })),
      });
    }

    await deps.audit.record(tx, {
      actorUserId: null,
      action: 'claim.verification_completed',
      entityType: 'claim',
      entityId: claim.id,
      metadata: {
        checksRun: verificationRows.length,
        nextStatus: transition.nextStatus,
      },
    });
  });
}
