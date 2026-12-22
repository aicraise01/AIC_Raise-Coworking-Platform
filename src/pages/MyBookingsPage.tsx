import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CalendarPlus, CheckCircle2, Clock, Search, Ticket, X, XCircle } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { CancellationRequestModal } from '../components/CancellationRequestModal';
import { BookingStatusLabel, CancellationRequestStatusLabel } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import {
  getBookingsForSession,
  getCancellationRequestsForSession,
  getTenantNotifications,
  markTenantNotificationRead,
} from '../services/platformService';
import {
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  markNotificationsReadOnServer,
} from '../services/emailClientService';
import { BookingRecord, BookingStatus, CancellationRequestRecord } from '../types/booking';
import { formatDuration, formatReadableDate, formatTime12h } from '../utils/timeSlots';

export function MyBookingsPage() {
  const { session, environment } = useAuth();
  const [statusFilter, setStatusFilter] = useState<'all' | BookingStatus>('all');
  const [query, setQuery] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [requestTarget, setRequestTarget] = useState<BookingRecord | null>(null);
  const [requestSuccessBanner, setRequestSuccessBanner] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setRefreshTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    window.addEventListener('storage', refresh);
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    return () => {
      window.removeEventListener('aic-raise-db-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [session, environment]);

  const bookings = useMemo(() => {
    if (!session) return [];
    void refreshTick;
    return getBookingsForSession(session);
  }, [session, refreshTick]);

  const cancellationRequests = useMemo(() => {
    if (!session) return [];
    void refreshTick;
    return getCancellationRequestsForSession(session);
  }, [session, refreshTick]);

  const latestRequestByBookingId = useMemo(() => {
    const map = new Map<string, CancellationRequestRecord>();
    for (const req of cancellationRequests) {
      if (!map.has(req.bookingId)) {
        map.set(req.bookingId, req);
      }
    }
    return map;
  }, [cancellationRequests]);

  const unreadNotifications = useMemo(() => {
    if (!session) return [];
    void refreshTick;
    return getTenantNotifications(session).filter((n) => !n.read);
  }, [session, refreshTick]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bookings.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.id.toLowerCase().includes(q) ||
        b.facilityName.toLowerCase().includes(q) ||
        b.purpose.toLowerCase().includes(q)
      );
    });
  }, [bookings, statusFilter, query]);

  if (!session) return null;

  return (
    <AppShell
      breadcrumb={`AIC RAISE / ${session.organization} / My Bookings`}
      title="My Bookings"
      subtitle="View your booking history, download confirmation tickets, or submit cancellation requests."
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
      <div className="space-y-4">
        {requestSuccessBanner && (
          <div
            role="status"
            className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-200 flex items-start justify-between gap-3 text-sm"
          >
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p>{requestSuccessBanner}</p>
            </div>
            <button
              type="button"
              onClick={() => setRequestSuccessBanner(null)}
              aria-label="Dismiss confirmation banner"
              className="p-1 text-amber-700 dark:text-amber-300 hover:opacity-75 shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {unreadNotifications.map((notif) => {
          const isApproved = notif.type === 'cancellation_approved';
          return (
            <div
              key={notif.id}
              role="status"
              className={`p-4 rounded-xl border flex items-start justify-between gap-3 text-sm ${
                isApproved
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {isApproved ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <Bell className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div>
                  <p className="font-semibold">{notif.title}</p>
                  <p className="text-xs mt-0.5 opacity-90">{notif.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  markTenantNotificationRead(session, notif.id);
                  if (getInMemoryApiToken()) {
                    void markNotificationsReadOnServer({
                      environment,
                      notificationId: notif.id,
                    });
                  }
                }}
                aria-label="Dismiss notification"
                className="p-1 hover:opacity-75 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* Filter Bar */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
              {(['all', 'confirmed', 'cancelled', 'overridden'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors whitespace-nowrap ${
                    statusFilter === status
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-2.5" aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ID, facility, purpose..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Table */}
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No bookings match your current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Booking ID</th>
                    <th className="py-3 px-4">Facility</th>
                    <th className="py-3 px-4">Date &amp; Time (IST)</th>
                    <th className="py-3 px-4">Purpose</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((b) => {
                    const cancelReq = latestRequestByBookingId.get(b.id);
                    const hasPendingCancel = cancelReq?.status === 'pending';

                    return (
                      <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                          {b.id}
                        </td>
                        <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {b.facilityName}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {formatReadableDate(b.date)} · {formatTime12h(b.startTime)}–{formatTime12h(b.endTime)} (
                          {formatDuration(b.startTime, b.endTime)})
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 max-w-xs">
                          <span className="block truncate">{b.purpose}</span>
                          {b.cancellationReason && (
                            <span className="block text-xs text-rose-700 dark:text-rose-400 truncate">
                              Cancelled: {b.cancellationReason}
                            </span>
                          )}
                          {b.overrideReason && (
                            <span className="block text-xs text-amber-700 dark:text-amber-400 truncate">
                              Override: {b.overrideReason}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 space-y-1">
                          <BookingStatusLabel status={b.status} overrideStatus={b.overrideStatus} />
                          {cancelReq && (
                            <div className="block">
                              <CancellationRequestStatusLabel status={cancelReq.status} showDescription />
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-3">
                          <Link
                            to={`/bookings/${b.id}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                          >
                            <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Details &amp; Ticket</span>
                          </Link>
                          {b.status === 'confirmed' && !hasPendingCancel && (
                            <button
                              type="button"
                              onClick={() => setRequestTarget(b)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Request Cancellation</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {requestTarget && (
        <CancellationRequestModal
          session={session}
          booking={requestTarget}
          onClose={() => setRequestTarget(null)}
          onSubmitted={() => {
            setRequestTarget(null);
            setRequestSuccessBanner(
              'Your cancellation request has been sent to the administrator. Your booking is still active until the administrator approves your request.'
            );
            setRefreshTick((t) => t + 1);
          }}
        />
      )}
    </AppShell>
  );
}
