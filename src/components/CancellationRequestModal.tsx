import React, { useState } from 'react';
import { X } from 'lucide-react';
import { isDeploymentLockedOnClient, requestBookingCancellation } from '../services/platformService';
import {
  dispatchLifecycleEmail,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  requestBookingCancellationOnServer,
} from '../services/emailClientService';
import { AuthSession, BookingRecord, CancellationRequestRecord } from '../types/booking';
import { formatDuration, formatReadableDate, formatTime12h } from '../utils/timeSlots';

interface CancellationRequestModalProps {
  session: AuthSession;
  booking: BookingRecord;
  onClose: () => void;
  onSubmitted: (request: CancellationRequestRecord) => void;
}

export function CancellationRequestModal({
  session,
  booking,
  onClose,
  onSubmitted,
}: CancellationRequestModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (getInMemoryApiToken()) {
        const serverRes = await requestBookingCancellationOnServer({
          bookingId: booking.id,
          reason,
          environment: session.environment,
        });
        if (!serverRes.ok || !serverRes.request) {
          setError(serverRes.error ?? 'Could not submit cancellation request.');
          return;
        }
        await fetchBookingsBootstrap(session.environment);
        onSubmitted(serverRes.request);
        return;
      }

      if (isDeploymentLockedOnClient() || session.environment === 'DEPLOYMENT') {
        setError('Server session expired. Sign in again to submit a cancellation request.');
        return;
      }

      const res = requestBookingCancellation(session, booking.id, reason);
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Could not submit cancellation request.');
        return;
      }
      const createdReq = res.data;
      if (createdReq.tenantEmail || session.email) {
        void dispatchLifecycleEmail({
          to: createdReq.tenantEmail || session.email,
          eventType: 'cancellation_received',
          data: {
            contactName: session.displayName,
            companyName: createdReq.companyName,
            bookingId: createdReq.bookingId,
            requestId: createdReq.id,
            facilityName: createdReq.facilityName,
            bookingSlot: `${formatReadableDate(createdReq.bookingDate)} · ${formatTime12h(createdReq.bookingStartTime)} – ${formatTime12h(createdReq.bookingEndTime)}`,
            reason: createdReq.reason,
          },
        });
      }
      onSubmitted(createdReq);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-req-title"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="cancel-req-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              Request Cancellation
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Requires administrator approval before slot release
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Booking ID</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {booking.id}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Space Type</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {booking.facilityName}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Booking Date &amp; Time</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums text-right">
              {formatReadableDate(booking.date)} · {formatTime12h(booking.startTime)}–
              {formatTime12h(booking.endTime)} ({formatDuration(booking.startTime, booking.endTime)})
            </span>
          </div>
        </div>

        <div>
          <label
            htmlFor="cancel-request-reason"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Reason for Cancellation (Required)
          </label>
          <textarea
            id="cancel-request-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why you need to cancel this reservation..."
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            required
          />
        </div>

        <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 rounded-lg p-3">
          Your booking remains confirmed and active until the administrator reviews and approves this
          request.
        </p>

        {error && (
          <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Keep Booking
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-60 transition-colors"
          >
            {submitting ? 'Submitting...' : 'Submit Request'}
          </button>
        </div>
      </form>
    </div>
  );
}
