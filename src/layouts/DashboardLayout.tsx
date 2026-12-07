import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  Bell,
  BookmarkCheck,
  Database,
  FileCode2,
  Gauge,
  GitCompare,
  Layers,
  Lock,
  LogOut,
  Menu,
  Moon,
  RotateCcw,
  Settings,
  Shield,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { formatTimestamp, HealthStatusLabel } from '../components/StatusIndicator';
import { RbacAuthModal } from '../components/RbacAuthModal';
import { extractApiError } from '../services/api';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: Layers },
  { to: '/replication', label: 'Replication', icon: Activity },
  { to: '/events', label: 'Change Events', icon: Database },
  { to: '/checkpoints', label: 'Checkpoints', icon: BookmarkCheck },
  { to: '/reconciliation', label: 'Reconciliation', icon: GitCompare },
  { to: '/recovery', label: 'Recovery', icon: RotateCcw },
  { to: '/schema', label: 'Schema Registry', icon: FileCode2 },
  { to: '/performance', label: 'Performance', icon: Gauge },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function DashboardLayout() {
  const {
    theme,
    toggleTheme,
    environment,
    setEnvironment,
    overview,
    activity,
    sseConnected,
    auth,
    bootstrapRequired,
    setRbacModalOpen,
    logout,
  } = useCdc();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [envError, setEnvError] = useState<string | null>(null);
  const location = useLocation();

  const alertCount = activity.filter((a) => a.severity === 'error' || a.severity === 'warning').length;
  const activeRoute = NAV_ITEMS.find((item) => item.to === location.pathname)?.label ?? 'Overview';

  const sourceOk = overview?.sourceConnected ?? true;
  const replicaOk = overview?.replicaConnected ?? true;

  const handleEnvChange = async (nextEnv: string) => {
    setEnvError(null);
    try {
      await setEnvironment(nextEnv);
    } catch (err) {
      setEnvError(extractApiError(err, 'Environment switch denied'));
      if (!auth.authenticated) {
        setRbacModalOpen(true);
      }
    }
  };

  const roleBadgeClass =
    auth.role === 'Admin'
      ? 'text-[#0284C7] dark:text-[#38BDF8]'
      : auth.role === 'Operator'
        ? 'text-[#16A34A] dark:text-[#22C55E]'
        : 'text-[#D97706] dark:text-[#F59E0B]';

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0F1117] text-[#0F172A] dark:text-[#F8FAFC]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:shrink-0 bg-[#F1F5F9] dark:bg-[#151922] border-r border-[#E2E8F0] dark:border-[#2A3140]">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="w-7 h-7 rounded bg-[#0284C7] dark:bg-[#38BDF8] flex items-center justify-center text-white dark:text-[#0F1117] font-mono text-xs font-bold shrink-0">
            CDC
          </div>
          <span className="font-semibold text-sm tracking-tight whitespace-nowrap">CDC Sync Monitor</span>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#E2E8F0]/80 dark:bg-[#1B202B] text-[#0284C7] dark:text-[#38BDF8]'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] hover:bg-[#E2E8F0]/40 dark:hover:bg-[#1B202B]/50'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="px-4 py-3 border-t border-[#E2E8F0] dark:border-[#2A3140] text-xs text-[#64748B] dark:text-[#94A3B8] space-y-1.5">
          <div className="flex items-center justify-between">
            <span>Access Role</span>
            <span className={`font-mono text-[11px] font-medium ${roleBadgeClass}`}>{auth.role}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Stream Link</span>
            <span className="font-mono text-[11px] text-[#0F172A] dark:text-[#F8FAFC]">
              {sseConnected ? 'SSE Live' : 'Polling'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Checkpoint</span>
            <span className="font-mono tabular-nums text-[11px] text-[#0F172A] dark:text-[#F8FAFC]">
              #{overview?.checkpointPosition ?? 0}
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] bg-[#F1F5F9] dark:bg-[#151922] border-r border-[#E2E8F0] dark:border-[#2A3140] flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2A3140]">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded bg-[#0284C7] dark:bg-[#38BDF8] flex items-center justify-center text-white dark:text-[#0F1117] font-mono text-xs font-bold">
                  CDC
                </div>
                <span className="font-semibold text-sm">CDC Sync Monitor</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileNavOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#E2E8F0] dark:bg-[#1B202B] text-[#0284C7] dark:text-[#38BDF8]'
                          : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Navigation */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#FFFFFF] dark:bg-[#151922] border-b border-[#E2E8F0] dark:border-[#2A3140] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 rounded-md text-[#64748B] dark:text-[#94A3B8] hover:bg-[#F1F5F9] dark:hover:bg-[#1B202B]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="lg:hidden font-semibold text-sm whitespace-nowrap">CDC Sync Monitor</span>
              <span className="hidden lg:inline text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                {activeRoute}
              </span>
              {overview && (
                <div className="hidden sm:flex items-center gap-2 ml-2">
                  <HealthStatusLabel status={overview.replicationStatus} />
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Environment Selector */}
            <label htmlFor="env-selector" className="sr-only">
              Environment
            </label>
            <select
              id="env-selector"
              value={environment}
              onChange={(e) => void handleEnvChange(e.target.value)}
              aria-label="Select environment"
              className="hidden sm:block h-8 px-2.5 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]"
            >
              <option value="local-dual-db">env: local-dual-db</option>
              <option value="docker-pg-dual">env: docker-pg-dual</option>
              <option value="staging-cluster">env: staging-cluster</option>
            </select>

            {/* Database Connection Status */}
            <div
              className="hidden md:flex items-center gap-2 px-2.5 h-8 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]"
              title="Source & Replica PostgreSQL connection state"
            >
              <span className={sourceOk ? 'text-[#16A34A] dark:text-[#22C55E]' : 'text-[#DC2626] dark:text-[#EF4444]'}>
                src:{sourceOk ? 'up' : 'down'}
              </span>
              <span className="text-[#94A3B8]">/</span>
              <span className={replicaOk ? 'text-[#16A34A] dark:text-[#22C55E]' : 'text-[#DC2626] dark:text-[#EF4444]'}>
                rep:{replicaOk ? 'up' : 'down'}
              </span>
            </div>

            {/* Notification Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Open notifications"
                className="relative p-2 rounded-md text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1B202B]"
              >
                <Bell className="w-4 h-4" />
                {alertCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded bg-[#EF4444] text-white text-[10px] font-mono flex items-center justify-center">
                    {alertCount > 9 ? '9+' : alertCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] shadow-lg z-40">
                  <div className="px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-[#2A3140] flex items-center justify-between">
                    <span className="text-xs font-semibold">Recent Replication Events</span>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="text-xs text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]"
                    >
                      Close
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                    {activity.slice(0, 6).map((item) => (
                      <div key={item.id} className="px-3.5 py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">{item.title}</span>
                          <span className="font-mono tabular-nums text-[11px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                            {formatTimestamp(item.created_at)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[#64748B] dark:text-[#94A3B8] line-clamp-2">{item.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="p-2 rounded-md text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1B202B]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* User Profile & RBAC Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotificationsOpen(false);
                }}
                aria-label="Open operator profile"
                className="flex items-center gap-2 h-8 px-2.5 rounded-md border border-[#E2E8F0] dark:border-[#2A3140] bg-[#F8FAFC] dark:bg-[#1B202B] text-xs font-medium hover:border-[#38BDF8]/60 whitespace-nowrap"
              >
                <User className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8] shrink-0" />
                <span className="hidden sm:inline">{auth.role}</span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] shadow-lg z-40 p-3.5 text-xs space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">{auth.displayName}</div>
                      <div className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">{auth.email}</div>
                    </div>
                    <span className={`font-mono text-[11px] font-semibold shrink-0 ${roleBadgeClass}`}>
                      {auth.role}
                    </span>
                  </div>

                  <div className="py-2 border-y border-[#E2E8F0] dark:border-[#2A3140] text-[#64748B] dark:text-[#94A3B8] space-y-1">
                    <div>Status · {auth.authenticated ? 'Authenticated Session' : 'Guest Read-Only'}</div>
                    <div>Permissions · {auth.permissions.length} granted</div>
                  </div>

                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setRbacModalOpen(true);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117]"
                    >
                      {bootstrapRequired ? <Shield className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                      {bootstrapRequired
                        ? 'Claim Admin Account'
                        : auth.authenticated
                          ? 'Switch Operator Account'
                          : 'Sign In'}
                    </button>

                    <div className="flex items-center gap-2">
                      <Link
                        to="/settings"
                        onClick={() => setProfileOpen(false)}
                        className="flex-1 text-center px-3 py-1.5 rounded-md border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8]"
                      >
                        RBAC Settings
                      </Link>
                      {auth.authenticated && (
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            void logout();
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-[#EF4444]/40 text-[#DC2626] dark:text-[#EF4444]"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Sign Out
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-4">
          {!auth.authenticated && (
            <div className="px-4 py-2.5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#64748B] dark:text-[#94A3B8]">
                <Lock className="w-3.5 h-3.5 text-[#D97706] dark:text-[#F59E0B] shrink-0" />
                <span>
                  Active Role: <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Viewer (Read-Only)</strong> —
                  Worker controls, source mutations, and admin settings require authentication.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRbacModalOpen(true)}
                className="px-3 py-1.5 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                {bootstrapRequired ? 'Claim Admin Access' : 'Sign In'}
              </button>
            </div>
          )}

          {envError && (
            <div className="px-4 py-2.5 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between">
              <span>{envError}</span>
              <button type="button" onClick={() => setEnvError(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          <Outlet />
        </main>
      </div>

      <RbacAuthModal />
    </div>
  );
}
