import { BookingRecord } from '../types/booking';
import { FACILITY_TIMEZONE, getTodayIST } from './timeSlots';

export interface BookingTimeBounds {
  startMs: number;
  endMs: number;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalHours: number;
  hhmmss: string;
}

export interface ClassifiedTenantBookings {
  activeBooking: BookingRecord | null;
  upcomingBookings: BookingRecord[];
  recentlyCompletedBooking: BookingRecord | null;
  historyBookings: BookingRecord[];
}

/**
 * Parse a booking's YYYY-MM-DD and HH:mm in Asia/Kolkata (+05:30)
 * into exact UTC epoch milliseconds, independent of client browser timezone.
 */
export function getBookingBoundsIST(booking: Pick<BookingRecord, 'date' | 'startTime' | 'endTime'>): BookingTimeBounds {
  const startIso = `${booking.date}T${booking.startTime}:00+05:30`;
  const endIso = `${booking.date}T${booking.endTime}:00+05:30`;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  return {
    startMs: Number.isFinite(startMs) ? startMs : 0,
    endMs: Number.isFinite(endMs) ? endMs : 0,
  };
}

export function getTodayISTFromMs(nowMs: number): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: FACILITY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date(nowMs));
}

export function classifyTenantBookings(
  bookings: BookingRecord[],
  nowMs: number
): ClassifiedTenantBookings {
  const confirmed = bookings.filter((b) => b.status === 'confirmed');

  const activeList: Array<{ booking: BookingRecord; bounds: BookingTimeBounds }> = [];
  const upcomingList: Array<{ booking: BookingRecord; bounds: BookingTimeBounds }> = [];
  const endedConfirmedList: Array<{ booking: BookingRecord; bounds: BookingTimeBounds }> = [];

  for (const booking of confirmed) {
    const bounds = getBookingBoundsIST(booking);
    if (bounds.startMs <= 0 || bounds.endMs <= 0) continue;

    if (nowMs >= bounds.startMs && nowMs < bounds.endMs) {
      activeList.push({ booking, bounds });
    } else if (nowMs < bounds.startMs) {
      upcomingList.push({ booking, bounds });
    } else {
      endedConfirmedList.push({ booking, bounds });
    }
  }

  activeList.sort((a, b) => a.bounds.endMs - b.bounds.endMs);
  upcomingList.sort((a, b) => a.bounds.startMs - b.bounds.startMs);
  endedConfirmedList.sort((a, b) => b.bounds.endMs - a.bounds.endMs);

  const todayIST = getTodayISTFromMs(nowMs) || getTodayIST();
  const recentWindowMs = 6 * 60 * 60 * 1000; // Same-day or ended within 6 hours

  const recentlyCompletedEntry =
    endedConfirmedList.find(
      ({ booking, bounds }) =>
        booking.date === todayIST || nowMs - bounds.endMs <= recentWindowMs
    ) ?? null;

  const historyBookings = bookings
    .filter((b) => {
      if (b.status !== 'confirmed') return true;
      const bounds = getBookingBoundsIST(b);
      return bounds.endMs > 0 && nowMs >= bounds.endMs;
    })
    .sort((a, b) => {
      const ba = getBookingBoundsIST(a);
      const bb = getBookingBoundsIST(b);
      return bb.endMs - ba.endMs;
    });

  return {
    activeBooking: activeList[0]?.booking ?? null,
    upcomingBookings: upcomingList.map((item) => item.booking),
    recentlyCompletedBooking: recentlyCompletedEntry?.booking ?? null,
    historyBookings,
  };
}

export function formatLongDateIST(isoDate: string): string {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('en-GB', {
    timeZone: FACILITY_TIMEZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatTime12hPadded(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(hour12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatCountdownParts(diffMs: number): CountdownParts {
  const clampedSec = Math.max(0, Math.floor(diffMs / 1000));
  const days = Math.floor(clampedSec / 86400);
  const hours = Math.floor((clampedSec % 86400) / 3600);
  const minutes = Math.floor((clampedSec % 3600) / 60);
  const seconds = clampedSec % 60;
  const totalHours = Math.floor(clampedSec / 3600);

  const hhmmss = `${String(totalHours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds
  ).padStart(2, '0')}`;

  return {
    days,
    hours,
    minutes,
    seconds,
    totalHours,
    hhmmss,
  };
}
