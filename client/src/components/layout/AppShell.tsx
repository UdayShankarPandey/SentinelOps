import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BellRing,
  Building2,
  ChevronDown,
  FileText,
  FlaskConical,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PhoneCall,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  Sliders,
  Target,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useAuth } from '../../app/AuthContext';
import { useOrg } from '../../app/OrgContext';
import { useSocketStatus } from '../../app/SocketContext';
import { NotificationCenter } from '../feedback/NotificationCenter';

interface NavGroup {
  label: string;
  items: Array<{
    to: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    end?: boolean;
    auditOnly?: boolean;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ to: '/', label: 'Command Center', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Observe',
    items: [
      { to: '/services', label: 'Services', icon: Server },
      { to: '/topology', label: 'Topology', icon: GitBranch },
      { to: '/metrics', label: 'Metrics', icon: Activity },
    ],
  },
  {
    label: 'Respond',
    items: [
      { to: '/alerts', label: 'Alerts', icon: BellRing },
      { to: '/incidents', label: 'Incidents', icon: ShieldCheck },
      { to: '/on-call', label: 'On-call Policies', icon: PhoneCall },
    ],
  },
  {
    label: 'Analyze',
    items: [
      { to: '/analytics/reliability', label: 'Reliability', icon: BarChart3 },
      { to: '/analytics/slo', label: 'SLA / SLO', icon: Target },
      { to: '/analytics/postmortems', label: 'Postmortems', icon: FileText },
    ],
  },
  {
    label: 'Manage',
    items: [
      { to: '/manage/team', label: 'Team', icon: Users },
      { to: '/manage/integrations', label: 'Integrations', icon: KeyRound },
      { to: '/manage/alert-rules', label: 'Alert Rules', icon: Sliders },
      { to: '/manage/audit-logs', label: 'Audit Logs', icon: ScrollText, auditOnly: true },
      { to: '/manage/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function DemoBanner() {
  const { activeOrg } = useOrg();
  if (!activeOrg?.isDemo) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-violet-500/30 bg-violet-950/50 px-4 py-1.5 text-xs text-violet-200"
    >
      <FlaskConical className="h-3.5 w-3.5 shrink-0 text-violet-300" aria-hidden="true" />
      <span>
        <strong>Simulated Demo Environment:</strong> Telemetry shown for{' '}
        <span className="font-mono">{activeOrg.slug}</span> includes synthetic data labelled{' '}
        <code className="rounded bg-violet-500/20 px-1 py-0.5 font-mono text-2xs">SIMULATED</code>{' '}
        and is never live production infrastructure data.
      </span>
    </div>
  );
}

export function OrganizationSwitcher() {
  const { organizations } = useAuth();
  const { activeOrg, switchOrg } = useOrg();
  const [open, setOpen] = React.useState(false);
  const navigate = useNavigate();
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  if (!activeOrg) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-md border border-border bg-surface-elevated px-2.5 py-1.5 text-xs hover:bg-surface-hover"
      >
        <Building2 className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
        <span className="max-w-[180px] truncate font-medium text-ink">{activeOrg.name}</span>
        <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-2xs uppercase text-ink-secondary">
          {activeOrg.role}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute left-0 mt-1.5 w-72 rounded-lg border border-border-strong bg-surface-elevated py-1 shadow-2xl z-40">
          <p className="px-3 py-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-muted">
            Switch organization
          </p>
          {organizations.map((org) => (
            <button
              key={org.organizationId}
              type="button"
              onClick={() => {
                switchOrg(org.organizationId);
                setOpen(false);
              }}
              className={clsx(
                'flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-surface-hover',
                org.organizationId === activeOrg.organizationId ? 'text-accent' : 'text-ink',
              )}
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{org.name}</p>
                <p className="font-mono text-2xs text-ink-muted">{org.slug}</p>
              </div>
              <span className="ml-2 rounded border border-border px-1.5 py-0.5 font-mono text-2xs uppercase text-ink-secondary">
                {org.role}
              </span>
            </button>
          ))}
          <div className="mt-1 border-t border-border pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/onboarding');
              }}
              className="w-full px-3 py-1.5 text-left text-xs text-accent hover:bg-surface-hover"
            >
              + Create organization
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;

  return (
    <div className="flex items-center gap-2.5">
      <div className="hidden sm:block text-right">
        <p className="text-xs font-medium text-ink leading-tight">{user.displayName}</p>
        <p className="font-mono text-2xs text-ink-muted leading-tight">{user.email}</p>
      </div>
      <button
        type="button"
        onClick={async () => {
          await logout();
          navigate('/login');
        }}
        title="Sign out"
        aria-label="Sign out"
        className="rounded-md border border-border bg-surface-elevated p-1.5 text-ink-secondary hover:bg-surface-hover hover:text-ink"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { canViewAudit } = useOrg();

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-border bg-surface transition-transform lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded border border-sky-500/40 bg-sky-500/15 font-mono text-xs font-bold text-accent">
              SO
            </div>
            <div>
              <p className="text-sm font-semibold tracking-tight text-ink leading-none">
                SentinelOps
              </p>
              <p className="font-mono text-[10px] text-ink-muted leading-tight mt-0.5">
                OPS CONSOLE v1.0
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="rounded p-1 text-ink-muted hover:text-ink lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="mb-1.5 px-2.5 text-2xs font-semibold uppercase tracking-wider text-ink-muted">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items
                  .filter((item) => !item.auditOnly || canViewAudit)
                  .map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.to}>
                        <NavLink
                          to={item.to}
                          end={item.end}
                          onClick={onClose}
                          className={({ isActive }) =>
                            clsx(
                              'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors',
                              isActive
                                ? 'bg-surface-hover text-accent border border-border-strong/60'
                                : 'text-ink-secondary hover:bg-surface-hover/60 hover:text-ink border border-transparent',
                            )
                          }
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </NavLink>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-border px-4 py-3 text-2xs text-ink-muted">
          <p className="font-mono">UTC storage · local display</p>
        </div>
      </aside>
    </>
  );
}

export function Topbar({ onMenuClick }: { onMenuClick: () => void }) {
  const socket = useSocketStatus();

  return (
    <header className="flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Open navigation menu"
          className="rounded-md border border-border p-1.5 text-ink-secondary hover:text-ink lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>
        <OrganizationSwitcher />
      </div>

      <div className="flex items-center gap-3">
        <div
          className={clsx(
            'hidden sm:inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-2xs',
            socket.status === 'connected'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : socket.status === 'connecting'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-border bg-canvas text-ink-muted',
          )}
          title="Authenticated Socket.IO event stream status"
        >
          {socket.status === 'connected' ? (
            <Wifi className="h-3 w-3" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{socket.status === 'connected' ? 'LIVE STREAM' : socket.status.toUpperCase()}</span>
        </div>
        <NotificationCenter />
        <UserMenu />
      </div>
    </header>
  );
}

export function AppShell() {
  const [sidebarOpen, setSidebarOpen] = React.useState(false);

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <DemoBanner />
        <Topbar onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-[1440px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
