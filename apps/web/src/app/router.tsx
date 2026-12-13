import type { ReactElement } from 'react';
import { Navigate, createBrowserRouter } from 'react-router-dom';
import { AdminAuditPage, AdminIssuersPage, AdminUsersPage } from '../features/admin/index.js';
import { ActivityPage } from '../features/audit/index.js';
import {
  ForgotPasswordPage,
  LoginPage,
  MfaSetupPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from '../features/auth/index.js';
import {
  AlertsPage,
  ClaimCreatePage,
  ClaimDetailPage,
  ClaimsListPage,
} from '../features/claims/index.js';
import { ContactsPage, DesignationsPage } from '../features/contacts/index.js';
import { DashboardPage } from '../features/dashboard/index.js';
import { ReleasesPage } from '../features/releases/index.js';
import { PolicySettingsPage, SecuritySettingsPage } from '../features/settings/index.js';
import { VaultCreatePage, VaultDetailPage, VaultListPage } from '../features/vault/index.js';
import { VerifierDetailPage, VerifierQueuePage } from '../features/verifier/index.js';
import { PublicOnlyRoute, RequireAuth, RequireRole } from './guards.js';
import { AppShellLayout, AuthLayout } from './layouts.js';

export const router: ReturnType<typeof createBrowserRouter> = createBrowserRouter([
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
          { path: '/register', element: <RegisterPage /> },
          { path: '/verify-email', element: <VerifyEmailPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
          { path: '/reset-password', element: <ResetPasswordPage /> },
        ],
      },
    ],
  },
  {
    element: <RequireAuth allowPreMfa />,
    children: [
      {
        element: <AuthLayout />,
        children: [{ path: '/mfa-setup', element: <MfaSetupPage /> }],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShellLayout />,
        children: [
          { path: '/dashboard', element: <DashboardPage /> },
          { path: '/vault', element: <VaultListPage /> },
          { path: '/vault/new', element: <VaultCreatePage /> },
          { path: '/vault/:id', element: <VaultDetailPage /> },
          { path: '/contacts', element: <ContactsPage /> },
          { path: '/settings/security', element: <SecuritySettingsPage /> },
          { path: '/settings/policy', element: <PolicySettingsPage /> },
          { path: '/activity', element: <ActivityPage /> },
          { path: '/alerts', element: <AlertsPage /> },
          { path: '/designations', element: <DesignationsPage /> },
          { path: '/claims', element: <ClaimsListPage /> },
          { path: '/claims/new', element: <ClaimCreatePage /> },
          { path: '/claims/:id', element: <ClaimDetailPage /> },
          { path: '/releases', element: <ReleasesPage /> },
          { path: '/releases/:id', element: <ReleasesPage /> },
          {
            element: <RequireRole roles={['VERIFIER']} />,
            children: [
              { path: '/verifier/queue', element: <VerifierQueuePage /> },
              { path: '/verifier/claims/:id', element: <VerifierDetailPage /> },
            ],
          },
          {
            element: <RequireRole roles={['ADMIN']} />,
            children: [
              { path: '/admin/users', element: <AdminUsersPage /> },
              { path: '/admin/issuers', element: <AdminIssuersPage /> },
              { path: '/admin/audit', element: <AdminAuditPage /> },
            ],
          },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <NotFoundFallback />,
  },
]);

function NotFoundFallback(): ReactElement {
  return <Navigate to="/dashboard" replace />;
}
