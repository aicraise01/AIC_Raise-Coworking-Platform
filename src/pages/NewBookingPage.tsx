import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { VisualAvailabilityGrid } from '../components/VisualAvailabilityGrid';
import { useAuth } from '../context/AuthContext';
import {
  createBooking,
  getFacilities,
  getFacilityDayAvailability,
  getSystemSettings,
  getTenantsForAdmin,
  isDeploymentLockedOnClient,
} from '../services/platformService';
import {
  createBookingOnServer,
  fetchBookingsBootstrap,
  fetchFacilityAvailabilityFromServer,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { SlotAvailability } from '../types/booking';
import {
  formatDuration,
  formatReadableDate,
  formatTime12h,
  generateTimeOptions,
  getTodayIST,
  intervalsOverlap,
  minutesToTime,
  timeToMinutes,
} from '../utils/timeSlots';

export function NewBookingPage() {
  const { session, environment } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [syncTick, setSyncTick] = useState(0);
  const [remoteSlots, setRemoteSlots] = useState<SlotAvailability[] | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const bump = () => setSyncTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', bump);
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    return () => window.removeEventListener('aic-raise-db-updated', bump);
  }, [session, environment]);

  const facilities = useMemo(() => {
    void syncTick;
    return getFacilities();
  }, [syncTick]);
  const settings = useMemo(() => {
    void syncTick;
    return getSystemSettings();
  }, [syncTick]);
  const today = getTodayIST();
  const isAdmin = session?.role === 'admin';

  const tenantsResult = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void syncTick;
    const res = getTenantsForAdmin(session);
    return (res.data ?? []).filter((t) => t.status === 'active');
  }, [session, syncTick]);

  const initialFacilityId =
    searchParams.get('facility') ||
    facilities.find((f) => f.status === 'active')?.id ||
    facilities[0]?.id ||
    '';
  const initialDateParam = searchParams.get('date') || today;
  const initialStartParam = searchParams.get('start');
  const initialEndParam = searchParams.get('end');

  const [facilityId, setFacilityId] = useState(initialFacilityId);
  const [date, setDate] = useState(initialDateParam);
  const [tenantId, setTenantId] = useState(
    session?.role === 'tenant' ? session.userId : tenantsResult[0]?.id || ''
  );

  const selectedFacility = facilities.find((f) => f.id === facilityId) ?? facilities[0];

  const startTimeOptions = useMemo(() => {
    if (!selectedFacility) return [];
    return generateTimeOptions(
      selectedFacility.operatingStart,
      selectedFacility.operatingEnd,
      settings.bookingIntervalMinutes,
      false
    );
  }, [selectedFacility, settings.bookingIntervalMinutes]);

  const initialSlotDefaults = useMemo(() => {
    if (
      initialStartParam &&
      startTimeOptions.includes(initialStartParam) &&
      initialEndParam &&
      timeToMinutes(initialEndParam) > timeToMinutes(initialStartParam)
    ) {
      return { start: initialStartParam, end: initialEndParam };
    }
    const daySlots = selectedFacility
      ? getFacilityDayAvailability(selectedFacility.id, initialDateParam, session)
      : [];
    const firstOpen = daySlots.find((s) => s.state === 'available');
    if (firstOpen) {
      return { start: firstOpen.startTime, end: firstOpen.endTime };
    }
    const fallbackStart = startTimeOptions[0] || '09:00';
    return {
      start: fallbackStart,
      end: minutesToTime(timeToMinutes(fallbackStart) + settings.bookingIntervalMinutes),
    };
  }, [
    initialStartParam,
    initialEndParam,
    initialDateParam,
    selectedFacility,
    session,
    startTimeOptions,
    settings.bookingIntervalMinutes,
  ]);

  const [startTime, setStartTime] = useState(initialSlotDefaults.start);
  const [endTime, setEndTime] = useState(initialSlotDefaults.end);
  const [purpose, setPurpose] = useState('');

  // Admin override controls
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const qFac = searchParams.get('facility');
    const qDate = searchParams.get('date');
    const qStart = searchParams.get('start');
    const qEnd = searchParams.get('end');

    const targetFacId = qFac || facilities.find((f) => f.status === 'active')?.id || facilities[0]?.id || '';
    const targetDate = qDate || today;

    if (qFac) setFacilityId(qFac);
    if (qDate) setDate(qDate);

    if (qStart && qEnd) {
      setStartTime(qStart);
      setEndTime(qEnd);
    } else if ((qFac || qDate) && targetFacId) {
      const targetFac = facilities.find((f) => f.id === targetFacId);
      const daySlots = getFacilityDayAvailability(targetFacId, targetDate, session);
      const firstOpen = daySlots.find((s) => s.state === 'available');
      if (firstOpen) {
        setStartTime(firstOpen.startTime);
        setEndTime(firstOpen.endTime);
      } else if (targetFac) {
        setStartTime(targetFac.operatingStart);
        setEndTime(
          minutesToTime(timeToMinutes(targetFac.operatingStart) + settings.bookingIntervalMinutes)
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    if (isAdmin && !tenantId && tenantsResult.length > 0) {
      setTenantId(tenantsResult[0].id);
    } else if (!isAdmin && session?.userId && tenantId !== session.userId) {
      setTenantId(session.userId);
    }
  }, [isAdmin, tenantId, tenantsResult, session]);

  useEffect(() => {
    if (!selectedFacility) return;
    if (!startTimeOptions.includes(startTime)) {
      const first = startTimeOptions[0] || selectedFacility.operatingStart;
      setStartTime(first);
      setEndTime(minutesToTime(timeToMinutes(first) + settings.bookingIntervalMinutes));
    }
  }, [selectedFacility, startTimeOptions, startTime, settings.bookingIntervalMinutes]);

  const endTimeOptions = useMemo(() => {
    if (!selectedFacility) return [];
    const allEnds = generateTimeOptions(
      selectedFacility.operatingStart,
      selectedFacility.operatingEnd,
      settings.bookingIntervalMinutes,
      true
    );
    const startMin = timeToMinutes(startTime);
    return allEnds.filter((t) => timeToMinutes(t) > startMin);
  }, [selectedFacility, startTime, settings.bookingIntervalMinutes]);

  useEffect(() => {
    if (endTimeOptions.length > 0 && !endTimeOptions.includes(endTime)) {
      setEndTime(endTimeOptions[0]);
    }
  }, [endTimeOptions, endTime]);

  useEffect(() => {
    if (!session || !selectedFacility || !getInMemoryApiToken() || !date) {
      setRemoteSlots(null);
      return;
    }
    let cancelled = false;
    void fetchFacilityAvailabilityFromServer({
      facilityId: selectedFacility.id,
      date,
      environment,
    }).then((res) => {
      if (!cancelled && res.ok && res.slots) {
        setRemoteSlots(res.slots);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session, selectedFacility?.id, date, environment, syncTick]);

  if (!session || !selectedFacility) return null;

  const availabilitySlots =
    remoteSlots ?? getFacilityDayAvailability(selectedFacility.id, date, session);

  // Live interval overlap detection across every slot inside [startTime, endTime]
  const overlappingBookedSlots = availabilitySlots.filter(
    (slot) =>
      slot.state === 'booked' &&
      intervalsOverlap(startTime, endTime, slot.startTime, slot.endTime)
  );
  const hasOverlap = overlappingBookedSlots.length > 0;

  const handleSlotClick = (slot: SlotAvailability) => {
    setError(null);
    setOverrideConfirmed(false);
    setStartTime(slot.startTime);
    setEndTime(slot.endTime);
  };

  const applyQuickDuration = (minutes: number) => {
    setError(null);
    setOverrideConfirmed(false);
    const candidateEnd = minutesToTime(timeToMinutes(startTime) + minutes);
    if (endTimeOptions.includes(candidateEnd)) {
      setEndTime(candidateEnd);
    } else if (endTimeOptions.length > 0) {
      setEndTime(endTimeOptions[endTimeOptions.length - 1]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (selectedFacility.status !== 'active') {
      setError(`${selectedFacility.name} is currently inactive. Choose an active facility.`);
      return;
    }

    if (isAdmin && tenantsResult.length === 0) {
      setError('No active tenant organizations exist. Create or reactivate a tenant account first.');
      return;
    }

    if (hasOverlap && !isAdmin) {
      setError(
        'Selected time interval overlaps with an existing booked slot. Click an available green slot or adjust your time.'
      );
      return;
    }

    if (hasOverlap && isAdmin && !overrideConfirmed) {
      setError(
        'WARNING: This booking overlaps with an existing booking. Check "Yes, proceed with Administrator Override" and enter a reason.'
      );
      return;
    }

    setSubmitting(true);
    try {
      if (getInMemoryApiToken()) {
        const res = await createBookingOnServer({
          facilityId: selectedFacility.id,
          tenantId: isAdmin ? tenantId : session.userId,
          date,
          startTime,
          endTime,
          purpose,
          allowOverride: isAdmin && hasOverlap && overrideConfirmed,
          overrideReason: isAdmin && hasOverlap ? overrideReason : undefined,
          environment,
        });
        if (!res.ok || !res.booking) {
          setError(res.error ?? 'Unable to create booking.');
          return;
        }
        await fetchBookingsBootstrap(environment);
        navigate(`/bookings/${res.booking.id}?created=1`);
        return;
      }

      if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
        setError('Your session expired. Sign in again to confirm this booking.');
        return;
      }

      const res = createBooking(session, {
        facilityId: selectedFacility.id,
        tenantId: isAdmin ? tenantId : session.userId,
        date,
        startTime,
        endTime,
        purpose,
        allowOverride: isAdmin && hasOverlap && overrideConfirmed,
        overrideReason: isAdmin && hasOverlap ? overrideReason : undefined,
      });

      if (!res.ok || !res.data) {
        setError(res.error ?? 'Unable to create booking.');
        return;
      }

      navigate(`/bookings/${res.data.id}?created=1`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      breadcrumb="AIC RAISE / New Booking"
      title="New Booking"
      subtitle="Select space, date, and interval."
    >
      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Steps 1–4 & 6: Booking Configuration */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          {/* Step 1: Facility */}
          <div>
            <label htmlFor="bk-facility" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              1. Select Facility
            </label>
            <select
              id="bk-facility"
              value={facilityId}
              onChange={(e) => {
                const nextFacId = e.target.value;
                setFacilityId(nextFacId);
                setOverrideConfirmed(false);
                setError(null);
                const nextSlots = getFacilityDayAvailability(nextFacId, date, session);
                const firstOpen = nextSlots.find((s) => s.state === 'available');
                if (firstOpen) {
                  setStartTime(firstOpen.startTime);
                  setEndTime(firstOpen.endTime);
                }
              }}
              className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {facilities.map((f) => (
                <option key={f.id} value={f.id} disabled={f.status !== 'active'}>
                  {f.name} ({f.capacity} seats · {f.status === 'active' ? 'Active' : 'Inactive'})
                </option>
              ))}
            </select>
            {selectedFacility.status !== 'active' && (
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-1.5">
                This facility is currently deactivated. Select an active facility to book.
              </p>
            )}
          </div>

          {/* Admin-only: Tenant Selection */}
          {isAdmin && (
            <div>
              <label htmlFor="bk-tenant" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Assign to Tenant Organization (Admin Booking)
              </label>
              {tenantsResult.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                  No active tenant accounts exist in this environment.{' '}
                  <Link to="/admin/tenants" className="font-semibold underline">
                    Create a tenant account first
                  </Link>
                  .
                </div>
              ) : (
                <select
                  id="bk-tenant"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {tenantsResult.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.companyName} ({t.contactName})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Step 2: Date */}
          <div>
            <label htmlFor="bk-date" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              2. Booking Date (Asia/Kolkata)
            </label>
            <input
              id="bk-date"
              type="date"
              min={isAdmin ? undefined : today}
              value={date}
              onChange={(e) => {
                if (e.target.value) {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  setOverrideConfirmed(false);
                  setError(null);
                  const nextSlots = getFacilityDayAvailability(selectedFacility.id, nextDate, session);
                  const firstOpen = nextSlots.find((s) => s.state === 'available');
                  if (firstOpen) {
                    setStartTime(firstOpen.startTime);
                    setEndTime(firstOpen.endTime);
                  }
                }
              }}
              className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {/* Steps 3 & 4: Starting & Ending Time */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="bk-start" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                3. Starting Time
              </label>
              <select
                id="bk-start"
                value={startTime}
                onChange={(e) => {
                  setStartTime(e.target.value);
                  setOverrideConfirmed(false);
                  setError(null);
                }}
                className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {startTimeOptions.map((t) => (
                  <option key={t} value={t}>
                    {formatTime12h(t)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bk-end" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                4. Ending Time
              </label>
              <select
                id="bk-end"
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  setOverrideConfirmed(false);
                  setError(null);
                }}
                className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {endTimeOptions.map((t) => (
                  <option key={t} value={t}>
                    {formatTime12h(t)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Quick Duration Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Duration:</span>
            {[
              { label: '30m', mins: 30 },
              { label: '1h', mins: 60 },
              { label: '1.5h', mins: 90 },
              { label: '2h', mins: 120 },
              { label: '3h', mins: 180 },
            ].map((d) => {
              const currentDiff = timeToMinutes(endTime) - timeToMinutes(startTime);
              const active = currentDiff === d.mins;
              return (
                <button
                  key={d.mins}
                  type="button"
                  onClick={() => applyQuickDuration(d.mins)}
                  className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>

          {/* Session Purpose */}
          <div>
            <label htmlFor="bk-purpose" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Session Purpose
            </label>
            <input
              id="bk-purpose"
              type="text"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="e.g. Investor Pitch Rehearsal"
              className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          {/* Step 5 Summary Review Box */}
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span>Selected Facility</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">{selectedFacility.name}</span>
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span>Date &amp; Window</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatReadableDate(date)} · {formatTime12h(startTime)}–{formatTime12h(endTime)} (
                {formatDuration(startTime, endTime)})
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-700">
              <span>Interval Check</span>
              {hasOverlap ? (
                <span className="font-semibold text-rose-700 dark:text-rose-400">
                  Overlap detected ({overlappingBookedSlots.length} slot
                  {overlappingBookedSlots.length > 1 ? 's' : ''})
                </span>
              ) : (
                <span className="font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Available</span>
                </span>
              )}
            </div>
          </div>

          {/* Conflict Warning / Admin Override Panel */}
          {hasOverlap && !isAdmin && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">Time interval conflict</p>
                <p className="mt-0.5">
                  The interval {formatTime12h(startTime)}–{formatTime12h(endTime)} overlaps with an existing
                  booked slot. Adjacent back-to-back slots are allowed; overlapping bookings are blocked.
                </p>
              </div>
            </div>
          )}

          {hasOverlap && isAdmin && (
            <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 space-y-3 text-xs text-amber-950 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-bold">
                    WARNING: This booking overlaps with an existing booking. Do you want to continue?
                  </p>
                  <p className="text-amber-800 dark:text-amber-300 mt-1">
                    Affected bookings:{' '}
                    {Array.from(
                      new Set(overlappingBookedSlots.map((s) => `${s.bookingId} (${s.tenantName})`))
                    ).join(', ')}
                    . Existing records will be preserved as OVERRIDDEN in history and audit logs.
                  </p>
                </div>
              </div>

              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideConfirmed}
                  onChange={(e) => setOverrideConfirmed(e.target.checked)}
                  className="rounded border-amber-400 text-amber-700 focus:ring-amber-600"
                />
                <span>Yes, proceed with Administrator Override</span>
              </label>

              {overrideConfirmed && (
                <div>
                  <label htmlFor="override-reason" className="block font-semibold mb-1">
                    Mandatory Override Reason
                  </label>
                  <textarea
                    id="override-reason"
                    rows={2}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Enter explicit reason for overriding the existing booking..."
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-amber-300 dark:border-amber-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                  />
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className={`w-full py-2.5 px-4 text-sm font-semibold rounded-lg disabled:opacity-60 transition-colors ${
              selectedFacility.status !== 'active'
                ? 'bg-slate-600 hover:bg-slate-700 text-white'
                : hasOverlap && !isAdmin
                ? 'bg-rose-700 hover:bg-rose-800 text-white'
                : hasOverlap && isAdmin
                ? 'bg-amber-700 hover:bg-amber-800 text-white'
                : 'bg-blue-700 hover:bg-blue-800 text-white'
            }`}
          >
            {submitting
              ? 'Submitting Booking...'
              : hasOverlap && isAdmin
              ? '6. Confirm Override & Create Booking'
              : '6. Confirm Booking'}
          </button>
        </div>

        {/* Right: Step 5 Visual Availability Review */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                5. Availability — {selectedFacility.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {formatReadableDate(date)} · {selectedFacility.operatingStart}–
                {selectedFacility.operatingEnd} IST · {settings.bookingIntervalMinutes}m slots
              </p>
            </div>
          </div>

          <VisualAvailabilityGrid
            slots={availabilitySlots}
            selectedStart={startTime}
            selectedEnd={endTime}
            isAdmin={isAdmin}
            onSelectSlot={handleSlotClick}
          />
        </div>
      </form>
    </AppShell>
  );
}
