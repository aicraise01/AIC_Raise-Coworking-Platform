import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CalendarPlus, CheckCircle2, ChevronRight, Clock, Ticket, X, XCircle } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { CancellationRequestModal } from '../components/CancellationRequestModal';
import { FacilityImage } from '../components/FacilityImage';
import { BookingStatusLabel, CancellationRequestStatusLabel } from '../components/StatusText';
import { TenantPriorityCountdown } from '../components/TenantPriorityCountdown';
import { useAuth } from '../context/AuthContext';
import {
  getBookingsForSession,
  getCancellationRequestsForSession,
  getFacilities,
  getFacilityDayAvailability,
  getTenantNotifications,
  markTenantNotificationRead,
} from '../services/platformService';
import {
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  markNotificationsReadOnServer,
} from '../services/emailClientService';
import { BookingRecord, CancellationRequestRecord } from '../types/booking';
import {
  classifyTenantBookings,
  getTodayISTFromMs,
} from '../utils/bookingCountdown';
import {
  formatDuration,
  formatReadableDate,
  formatTime12h,
  getTodayIST,
} from '../utils/timeSlots';

export function TenantDashboardPage() {
  const { session, environment } = useAuth();
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [tickMs, setTickMs] = useState(() => Date.now());
  const [dbRefreshCount, setDbRefreshCount] = useState(0);
  const [reservationTab, setReservationTab] = useState<'upcoming' | 'history'>('upcoming');
  const [requestTarget, setRequestTarget] = useState<BookingRecord | null>(null);
  const [requestSuccessBanner, setRequestSuccessBanner] = useState<string | null>(null);
  const reservationsRef = useRef<HTMLElement | null>(null);

  const syncServerClock = useCallback(async () => {
    try {
      const reqStart = Date.now();
      const res = await fetch(window.location.origin, { method: 'HEAD', cache: 'no-store' });
      if (!res.ok) return;
      const dateHeader = res.headers.get('date');
      if (!dateHeader) return;
      const serverMs = Date.parse(dateHeader);
      if (!Number.isFinite(serverMs)) return;
      const reqEnd = Date.now();
      const midpoint = reqStart + Math.round((reqEnd - reqStart) / 2);
      setServerOffsetMs(serverMs - midpoint);
    } catch {
      // Fallback gracefully to device UTC clock when offline
    }
  }, []);

  useEffect(() => {
    void syncServerClock();
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    const clockTimer = window.setInterval(() => {
      setTickMs(Date.now());
    }, 1000);

    const serverSyncTimer = window.setInterval(() => {
      void syncServerClock();
      if (session && getInMemoryApiToken()) {
        void fetchBookingsBootstrap(environment);
      } else {
        setDbRefreshCount((c) => c + 1);
      }
    }, 30000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        setTickMs(Date.now());
        setDbRefreshCount((c) => c + 1);
        void syncServerClock();
      }
    };

    const handleStorage = () => {
      setDbRefreshCount((c) => c + 1);
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('aic-raise-db-updated', handleStorage);

    return () => {
      window.clearInterval(clockTimer);
      window.clearInterval(serverSyncTimer);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('aic-raise-db-updated', handleStorage);
    };
  }, [syncServerClock, session, environment]);

  const nowMs = tickMs + serverOffsetMs;
  const today = getTodayISTFromMs(nowMs) || getTodayIST();

  // Re-evaluate bookings from database every tick & on storage/focus refreshes
  // so cancellations, reschedules, and completed sessions reflect immediately.
  const myBookings = useMemo(() => {
    if (!session) return [];
    void dbRefreshCount;
    void tickMs;
    return getBookingsForSession(session);
  }, [session, dbRefreshCount, tickMs]);

  const facilities = useMemo(() => {
    void dbRefreshCount;
    return getFacilities();
  }, [dbRefreshCount]);

  const cancellationRequests = useMemo(() => {
    if (!session) return [];
    void dbRefreshCount;
    return getCancellationRequestsForSession(session);
  }, [session, dbRefreshCount]);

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
    void dbRefreshCount;
    return getTenantNotifications(session).filter((n) => !n.read);
  }, [session, dbRefreshCount]);

  const classified = useMemo(
    () => classifyTenantBookings(myBookings, nowMs),
    [myBookings, nowMs]
  );

  if (!session) return null;

  const { activeBooking, upcomingBookings, recentlyCompletedBooking, historyBookings } = classified;

  const upcomingAndActiveList = activeBooking
    ? [activeBooking, ...upcomingBookings]
    : upcomingBookings;

  const confirmedCount = myBookings.filter((b) => b.status === 'confirmed').length;
  const cancelledCount = myBookings.filter((b) => b.status === 'cancelled').length;
  const activeFacilitiesCount = facilities.filter((f) => f.status === 'active').length;

  const handleViewHistory = () => {
    setReservationTab('history');
    reservationsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <AppShell
      breadcrumb={`${session.organization} / Dashboard`}
      title={`Welcome, ${session.displayName}`}
      subtitle={session.organization}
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
      <div className="space-y-8">
        {/* Real-time Admin Decision Notifications & Cancellation Request Confirmation */}
        {(unreadNotifications.length > 0 || requestSuccessBanner) && (
          <div className="space-y-3">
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
          </div>
        )}

        {/* Priority Booking Status & Live Countdown */}
        <TenantPriorityCountdown
          activeBooking={activeBooking}
          upcomingBookings={upcomingBookings}
          recentlyCompletedBooking={recentlyCompletedBooking}
          nowMs={nowMs}
          onViewHistory={handleViewHistory}
        />

        {/* 4-Column KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Active &amp; Upcoming</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {upcomingAndActiveList.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Confirmed</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {confirmedCount}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Cancelled</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {cancelledCount}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Open Spaces</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {activeFacilitiesCount}/{facilities.length}
            </p>
          </div>
        </section>

        {/* Today's Availability */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Today · {formatReadableDate(today)}
            </h2>
            <Link
              to="/availability"
              className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>All Dates</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {facilities.map((facility) => {
              const slots = getFacilityDayAvailability(facility.id, today, session);
              const openCount = slots.filter((s) => s.state === 'available').length;
              const isInactive = facility.status !== 'active';

              return (
                <div
                  key={facility.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-[16/10] bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <FacilityImage
                      src={facility.imageUrl}
                      alt={facility.name}
                      title={facility.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {facility.floorZone} · {facility.capacity} seats
                      </p>
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 mt-1">
                        {facility.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 tabular-nums">
                        {isInactive ? (
                          <span className="text-amber-700 dark:text-amber-400 font-semibold">Inactive</span>
                        ) : (
                          <span>
                            <strong className="text-emerald-700 dark:text-emerald-400">{openCount}</strong>/{slots.length} open
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <Link
                        to={`/availability?facility=${facility.id}&date=${today}`}
                        className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                      >
                        Schedule
                      </Link>
                      {!isInactive ? (
                        <Link
                          to={`/bookings/new?facility=${facility.id}&date=${today}`}
                          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
                        >
                          Book
                        </Link>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">Closed</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Upcoming & Booking History */}
        <section
          id="tenant-reservations"
          ref={reservationsRef}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setReservationTab('upcoming')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  reservationTab === 'upcoming'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Upcoming ({upcomingAndActiveList.length})
              </button>
              <button
                type="button"
                onClick={() => setReservationTab('history')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  reservationTab === 'history'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Booking History ({historyBookings.length})
              </button>
            </div>

            <Link
              to="/my-bookings"
              className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap"
            >
              Manage All →
            </Link>
          </div>

          {(() => {
            const visibleRows =
              reservationTab === 'upcoming' ? upcomingAndActiveList : historyBookings;

            if (visibleRows.length === 0) {
              return (
                <div className="p-8 text-center">
                  <Clock className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    {reservationTab === 'upcoming'
                      ? 'No upcoming bookings'
                      : 'No past bookings yet'}
                  </p>
                  {reservationTab === 'upcoming' && (
                    <Link
                      to="/bookings/new"
                      className="inline-flex items-center gap-2 mt-3 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                    >
                      <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                      <span>Book a Space</span>
                    </Link>
                  )}
                </div>
              );
            }

            return (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <th className="py-3 px-4">ID</th>
                      <th className="py-3 px-4">Facility</th>
                      <th className="py-3 px-4">Date &amp; Time</th>
                      <th className="py-3 px-4">Purpose</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleRows.slice(0, 8).map((b) => {
                      const isLiveRow = activeBooking?.id === b.id;
                      const isCompletedHistory =
                        reservationTab === 'history' && b.status === 'confirmed';
                      const cancelReq = latestRequestByBookingId.get(b.id);
                      const hasPendingCancel = cancelReq?.status === 'pending';

                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                            {b.id}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {b.facilityName}
                          </td>
                          <td className="py-3 px-4 text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                            {formatReadableDate(b.date)} · {formatTime12h(b.startTime)}–{formatTime12h(b.endTime)} (
                            {formatDuration(b.startTime, b.endTime)})
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400 max-w-xs truncate">
                            {b.purpose}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap space-y-1">
                            {isLiveRow ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                                <span>Live Now</span>
                              </span>
                            ) : isCompletedHistory ? (
                              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Completed
                              </span>
                            ) : (
                              <BookingStatusLabel status={b.status} overrideStatus={b.overrideStatus} />
                            )}
                            {cancelReq && (
                              <div className="block">
                                <CancellationRequestStatusLabel status={cancelReq.status} />
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-3">
                            <Link
                              to={`/bookings/${b.id}`}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                            >
                              <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Ticket</span>
                            </Link>
                            {b.status === 'confirmed' && !isCompletedHistory && !hasPendingCancel && (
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
            );
          })()}
        </section>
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
            setDbRefreshCount((c) => c + 1);
          }}
        />
      )}
    </AppShell>
  );
}
