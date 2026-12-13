import { ArrowLeft, CheckCircle2, Download, MessageSquareWarning, XCircle } from 'lucide-react';
import { type ReactElement, useState } from 'react';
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
  Spinner,
  Textarea,
} from '../../components/ui/primitives.js';
import {
  useApproveClaim,
  useDownloadVerifierDoc,
  useRejectClaim,
  useRequestMoreInfo,
  useVerifierDetail,
} from './hooks.js';

export function VerifierDetailPage(): ReactElement {
  const { id = '' } = useParams<{ id: string }>();
  const query = useVerifierDetail(id);
  const downloadDoc = useDownloadVerifierDoc(id);
  const approveClaim = useApproveClaim(id);
  const rejectClaim = useRejectClaim(id);
  const requestInfo = useRequestMoreInfo(id);

  const [decisionNote, setDecisionNote] = useState('');
  const [confirmDecision, setConfirmDecision] = useState<'approve' | 'reject' | null>(null);

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner label="Loading claim verification dossier..." />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/verifier/queue">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Queue
          </Link>
        </Button>
        <AlertBanner tone="danger">
          {query.error instanceof Error ? query.error.message : 'Claim dossier unavailable.'}
        </AlertBanner>
      </div>
    );
  }

  const claim = query.data;
  const canDecide = claim.status === 'UNDER_REVIEW';
  const summary = claim.verificationSummary;

  const handleRequestInfo = async (): Promise<void> => {
    if (decisionNote.trim().length < 5) {
      toast.error('Enter at least 5 characters explaining what additional evidence is needed.');
      return;
    }
    try {
      await requestInfo.mutateAsync(decisionNote.trim());
      setDecisionNote('');
      toast.success('Claim returned to claimant for more information.');
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Request failed.');
    }
  };

  const handleConfirmDecision = async (): Promise<void> => {
    if (!confirmDecision) return;
    try {
      if (confirmDecision === 'approve') {
        await approveClaim.mutateAsync({
          decisionNote: decisionNote.trim() || undefined,
        });
        toast.success('Claim approved into mandatory owner waiting period.');
      } else {
        await rejectClaim.mutateAsync(decisionNote.trim());
        toast.success('Claim rejected and claimant notified.');
      }
      setDecisionNote('');
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Decision failed.');
    } finally {
      setConfirmDecision(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link to="/verifier/queue">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Queue
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                Verification Dossier #{claim.id.slice(0, 8)}
              </h1>
              <TriggerBadge trigger={claim.trigger} />
              <ClaimStatusBadge status={claim.status} />
            </div>
            <p className="text-xs text-slate-600">Account Owner: {claim.ownerName}</p>
          </div>
        </div>
      </div>

      {summary ? (
        <AlertBanner
          tone={
            summary.advisoryStatus === 'STRONG_PASS'
              ? 'success'
              : summary.advisoryStatus === 'FLAGGED'
                ? 'danger'
                : 'warning'
          }
          title={`Advisory Signal Summary: ${summary.advisoryStatus.replace('_', ' ')} (Non-Binding)`}
        >
          {String(summary.passCount)} pass · {String(summary.failCount)} fail ·{' '}
          {String(summary.inconclusiveCount)} inconclusive · Duplicate documents:{' '}
          {String(summary.duplicateDocuments)}. Automated checks assist review only and never
          auto-approve claims.
        </AlertBanner>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Submitted Documents &amp; Evidence Signals
              </CardTitle>
              <CardDescription>
                Download original files to inspect seals, signatures, and certificate accuracy.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {(claim.documents ?? []).map((doc) => (
                <div
                  key={doc.id}
                  className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{doc.originalName}</p>
                      <p className="text-xs text-slate-600">
                        {doc.docType.replaceAll('_', ' ')} · {doc.mimeType} · {doc.sizeBytes} bytes
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {doc.hasDuplicateContent ? (
                        <Badge variant="danger">Duplicate Content Hash</Badge>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void downloadDoc
                            .mutateAsync({ docId: doc.id, originalName: doc.originalName })
                            .catch((err: unknown) =>
                              toast.error(
                                err instanceof ApiError ? err.detail : 'Download failed.',
                              ),
                            )
                        }
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Inspect File
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {doc.verifications.map((v) => (
                      <span
                        key={v.id}
                        className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        <span className="font-semibold">{v.method}</span>
                        <VerificationSignalBadge result={v.result} />
                        {v.confidence !== null ? (
                          <span className="text-slate-600">
                            ({String(Math.round(v.confidence * 100))}%)
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {canDecide ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Verifier Decision</CardTitle>
                <CardDescription>
                  Approve (into owner waiting period), reject, or request additional documentation.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="verifier-note">
                    Decision Note (required for Reject or Request Info, min 5 chars)
                  </Label>
                  <Textarea
                    id="verifier-note"
                    placeholder="Document verification findings, issuer match, or missing document details..."
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    className="bg-emerald-600 hover:bg-emerald-700"
                    onClick={() => setConfirmDecision('approve')}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Approve Claim (+StepUp)
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => {
                      if (decisionNote.trim().length < 5) {
                        toast.error('Please enter a rejection note (at least 5 characters).');
                        return;
                      }
                      setConfirmDecision('reject');
                    }}
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    Reject Claim (+StepUp)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={requestInfo.isPending}
                    onClick={() => void handleRequestInfo()}
                  >
                    <MessageSquareWarning className="h-4 w-4" aria-hidden="true" />
                    Request More Info
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Claim Lifecycle</CardTitle>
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
        open={confirmDecision !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDecision(null);
        }}
        title={confirmDecision === 'approve' ? 'Approve Claim?' : 'Reject Claim?'}
        description={
          confirmDecision === 'approve'
            ? 'Approval notifies the vault owner and begins their mandatory contest waiting period.'
            : 'Rejection closes this claim with your verification note.'
        }
        confirmLabel={confirmDecision === 'approve' ? 'Approve Claim' : 'Reject Claim'}
        destructive={confirmDecision === 'reject'}
        isPending={approveClaim.isPending || rejectClaim.isPending}
        onConfirm={handleConfirmDecision}
      />
    </div>
  );
}
