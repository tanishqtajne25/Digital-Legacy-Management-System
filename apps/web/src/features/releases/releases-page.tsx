import { ArrowLeft, Download, KeyRound, Lock } from 'lucide-react';
import { type ReactElement, useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { SecretMaskViewer } from '../../components/shared/secret-viewer.js';
import { TriggerBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Spinner,
} from '../../components/ui/primitives.js';
import {
  type ReleaseRevealDto,
  useDownloadReleaseFile,
  useReleases,
  useRevealRelease,
} from './hooks.js';

export function ReleasesPage(): ReactElement {
  const { id: selectedId } = useParams<{ id?: string }>();
  const releasesQuery = useReleases();
  const revealRelease = useRevealRelease();
  const downloadFile = useDownloadReleaseFile();

  const [revealed, setRevealed] = useState<ReleaseRevealDto | null>(null);
  const clearRevealed = useCallback(() => setRevealed(null), []);

  const items = releasesQuery.data?.items ?? [];
  const focusedRelease = selectedId ? items.find((r) => r.id === selectedId) : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {focusedRelease ? focusedRelease.assetName : 'Released Assets'}
          </h1>
          <p className="text-sm text-slate-600">
            Assets unlocked to you under verified claims and active policy windows.
          </p>
        </div>
        {selectedId ? (
          <Button asChild variant="outline" size="sm">
            <Link to="/releases">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              All Releases
            </Link>
          </Button>
        ) : null}
      </div>

      {releasesQuery.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner label="Loading released assets..." />
        </div>
      ) : releasesQuery.isError ? (
        <AlertBanner tone="danger">{releasesQuery.error.message}</AlertBanner>
      ) : items.length === 0 ? (
        <EmptyState
          title="No released assets available"
          description="When a claim completes its waiting period and policy release window opens, unlocked assets appear here."
        />
      ) : selectedId && !focusedRelease ? (
        <EmptyState
          title="Release not found"
          description="This release record does not exist or is not assigned to your account."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/releases">Back to All Releases</Link>
            </Button>
          }
        />
      ) : focusedRelease ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Lock className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  {focusedRelease.assetName} ({focusedRelease.assetCategoryName})
                </CardTitle>
                <CardDescription>
                  Owner: {focusedRelease.ownerName} · Available since{' '}
                  {new Date(focusedRelease.availableFrom).toLocaleString()}
                  {focusedRelease.expiresAt
                    ? ` · Expires ${new Date(focusedRelease.expiresAt).toLocaleString()}`
                    : ''}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <TriggerBadge trigger={focusedRelease.trigger} />
                <Badge variant={focusedRelease.isCurrentlyActive ? 'success' : 'neutral'}>
                  {focusedRelease.isCurrentlyActive ? 'Active Access' : 'Inactive / Revoked'}
                </Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {focusedRelease.isCurrentlyActive ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={revealRelease.isPending}
                  onClick={() =>
                    void revealRelease
                      .mutateAsync(focusedRelease.id)
                      .then((res) => setRevealed(res))
                      .catch((err: unknown) =>
                        toast.error(err instanceof ApiError ? err.detail : 'Reveal failed.'),
                      )
                  }
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Reveal Released Secret (+StepUp)
                </Button>
              </div>
            ) : (
              <AlertBanner tone="warning">
                This release window is no longer active
                {focusedRelease.revokedReason ? ` (${focusedRelease.revokedReason})` : ''}.
              </AlertBanner>
            )}

            <SecretMaskViewer
              secret={revealed?.releaseId === focusedRelease.id ? revealed.secret : null}
              onClear={clearRevealed}
            />

            {revealed?.releaseId === focusedRelease.id && revealed.files.length > 0 ? (
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Released Attachments
                </p>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {revealed.files.map((file) => (
                    <li
                      key={file.id}
                      className="flex items-center justify-between px-3 py-2 text-sm"
                    >
                      <span>
                        {file.originalName}{' '}
                        <span className="text-xs text-slate-600">({file.sizeBytes} bytes)</span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void downloadFile
                            .mutateAsync({
                              releaseId: focusedRelease.id,
                              fileId: file.id,
                              originalName: file.originalName,
                            })
                            .catch((err: unknown) =>
                              toast.error(
                                err instanceof ApiError ? err.detail : 'Download failed.',
                              ),
                            )
                        }
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Download
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {items.map((rel) => (
            <Card key={rel.id} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{rel.assetName}</CardTitle>
                    <CardDescription>
                      {rel.assetCategoryName} · From {rel.ownerName}
                    </CardDescription>
                  </div>
                  <Badge variant={rel.isCurrentlyActive ? 'success' : 'neutral'}>
                    {rel.isCurrentlyActive
                      ? 'Active'
                      : rel.revokedAt
                        ? 'Revoked'
                        : 'Scheduled / Ended'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-slate-600">
                  Window starts {new Date(rel.availableFrom).toLocaleDateString()}
                  {rel.expiresAt ? ` · Ends ${new Date(rel.expiresAt).toLocaleDateString()}` : ''}
                </p>
                <Button asChild variant="outline" size="sm" className="w-full">
                  <Link to={`/releases/${rel.id}`}>Open Release &amp; Reveal (MFA)</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
