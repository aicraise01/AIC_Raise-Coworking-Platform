import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Mail } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AdminRegistrationRequestsPanel } from '../components/AdminRegistrationRequestsPanel';
import { useAuth } from '../context/AuthContext';
import { getEmailDispatchLogsForAdmin } from '../services/platformService';
import {
  fetchAdminEmailLogs,
  fetchEmailProviderStatus,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { EmailDispatchLogEntry } from '../types/booking';
import { formatTimestampIST } from '../utils/timeSlots';

export function AdminRegistrationRequestsPage() {
  const { session, environment } = useAuth();
  const [tick, setTick] = useState(0);
  const [remoteEmailLogs, setRemoteEmailLogs] = useState<EmailDispatchLogEntry[]>([]);
  const [emailStatus, setEmailStatus] = useState<{
    configured: boolean;
    provider: 'resend' | 'smtp' | 'preview';
  }>({ configured: false, provider: 'preview' });

  useEffect(() => {
    void fetchEmailProviderStatus().then(setEmailStatus);
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('aic-raise-db-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) return;
    void fetchAdminEmailLogs(environment).then((res) => {
      if (res.ok && res.logs) {
        setRemoteEmailLogs(res.logs);
      }
    });
  }, [session, environment, tick]);

  if (!session || session.role !== 'admin') return null;

  const localLogs = getEmailDispatchLogsForAdmin(session).data ?? [];
  const logMap = new Map<string, EmailDispatchLogEntry>();
  for (const log of localLogs) logMap.set(log.id, log);
  for (const log of remoteEmailLogs) logMap.set(log.id, log);
  const emailLogs = Array.from(logMap.values()).sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp)
  );

  return (
    <AppShell
      breadcrumb={`Admin (${environment}) / Tenant Registration Requests`}
      title="Tenant Registration Requests"
      subtitle="Approve or reject startup onboarding requests before tenant sign-in is enabled."
      primaryAction={
        <Link
          to="/admin/audit-logs"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <History className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Audit Logs</span>
        </Link>
      }
    >
      <div className="space-y-6">
        <AdminRegistrationRequestsPanel onUpdated={() => setTick((t) => t + 1)} />

        {/* Recent Email Dispatch Audit Summary */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Automated Email Notification Log
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Transport: {emailStatus.provider.toUpperCase()} (
                  {emailStatus.configured ? 'Live SMTP/Resend active' : 'Safe preview mode until RESEND_API_KEY or SMTP env vars are set'})
                </p>
              </div>
            </div>
          </div>

          {emailLogs.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
              No registration or cancellation emails dispatched yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 font-semibold">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Recipient</th>
                    <th className="py-2.5 px-4">Event</th>
                    <th className="py-2.5 px-4">Subject</th>
                    <th className="py-2.5 px-4">Delivery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {emailLogs.slice(0, 12).map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatTimestampIST(log.timestamp)}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {log.recipient}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {log.eventType}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{log.subject}</td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            log.deliveryStatus === 'sent'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : log.deliveryStatus === 'failed'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {log.deliveryStatus === 'sent'
                            ? 'Sent'
                            : log.deliveryStatus === 'failed'
                            ? 'Failed'
                            : 'Preview Queued'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
