import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, MailCheck, RefreshCw, Search, ShieldAlert, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getTenantRegistrationRequestsForAdmin,
  isDeploymentLockedOnClient,
  reviewTenantRegistration,
} from '../services/platformService';
import {
  approveOrRejectRegistrationOnServer,
  fetchAdminRegistrationRequests,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  issueServerSessionToken,
} from '../services/emailClientService';
import { RegistrationStatusLabel } from './StatusText';
import { TenantRegistrationRequestRecord } from '../types/booking';
import { formatTimestampIST } from '../utils/timeSlots';

interface AdminRegistrationRequestsPanelProps {
  compact?: boolean;
  onUpdated?: () => void;
}

export function AdminRegistrationRequestsPanel({
  compact = false,
  onUpdated,
}: AdminRegistrationRequestsPanelProps) {
  const { session, environment } = useAuth();
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [query, setQuery] = useState('');
  const [remoteRequests, setRemoteRequests] = useState<TenantRegistrationRequestRecord[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [decisionModal, setDecisionModal] = useState<{
    request: TenantRegistrationRequestRecord;
    mode: 'approve' | 'reject';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [decisionFeedback, setDecisionFeedback] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const loadRemote = useCallback(async () => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) {
      return;
    }
    setLoadingRemote(true);
    try {
      const res = await fetchAdminRegistrationRequests(environment);
      if (res.ok && res.requests) {
        setRemoteRequests(res.requests);
      }
    } finally {
      setLoadingRemote(false);
    }
  }, [session, environment]);

  useEffect(() => {
    void loadRemote();
  }, [loadRemote]);

  if (!session || session.role !== 'admin') return null;

  const localRequests = getTenantRegistrationRequestsForAdmin(session).data ?? [];
  const mergedMap = new Map<string, TenantRegistrationRequestRecord>();
  for (const r of localRequests) {
    mergedMap.set(r.id, r);
  }
  for (const r of remoteRequests) {
    mergedMap.set(r.id, r);
  }
  const allRequests = Array.from(mergedMap.values()).sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );

  const pendingCount = allRequests.filter((r) => r.status === 'pending').length;
  const approvedCount = allRequests.filter((r) => r.status === 'approved').length;
  const rejectedCount = allRequests.filter((r) => r.status === 'rejected').length;

  const q = query.trim().toLowerCase();
  const filteredRequests = allRequests.filter((req) => {
    if (statusFilter !== 'all' && req.status !== statusFilter) return false;
    if (!q) return true;
    return (
      req.id.toLowerCase().includes(q) ||
      req.companyName.toLowerCase().includes(q) ||
      req.startupName.toLowerCase().includes(q) ||
      req.officialEmail.toLowerCase().includes(q) ||
      req.contactPersonName.toLowerCase().includes(q) ||
      req.companyType.toLowerCase().includes(q)
    );
  });

  const visibleRequests = compact ? filteredRequests.slice(0, 6) : filteredRequests;
  const needsSessionRefresh = !getInMemoryApiToken();

  const handleUnlockSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    const tokenRes = await issueServerSessionToken({
      userId: session.userId,
      role: 'admin',
      email: session.email,
      organization: session.organization,
      environment,
      password: unlockPassword,
    });
    if (!tokenRes.ok) {
      setUnlockError(tokenRes.error ?? 'Administrator password verification failed.');
      return;
    }
    setUnlockPassword('');
    await Promise.all([loadRemote(), fetchBookingsBootstrap(environment)]);
    onUpdated?.();
  };

  const openDecisionDialog = (request: TenantRegistrationRequestRecord, mode: 'approve' | 'reject') => {
    if (mode === 'approve' && !request.emailVerified) {
      setDecisionFeedback(null);
      return;
    }
    setDecisionModal({ request, mode });
    setDecisionNote('');
    setAdminPasswordConfirm('');
    setDecisionError(null);
  };

  const handleConfirmDecision = async () => {
    if (!decisionModal) return;
    setDecisionError(null);

    if (decisionModal.mode === 'approve' && !decisionModal.request.emailVerified) {
      setDecisionError('Cannot approve a registration until its email address has been OTP-verified.');
      return;
    }

    const trimmedNote = decisionNote.trim();
    if (decisionModal.mode === 'reject' && trimmedNote.length < 3) {
      setDecisionError('Provide a brief rejection reason (at least 3 characters) to notify the applicant.');
      return;
    }

    setSubmitting(true);

    try {
      if (!getInMemoryApiToken()) {
        if (!adminPasswordConfirm.trim()) {
          setDecisionError(
            'Enter your administrator password above to authorize this backend decision.'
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

      const serverRes = await approveOrRejectRegistrationOnServer({
        mode: decisionModal.mode,
        requestId: decisionModal.request.id,
        note: trimmedNote,
        environment,
      });

      if (!serverRes.ok) {
        if (serverRes.statusCode === 401 || serverRes.statusCode === 403) {
          setDecisionError(
            'Enter your administrator password above to authorize this backend approval action after page reload.'
          );
          setSubmitting(false);
          return;
        }
        setDecisionError(serverRes.error ?? 'Could not process registration review on server.');
        setSubmitting(false);
        return;
      }

      if (!isDeploymentLockedOnClient() && environment === 'TESTING' && localRequests.some((r) => r.id === decisionModal.request.id)) {
        reviewTenantRegistration(
          session,
          decisionModal.request.id,
          decisionModal.mode,
          trimmedNote
        );
      }

      const updatedReq = serverRes.request ?? {
        ...decisionModal.request,
        status: decisionModal.mode === 'approve' ? ('approved' as const) : ('rejected' as const),
        reviewedAt: new Date().toISOString(),
        reviewedById: session.userId,
        reviewedByName: session.displayName,
        decisionNote: trimmedNote || undefined,
      };

      setRemoteRequests((prev) => {
        const next = prev.filter((r) => r.id !== updatedReq.id);
        return [updatedReq, ...next];
      });

      const mailNote =
        serverRes.deliveryStatus === 'sent'
          ? 'Notification email sent.'
          : serverRes.deliveryStatus === 'queued_preview'
          ? 'Email notification recorded in preview queue.'
          : 'Decision saved in database.';

      setDecisionFeedback(
        decisionModal.mode === 'approve'
          ? `Approved registration ${updatedReq.id} for ${updatedReq.companyName}. Tenant account is now active and permitted to sign in. ${mailNote}`
          : `Rejected registration ${updatedReq.id} for ${updatedReq.companyName}. Applicant was notified and sign-in remains blocked. ${mailNote}`
      );
      setDecisionModal(null);
      setDecisionNote('');
      setAdminPasswordConfirm('');
      await Promise.all([loadRemote(), fetchBookingsBootstrap(environment)]);
      onUpdated?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Section A – Tenant Registration Requests"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
    >
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Section A – Tenant Registration Requests
            </h2>
            <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 tabular-nums">
              {pendingCount} Pending
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Review new company &amp; startup onboarding requests. Accounts remain locked until approved.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search company, email..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            {(
              [
                { key: 'all', label: `All (${allRequests.length})` },
                { key: 'pending', label: `Pending (${pendingCount})` },
                { key: 'approved', label: `Approved (${approvedCount})` },
                { key: 'rejected', label: `Rejected (${rejectedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  statusFilter === tab.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {!needsSessionRefresh && (
            <button
              type="button"
              onClick={() => void loadRemote()}
              disabled={loadingRemote}
              title="Refresh from database"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 self-start disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRemote ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Sync</span>
            </button>
          )}
        </div>
      </div>

      {needsSessionRefresh && (
        <form
          onSubmit={handleUnlockSession}
          className="px-6 py-3 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <div>
            <span className="font-semibold text-amber-900 dark:text-amber-200">
              Confirm Super Admin password to load live Supabase registration requests after page reload.
            </span>
            {unlockError && (
              <p className="text-rose-700 dark:text-rose-400 font-medium mt-0.5">{unlockError}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="password"
              required
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              placeholder="Admin password"
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-amber-300 dark:border-amber-700 rounded-md"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
            >
              Sync Live Requests
            </button>
          </div>
        </form>
      )}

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
          {statusFilter === 'pending'
            ? 'No pending tenant registration requests awaiting approval.'
            : 'No tenant registration requests match the current filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-2.5 px-4">Company / Startup Name</th>
                <th className="py-2.5 px-4">Official Email</th>
                <th className="py-2.5 px-4">Contact Person</th>
                <th className="py-2.5 px-4">Registration Date</th>
                <th className="py-2.5 px-4">Approval Status</th>
                <th className="py-2.5 px-4 text-right">Admin Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleRequests.map((req) => (
                <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className="block font-semibold text-slate-900 dark:text-slate-100">
                      {req.companyName}
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Startup: {req.startupName} · {req.companyType}
                    </span>
                    <span className="block font-mono text-[11px] text-slate-400 dark:text-slate-500">
                      {req.id} · {req.tenantId}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap">
                    <span className="block font-medium text-slate-800 dark:text-slate-200">
                      {req.officialEmail}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold mt-0.5 ${
                        req.emailVerified
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {req.emailVerified ? (
                        <>
                          <MailCheck className="w-3 h-3" aria-hidden="true" />
                          <span>Email Verified</span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                          <span>Email Unverified</span>
                        </>
                      )}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {req.contactPersonName}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatTimestampIST(req.submittedAt)}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <RegistrationStatusLabel status={req.status} />
                    {req.reviewedByName && (
                      <span className="block text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                        by {req.reviewedByName}
                        {req.reviewedAt ? ` · ${formatTimestampIST(req.reviewedAt)}` : ''}
                      </span>
                    )}
                    {req.decisionNote && (
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-[200px] truncate">
                        Note: {req.decisionNote}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {req.status === 'pending' ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={!req.emailVerified}
                          title={
                            req.emailVerified
                              ? 'Approve registration'
                              : 'Email verification via OTP is required before approval'
                          }
                          onClick={() => openDecisionDialog(req, 'approve')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold tracking-wide text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{req.emailVerified ? 'Approve Registration' : 'Awaiting Email OTP'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDecisionDialog(req, 'reject')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold tracking-wide text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-md hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reject Registration</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500">Reviewed</span>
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
          aria-labelledby="reg-decision-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h2
              id="reg-decision-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {decisionModal.mode === 'approve'
                ? 'Approve Tenant Registration'
                : 'Reject Tenant Registration'}
            </h2>

            <p className="text-sm text-slate-600 dark:text-slate-300">
              {decisionModal.mode === 'approve'
                ? `Activate tenant account for ${decisionModal.request.companyName} and send an approval notification to ${decisionModal.request.officialEmail}?`
                : `Reject registration request for ${decisionModal.request.companyName}? The account will remain inactive and blocked from signing in.`}
            </p>

            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1 text-xs">
              <p>
                <span className="text-slate-500 dark:text-slate-400">Company / Startup:</span>{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {decisionModal.request.companyName} ({decisionModal.request.companyType})
                </strong>
              </p>
              <p>
                <span className="text-slate-500 dark:text-slate-400">Contact Person:</span>{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {decisionModal.request.contactPersonName}
                </strong>
              </p>
              <p>
                <span className="text-slate-500 dark:text-slate-400">Official Email:</span>{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {decisionModal.request.officialEmail}
                </strong>{' '}
                ({decisionModal.request.emailVerified ? 'Verified' : 'Unverified'})
              </p>
            </div>

            {needsSessionRefresh && (
              <div>
                <label
                  htmlFor="reg-admin-password"
                  className="block text-xs font-semibold text-amber-800 dark:text-amber-300 mb-1"
                >
                  Confirm Administrator Password (Session Refreshed)
                </label>
                <input
                  id="reg-admin-password"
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
                htmlFor="reg-decision-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                {decisionModal.mode === 'reject'
                  ? 'Rejection Reason (Required)'
                  : 'Administrator Note (Optional)'}
              </label>
              <textarea
                id="reg-decision-note"
                rows={2}
                required={decisionModal.mode === 'reject'}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder={
                  decisionModal.mode === 'approve'
                    ? 'Optional welcome or onboarding note...'
                    : 'Explain why this registration is being rejected (min 3 characters)...'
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
                  ? 'Approve Registration'
                  : 'Reject Registration'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
