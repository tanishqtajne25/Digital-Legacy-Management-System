import { AlertTriangle, Download, ShieldAlert } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { ClaimTimeline } from '../../components/shared/claim-timeline.js';
import { ClaimStatusBadge, TriggerBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import { ConfirmDialog } from '../../components/ui/dialog.js';
import {
  AlertBanner,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  Spinner,
} from '../../components/ui/primitives.js';
import {
  useClaimsAgainstMe,
  useContestClaim,
  useDownloadEvidence,
  useRevokeClaim,
} from './hooks.js';

export function AlertsPage(): ReactElement {
  const query = useClaimsAgainstMe();
  const contestClaim = useContestClaim();
  const revokeClaim = useRevokeClaim();
  const downloadEvidence = useDownloadEvidence();

  const [reasonMap, setReasonMap] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [confirmAction, setConfirmAction] = useState<{
    readonly type: 'contest' | 'revoke';
    readonly claimId: string;
  } | null>(null);

  const handleConfirm = async (): Promise<void> => {
    if (!confirmAction) return;
    const reason = reasonMap.get(confirmAction.claimId)?.trim();
    try {
      if (confirmAction.type === 'contest') {
        await contestClaim.mutateAsync({
          claimId: confirmAction.claimId,
          ...(reason ? { reason } : {}),
        });
        toast.success('Claim contested and frozen. Administrators have been alerted.');
      } else {
        await revokeClaim.mutateAsync({
          claimId: confirmAction.claimId,
          ...(reason ? { reason } : {}),
        });
        toast.success('Incapacity releases revoked.');
      }
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Action failed.');
    } finally {
      setConfirmAction(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Security Alerts &amp; Claims Against Vault
        </h1>
        <p className="text-sm text-slate-600">
          Review active or historical claims targeting your vault and contest unauthorized activity.
        </p>
      </div>

      <AlertBanner tone="warning" title="Automatic Protection on Owner MFA Sign-In">
        Signing in with full TOTP MFA automatically contests pending waiting-period claims and
        revokes active incapacity releases. You can also take immediate manual action below.
      </AlertBanner>

      {query.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner label="Checking claims against your vault..." />
        </div>
      ) : query.isError ? (
        <AlertBanner tone="danger">{query.error.message}</AlertBanner>
      ) : (query.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No claims filed against your vault"
          description="Any future claim filed by a designated contact will immediately notify you and appear here."
        />
      ) : (
        <div className="space-y-4">
          {(query.data?.items ?? []).map((claim) => {
            const canContest = claim.status === 'WAITING_PERIOD';
            const canRevoke = claim.status === 'RELEASED' && claim.trigger === 'INCAPACITY';
            const hasEvidence =
              claim.status === 'RELEASED' ||
              claim.status === 'CONTESTED' ||
              claim.status === 'EXPIRED' ||
              claim.status === 'REVOKED' ||
              claim.status === 'REJECTED';

            return (
              <Card key={claim.id} className={canContest ? 'border-amber-300' : undefined}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <AlertTriangle
                          className={`h-4 w-4 ${canContest ? 'text-amber-600' : 'text-slate-400'}`}
                          aria-hidden="true"
                        />
                        Claim #{claim.id.slice(0, 8)}
                      </CardTitle>
                      <CardDescription>
                        Filed {new Date(claim.createdAt).toLocaleString()}
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <TriggerBadge trigger={claim.trigger} />
                      <ClaimStatusBadge status={claim.status} />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-6 lg:grid-cols-2">
                  <ClaimTimeline
                    status={claim.status}
                    trigger={claim.trigger}
                    createdAt={claim.createdAt}
                    submittedAt={claim.submittedAt}
                    waitingPeriodEndsAt={claim.waitingPeriodEndsAt}
                    decidedAt={claim.decidedAt}
                    decisionNote={claim.decisionNote}
                  />

                  <div className="flex flex-col justify-between space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    {(canContest || canRevoke) && (
                      <div className="space-y-1.5">
                        <Label htmlFor={`reason-${claim.id}`}>Reason (optional)</Label>
                        <Input
                          id={`reason-${claim.id}`}
                          placeholder="I am alive and contesting this claim..."
                          value={reasonMap.get(claim.id) ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setReasonMap((prev) => {
                              const next = new Map(prev);
                              next.set(claim.id, val);
                              return next;
                            });
                          }}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {canContest ? (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmAction({ type: 'contest', claimId: claim.id })}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          Contest Claim (+StepUp)
                        </Button>
                      ) : null}

                      {canRevoke ? (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmAction({ type: 'revoke', claimId: claim.id })}
                        >
                          Revoke Incapacity Access (+StepUp)
                        </Button>
                      ) : null}

                      {hasEvidence ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void downloadEvidence
                              .mutateAsync(claim.id)
                              .catch((err: unknown) =>
                                toast.error(
                                  err instanceof ApiError ? err.detail : 'Evidence unavailable.',
                                ),
                              )
                          }
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          Download Evidence PDF
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={
          confirmAction?.type === 'contest'
            ? 'Contest Waiting-Period Claim?'
            : 'Revoke Incapacity Releases?'
        }
        description={
          confirmAction?.type === 'contest'
            ? 'Contesting immediately halts asset release and generates a tamper-evident evidence package.'
            : 'Revoking immediately cuts off guardian access to released assets.'
        }
        confirmLabel={confirmAction?.type === 'contest' ? 'Contest Claim' : 'Revoke Access'}
        destructive
        isPending={contestClaim.isPending || revokeClaim.isPending}
        onConfirm={handleConfirm}
      />
    </div>
  );
}
