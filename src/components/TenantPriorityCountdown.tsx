import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ChevronRight,
  Clock,
  History,
  Ticket,
} from 'lucide-react';
import { BookingRecord } from '../types/booking';
import {
  formatCountdownParts,
  formatLongDateIST,
  formatTime12hPadded,
  getBookingBoundsIST,
} from '../utils/bookingCountdown';

interface TenantPriorityCountdownProps {
  activeBooking: BookingRecord | null;
  upcomingBookings: BookingRecord[];
  recentlyCompletedBooking: BookingRecord | null;
  nowMs: number;
  onViewHistory: () => void;
}

const RECENT_COMPLETION_BANNER_MS = 10 * 60 * 1000;

export function TenantPriorityCountdown({
  activeBooking,
  upcomingBookings,
  recentlyCompletedBooking,
  nowMs,
  onViewHistory,
}: TenantPriorityCountdownProps) {
  const [dismissedCompletedId, setDismissedCompletedId] = useState<string | null>(null);

  const otherUpcoming = activeBooking ? upcomingBookings : upcomingBookings.slice(1);

  // Determine whether State 4 (Booking Completed) should take top priority
  let showCompletedHero = false;
  if (!activeBooking && recentlyCompletedBooking && dismissedCompletedId !== recentlyCompletedBooking.id) {
    const endedBounds = getBookingBoundsIST(recentlyCompletedBooking);
    const msSinceEnd = nowMs - endedBounds.endMs;
    if (upcomingBookings.length === 0 || (msSinceEnd >= 0 && msSinceEnd <= RECENT_COMPLETION_BANNER_MS)) {
      showCompletedHero = true;
    }
  }

  // STATE 2 & STATE 3 – Active Booking (and Almost Ending <= 15m)
  if (activeBooking) {
    const bounds = getBookingBoundsIST(activeBooking);
    const remainingMs = Math.max(0, bounds.endMs - nowMs);
    const totalMs = Math.max(1, bounds.endMs - bounds.startMs);
    const elapsedPct = Math.min(100, Math.max(0, Math.round(((nowMs - bounds.startMs) / totalMs) * 100)));
    const parts = formatCountdownParts(remainingMs);
    const isEndingSoon = remainingMs > 0 && remainingMs <= 15 * 60 * 1000;
    const minsLeft = Math.max(1, Math.ceil(remainingMs / 60000));

    return (
      <section
        aria-label="Active conference status"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm"
      >
        <div className="p-6 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                <span>LIVE</span>
              </span>
              <span className="text-xs font-bold tracking-wide text-emerald-700 dark:text-emerald-400">
                YOUR CONFERENCE IS NOW ACTIVE
              </span>
            </div>

            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                {activeBooking.facilityName} – {activeBooking.tenantName}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                Your meeting session is currently running.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 text-sm text-slate-700 dark:text-slate-300 tabular-nums">
              <span>
                <strong className="font-semibold text-slate-900 dark:text-slate-100">Started at:</strong>{' '}
                {formatTime12hPadded(activeBooking.startTime)}
              </span>
              <span>
                <strong className="font-semibold text-slate-900 dark:text-slate-100">Ends at:</strong>{' '}
                {formatTime12hPadded(activeBooking.endTime)}
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {activeBooking.id}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to={`/bookings/${activeBooking.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                <span>View Pass</span>
              </Link>
              {otherUpcoming.length > 0 && (
                <Link
                  to="/my-bookings"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  <span>{otherUpcoming.length} more upcoming</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>
          </div>

          <div
            className={`lg:col-span-5 rounded-xl p-5 border ${
              isEndingSoon
                ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
            }`}
          >
            <p className="text-xs font-bold tracking-wider uppercase text-slate-500 dark:text-slate-400">
              TIME REMAINING
            </p>
            <p
              className={`font-mono text-4xl sm:text-5xl font-bold tracking-tight tabular-nums mt-2 ${
                isEndingSoon
                  ? 'text-amber-800 dark:text-amber-300'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {parts.hhmmss}
            </p>
            <div className="mt-4 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  isEndingSoon ? 'bg-amber-600' : 'bg-blue-700 dark:bg-blue-500'
                }`}
                style={{ width: `${elapsedPct}%` }}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
              {elapsedPct}% elapsed · Asia/Kolkata (IST)
            </p>
          </div>
        </div>

        {/* STATE 3 – Booking Almost Ending (<= 15 minutes remaining) */}
        {isEndingSoon && (
          <div
            role="status"
            className="px-6 py-3.5 bg-amber-50 dark:bg-amber-950/50 border-t border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
          >
            <div className="flex items-start sm:items-center gap-2.5 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
              <div className="text-sm">
                <span className="font-bold">Your conference is ending soon!</span>{' '}
                <span>
                  {minsLeft} {minsLeft === 1 ? 'minute' : 'minutes'} remaining. Please plan accordingly.
                </span>
              </div>
            </div>
          </div>
        )}

        {otherUpcoming.length > 0 && (
          <QueuedBookingsStrip bookings={otherUpcoming} nowMs={nowMs} />
        )}
      </section>
    );
  }

  // STATE 4 – Booking Completed
  if (showCompletedHero && recentlyCompletedBooking) {
    return (
      <section
        aria-label="Completed conference notice"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm"
      >
        <div className="p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-blue-700 dark:text-blue-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>SESSION COMPLETED</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              Your conference has ended.
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Thank you for using AIC RAISE! Your reservation for{' '}
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {recentlyCompletedBooking.facilityName} – {recentlyCompletedBooking.tenantName}
              </strong>{' '}
              ({formatTime12hPadded(recentlyCompletedBooking.startTime)} –{' '}
              {formatTime12hPadded(recentlyCompletedBooking.endTime)}) has moved to Booking History.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {upcomingBookings.length > 0 && (
              <button
                type="button"
                onClick={() => setDismissedCompletedId(recentlyCompletedBooking.id)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                View Next Booking
              </button>
            )}
            <button
              type="button"
              onClick={onViewHistory}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Booking History</span>
            </button>
            <Link
              to="/bookings/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Book Another Space</span>
            </Link>
          </div>
        </div>

        {upcomingBookings.length > 0 && (
          <QueuedBookingsStrip bookings={upcomingBookings} nowMs={nowMs} />
        )}
      </section>
    );
  }

  // STATE 1 – Upcoming Booking
  if (upcomingBookings.length > 0) {
    const nextBooking = upcomingBookings[0];
    const bounds = getBookingBoundsIST(nextBooking);
    const diffMs = Math.max(0, bounds.startMs - nowMs);
    const parts = formatCountdownParts(diffMs);

    return (
      <section
        aria-label="Next booking countdown"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm"
      >
        <div className="p-6 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-6 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-bold tracking-wider uppercase text-blue-700 dark:text-blue-400">
                YOUR NEXT BOOKING
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {nextBooking.id}
              </span>
            </div>

            <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              {nextBooking.facilityName} – {nextBooking.tenantName}
            </h2>

            <div className="space-y-1 text-sm text-slate-600 dark:text-slate-300 tabular-nums">
              <p>
                <span className="font-semibold text-slate-900 dark:text-slate-100">Date:</span>{' '}
                {formatLongDateIST(nextBooking.date)}
              </p>
              <p>
                <span className="font-semibold text-slate-900 dark:text-slate-100">Time:</span>{' '}
                {formatTime12hPadded(nextBooking.startTime)} – {formatTime12hPadded(nextBooking.endTime)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to={`/bookings/${nextBooking.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                <span>View Pass</span>
              </Link>
              <Link
                to="/my-bookings"
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <span>Manage Bookings</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl p-5 bg-blue-50/70 dark:bg-slate-800/80 border border-blue-200/80 dark:border-slate-700">
            <p className="text-xs font-semibold text-blue-800 dark:text-blue-300">
              Countdown
            </p>
            <p className="font-mono text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-2 tracking-tight">
              {parts.days > 0
                ? `${String(parts.days).padStart(2, '0')} ${parts.days === 1 ? 'Day' : 'Days'} : ${String(
                    parts.hours
                  ).padStart(2, '0')} Hours : ${String(parts.minutes).padStart(
                    2,
                    '0'
                  )} Minutes : ${String(parts.seconds).padStart(2, '0')} Seconds`
                : `${String(parts.hours).padStart(2, '0')} Hours : ${String(
                    parts.minutes
                  ).padStart(2, '0')} Minutes : ${String(parts.seconds).padStart(2, '0')} Seconds`}
            </p>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 mt-4">
              {parts.days > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 rounded-lg px-3 py-2 text-center">
                  <p className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {String(parts.days).padStart(2, '0')}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {parts.days === 1 ? 'Day' : 'Days'}
                  </p>
                </div>
              )}
              <div className="bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 rounded-lg px-3 py-2 text-center">
                <p className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {String(parts.hours).padStart(2, '0')}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Hours</p>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 rounded-lg px-3 py-2 text-center">
                <p className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {String(parts.minutes).padStart(2, '0')}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Minutes</p>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 rounded-lg px-3 py-2 text-center">
                <p className="font-mono text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                  {String(parts.seconds).padStart(2, '0')}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Seconds</p>
              </div>
            </div>
          </div>
        </div>

        {otherUpcoming.length > 0 && (
          <QueuedBookingsStrip bookings={otherUpcoming} nowMs={nowMs} />
        )}
      </section>
    );
  }

  // Empty State (No active, upcoming, or recently ended booking today)
  return (
    <section
      aria-label="Booking status"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5 shadow-sm"
    >
      <div className="flex items-start gap-4">
        <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
          <Clock className="w-5 h-5" aria-hidden="true" />
        </div>
        <div>
          <p className="text-xs font-bold tracking-wider uppercase text-blue-700 dark:text-blue-400">
            YOUR NEXT BOOKING
          </p>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            No upcoming sessions scheduled
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Reserve a campus room and your live session countdown will appear right here.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <Link
          to="/availability"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
        >
          <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Check Availability</span>
        </Link>
        <Link
          to="/bookings/new"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
        >
          <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Book a Space</span>
        </Link>
      </div>
    </section>
  );
}

function QueuedBookingsStrip({
  bookings,
  nowMs,
}: {
  bookings: BookingRecord[];
  nowMs: number;
}) {
  return (
    <div className="px-6 py-4 bg-slate-50/70 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Other Upcoming Reservations ({bookings.length})
        </p>
        <Link
          to="/my-bookings"
          className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
        >
          View All
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {bookings.slice(0, 3).map((b) => {
          const bounds = getBookingBoundsIST(b);
          const parts = formatCountdownParts(Math.max(0, bounds.startMs - nowMs));
          const startsIn =
            parts.days > 0
              ? `Starts in ${parts.days}d ${parts.hours}h`
              : `Starts in ${parts.hours}h ${parts.minutes}m`;

          return (
            <Link
              key={b.id}
              to={`/bookings/${b.id}`}
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {b.facilityName}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5">
                  {formatLongDateIST(b.date)} · {formatTime12hPadded(b.startTime)}–
                  {formatTime12hPadded(b.endTime)}
                </p>
              </div>
              <span className="text-[11px] font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap shrink-0">
                {startsIn}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
