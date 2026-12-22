import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { CancellationRequestModal } from '../components/CancellationRequestModal';
import { ConfirmationTicketCard } from '../components/ConfirmationTicketCard';
import { CancellationRequestStatusLabel } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import {
  cancelBooking,
  getBookingByIdForSession,
  getCancellationRequestsForSession,
  getFacilityById,
  isDeploymentLockedOnClient,
} from '../services/platformService';
import {
  cancelBookingOnServer,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
} from '../services/emailClientService';
import { formatTimestampIST } from '../utils/timeSlots';

export function BookingDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { session, environment } = useAuth();
  const [refresh, setRefresh] = useState(0);
  const [showAdminCancelBox, setShowAdminCancelBox] = useState(false);
  const [adminCancelReason, setAdminCancelReason] = useState('');
  const [adminCancelError, setAdminCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestSuccessBanner, setRequestSuccessBanner] = useState<string | null>(null);

  useEffect(() => {
    const bump = () => setRefresh((r) => r + 1);
    window.addEventListener('aic-raise-db-updated', bump);
    window.addEventListener('storage', bump);
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    return () => {
      window.removeEventListener('aic-raise-db-updated', bump);
      window.removeEventListener('storage', bump);
    };
  }, [session, environment]);

  if (!session || !id) return null;
  void refresh;

  const isAdmin = session.role === 'admin';
  const result = getBookingByIdForSession(id, session);
  const booking = result.data;
  const facility = booking ? getFacilityById(booking.facilityId) : undefined;
  const justCreated = searchParams.get('created') === '1';

  const latestRequest = booking
    ? getCancellationRequestsForSession(session).find((r) => r.bookingId === booking.id)
    : undefined;
  const hasPendingCancel = latestRequest?.status === 'pending';

  const handleAdminCancel = async () => {
    if (!booking || !isAdmin) return;
    setAdminCancelError(null);
    setCancelling(true);

    try {
      if (getInMemoryApiToken()) {
        const res = await cancelBookingOnServer({
          bookingId: booking.id,
          reason: adminCancelReason,
          environment,
        });
        if (!res.ok) {
          setAdminCancelError(res.error ?? 'Failed to cancel booking.');
          return;
        }
        await fetchBookingsBootstrap(environment);
        setShowAdminCancelBox(false);
        setAdminCancelReason('');
        setRefresh((r) => r + 1);
        return;
      }

      if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
        setAdminCancelError('Administrator session expired. Sign in again to cancel booking.');
        return;
      }

      const res = cancelBooking(session, booking.id, adminCancelReason);
      if (!res.ok) {
        setAdminCancelError(res.error ?? 'Failed to cancel booking.');
        return;
      }
      setShowAdminCancelBox(false);
      setAdminCancelReason('');
      setRefresh((r) => r + 1);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <AppShell
      breadcrumb={`AIC RAISE / Bookings / ${id}`}
      title={booking ? `Booking ${booking.id}` : 'Booking Details'}
      subtitle={
        booking
          ? 'Confirmation pass, scannable verification QR code, and complete booking metadata.'
          : undefined
      }
      primaryAction={
        <Link
          to={isAdmin ? '/admin/bookings' : '/my-bookings'}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Bookings</span>
        </Link>
      }
    >
      {!result.ok || !booking ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
          <p className="text-sm font-semibold text-rose-700 dark:text-rose-400">
            {result.error ?? 'Record not found.'}
          </p>
          <Link
            to={isAdmin ? '/admin/bookings' : '/my-bookings'}
            className="inline-block mt-4 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
          >
            Return to Booking List
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          {justCreated && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 flex items-center gap-3 text-sm no-print">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Booking Confirmed</p>
                <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                  Your confirmation ticket is ready below. Download PDF, download JPG, or print for campus
                  check-in.
                </p>
              </div>
            </div>
          )}

          {requestSuccessBanner && (
            <div
              role="status"
              className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-200 flex items-start gap-2.5 text-sm no-print"
            >
              <Clock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p>{requestSuccessBanner}</p>
            </div>
          )}

          {latestRequest && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print">
              <div className="space-y-1">
                <CancellationRequestStatusLabel status={latestRequest.status} showDescription />
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Request {latestRequest.id} · Submitted {formatTimestampIST(latestRequest.submittedAt)} ·
                  Reason: {latestRequest.reason}
                </p>
                {latestRequest.adminDecisionNote && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Administrator note: {latestRequest.adminDecisionNote}
                  </p>
                )}
              </div>
              {latestRequest.reviewedAt && (
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  Reviewed {formatTimestampIST(latestRequest.reviewedAt)}
                </span>
              )}
            </div>
          )}

          <ConfirmationTicketCard booking={booking} facility={facility} />

          {/* Record Metadata & Role-Scoped Cancellation Action */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 no-print">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Record Metadata
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Created {formatTimestampIST(booking.createdAt)} · Last Updated{' '}
                  {formatTimestampIST(booking.updatedAt)}
                </p>
              </div>

              {booking.status === 'confirmed' && isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowAdminCancelBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/60 self-start"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel This Booking</span>
                </button>
              )}

              {booking.status === 'confirmed' && !isAdmin && !hasPendingCancel && (
                <button
                  type="button"
                  onClick={() => setShowRequestModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/60 self-start"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Request Cancellation</span>
                </button>
              )}
            </div>

            {isAdmin && showAdminCancelBox && booking.status === 'confirmed' && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <label
                  htmlFor="detail-cancel-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Administrator Cancellation Reason (Historical record will be preserved as CANCELLED)
                </label>
                <textarea
                  id="detail-cancel-reason"
                  rows={2}
                  value={adminCancelReason}
                  onChange={(e) => setAdminCancelReason(e.target.value)}
                  placeholder="Enter reason for cancelling..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {adminCancelError && (
                  <p className="text-xs text-rose-700 dark:text-rose-400">{adminCancelError}</p>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={handleAdminCancel}
                    className="px-4 py-2 text-xs font-semibold text-white bg-rose-700 rounded-lg hover:bg-rose-800 disabled:opacity-60"
                  >
                    {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAdminCancelBox(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {showRequestModal && booking && !isAdmin && (
        <CancellationRequestModal
          session={session}
          booking={booking}
          onClose={() => setShowRequestModal(false)}
          onSubmitted={() => {
            setShowRequestModal(false);
            setRequestSuccessBanner(
              'Your cancellation request has been sent to the administrator. Your booking is still active until the administrator approves your request.'
            );
            setRefresh((r) => r + 1);
          }}
        />
      )}
    </AppShell>
  );
}
