import { ShieldCheck } from 'lucide-react';
import type { ReactElement } from 'react';
import { Navigate, createBrowserRouter } from 'react-router-dom';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/primitives.js';
import { LoginPage } from '../features/auth/login-page.js';
import { useAuth } from './auth-context.js';
import { PublicOnlyRoute, RequireAuth, RequireRole } from './guards.js';
import { AppShellLayout, AuthLayout } from './layouts.js';

function ShellPlaceholder({
  title,
  description,
  roleScope = 'Authenticated',
}: {
  readonly title: string;
  readonly description: string;
  readonly roleScope?: string;
}): ReactElement {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          <p className="text-sm text-slate-500">{description}</p>
        </div>
        <Badge variant="indigo">{roleScope}</Badge>
      </div>

      <AlertBanner tone="info" title="Phase 10 Foundation Active">
        Authentication context, memory-only tokens, single-flight silent refresh, role guards, and
        15-minute idle protection are active. Full interactive workflows for this page arrive in
        Phase 11.
      </AlertBanner>
    </div>
  );
}

function DashboardShellPage(): ReactElement {
  const { user } = useAuth();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Welcome back, {user?.fullName ?? 'Owner'}
          </h1>
          <p className="text-sm text-slate-500">
            Manage your digital assets, contacts, and legacy policies securely.
          </p>
        </div>
        <Badge variant="success">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          TOTP MFA Verified
        </Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Digital Assets', hint: 'Encrypted with AES-256-GCM', value: 'Vault Ready' },
          { label: 'Designated Contacts', hint: 'Verified-email matching', value: 'RBAC + ABAC' },
          {
            label: 'Waiting Period',
            hint: 'Owner contest window',
            value: `${String(user?.waitingPeriodDays ?? 7)} Days`,
          },
          { label: 'Session Security', hint: 'In-memory token + httpOnly', value: 'Protected' },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardHeader>
              <CardDescription>{stat.label}</CardDescription>
              <CardTitle className="text-xl">{stat.value}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-slate-500">{stat.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <AlertBanner tone="warning" title="Privacy Notice">
        Asset names are stored as non-sensitive labels for navigation. Never store passwords or keys
        inside an asset name — place secrets inside encrypted payloads only.
      </AlertBanner>
    </div>
  );
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Navigate to="/dashboard" replace />,
  },
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          { path: '/login', element: <LoginPage /> },
          {
            path: '/register',
            element: (
              <ShellPlaceholder
                title="Create Account"
                description="Registration form wired in Phase 11."
                roleScope="Public"
              />
            ),
          },
          {
            path: '/verify-email',
            element: (
              <ShellPlaceholder
                title="Verify Email"
                description="One-time email verification handler (Phase 11)."
                roleScope="Public"
              />
            ),
          },
          {
            path: '/forgot-password',
            element: (
              <ShellPlaceholder
                title="Forgot Password"
                description="Enumeration-safe reset request (Phase 11)."
                roleScope="Public"
              />
            ),
          },
          {
            path: '/reset-password',
            element: (
              <ShellPlaceholder
                title="Reset Password"
                description="One-time password reset confirmation (Phase 11)."
                roleScope="Public"
              />
            ),
          },
        ],
      },
    ],
  },
  {
    element: <RequireAuth allowPreMfa />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: '/mfa-setup',
            element: (
              <ShellPlaceholder
                title="Enroll Two-Factor Authentication"
                description="Mandatory TOTP setup and recovery code backup (Phase 11)."
                roleScope="Pre-MFA"
              />
            ),
          },
        ],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShellLayout />,
        children: [
          { path: '/dashboard', element: <DashboardShellPage /> },
          {
            path: '/vault',
            element: (
              <ShellPlaceholder
                title="My Digital Asset Vault"
                description="Encrypted digital assets organized by category."
                roleScope="Owner"
              />
            ),
          },
          {
            path: '/vault/new',
            element: (
              <ShellPlaceholder
                title="Add Digital Asset"
                description="Create a new AES-256-GCM encrypted vault record."
                roleScope="Owner"
              />
            ),
          },
          {
            path: '/vault/:id',
            element: (
              <ShellPlaceholder
                title="Asset Details & Grants"
                description="Reveal secrets (+StepUp), manage encrypted files, and edit release grants."
                roleScope="Owner"
              />
            ),
          },
          {
            path: '/contacts',
            element: (
              <ShellPlaceholder
                title="Designated Contacts & Release Grants"
                description="Manage beneficiaries, guardians, and asset release rules."
                roleScope="Owner"
              />
            ),
          },
          {
            path: '/settings/security',
            element: (
              <ShellPlaceholder
                title="Security Settings"
                description="Active sessions, password updates (+StepUp), and recovery codes."
                roleScope="Owner"
              />
            ),
          },
          {
            path: '/settings/policy',
            element: (
              <ShellPlaceholder
                title="Waiting Period Policy"
                description="Configure mandatory owner contest window (3–30 days)."
                roleScope="Owner + StepUp"
              />
            ),
          },
          {
            path: '/activity',
            element: (
              <ShellPlaceholder
                title="Audit & Activity Log"
                description="Tamper-evident chronological trail of your account activity."
                roleScope="Auth"
              />
            ),
          },
          {
            path: '/alerts',
            element: (
              <ShellPlaceholder
                title="Claims & Security Alerts"
                description="Review claims filed against your account and contest waiting periods."
                roleScope="Owner"
              />
            ),
          },
          {
            path: '/designations',
            element: (
              <ShellPlaceholder
                title="My Designations"
                description="Accounts where your verified email is listed as a trusted contact."
                roleScope="Claimant"
              />
            ),
          },
          {
            path: '/claims',
            element: (
              <ShellPlaceholder
                title="My Legacy Claims"
                description="Track filed claims, upload verification documents, and download evidence."
                roleScope="Claimant"
              />
            ),
          },
          {
            path: '/claims/new',
            element: (
              <ShellPlaceholder
                title="Start New Claim"
                description="Guided claim intake and encrypted document submission."
                roleScope="Claimant"
              />
            ),
          },
          {
            path: '/claims/:id',
            element: (
              <ShellPlaceholder
                title="Claim Lifecycle & Evidence"
                description="Waiting period countdown, documents, and official PDF download."
                roleScope="Claimant / Owner"
              />
            ),
          },
          {
            path: '/releases',
            element: (
              <ShellPlaceholder
                title="Released Digital Assets"
                description="Time-bounded access windows granted after waiting period completion."
                roleScope="Claimant"
              />
            ),
          },
          {
            path: '/releases/:id',
            element: (
              <ShellPlaceholder
                title="Reveal Released Asset"
                description="Step-up authenticated view-only payload and attachment download."
                roleScope="Claimant + StepUp"
              />
            ),
          },
          {
            element: <RequireRole roles={['VERIFIER']} />,
            children: [
              {
                path: '/verifier/queue',
                element: (
                  <ShellPlaceholder
                    title="Verifier Queue"
                    description="Claims awaiting independent review (Separation of Duties enforced)."
                    roleScope="VERIFIER"
                  />
                ),
              },
              {
                path: '/verifier/claims/:id',
                element: (
                  <ShellPlaceholder
                    title="Claim Verification Dossier"
                    description="Review advisory OCR/QR signals, inspect files, and decide."
                    roleScope="VERIFIER"
                  />
                ),
              },
            ],
          },
          {
            element: <RequireRole roles={['ADMIN']} />,
            children: [
              {
                path: '/admin/users',
                element: (
                  <ShellPlaceholder
                    title="User & Role Directory"
                    description="Manage account status and VERIFIER/ADMIN role assignments."
                    roleScope="ADMIN"
                  />
                ),
              },
              {
                path: '/admin/issuers',
                element: (
                  <ShellPlaceholder
                    title="Trusted Issuer Registry"
                    description="Configure public keys used for certificate QR and signature checks."
                    roleScope="ADMIN"
                  />
                ),
              },
              {
                path: '/admin/audit',
                element: (
                  <ShellPlaceholder
                    title="System Audit & Integrity Check"
                    description="Inspect global audit logs and run hash-chain verification."
                    roleScope="ADMIN"
                  />
                ),
              },
            ],
          },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <Navigate to="/dashboard" replace />,
  },
]);
