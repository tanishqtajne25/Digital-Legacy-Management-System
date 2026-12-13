export type VerificationMethodValue = 'OCR' | 'QR' | 'SIGNATURE' | 'MANUAL';
export type VerificationResultValue = 'PASS' | 'FAIL' | 'INCONCLUSIVE';

export interface DocumentVerificationSummaryInput {
  readonly docId: string;
  readonly hasDuplicateContent: boolean;
  readonly verifications: readonly {
    readonly method: VerificationMethodValue;
    readonly result: VerificationResultValue;
    readonly confidence: number | null;
  }[];
}

export type AdvisoryStatus = 'STRONG_PASS' | 'NEEDS_REVIEW' | 'FLAGGED';

export interface ClaimVerificationSummary {
  readonly advisoryOnly: true;
  readonly advisoryStatus: AdvisoryStatus;
  readonly totalDocuments: number;
  readonly duplicateDocuments: number;
  readonly passCount: number;
  readonly failCount: number;
  readonly inconclusiveCount: number;
  readonly avgConfidence: number | null;
}

/**
 * Summarizes automated verification signals for the verifier UI (§6.4).
 * Pure function; never auto-approves claims.
 */
export function summarizeVerifications(
  docs: readonly DocumentVerificationSummaryInput[],
): ClaimVerificationSummary {
  let duplicateDocuments = 0;
  let passCount = 0;
  let failCount = 0;
  let inconclusiveCount = 0;
  let confidenceSum = 0;
  let confidenceCount = 0;

  for (const doc of docs) {
    if (doc.hasDuplicateContent) {
      duplicateDocuments += 1;
    }
    for (const v of doc.verifications) {
      if (v.result === 'PASS') {
        passCount += 1;
      } else if (v.result === 'FAIL') {
        failCount += 1;
      } else {
        inconclusiveCount += 1;
      }
      if (v.confidence !== null) {
        confidenceSum += v.confidence;
        confidenceCount += 1;
      }
    }
  }

  let advisoryStatus: AdvisoryStatus = 'NEEDS_REVIEW';
  if (failCount > 0 || duplicateDocuments > 0) {
    advisoryStatus = 'FLAGGED';
  } else if (passCount > 0) {
    advisoryStatus = 'STRONG_PASS';
  }

  return {
    advisoryOnly: true,
    advisoryStatus,
    totalDocuments: docs.length,
    duplicateDocuments,
    passCount,
    failCount,
    inconclusiveCount,
    avgConfidence:
      confidenceCount > 0 ? Math.round((confidenceSum / confidenceCount) * 1000) / 1000 : null,
  };
}
