import React, { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Building2,
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  ClipboardList,
  FileBarChart2,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getCancellationRequestsForSession,
  getTenantRegistrationRequestsForAdmin,
} from '../services/platformService';
import {
  fetchAdminRegistrationRequests,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { TenantRegistrationRequestRecord } from '../types/booking';
import { ThemeToggle } from './ThemeToggle';

interface AppShellProps {
  breadcrumb: string;
  title: string;
  subtitle?: string;
  primaryAction?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({ breadcrumb, title, subtitle, primaryAction, children }: AppShellProps) {
  const { session, environment, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [badgeTick, setBadgeTick] = useState(0);
  const [remoteRequests, setRemoteRequests] = useState<TenantRegistrationRequestRecord[]>([]);

  useEffect(() => {
    const refresh = () => setBadgeTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('aic-raise-db-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  useEffect(() => {
    if (!session || !getInMemoryApiToken()) return;
    void fetchBookingsBootstrap(environment);
  }, [session, environment]);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) return;
    void fetchAdminRegistrationRequests(environment).then((res) => {
      if (res.ok && res.requests) {
        setRemoteRequests(res.requests);
      }
    });
  }, [session, environment, badgeTick]);

  if (!session) return null;

  void badgeTick;
  const isAdmin = session.role === 'admin';
  const localRegistrations = isAdmin
    ? getTenantRegistrationRequestsForAdmin(session).data ?? []
    : [];
  const mergedRegMap = new Map<string, TenantRegistrationRequestRecord>();
  for (const r of localRegistrations) mergedRegMap.set(r.id, r);
  for (const r of remoteRequests) mergedRegMap.set(r.id, r);
  const pendingRegistrations = isAdmin
    ? Array.from(mergedRegMap.values()).filter((r) => r.status === 'pending').length
    : 0;
  const pendingCancellations = isAdmin
    ? getCancellationRequestsForSession(session).filter((r) => r.status === 'pending').length
    : 0;

  type NavItem = {
    to: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    end?: boolean;
    badgeCount?: number;
  };

  const tenantNav: NavItem[] = [
    { to: '/tenant', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/availability', label: 'Availability', icon: CalendarClock },
    { to: '/bookings/new', label: 'New Booking', icon: CalendarPlus },
    { to: '/my-bookings', label: 'My Bookings', icon: ClipboardList },
  ];

  const adminNav: NavItem[] = [
    { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
    {
      to: '/admin/registrations',
      label: 'Tenant Registrations',
      icon: UserCheck,
      badgeCount: pendingRegistrations,
    },
    {
      to: '/admin/cancellations',
      label: 'Booking Cancellations',
      icon: CalendarX2,
      badgeCount: pendingCancellations,
    },
    { to: '/availability', label: 'Availability', icon: CalendarClock },
    { to: '/bookings/new', label: 'New Booking', icon: CalendarPlus },
    { to: '/admin/bookings', label: 'Bookings', icon: ClipboardList },
    { to: '/admin/tenants', label: 'Startups', icon: Users },
    { to: '/admin/facilities', label: 'Facilities', icon: Building2 },
    { to: '/admin/reports', label: 'Reports', icon: FileBarChart2 },
    { to: '/admin/audit-logs', label: 'Audit Logs', icon: History },
    { to: '/admin/settings', label: 'Settings', icon: Settings },
  ];

  const navItems = isAdmin ? adminNav : tenantNav;

  const handleSignOut = () => {
    logout();
    navigate('/login');
  };

  const renderNavLinks = (onSelect?: () => void) => (
    <nav className="flex flex-col gap-1 px-3 py-4" aria-label="Workspace navigation">
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onSelect}
            className={({ isActive }) =>
              `flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 text-[11px] font-bold rounded tabular-nums shrink-0 ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {item.badgeCount}
                  </span>
                )}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 no-print">
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <Link
            to={isAdmin ? '/admin' : '/tenant'}
            className="flex items-center shrink-0 dark:bg-white dark:rounded-lg dark:px-2 dark:py-0.5"
            aria-label="AIC RAISE Dashboard"
          >
            <img
              src="/assets/aistudio/AIC_Rathinam__1__c167b52f.png"
              alt="AIC RAISE"
              className="h-7 w-auto max-w-[155px] object-contain"
            />
          </Link>
          <span
            className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 border rounded ${
              environment === 'TESTING'
                ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                : 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            {environment}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto">{renderNavLinks()}</div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90">
          <div className="flex items-start gap-2.5 mb-3">
            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-700 text-white flex items-center justify-center text-xs font-bold shrink-0">
              {session.displayName
                .split(' ')
                .map((s) => s[0])
                .slice(0, 2)
                .join('')}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {session.displayName}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {session.organization}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1">
                {isAdmin && (
                  <ShieldCheck className="w-3 h-3 text-blue-700 dark:text-blue-400 shrink-0" aria-hidden="true" />
                )}
                <span>{isAdmin ? 'Administrator' : 'Authorized Tenant'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden no-print">
          <div
            className="fixed inset-0 bg-slate-900/50 dark:bg-black/70"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 w-72 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div className="dark:bg-white dark:rounded-lg dark:px-2 dark:py-0.5">
                <img
                  src="/assets/aistudio/AIC_Rathinam__1__c167b52f.png"
                  alt="AIC RAISE"
                  className="h-8 w-auto max-w-[190px] object-contain"
                />
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {renderNavLinks(() => setMobileNavOpen(false))}
            </div>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Theme</span>
                <ThemeToggle />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {session.displayName}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {session.organization} · {environment}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 truncate">
              {breadcrumb}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden xl:inline-block text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Asia/Kolkata (IST)
            </span>
            <ThemeToggle />
            {primaryAction}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          <div className="mb-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 no-print">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {title}
              </h1>
              {subtitle && (
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{subtitle}</p>
              )}
            </div>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
