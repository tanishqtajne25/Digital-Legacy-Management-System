import { ArrowRight, Plus, ShieldCheck, Users } from 'lucide-react';
import { type ReactElement, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { useAuth } from '../../app/auth-context.js';
import { ClaimStatusBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Spinner,
} from '../../components/ui/primitives.js';
import { getInitials } from '../../lib/utils.js';
import { useMyAudit } from '../audit/index.js';
import { useClaimsAgainstMe, useMyClaims } from '../claims/index.js';
import { useContacts } from '../contacts/index.js';
import { useAssets } from '../vault/index.js';

const CHART_COLORS = ['#2563eb', '#0ea5e9', '#6366f1', '#10b981', '#f59e0b', '#ec4899'];
const CHART_DOT_CLASSES = [
  'bg-blue-600',
  'bg-sky-500',
  'bg-indigo-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-pink-500',
];

export function DashboardPage(): ReactElement {
  const { user } = useAuth();
  const assetsQuery = useAssets();
  const contactsQuery = useContacts();
  const auditQuery = useMyAudit();
  const claimsAgainstMe = useClaimsAgainstMe();
  const myClaims = useMyClaims();

  const assets = assetsQuery.data?.items ?? [];
  const contacts = contactsQuery.data?.items ?? [];
  const auditItems = auditQuery.data?.items ?? [];
  const incomingClaims = claimsAgainstMe.data?.items ?? [];
  const activeIncoming = incomingClaims.filter(
    (c) => c.status === 'WAITING_PERIOD' || c.status === 'UNDER_REVIEW' || c.status === 'SUBMITTED',
  );

  const categoryBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of assets) {
      counts.set(item.categoryName, (counts.get(item.categoryName) ?? 0) + 1);
    }
    return [...counts.entries()].map(([name, value]) => ({ name, value }));
  }, [assets]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Welcome back, {user?.fullName ?? 'Owner'}
          </h1>
          <p className="text-sm text-slate-600">
            Manage your encrypted digital assets, designated contacts, and legacy policies securely.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Badge variant="success">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            TOTP MFA Verified
          </Badge>
          <Button asChild size="sm">
            <Link to="/vault/new">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Asset
            </Link>
          </Button>
        </div>
      </div>

      {activeIncoming.length > 0 ? (
        <AlertBanner tone="warning" title="Active Claim Targeting Your Vault">
          There {activeIncoming.length === 1 ? 'is' : 'are'} {String(activeIncoming.length)} active
          claim(s) involving your vault.{' '}
          <Link to="/alerts" className="font-semibold underline">
            Inspect Security Alerts
          </Link>
          .
        </AlertBanner>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardDescription>Total Digital Assets</CardDescription>
            <CardTitle className="text-2xl">
              {assetsQuery.isLoading ? '—' : String(assets.length)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-emerald-700">Envelope encrypted (AES-256-GCM)</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>Designated Contacts</CardDescription>
            <CardTitle className="text-2xl">
              {contactsQuery.isLoading ? '—' : String(contacts.length)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">Beneficiaries &amp; Guardians</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>Contest Waiting Period</CardDescription>
            <CardTitle className="text-2xl">{String(user?.waitingPeriodDays ?? 7)} Days</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              <Link to="/settings/policy" className="text-blue-600 hover:underline">
                Configure window
              </Link>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>Claims Summary</CardDescription>
            <CardTitle className="text-2xl">
              {String(activeIncoming.length)} Alerts / {String(myClaims.data?.items.length ?? 0)}{' '}
              Filed
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              <Link to="/alerts" className="text-blue-600 hover:underline">
                View alerts &amp; claims
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base">My Digital Assets by Category</CardTitle>
              <CardDescription>Asset names are navigation labels only.</CardDescription>
            </div>
            <Link
              to="/vault"
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
            >
              View All <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </CardHeader>
          <CardContent>
            {assetsQuery.isLoading ? (
              <div className="flex justify-center py-8">
                <Spinner label="Loading asset summary..." />
              </div>
            ) : assets.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-600">
                No assets stored yet. Create your first encrypted record to see category metrics.
              </p>
            ) : (
              <div className="grid items-center gap-4 sm:grid-cols-2">
                <div className="h-48 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryBreakdown}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={48}
                        outerRadius={76}
                        paddingAngle={3}
                      >
                        {categoryBreakdown.map((entry, idx) => (
                          <Cell
                            key={entry.name}
                            fill={CHART_COLORS[idx % CHART_COLORS.length] ?? '#2563eb'}
                          />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ul className="space-y-2 text-sm">
                  {categoryBreakdown.map((entry, idx) => {
                    const pct = Math.round((entry.value / assets.length) * 100);
                    return (
                      <li key={entry.name} className="flex items-center justify-between">
                        <span className="flex items-center gap-2 text-slate-700">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${CHART_DOT_CLASSES[idx % CHART_DOT_CLASSES.length] ?? 'bg-blue-600'}`}
                          />
                          {entry.name}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {String(entry.value)}{' '}
                          <span className="text-xs font-normal text-slate-600">
                            ({String(pct)}%)
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-blue-600" aria-hidden="true" />
                Designated Contacts
              </CardTitle>
              <CardDescription>Verified-email beneficiaries &amp; guardians</CardDescription>
            </div>
            <Link to="/contacts" className="text-xs font-medium text-blue-600 hover:underline">
              Manage
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {contacts.slice(0, 4).map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                    {getInitials(c.fullName)}
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{c.fullName}</p>
                    <p className="text-[11px] text-slate-600">{c.relationship.replace('_', ' ')}</p>
                  </div>
                </div>
                <Badge variant="success">Designated</Badge>
              </div>
            ))}
            {contacts.length === 0 ? (
              <p className="text-xs text-slate-600">No contacts designated yet.</p>
            ) : null}
            <Button asChild variant="outline" size="sm" className="w-full">
              <Link to="/contacts">+ Add or Edit Contacts</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Recent Security Activity</CardTitle>
            <Link to="/activity" className="text-xs font-medium text-blue-600 hover:underline">
              View All
            </Link>
          </CardHeader>
          <CardContent>
            {auditItems.length === 0 ? (
              <p className="text-xs text-slate-600">No recent audit events recorded.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {auditItems.slice(0, 5).map((ev) => (
                  <li key={ev.id} className="flex items-center justify-between py-2">
                    <span className="font-medium text-slate-800">{ev.action}</span>
                    <span className="text-xs text-slate-600">
                      {new Date(ev.occurredAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Vault Claims Monitor</CardTitle>
            <Link to="/alerts" className="text-xs font-medium text-blue-600 hover:underline">
              Open Alerts
            </Link>
          </CardHeader>
          <CardContent>
            {incomingClaims.length === 0 ? (
              <p className="text-xs text-slate-600">No claims targeting your vault.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {incomingClaims.slice(0, 4).map((c) => (
                  <li key={c.id} className="flex items-center justify-between py-2">
                    <span className="font-mono text-xs text-slate-600">#{c.id.slice(0, 8)}</span>
                    <ClaimStatusBadge status={c.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
