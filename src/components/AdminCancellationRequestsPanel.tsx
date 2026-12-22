import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Search, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getCancellationRequestsForSession,
  isDeploymentLockedOnClient,
  reviewCancellationRequest,
} from '../services/platformService';
import {
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  issueServerSessionToken,
  reviewCancellationOnServer,
} from '../services/emailClientService';
import { CancellationRequestStatusLabel } from './StatusText';
import { CancellationRequestRecord } from '../types/booking';
import { formatReadableDate, formatTime12h, formatTimestampIST } from '../utils/timeSlots';

interface AdminCancellationRequestsPanelProps {
  compact?: boolean;
  onUpdated?: () => void;
}

export function AdminCancellationRequestsPanel({
  compact = false,
  onUpdated,
}: AdminCancellationRequestsPanelProps) {
  const { session, environment } = useAuth();
  const [requestFilter, setRequestFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [query, setQuery] = useState('');
  const [decisionModal, setDecisionModal] = useState<{
    request: CancellationRequestRecord;
    mode: 'approve' | 'reject';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [decisionFeedback, setDecisionFeedback] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) return;
    void fetchBookingsBootstrap(environment);
  }, [session, environment]);

  if (!session || session.role !== 'admin') return null;

  const cancellationRequests = getCancellationRequestsForSession(session);
  const pendingCount = cancellationRequests.filter((r) => r.status === 'pending').length;
  const approvedCount = cancellationRequests.filter((r) => r.status === 'approved').length;
  const rejectedCount = cancellationRequests.filter((r) => r.status === 'rejected').length;

  const q = query.trim().toLowerCase();
  const filteredRequests = cancellationRequests.filter((req) => {
    if (requestFilter !== 'all' && req.status !== requestFilter) return false;
    if (!q) return true;
    return (
      req.id.toLowerCase().includes(q) ||
      req.bookingId.toLowerCase().includes(q) ||
      req.tenantName.toLowerCase().includes(q) ||
      req.companyName.toLowerCase().includes(q) ||
      req.facilityName.toLowerCase().includes(q) ||
      req.reason.toLowerCase().includes(q)
    );
  });

  const visibleRequests = compact ? filteredRequests.slice(0, 6) : filteredRequests;
  const needsSessionRefresh = !getInMemoryApiToken();

  const openDecisionDialog = (request: CancellationRequestRecord, mode: 'approve' | 'reject') => {
    setDecisionModal({ request, mode });
    setDecisionNote('');
    setAdminPasswordConfirm('');
    setDecisionError(null);
  };

  const handleConfirmDecision = async () => {
    if (!decisionModal) return;
    setDecisionError(null);

    const trimmedNote = decisionNote.trim();
    if (decisionModal.mode === 'reject' && trimmedNote.length < 3) {
      setDecisionError('Provide a brief rejection reason (at least 3 characters) for the tenant.');
      return;
    }

    setSubmitting(true);

    try {
      if (!getInMemoryApiToken()) {
        if (!adminPasswordConfirm.trim()) {
          setDecisionError(
            'Enter your administrator password above to authorize this backend review action.'
          );
          setSubmitting(false);
          return;
        }
        const tokenRes = await issueServerSessionToken({
          userId: session.userId,
          role: 'admin',
          email: session.email,
          organization: session.organization,
          environment,
          password: adminPasswordConfirm,
        });
        if (!tokenRes.ok) {
          setDecisionError(tokenRes.error ?? 'Administrator password verification failed.');
          setSubmitting(false);
          return;
        }
      }

      const reqItem = decisionModal.request;
      const serverRes = await reviewCancellationOnServer({
        decision: decisionModal.mode,
        requestId: reqItem.id,
        note: trimmedNote,
        environment,
      });

      if (!serverRes.ok || !serverRes.request) {
        setDecisionError(serverRes.error ?? 'Failed to process cancellation request on server.');
        setSubmitting(false);
        return;
      }

      if (!isDeploymentLockedOnClient() && environment === 'TESTING') {
        reviewCancellationRequest(session, reqItem.id, decisionModal.mode, trimmedNote);
      }

      await fetchBookingsBootstrap(environment);

      const { request } = serverRes;
      setDecisionFeedback(
        decisionModal.mode === 'approve'
          ? `Approved cancellation ${request.id} for booking ${request.bookingId} (${request.companyName}). Slot has been released and tenant notified.`
          : `Rejected cancellation request ${request.id} for booking ${request.bookingId} (${request.companyName}). Original booking remains confirmed and tenant notified.`
      );
      setDecisionModal(null);
      setDecisionNote('');
      setAdminPasswordConfirm('');
      onUpdated?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Section B – Booking Cancellation Requests"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
    >
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Section B – Booking Cancellation Requests
            </h2>
            <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 tabular-nums">
              {pendingCount} Pending
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Approve or reject tenant booking cancellation requests. Slots remain reserved until approved.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search booking, tenant, space..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            {(
              [
                { key: 'all', label: `All (${cancellationRequests.length})` },
                { key: 'pending', label: `Pending (${pendingCount})` },
                { key: 'approved', label: `Approved (${approvedCount})` },
                { key: 'rejected', label: `Rejected (${rejectedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setRequestFilter(tab.key)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  requestFilter === tab.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {decisionFeedback && (
        <div
          role="status"
          className="px-6 py-3 bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3"
        >
          <span>{decisionFeedback}</span>
          <button
            type="button"
            onClick={() => setDecisionFeedback(null)}
            className="text-emerald-700 dark:text-emerald-300 font-semibold hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {visibleRequests.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          {requestFilter === 'pending'
            ? 'No pending cancellation requests awaiting review.'
            : 'No cancellation requests match the current filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-2.5 px-4">Tenant &amp; Company</th>
                <th className="py-2.5 px-4">Booking ID</th>
                <th className="py-2.5 px-4">Space Type</th>
                <th className="py-2.5 px-4">Booking Date &amp; Time</th>
                <th className="py-2.5 px-4">Cancellation Reason</th>
                <th className="py-2.5 px-4">Submitted</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleRequests.map((req) => (
                <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className="block font-semibold text-slate-900 dark:text-slate-100">
                      {req.tenantName}
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {req.companyName}
                    </span>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <Link
                      to={`/bookings/${req.bookingId}`}
                      className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline tabular-nums"
                    >
                      {req.bookingId}
                    </Link>
                    <span className="block font-mono text-[11px] text-slate-400 dark:text-slate-500">
                      {req.id}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {req.facilityName}
                  </td>
                  <td className="py-3 px-4 text-xs tabular-nums whitespace-nowrap">
                    <span className="block font-medium text-slate-900 dark:text-slate-100">
                      {formatReadableDate(req.bookingDate)}
                    </span>
                    <span className="block font-mono text-slate-500 dark:text-slate-400">
                      {formatTime12h(req.bookingStartTime)} – {formatTime12h(req.bookingEndTime)}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 max-w-xs">
                    <p>{req.reason}</p>
                    {req.adminDecisionNote && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Note: {req.adminDecisionNote}
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatTimestampIST(req.submittedAt)}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <CancellationRequestStatusLabel status={req.status} />
                    {req.reviewedByName && (
                      <span className="block text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                        by {req.reviewedByName}
                        {req.reviewedAt ? ` · ${formatTimestampIST(req.reviewedAt)}` : ''}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {req.status === 'pending' ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openDecisionDialog(req, 'approve')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold tracking-wide text-white bg-emerald-700 rounded-md hover:bg-emerald-800 transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Approve Cancellation</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDecisionDialog(req, 'reject')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold tracking-wide text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-md hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reject Cancellation</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500">Completed</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {decisionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-dialog-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2
              id="decision-dialog-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {decisionModal.mode === 'approve'
                ? 'Confirm Cancellation Approval'
                : 'Reject Cancellation Request'}
            </h2>

            <p className="text-sm text-slate-600 dark:text-slate-300">
              {decisionModal.mode === 'approve'
                ? `Approve cancellation for ${decisionModal.request.companyName} (${decisionModal.request.bookingId})? This will cancel the confirmed booking and immediately release the time slot for other tenants.`
                : `Reject the cancellation request for ${decisionModal.request.companyName} (${decisionModal.request.bookingId})? The original booking will remain confirmed.`}
            </p>

            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
              <p>
                <span className="text-slate-500 dark:text-slate-400">Tenant:</span>{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {decisionModal.request.tenantName} ({decisionModal.request.companyName})
                </strong>
              </p>
              <p>
                <span className="text-slate-500 dark:text-slate-400">Space &amp; Slot:</span>{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {decisionModal.request.facilityName} ·{' '}
                  {formatReadableDate(decisionModal.request.bookingDate)} ·{' '}
                  {formatTime12h(decisionModal.request.bookingStartTime)} –{' '}
                  {formatTime12h(decisionModal.request.bookingEndTime)}
                </strong>
              </p>
              <p>
                <span className="text-slate-500 dark:text-slate-400">Tenant Reason:</span>{' '}
                <span className="text-slate-800 dark:text-slate-200">
                  {decisionModal.request.reason}
                </span>
              </p>
            </div>

            {needsSessionRefresh && (
              <div>
                <label
                  htmlFor="cancel-admin-password"
                  className="block text-xs font-semibold text-amber-800 dark:text-amber-300 mb-1"
                >
                  Confirm Administrator Password (Session Refreshed)
                </label>
                <input
                  id="cancel-admin-password"
                  type="password"
                  value={adminPasswordConfirm}
                  onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                  placeholder="Enter your admin password"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-amber-300 dark:border-amber-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="admin-decision-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                {decisionModal.mode === 'reject'
                  ? 'Rejection Reason (Required)'
                  : 'Administrator Note (Optional)'}
              </label>
              <textarea
                id="admin-decision-note"
                rows={2}
                required={decisionModal.mode === 'reject'}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder={
                  decisionModal.mode === 'approve'
                    ? 'Optional approval note...'
                    : 'Explain why this cancellation request is being rejected (min 3 characters)...'
                }
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {decisionError && (
              <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-400">
                {decisionError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmDecision}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 transition-colors ${
                  decisionModal.mode === 'approve'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {submitting
                  ? 'Processing...'
                  : decisionModal.mode === 'approve'
                  ? 'Approve Cancellation'
                  : 'Reject Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
