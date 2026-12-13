import {
  Activity,
  AlertTriangle,
  Award,
  Bell,
  FileCheck2,
  FolderLock,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Scale,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { type ComponentType, type ReactElement, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/primitives.js';
import { cn, getInitials } from '../lib/utils.js';
import { useAuth } from './auth-context.js';

interface NavItem {
  readonly label: string;
  readonly to: string;
  readonly icon: ComponentType<{ readonly className?: string }>;
  readonly roles?: readonly ('USER' | 'VERIFIER' | 'ADMIN')[];
}

const PRIMARY_NAV: readonly NavItem[] = [
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
  { label: 'My Vault', to: '/vault', icon: Lock },
  { label: 'Contacts & Grants', to: '/contacts', icon: Users },
  { label: 'Claims', to: '/claims', icon: FileCheck2 },
  { label: 'Designations', to: '/designations', icon: Award },
  { label: 'Releases', to: '/releases', icon: KeyRound },
  { label: 'Alerts', to: '/alerts', icon: AlertTriangle },
  { label: 'Audit & Activity', to: '/activity', icon: Activity },
  { label: 'Security & Policy', to: '/settings/security', icon: Settings },
];

const ROLE_NAV: readonly NavItem[] = [
  { label: 'Verifier Queue', to: '/verifier/queue', icon: Scale, roles: ['VERIFIER'] },
  { label: 'Admin Users', to: '/admin/users', icon: ShieldAlert, roles: ['ADMIN'] },
  { label: 'Trusted Issuers', to: '/admin/issuers', icon: ShieldCheck, roles: ['ADMIN'] },
  { label: 'System Audit', to: '/admin/audit', icon: FolderLock, roles: ['ADMIN'] },
];

export function AuthLayout(): ReactElement {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#f6f8fc]">
      <header className="border-b border-slate-200/80 bg-[#0b1528] px-6 py-4 text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <Link to="/login" className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold leading-tight">Digital Legacy</p>
              <p className="text-xs text-slate-400">Secure Legacy Management</p>
            </div>
          </Link>
          <Badge variant="indigo">Encrypted Vault & Verified Release</Badge>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-10">
        <Outlet />
      </main>
      <footer className="border-t border-slate-200/80 bg-white px-6 py-4 text-center text-xs text-slate-600">
        Zero secrets cached in browser storage. Sessions are protected with TOTP MFA and short-lived
        in-memory tokens.
      </footer>
    </div>
  );
}

export function AppShellLayout(): ReactElement {
  const { user, mfaCompleted, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerSearch, setHeaderSearch] = useState('');

  const visibleRoleNav = ROLE_NAV.filter(
    (item) => !item.roles || (user ? item.roles.some((r) => user.roles.includes(r)) : false),
  );

  const handleLogout = async (): Promise<void> => {
    await logout();
    toast.success('Signed out safely');
    void navigate('/login', { replace: true });
  };

  const renderNavLink = (item: NavItem): ReactElement => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        onClick={() => setMobileMenuOpen(false)}
        className={({ isActive }) =>
          cn(
            'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
            isActive
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
              : 'text-slate-300 hover:bg-[#13213c] hover:text-white',
          )
        }
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{item.label}</span>
      </NavLink>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#0b1528] px-3 py-5 text-white">
      <div className="space-y-6 overflow-y-auto">
        <div className="flex items-center justify-between px-2">
          <Link to="/dashboard" className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold leading-tight text-white">Digital Legacy</p>
              <p className="text-[11px] text-slate-400">Secure Legacy Platform</p>
            </div>
          </Link>
          <button
            type="button"
            className="rounded-md p-1 text-slate-400 hover:text-white lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Primary navigation" className="space-y-1">
          {PRIMARY_NAV.map(renderNavLink)}
        </nav>

        {visibleRoleNav.length > 0 ? (
          <div className="space-y-1 border-t border-slate-800/80 pt-4">
            <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Role Console
            </p>
            <nav aria-label="Role console navigation" className="space-y-1">
              {visibleRoleNav.map(renderNavLink)}
            </nav>
          </div>
        ) : null}
      </div>

      <div className="space-y-3 pt-4">
        <div className="rounded-xl border border-slate-800 bg-[#13213c]/80 p-3 text-xs">
          <div className="mb-2 flex items-center gap-2 font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span>Vault Security</span>
          </div>
          <ul className="space-y-1 text-slate-300">
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {mfaCompleted ? 'TOTP MFA Active' : 'MFA Enrollment Required'}
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Data Encrypted (AES-256)
            </li>
          </ul>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-[#13213c]/40 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-xs font-semibold text-blue-300 ring-1 ring-blue-500/40">
              {getInitials(user?.fullName ?? 'User')}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">
                {user?.fullName ?? 'Authenticated User'}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {user?.roles.join(' · ') ?? 'USER'}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 text-slate-300 hover:bg-slate-800 hover:text-white"
            onClick={() => void handleLogout()}
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f6f8fc]">
      <aside className="hidden w-64 shrink-0 lg:sticky lg:top-0 lg:block lg:h-screen">
        {sidebarContent}
      </aside>

      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64">{sidebarContent}</aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200/80 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <form
              className="relative hidden w-72 sm:block"
              onSubmit={(e) => {
                e.preventDefault();
                const q = headerSearch.trim();
                void navigate(q ? `/vault?q=${encodeURIComponent(q)}` : '/vault');
              }}
            >
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search vault assets"
                placeholder="Search encrypted vault..."
                value={headerSearch}
                onChange={(e) => setHeaderSearch(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-9 text-sm text-slate-700 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </form>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/alerts"
              aria-label="View alerts and claims against your account"
              className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/settings/security"
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-50 text-[11px] font-semibold text-indigo-700">
                {getInitials(user?.fullName ?? 'User')}
              </span>
              <span className="hidden sm:inline">{user?.fullName ?? 'Security'}</span>
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
