export const FACILITY_TIMEZONE = 'Asia/Kolkata';

export function getTodayIST(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: FACILITY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date()); // YYYY-MM-DD in Asia/Kolkata
}

export function getNowISTFormatted(): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: FACILITY_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());
}

export function addDaysISO(baseISO: string, days: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function formatReadableDate(isoDate: string): string {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('en-IN', {
    timeZone: FACILITY_TIMEZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortDate(isoDate: string): { weekday: string; day: string; month: string } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return {
    weekday: dt.toLocaleDateString('en-IN', { timeZone: FACILITY_TIMEZONE, weekday: 'short' }),
    day: String(d).padStart(2, '0'),
    month: dt.toLocaleDateString('en-IN', { timeZone: FACILITY_TIMEZONE, month: 'short' }),
  };
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatDuration(startTime: string, endTime: string): string {
  const diff = timeToMinutes(endTime) - timeToMinutes(startTime);
  if (diff <= 0) return '0m';
  const hours = Math.floor(diff / 60);
  const mins = diff % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function generateTimeOptions(
  startHHMM: string,
  endHHMM: string,
  intervalMinutes = 30,
  includeEnd = false
): string[] {
  const start = timeToMinutes(startHHMM);
  const end = timeToMinutes(endHHMM);
  const step = intervalMinutes === 60 ? 60 : 30;
  const options: string[] = [];
  for (let mins = start; includeEnd ? mins <= end : mins < end; mins += step) {
    options.push(minutesToTime(mins));
  }
  return options;
}

/**
 * Interval overlap check:
 * [10:00, 11:00] vs [10:30, 11:30] => true (overlap)
 * [10:00, 11:00] vs [11:00, 12:00] => false (adjacent boundary allowed)
 */
export function intervalsOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  const a1 = timeToMinutes(startA);
  const a2 = timeToMinutes(endA);
  const b1 = timeToMinutes(startB);
  const b2 = timeToMinutes(endB);
  return a1 < b2 && a2 > b1;
}

export function formatTimestampIST(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  return dt.toLocaleString('en-IN', {
    timeZone: FACILITY_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}
