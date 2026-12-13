import { ArrowRight, ShieldCheck } from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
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
import { useDesignations } from './hooks.js';

export function DesignationsPage(): ReactElement {
  const query = useDesignations();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Designations for Me</h1>
        <p className="text-sm text-slate-600">
          Vault owners who named your verified email as a beneficiary or guardian.
        </p>
      </div>

      <AlertBanner tone="info" title="Zero-Leak Privacy">
        Asset names, counts, and values remain completely hidden until a claim is verified, clears
        the waiting period, and releases under policy rules.
      </AlertBanner>

      {query.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner label="Checking verified designations..." />
        </div>
      ) : query.isError ? (
        <AlertBanner tone="danger">{query.error.message}</AlertBanner>
      ) : (query.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="No active designations found"
          description="When a vault owner adds your verified email as a beneficiary or guardian, they appear here."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(query.data ?? []).map((item) => (
            <Card key={item.contactId}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{item.ownerName}</CardTitle>
                    <CardDescription>
                      Designated as {item.relationship.replace('_', ' ')} ·{' '}
                      {String(item.grantsSummary.totalGrants)} release rule(s)
                    </CardDescription>
                  </div>
                  <Badge variant="success">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Verified Match
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {item.grantsSummary.triggers.map((t) => (
                    <TriggerBadge key={t} trigger={t} />
                  ))}
                  {item.grantsSummary.triggers.length === 0 ? (
                    <Badge variant="neutral">No grants attached yet</Badge>
                  ) : null}
                </div>
                <Button asChild size="sm">
                  <Link to={`/claims/new?contactId=${encodeURIComponent(item.contactId)}`}>
                    Start Claim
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
