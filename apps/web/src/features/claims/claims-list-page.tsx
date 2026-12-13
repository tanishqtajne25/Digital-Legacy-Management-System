import { ArrowRight, Plus } from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { ClaimStatusBadge, TriggerBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Spinner,
} from '../../components/ui/primitives.js';
import { useMyClaims } from './hooks.js';

export function ClaimsListPage(): ReactElement {
  const query = useMyClaims();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Filed Claims</h1>
          <p className="text-sm text-slate-500">
            Track claims you have filed for designated accounts through verification and release.
          </p>
        </div>
        <Button asChild>
          <Link to="/claims/new">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Claim
          </Link>
        </Button>
      </div>

      {query.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner label="Loading claims..." />
        </div>
      ) : query.isError ? (
        <AlertBanner tone="danger">{query.error.message}</AlertBanner>
      ) : (query.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No claims filed yet"
          description="View owners who designated you under Designations, or start a new claim."
          action={
            <Button asChild>
              <Link to="/designations">View Designations</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(query.data?.items ?? []).map((claim) => (
            <Card key={claim.id} className="transition-shadow hover:shadow-md">
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{claim.ownerName}</CardTitle>
                    <CardDescription>
                      Created {new Date(claim.createdAt).toLocaleDateString()}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <TriggerBadge trigger={claim.trigger} />
                    <ClaimStatusBadge status={claim.status} />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-slate-400">#{claim.id.slice(0, 8)}</span>
                <Button asChild variant="outline" size="sm">
                  <Link to={`/claims/${claim.id}`}>
                    Open Claim
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
