import { useState } from 'react';
import { Ban, CheckCircle2, Clock, RotateCcw } from 'lucide-react';
import { SlotAvailability } from '../types/booking';
import { formatTime12h, timeToMinutes } from '../utils/timeSlots';

type SlotFilter = 'all' | 'available' | 'booked' | 'cancelled';

interface VisualAvailabilityGridProps {
  slots: SlotAvailability[];
  selectedStart?: string;
  selectedEnd?: string;
  isAdmin: boolean;
  onSelectSlot?: (slot: SlotAvailability) => void;
}

export function VisualAvailabilityGrid({
  slots,
  selectedStart,
  selectedEnd,
  isAdmin,
  onSelectSlot,
}: VisualAvailabilityGridProps) {
  const [slotFilter, setSlotFilter] = useState<SlotFilter>('all');

  if (slots.length === 0) {
    return (
      <div className="p-6 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-sm text-slate-600 dark:text-slate-300 text-center">
        No operating slots configured for this facility.
      </div>
    );
  }

  const selStartM = selectedStart ? timeToMinutes(selectedStart) : null;
  const selEndM = selectedEnd ? timeToMinutes(selectedEnd) : null;

  const availableCount = slots.filter((s) => s.state === 'available').length;
  const bookedCount = slots.filter((s) => s.state === 'booked').length;
  const cancelledSlotCount = slots.filter((s) => s.cancelledCount > 0).length;

  const visibleSlots = slots.filter((slot) => {
    if (slotFilter === 'available') return slot.state === 'available';
    if (slotFilter === 'booked') return slot.state === 'booked';
    if (slotFilter === 'cancelled') return slot.cancelledCount > 0;
    return true;
  });

  const toggleFilter = (target: SlotFilter) => {
    setSlotFilter((prev) => (prev === target ? 'all' : target));
  };

  return (
    <div className="space-y-3">
      {/* Interactive Filter & Legend Bar */}
      <div className="flex flex-wrap items-center gap-2 text-xs pb-3 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setSlotFilter('all')}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
            slotFilter === 'all'
              ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
          }`}
        >
          <span>All ({slots.length})</span>
        </button>

        <button
          type="button"
          onClick={() => toggleFilter('available')}
          aria-pressed={slotFilter === 'available'}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
            slotFilter === 'available'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-500'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30'
          }`}
        >
          <span className="w-3 h-3 rounded-sm bg-emerald-50 dark:bg-emerald-950 border border-emerald-400 inline-block shrink-0" />
          <span>AVAILABLE ({availableCount})</span>
        </button>

        <button
          type="button"
          onClick={() => toggleFilter('booked')}
          aria-pressed={slotFilter === 'booked'}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
            slotFilter === 'booked'
              ? 'bg-slate-100 dark:bg-slate-800 border-slate-500 text-slate-900 dark:text-white ring-1 ring-slate-500'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700'
          }`}
        >
          <span className="w-3 h-3 rounded-sm slot-occupied-pattern border border-slate-300 dark:border-slate-600 inline-block shrink-0" />
          <span>BOOKED (Unavailable) ({bookedCount})</span>
        </button>

        <button
          type="button"
          onClick={() => toggleFilter('cancelled')}
          aria-pressed={slotFilter === 'cancelled'}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
            slotFilter === 'cancelled'
              ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-400 text-rose-900 dark:text-rose-200 ring-1 ring-rose-400'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-rose-300 hover:bg-rose-50/40 dark:hover:bg-rose-950/30'
          }`}
        >
          <RotateCcw className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
          <span>Cancelled slot record present ({cancelledSlotCount})</span>
        </button>

        {selectedStart && selectedEnd && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-slate-600 dark:text-slate-300">
            <span className="w-3 h-3 rounded-sm bg-blue-700 inline-block shrink-0" />
            <span>Selected Range</span>
          </span>
        )}
      </div>

      {visibleSlots.length === 0 ? (
        <div className="p-6 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-center space-y-2">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            No slots match the selected filter ({slotFilter}).
          </p>
          <button
            type="button"
            onClick={() => setSlotFilter('all')}
            className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
          >
            Show all slots
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {visibleSlots.map((slot) => {
            const sMin = timeToMinutes(slot.startTime);
            const eMin = timeToMinutes(slot.endTime);
            const isSelected =
              selStartM !== null && selEndM !== null && sMin >= selStartM && eMin <= selEndM;

            const isBooked = slot.state === 'booked';
            const isClosed = slot.state === 'closed';
            const clickable =
              Boolean(onSelectSlot) &&
              !isClosed &&
              (!isBooked || isAdmin || (slot.isOwnBooking && Boolean(slot.bookingId)));

            return (
              <button
                key={slot.startTime}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && onSelectSlot?.(slot)}
                className={`text-left p-3 rounded-lg border transition-colors flex flex-col justify-between gap-1.5 min-h-[76px] ${
                  isSelected
                    ? isBooked && isAdmin
                      ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-500 text-amber-950 dark:text-amber-100 ring-1 ring-amber-500'
                      : 'bg-blue-700 border-blue-700 text-white'
                    : isClosed
                    ? 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                    : isBooked
                    ? clickable
                      ? 'slot-occupied-pattern border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400 cursor-pointer'
                      : 'slot-occupied-pattern border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/30 cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      isBooked && !isSelected ? 'line-through text-slate-500 dark:text-slate-400' : ''
                    }`}
                  >
                    {formatTime12h(slot.startTime)} – {formatTime12h(slot.endTime)}
                  </span>

                  {isSelected ? (
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap ${
                        isBooked && isAdmin ? 'text-amber-800 dark:text-amber-200' : 'text-blue-100'
                      }`}
                    >
                      {isBooked && isAdmin ? 'OVERRIDE' : 'SELECTED'}
                    </span>
                  ) : isClosed ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <Ban className="w-3 h-3" aria-hidden="true" />
                      <span>CLOSED</span>
                    </span>
                  ) : isBooked ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      <span>BOOKED</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      <span>AVAILABLE</span>
                    </span>
                  )}
                </div>

                <div className="text-xs truncate w-full">
                  {isBooked ? (
                    isAdmin ? (
                      <span
                        className={
                          isSelected
                            ? 'text-amber-900 dark:text-amber-100 font-medium'
                            : 'text-slate-700 dark:text-slate-200'
                        }
                      >
                        {slot.tenantName} · {slot.purpose}
                      </span>
                    ) : slot.isOwnBooking ? (
                      <span className="text-blue-700 dark:text-blue-400 font-medium">
                        Your Booking · {slot.purpose}
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">
                        Reserved by authorized tenant
                      </span>
                    )
                  ) : isClosed ? (
                    <span>Facility deactivated</span>
                  ) : (
                    <span className={isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}>
                      {clickable ? 'Click to book this slot' : 'Open for booking'}
                    </span>
                  )}
                </div>

                {slot.cancelledCount > 0 && (
                  <div
                    className={`text-[11px] flex items-center gap-1 ${
                      isSelected && !isBooked ? 'text-blue-100' : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      Cancelled booking ({slot.cancelledSlots[0]?.bookingId}) · Slot reopened
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
