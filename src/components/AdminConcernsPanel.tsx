import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Flag, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  closeConcernTicketOnServer,
  fetchConcernTickets,
} from '../services/emailClientService';
import { ConcernTicketRecord } from '../types/booking';
import { formatTimestampIST } from '../utils/timeSlots';

export function AdminConcernsPanel() {
  const { session, environment } = useAuth();
  const [tickets, setTickets] = useState<ConcernTicketRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'open' | 'closed'>('open');
  const [closingId, setClosingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTickets = useCallback(async () => {
    if (!session || session.role !== 'admin') return;
    setLoading(true);
    try {
      const res = await fetchConcernTickets(environment);
      if (res.ok && res.tickets) {
        setTickets(res.tickets);
      }
    } finally {
      setLoading(false);
    }
  }, [session, environment]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  if (!session || session.role !== 'admin') return null;

  const openCount = tickets.filter((t) => t.status === 'open').length;
  const closedCount = tickets.filter((t) => t.status === 'closed').length;
  const visible = tickets.filter((t) => t.status === filter);

  const handleCloseTicket = async (ticketId: string) => {
    setError(null);
    setClosingId(ticketId);
    try {
      const res = await closeConcernTicketOnServer({ ticketId, environment });
      if (!res.ok) {
        setError(res.error ?? 'Failed to close concern ticket.');
        return;
      }
      setTickets((prev) =>
        prev.map((t) => (t.id === ticketId && res.ticket ? res.ticket : t))
      );
      window.dispatchEvent(new Event('aic-raise-db-updated'));
    } finally {
      setClosingId(null);
    }
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Flag className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Startup Concerns
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tickets raised via Flag a Concern.
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setFilter('open')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors tabular-nums ${
              filter === 'open'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Open ({openCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('closed')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors tabular-nums ${
              filter === 'closed'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Closed ({closedCount})
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-5 mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>Loading concern tickets...</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          No {filter} concern tickets.
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {visible.map((t) => (
            <li key={t.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                    {t.id}
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {t.tenantName}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">({t.tenantEmail})</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                    {t.category}
                  </span>
                </div>
                <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                  {t.message}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Submitted {formatTimestampIST(t.createdAt)}
                  {t.status === 'closed' && t.closedAt
                    ? ` · Closed ${formatTimestampIST(t.closedAt)}${
                        t.closedByName ? ` by ${t.closedByName}` : ''
                      }`
                    : ''}
                </p>
              </div>
              {t.status === 'open' ? (
                <button
                  type="button"
                  disabled={closingId === t.id}
                  onClick={() => handleCloseTicket(t.id)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-700 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 self-start"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{closingId === t.id ? 'Closing...' : 'Close Ticket'}</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 self-start">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Closed</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
