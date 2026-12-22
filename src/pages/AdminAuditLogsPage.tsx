import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import { getAuditLogsForAdmin, getOverridesForAdmin } from '../services/platformService';
import {
  fetchAdminAuditLogs,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { AuditLogEntry } from '../types/booking';
import { formatReadableDate, formatTimestampIST } from '../utils/timeSlots';

export function AdminAuditLogsPage() {
  const { session, environment } = useAuth();
  const [tab, setTab] = useState<'audit' | 'overrides'>('audit');
  const [query, setQuery] = useState('');
  const [syncTick, setSyncTick] = useState(0);
  const [remoteLogs, setRemoteLogs] = useState<AuditLogEntry[]>([]);

  useEffect(() => {
    const bump = () => setSyncTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', bump);
    if (session && session.role === 'admin' && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
      void fetchAdminAuditLogs(environment).then((res) => {
        if (res.ok && res.logs) {
          setRemoteLogs(res.logs);
        }
      });
    }
    return () => window.removeEventListener('aic-raise-db-updated', bump);
  }, [session, environment]);

  const logs = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void syncTick;
    const local = getAuditLogsForAdmin(session).data ?? [];
    const map = new Map<string, AuditLogEntry>();
    for (const entry of local) map.set(entry.id, entry);
    for (const entry of remoteLogs) map.set(entry.id, entry);
    return Array.from(map.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [session, remoteLogs, syncTick]);

  const overrides = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void syncTick;
    return getOverridesForAdmin(session).data ?? [];
  }, [session, syncTick]);

  if (!session || session.role !== 'admin') return null;

  const q = query.trim().toLowerCase();

  const filteredLogs = logs.filter((l) => {
    if (!q) return true;
    return (
      l.action.toLowerCase().includes(q) ||
      l.actorName.toLowerCase().includes(q) ||
      l.summary.toLowerCase().includes(q) ||
      l.targetId.toLowerCase().includes(q)
    );
  });

  const filteredOverrides = overrides.filter((o) => {
    if (!q) return true;
    return (
      o.affectedBookingId.toLowerCase().includes(q) ||
      o.newOrPriorityBookingId.toLowerCase().includes(q) ||
      o.reason.toLowerCase().includes(q) ||
      o.adminName.toLowerCase().includes(q)
    );
  });

  return (
    <AppShell
      breadcrumb="Admin / Audit Logs"
      title="Audit Logs"
      subtitle="Activity and override history."
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === 'audit'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Audit Logs ({logs.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('overrides')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === 'overrides'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Overrides Ledger ({overrides.length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-2.5" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search actor, action, ID, reason..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {tab === 'audit' ? (
          filteredLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No audit entries match your search.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Timestamp (IST)</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Summary &amp; Before / After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatTimestampIST(log.timestamp)}
                        <span className="block text-[11px] text-slate-400 dark:text-slate-500">{log.id}</span>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                          {log.actorName}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 capitalize">{log.actorRole}</span>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {log.action}
                        <span className="block font-normal text-slate-500 dark:text-slate-400">
                          {log.targetId}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs space-y-1">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{log.summary}</p>
                        {log.beforeValue && (
                          <p className="text-slate-600 dark:text-slate-300">
                            <span className="font-semibold">Before:</span> {log.beforeValue}
                          </p>
                        )}
                        {log.afterValue && (
                          <p className="text-slate-600 dark:text-slate-300">
                            <span className="font-semibold">After:</span> {log.afterValue}
                          </p>
                        )}
                        {log.details && (
                          <p className="text-slate-500 dark:text-slate-400">{log.details}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredOverrides.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No administrative overrides have been recorded.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">Override ID &amp; Time</th>
                  <th className="py-3 px-4">Administrator</th>
                  <th className="py-3 px-4">Facility &amp; Date</th>
                  <th className="py-3 px-4">Before / After Snapshot</th>
                  <th className="py-3 px-4">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredOverrides.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 block">{o.id}</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatTimestampIST(o.timestamp)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {o.adminName}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className="font-medium text-slate-900 dark:text-slate-100 block">
                        {o.facilityName}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatReadableDate(o.date)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs space-y-1">
                      <p className="text-rose-800 dark:text-rose-300">
                        <span className="font-semibold">Before:</span> {o.beforeSnapshot}
                      </p>
                      <p className="text-emerald-800 dark:text-emerald-300">
                        <span className="font-semibold">After:</span> {o.afterSnapshot}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 max-w-xs">
                      {o.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
