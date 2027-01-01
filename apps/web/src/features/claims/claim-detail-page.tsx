import { type DocumentTypeDto, documentTypeSchema } from '@legacy/shared';
import { ArrowLeft, Download, FileUp, Send, Trash2 } from 'lucide-react';
import { type ChangeEvent, type ReactElement, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { ClaimTimeline } from '../../components/shared/claim-timeline.js';
import {
  ClaimStatusBadge,
  TriggerBadge,
  VerificationSignalBadge,
} from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import { ConfirmDialog } from '../../components/ui/dialog.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Select,
  Spinner,
} from '../../components/ui/primitives.js';
import {
  useClaimDetail,
  useDeleteClaimDocument,
  useDownloadEvidence,
  useSubmitClaim,
  useUploadClaimDocument,
  useWithdrawClaim,
} from './hooks.js';

export function ClaimDetailPage(): ReactElement {
  const { id = '' } = useParams<{ id: string }>();
  const query = useClaimDetail(id);
  const uploadDoc = useUploadClaimDocument(id);
  const deleteDoc = useDeleteClaimDocument(id);
  const submitClaim = useSubmitClaim(id);
  const withdrawClaim = useWithdrawClaim(id);
  const downloadEvidence = useDownloadEvidence();

  const [docType, setDocType] = useState<DocumentTypeDto>('DEATH_CERTIFICATE');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await uploadDoc.mutateAsync({ docType, file });
      toast.success(`Uploaded ${file.name}`);
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Upload failed.');
    }
  };

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner label="Loading claim details..." />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/claims">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Claims
          </Link>
        </Button>
        <AlertBanner tone="danger">
          {query.error instanceof Error ? query.error.message : 'Claim not found.'}
        </AlertBanner>
      </div>
    );
  }

  const claim = query.data;
  const canEditDocs = claim.status === 'DRAFT' || claim.status === 'NEEDS_INFO';
  const canWithdraw =
    claim.status === 'DRAFT' || claim.status === 'SUBMITTED' || claim.status === 'NEEDS_INFO';
  const hasEvidence =
    claim.status === 'RELEASED' ||
    claim.status === 'CONTESTED' ||
    claim.status === 'EXPIRED' ||
    claim.status === 'REVOKED' ||
    claim.status === 'REJECTED';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link to="/claims">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Claims
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                Claim #{claim.id.slice(0, 8)}
              </h1>
              <TriggerBadge trigger={claim.trigger} />
              <ClaimStatusBadge status={claim.status} />
            </div>
            <p className="text-xs text-slate-600">Account Owner: {claim.ownerName}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasEvidence ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloadEvidence.isPending}
              onClick={() =>
                void downloadEvidence
                  .mutateAsync(claim.id)
                  .catch((err: unknown) =>
                    toast.error(err instanceof ApiError ? err.detail : 'Evidence unavailable.'),
                  )
              }
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download Evidence PDF
            </Button>
          ) : null}

          {canEditDocs ? (
            <Button
              type="button"
              size="sm"
              disabled={submitClaim.isPending || (claim.documents?.length ?? 0) === 0}
              onClick={() =>
                void submitClaim
                  .mutateAsync()
                  .then(() => toast.success('Claim submitted for verification!'))
                  .catch((err: unknown) =>
                    toast.error(err instanceof ApiError ? err.detail : 'Submission failed.'),
                  )
              }
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Submit for Review
            </Button>
          ) : null}

          {canWithdraw ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmWithdraw(true)}
            >
              Withdraw
            </Button>
          ) : null}
        </div>
      </div>

      {claim.status === 'NEEDS_INFO' && claim.decisionNote ? (
        <AlertBanner tone="warning" title="Verifier Requested Additional Information">
          {claim.decisionNote}
        </AlertBanner>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          {canEditDocs ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Upload Official Document</CardTitle>
                <CardDescription>
                  Accepted formats: PDF, PNG, JPEG (max 10 MB). Encrypted on upload and scanned.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="claim-doc-type">Document Type</Label>
                  <Select
                    id="claim-doc-type"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as DocumentTypeDto)}
                  >
                    {documentTypeSchema.options.map((t) => (
                      <option key={t} value={t}>
                        {t.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="flex items-end">
                  <label className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700">
                    <FileUp className="h-4 w-4" aria-hidden="true" />
                    <span>{uploadDoc.isPending ? 'Encrypting & Uploading...' : 'Choose File'}</span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                      className="sr-only"
                      disabled={uploadDoc.isPending}
                      onChange={(e) => void handleFileUpload(e)}
                    />
                  </label>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Submitted Documents ({String(claim.documents?.length ?? 0)})
              </CardTitle>
              <CardDescription>
                Automated verification signals (OCR, QR, signature) assist the human verifier.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {(claim.documents?.length ?? 0) === 0 ? (
                <p className="text-xs text-slate-600">No documents uploaded yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {(claim.documents ?? []).map((doc) => (
                    <li key={doc.id} className="space-y-2 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{doc.originalName}</p>
                          <p className="text-xs text-slate-600">
                            {doc.docType.replaceAll('_', ' ')} · {doc.sizeBytes} bytes
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {doc.hasDuplicateContent ? (
                            <Badge variant="danger">Duplicate File Hash</Badge>
                          ) : null}
                          {canEditDocs ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove ${doc.originalName}`}
                              onClick={() =>
                                void deleteDoc
                                  .mutateAsync(doc.id)
                                  .then(() => toast.success(`Removed ${doc.originalName}`))
                                  .catch((err: unknown) =>
                                    toast.error(
                                      err instanceof ApiError
                                        ? err.detail
                                        : 'Failed to remove document.',
                                    ),
                                  )
                              }
                            >
                              <Trash2 className="h-4 w-4 text-red-500" aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {doc.verifications.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {doc.verifications.map((v) => (
                            <div
                              key={v.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs"
                            >
                              <span className="font-semibold text-slate-700">{v.method}</span>
                              <VerificationSignalBadge result={v.result} />
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Claim Lifecycle &amp; Next Steps</CardTitle>
            <CardDescription>What happens at each stage of your claim.</CardDescription>
          </CardHeader>
          <CardContent>
            <ClaimTimeline
              status={claim.status}
              trigger={claim.trigger}
              createdAt={claim.createdAt}
              submittedAt={claim.submittedAt}
              waitingPeriodEndsAt={claim.waitingPeriodEndsAt}
              decidedAt={claim.decidedAt}
              decisionNote={claim.decisionNote}
            />
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmWithdraw}
        onOpenChange={setConfirmWithdraw}
        title="Withdraw Claim?"
        description="Withdrawing closes this claim before verification completes."
        confirmLabel="Withdraw Claim"
        destructive
        isPending={withdrawClaim.isPending}
        onConfirm={async () => {
          try {
            await withdrawClaim.mutateAsync();
            toast.info('Claim withdrawn.');
          } catch (err: unknown) {
            toast.error(err instanceof ApiError ? err.detail : 'Failed to withdraw claim.');
          } finally {
            setConfirmWithdraw(false);
          }
        }}
      />
    </div>
  );
}
