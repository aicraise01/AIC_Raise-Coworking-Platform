import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Flag, Loader2, Send, Trash2 } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import {
  closeConcernTicketOnServer,
  createConcernTicketOnServer,
  fetchConcernTickets,
} from '../services/emailClientService';
import { CONCERN_CATEGORIES, ConcernTicketRecord } from '../types/booking';
import { formatTimestampIST } from '../utils/timeSlots';

export function FlagConcernPage() {
  const { session, environment } = useAuth();
  const [category, setCategory] = useState<string>(CONCERN_CATEGORIES[0]);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const [tickets, setTickets] = useState<ConcernTicketRecord[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [closingId, setClosingId] = useState<string | null>(null);

  const loadTickets = useCallback(async () => {
    setLoadingTickets(true);
    try {
      const res = await fetchConcernTickets(environment);
      if (res.ok && res.tickets) {
        setTickets(res.tickets);
      }
    } finally {
      setLoadingTickets(false);
    }
  }, [environment]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  if (!session || session.role !== 'tenant') return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNote(null);

    const trimmed = message.trim();
    if (trimmed.length < 5) {
      setError('Please describe your concern in at least 5 characters so our team can help.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createConcernTicketOnServer({
        category,
        message: trimmed,
        environment,
      });
      if (!res.ok || !res.ticket) {
        setError(res.error ?? 'Could not submit your ticket. Please try again.');
        return;
      }
      setTickets((prev) => [res.ticket!, ...prev]);
      setMessage('');
      setCategory(CONCERN_CATEGORIES[0]);
      setSuccessNote(
        `Ticket ${res.ticket.id} submitted! Our operations team has been notified. If you posted this by mistake, you can click "Delete Ticket" below anytime — no admin approval needed.`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseTicket = async (ticketId: string) => {
    setError(null);
    setSuccessNote(null);
    setClosingId(ticketId);
    try {
      const res = await closeConcernTicketOnServer({ ticketId, environment });
      if (!res.ok) {
        setError(res.error ?? 'Could not close this ticket. Please try again.');
        return;
      }
      setTickets((prev) => prev.filter((t) => t.id !== ticketId));
      setSuccessNote(`Ticket ${ticketId} has been deleted.`);
    } finally {
      setClosingId(null);
    }
  };

  return (
    <AppShell
      breadcrumb="Startup / Flag a Concern"
      title="Flag a Concern"
      subtitle="How can we help? Report a facility issue or share feedback — our team typically responds within 1 business day."
    >
      <div className="max-w-3xl space-y-6">
        {/* Create Ticket Form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-2.5">
              <Flag className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Create Ticket
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Submitting as <strong>{session.organization}</strong> ({session.email})
                </p>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="concern-category"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              What is it related to?
            </label>
            <select
              id="concern-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {CONCERN_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Choose the option that best matches your issue so it reaches the right team member.
            </p>
          </div>

          <div>
            <label
              htmlFor="concern-message"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Describe your concern
            </label>
            <textarea
              id="concern-message"
              rows={5}
              required
              minLength={5}
              maxLength={4000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Include the room name, date/time (if applicable), and what happened so we can resolve it quickly."
              className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-y"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              <span>Never include passwords or sensitive credentials in your message.</span>
              <span className="tabular-nums">{message.length}/4000</span>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {successNote && (
            <div
              role="status"
              className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{successNote}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Your concern is emailed directly to AIC RAISE operations.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{submitting ? 'Submitting...' : 'Submit Ticket'}</span>
            </button>
          </div>
        </form>

        {/* Submitted Tickets List */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Your Tickets
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Posted something by mistake? Delete it instantly with no admin approval required.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {tickets.length} {tickets.length === 1 ? 'ticket' : 'tickets'}
            </span>
          </div>

          {loadingTickets ? (
            <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Loading your tickets...</span>
            </div>
          ) : tickets.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              You have no submitted concern tickets.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {tickets.map((t) => (
                <li key={t.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                        {t.id}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                        {t.category}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                          t.status === 'open'
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                            : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                        }`}
                      >
                        {t.status}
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
                  <button
                    type="button"
                    disabled={closingId === t.id}
                    onClick={() => handleCloseTicket(t.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 self-start"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{closingId === t.id ? 'Deleting...' : 'Delete Ticket'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppShell>
  );
}
