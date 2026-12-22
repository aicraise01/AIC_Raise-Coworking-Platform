import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Calendar, CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { VisualAvailabilityGrid } from '../components/VisualAvailabilityGrid';
import { AccountStatusLabel } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { getFacilities, getFacilityDayAvailability } from '../services/platformService';
import {
  fetchBookingsBootstrap,
  fetchFacilityAvailabilityFromServer,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { SlotAvailability } from '../types/booking';
import { addDaysISO, formatReadableDate, formatShortDate, getTodayIST } from '../utils/timeSlots';

export function FacilityAvailabilityPage() {
  const { session, environment } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [syncTick, setSyncTick] = useState(0);
  const [remoteSlots, setRemoteSlots] = useState<SlotAvailability[] | null>(null);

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
  const today = getTodayIST();

  const initialFacility = searchParams.get('facility') || facilities[0]?.id || '';
  const initialDate = searchParams.get('date') || today;

  const [selectedFacilityId, setSelectedFacilityId] = useState(initialFacility);
  const [selectedDate, setSelectedDate] = useState(initialDate);

  useEffect(() => {
    const qFac = searchParams.get('facility');
    const qDate = searchParams.get('date');
    if (qFac) setSelectedFacilityId(qFac);
    if (qDate) setSelectedDate(qDate);
  }, [searchParams]);

  const selectedFacility =
    facilities.find((f) => f.id === selectedFacilityId) ?? facilities[0];

  useEffect(() => {
    if (!session || !selectedFacility || !getInMemoryApiToken() || !selectedDate) {
      setRemoteSlots(null);
      return;
    }
    let cancelled = false;
    void fetchFacilityAvailabilityFromServer({
      facilityId: selectedFacility.id,
      date: selectedDate,
      environment,
    }).then((res) => {
      if (!cancelled && res.ok && res.slots) {
        setRemoteSlots(res.slots);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session, selectedFacility?.id, selectedDate, environment, syncTick]);

  const dateStrip = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => addDaysISO(today, i));
  }, [today]);

  if (!session || !selectedFacility) return null;

  const slots = remoteSlots ?? getFacilityDayAvailability(selectedFacility.id, selectedDate, session);
  const availableCount = slots.filter((s) => s.state === 'available').length;
  const bookedCount = slots.filter((s) => s.state === 'booked').length;
  const cancelledOccurrences = slots.reduce((acc, s) => acc + s.cancelledCount, 0);

  const handleSlotAction = (slot: SlotAvailability) => {
    if (slot.state === 'booked' && slot.isOwnBooking && slot.bookingId && session.role !== 'admin') {
      navigate(`/bookings/${slot.bookingId}`);
      return;
    }
    if (slot.state === 'available' || (slot.state === 'booked' && session.role === 'admin')) {
      navigate(
        `/bookings/new?facility=${selectedFacility.id}&date=${selectedDate}&start=${slot.startTime}&end=${slot.endTime}`
      );
    }
  };

  return (
    <AppShell
      breadcrumb="AIC RAISE / Facility Availability"
      title="Facility Availability"
      subtitle="Live open, booked, and cancelled slots. Click any available slot to book immediately."
      primaryAction={
        selectedFacility.status === 'active' ? (
          <Link
            to={`/bookings/new?facility=${selectedFacility.id}&date=${selectedDate}`}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Book {selectedFacility.name}</span>
          </Link>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {/* Facility Selector Tabs & Date Controls */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Select facility">
              {facilities.map((f) => {
                const active = f.id === selectedFacility.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedFacilityId(f.id)}
                    className={`px-4 py-2 text-sm font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {f.name}
                    {f.status !== 'active' && ' (Inactive)'}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate(addDaysISO(selectedDate, -1))}
                className="p-2 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
                aria-label="Previous day"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="relative flex items-center">
                <Calendar className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 pointer-events-none" aria-hidden="true" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                  aria-label="Select availability date"
                  className="pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="button"
                onClick={() => setSelectedDate(addDaysISO(selectedDate, 1))}
                className="p-2 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
                aria-label="Next day"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick 7-Day Strip */}
          <div className="grid grid-cols-7 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            {dateStrip.map((d) => {
              const info = formatShortDate(d);
              const isSelected = d === selectedDate;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSelectedDate(d)}
                  className={`py-2 px-1 rounded-lg border text-center transition-colors ${
                    isSelected
                      ? 'bg-blue-700 border-blue-700 text-white'
                      : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <span className={`block text-[11px] ${isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    {d === today ? 'Today' : info.weekday}
                  </span>
                  <span className="block font-display text-sm font-bold tabular-nums mt-0.5">
                    {info.day} {info.month}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Facility Summary Header & Visual Timeline */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                  {selectedFacility.name}
                </h2>
                <AccountStatusLabel status={selectedFacility.status} />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {selectedFacility.floorZone} · Capacity {selectedFacility.capacity} · Hours{' '}
                {selectedFacility.operatingStart}–{selectedFacility.operatingEnd} IST ·{' '}
                {formatReadableDate(selectedDate)}
              </p>
            </div>

            <div className="flex items-center gap-5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>
                <strong className="text-emerald-700 dark:text-emerald-400">{availableCount}</strong> Available
              </span>
              <span>
                <strong className="text-slate-900 dark:text-slate-100">{bookedCount}</strong> Booked
              </span>
              <span>
                <strong className="text-rose-700 dark:text-rose-400">{cancelledOccurrences}</strong> Cancelled Records
              </span>
            </div>
          </div>

          <VisualAvailabilityGrid
            slots={slots}
            isAdmin={session.role === 'admin'}
            onSelectSlot={handleSlotAction}
          />
        </div>
      </div>
    </AppShell>
  );
}
