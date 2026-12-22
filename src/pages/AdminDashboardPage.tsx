import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarPlus,
  FileSpreadsheet,
  ShieldAlert,
  Ticket,
  Users,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { BookingStatusLabel } from '../components/StatusText';
import { AdminRegistrationRequestsPanel } from '../components/AdminRegistrationRequestsPanel';
import { AdminCancellationRequestsPanel } from '../components/AdminCancellationRequestsPanel';
import { useAuth } from '../context/AuthContext';
import {
  getAuditLogsForAdmin,
  getBookingsForSession,
  getCancellationRequestsForSession,
  getFacilities,
  getTenantRegistrationRequestsForAdmin,
  getTenantsForAdmin,
} from '../services/platformService';
import {
  fetchAdminAuditLogs,
  fetchAdminRegistrationRequests,
  fetchAdminTenants,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { AuditLogEntry, TenantAccount, TenantRegistrationRequestRecord } from '../types/booking';
import {
  formatReadableDate,
  formatTime12h,
  formatTimestampIST,
  getTodayIST,
} from '../utils/timeSlots';

export function AdminDashboardPage() {
  const { session, environment } = useAuth();
  const [refreshTick, setRefreshTick] = useState(0);
  const [remoteRequests, setRemoteRequests] = useState<TenantRegistrationRequestRecord[]>([]);
  const [remoteAuditLogs, setRemoteAuditLogs] = useState<AuditLogEntry[]>([]);
  const [remoteTenants, setRemoteTenants] = useState<TenantAccount[]>([]);

  useEffect(() => {
    const refresh = () => setRefreshTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('aic-raise-db-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) return;
    void fetchBookingsBootstrap(environment);
  }, [session, environment]);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) return;
    void fetchAdminRegistrationRequests(environment).then((res) => {
      if (res.ok && res.requests) setRemoteRequests(res.requests);
    });
    void fetchAdminAuditLogs(environment).then((res) => {
      if (res.ok && res.logs) setRemoteAuditLogs(res.logs);
    });
    void fetchAdminTenants(environment).then((res) => {
      if (res.ok && res.tenants) setRemoteTenants(res.tenants);
    });
  }, [session, environment, refreshTick]);

  if (!session || session.role !== 'admin') return null;

  const today = getTodayIST();
  const facilities = getFacilities();
  const bookings = getBookingsForSession(session);
  const localTenants = getTenantsForAdmin(session).data ?? [];
  const tenantMergeMap = new Map<string, TenantAccount>();
  for (const t of localTenants) tenantMergeMap.set(t.id, t);
  for (const t of remoteTenants) tenantMergeMap.set(t.id, t);
  const tenants = Array.from(tenantMergeMap.values());
  const localAuditLogs = getAuditLogsForAdmin(session).data ?? [];
  const localRegistrationRequests = getTenantRegistrationRequestsForAdmin(session).data ?? [];
  const cancellationRequests = getCancellationRequestsForSession(session);

  const regMap = new Map<string, TenantRegistrationRequestRecord>();
  for (const r of localRegistrationRequests) regMap.set(r.id, r);
  for (const r of remoteRequests) regMap.set(r.id, r);
  const registrationRequests = Array.from(regMap.values());

  const auditMap = new Map<string, AuditLogEntry>();
  for (const l of localAuditLogs) auditMap.set(l.id, l);
  for (const l of remoteAuditLogs) auditMap.set(l.id, l);
  const auditLogs = Array.from(auditMap.values()).sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp)
  );

  const pendingRegistrations = registrationRequests.filter((r) => r.status === 'pending').length;
  const pendingCancellations = cancellationRequests.filter((r) => r.status === 'pending').length;

  const tenantMap = new Map(tenants.map((t) => [t.id, t]));
  const todayConfirmed = bookings.filter((b) => b.date === today && b.status === 'confirmed');
  const activeTenants = tenants.filter((t) => t.status === 'active').length;

  return (
    <AppShell
      breadcrumb={`Admin (${environment}) / Dashboard`}
      title="Admin Dashboard"
      subtitle={formatReadableDate(today)}
      primaryAction={
        <Link
          to="/bookings/new"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
        >
          <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>New Booking</span>
        </Link>
      }
    >
      <div className="space-y-6">
        {/* KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Today</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {todayConfirmed.length}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 tabular-nums">
              Facilities open: {facilities.filter((f) => f.status === 'active').length}/{facilities.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Active Startups</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {activeTenants}/{tenants.length}
            </p>
          </div>
          <Link
            to="/admin/registrations"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">Pending Registrations</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {pendingRegistrations}
            </p>
            <p className="text-[11px] text-blue-700 dark:text-blue-400 mt-1 font-medium">
              Open Section A →
            </p>
          </Link>
          <Link
            to="/admin/cancellations"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">Pending Cancellations</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {pendingCancellations}
            </p>
            <p className="text-[11px] text-blue-700 dark:text-blue-400 mt-1 font-medium">
              Open Section B →
            </p>
          </Link>
        </section>

        {/* Quick Actions */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Link
            to="/admin/tenants"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-blue-400 dark:hover:border-blue-500 transition-colors flex items-center gap-3.5"
          >
            <Users className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Startups</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Accounts &amp; credentials</p>
            </div>
          </Link>
          <Link
            to="/admin/bookings"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-blue-400 dark:hover:border-blue-500 transition-colors flex items-center gap-3.5"
          >
            <ShieldAlert className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Bookings</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Records, edits &amp; overrides</p>
            </div>
          </Link>
          <Link
            to="/admin/reports"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 hover:border-blue-400 dark:hover:border-blue-500 transition-colors flex items-center gap-3.5"
          >
            <FileSpreadsheet className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Reports</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Excel, CSV &amp; Drive</p>
            </div>
          </Link>
        </section>

        {/* SECTION A – INDEPENDENT TENANT REGISTRATION REQUESTS */}
        <div className="space-y-2">
          <div className="flex items-center justify-end">
            <Link
              to="/admin/registrations"
              className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
            >
              Open Dedicated Tenant Registration View →
            </Link>
          </div>
          <AdminRegistrationRequestsPanel compact onUpdated={() => setRefreshTick((t) => t + 1)} />
        </div>

        {/* SECTION B – INDEPENDENT BOOKING CANCELLATION REQUESTS */}
        <div className="space-y-2">
          <div className="flex items-center justify-end">
            <Link
              to="/admin/cancellations"
              className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
            >
              Open Dedicated Booking Cancellation View →
            </Link>
          </div>
          <AdminCancellationRequestsPanel compact onUpdated={() => setRefreshTick((t) => t + 1)} />
        </div>

        {/* Today's Bookings + Activity */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Today&apos;s Bookings
              </h2>
              <Link
                to="/admin/bookings"
                className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
              >
                View All
              </Link>
            </div>

            {todayConfirmed.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No bookings today.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <th className="py-2.5 px-4">Startup</th>
                      <th className="py-2.5 px-4">Phone &amp; Gmail</th>
                      <th className="py-2.5 px-4">Facility</th>
                      <th className="py-2.5 px-4">Slot</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Pass</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {todayConfirmed.map((b) => {
                      const t = tenantMap.get(b.tenantId);
                      const phone = b.tenantPhone || t?.phoneNumber || '—';
                      const gmail = b.tenantEmail || t?.email || '—';
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="block font-semibold text-slate-900 dark:text-slate-100">
                              {b.tenantName}
                            </span>
                            <span className="block font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {b.tenantId}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <span className="block font-mono text-slate-800 dark:text-slate-200">
                              {phone}
                            </span>
                            <span className="block text-slate-500 dark:text-slate-400">{gmail}</span>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {b.facilityName}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                            {formatTime12h(b.startTime)}–{formatTime12h(b.endTime)}
                          </td>
                          <td className="py-3 px-4">
                            <BookingStatusLabel status={b.status} overrideStatus={b.overrideStatus} />
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Link
                              to={`/bookings/${b.id}`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                            >
                              <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Pass</span>
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Activity
              </h2>
              <Link
                to="/admin/audit-logs"
                className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
              >
                Logs
              </Link>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.slice(0, 5).map((log) => (
                <div key={log.id} className="p-4 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {log.action}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500 tabular-nums">
                      {formatTimestampIST(log.timestamp)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {log.summary}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
