import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, Edit3, Search, ShieldAlert, Ticket, XCircle } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { BookingStatusLabel, CancellationRequestStatusLabel } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import {
  cancelBooking,
  getBookingsForSession,
  getCancellationRequestsForSession,
  getFacilities,
  getSystemSettings,
  getTenantsForAdmin,
  isDeploymentLockedOnClient,
  updateBooking,
} from '../services/platformService';
import {
  cancelBookingOnServer,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  updateBookingOnServer,
} from '../services/emailClientService';
import { BookingConflictSummary, BookingRecord, BookingStatus, CancellationRequestRecord } from '../types/booking';
import {
  formatDuration,
  formatReadableDate,
  formatTime12h,
  generateTimeOptions,
  timeToMinutes,
} from '../utils/timeSlots';

export function AdminBookingsPage() {
  const { session, environment } = useAuth();
  const [tick, setTick] = useState(0);
  const [facilityFilter, setFacilityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | BookingStatus>('all');
  const [query, setQuery] = useState('');

  // Edit booking modal state
  const [editTarget, setEditTarget] = useState<BookingRecord | null>(null);
  const [editFacilityId, setEditFacilityId] = useState('');
  const [editTenantId, setEditTenantId] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editPurpose, setEditPurpose] = useState('');
  const [editConflicts, setEditConflicts] = useState<BookingConflictSummary[]>([]);
  const [editOverrideConfirmed, setEditOverrideConfirmed] = useState(false);
  const [editOverrideReason, setEditOverrideReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Cancel booking modal state
  const [cancelTarget, setCancelTarget] = useState<BookingRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    window.addEventListener('storage', refresh);
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    return () => {
      window.removeEventListener('aic-raise-db-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [session, environment]);

  const facilities = useMemo(() => {
    void tick;
    return getFacilities();
  }, [tick]);
  const settings = useMemo(() => {
    void tick;
    return getSystemSettings();
  }, [tick]);

  const bookings = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void tick;
    return getBookingsForSession(session);
  }, [session, tick]);

  const cancellationRequests = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void tick;
    return getCancellationRequestsForSession(session);
  }, [session, tick]);

  const latestRequestByBookingId = useMemo(() => {
    const map = new Map<string, CancellationRequestRecord>();
    for (const req of cancellationRequests) {
      if (!map.has(req.bookingId)) {
        map.set(req.bookingId, req);
      }
    }
    return map;
  }, [cancellationRequests]);

  const tenants = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void tick;
    return (getTenantsForAdmin(session).data ?? []).filter((t) => t.status === 'active');
  }, [session, tick]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bookings.filter((b) => {
      if (facilityFilter !== 'all' && b.facilityId !== facilityFilter) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.id.toLowerCase().includes(q) ||
        b.tenantId.toLowerCase().includes(q) ||
        b.tenantName.toLowerCase().includes(q) ||
        (b.tenantPhone ?? '').toLowerCase().includes(q) ||
        (b.tenantEmail ?? '').toLowerCase().includes(q) ||
        b.facilityName.toLowerCase().includes(q)
      );
    });
  }, [bookings, facilityFilter, statusFilter, query]);

  const tenantMap = useMemo(() => new Map(tenants.map((t) => [t.id, t])), [tenants]);

  if (!session || session.role !== 'admin') return null;

  const editFacility = facilities.find((f) => f.id === editFacilityId) ?? facilities[0];
  const startOptions = editFacility
    ? generateTimeOptions(
        editFacility.operatingStart,
        editFacility.operatingEnd,
        settings.bookingIntervalMinutes,
        false
      )
    : [];
  const endOptions = editFacility
    ? generateTimeOptions(
        editFacility.operatingStart,
        editFacility.operatingEnd,
        settings.bookingIntervalMinutes,
        true
      ).filter((t) => timeToMinutes(t) > timeToMinutes(editStartTime || '09:00'))
    : [];

  const openEditModal = (b: BookingRecord) => {
    setEditTarget(b);
    setEditFacilityId(b.facilityId);
    setEditTenantId(b.tenantId);
    setEditDate(b.date);
    setEditStartTime(b.startTime);
    setEditEndTime(b.endTime);
    setEditPurpose(b.purpose);
    setEditConflicts([]);
    setEditOverrideConfirmed(false);
    setEditOverrideReason('');
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    setSavingEdit(true);

    try {
      if (getInMemoryApiToken()) {
        const res = await updateBookingOnServer({
          bookingId: editTarget.id,
          facilityId: editFacilityId,
          tenantId: editTenantId,
          date: editDate,
          startTime: editStartTime,
          endTime: editEndTime,
          purpose: editPurpose,
          allowOverride: editOverrideConfirmed,
          overrideReason: editOverrideConfirmed ? editOverrideReason : undefined,
          environment,
        });
        if (!res.ok) {
          if (res.conflicts && res.conflicts.length > 0) {
            setEditConflicts(res.conflicts);
          }
          setEditError(res.error ?? 'Failed to update booking.');
          return;
        }
        await fetchBookingsBootstrap(environment);
        setEditTarget(null);
        setTick((t) => t + 1);
        return;
      }

      if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
        setEditError('Administrator session expired. Sign in again to edit bookings.');
        return;
      }

      const res = updateBooking(session, {
        bookingId: editTarget.id,
        facilityId: editFacilityId,
        tenantId: editTenantId,
        date: editDate,
        startTime: editStartTime,
        endTime: editEndTime,
        purpose: editPurpose,
        allowOverride: editOverrideConfirmed,
        overrideReason: editOverrideConfirmed ? editOverrideReason : undefined,
      });

      if (!res.ok) {
        if (res.conflicts && res.conflicts.length > 0) {
          setEditConflicts(res.conflicts);
        }
        setEditError(res.error ?? 'Failed to update booking.');
        return;
      }

      setEditTarget(null);
      setTick((t) => t + 1);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelError(null);
    setCancelling(true);

    try {
      if (getInMemoryApiToken()) {
        const res = await cancelBookingOnServer({
          bookingId: cancelTarget.id,
          reason: cancelReason,
          environment,
        });
        if (!res.ok) {
          setCancelError(res.error ?? 'Failed to cancel booking.');
          return;
        }
        await fetchBookingsBootstrap(environment);
        setCancelTarget(null);
        setCancelReason('');
        setTick((t) => t + 1);
        return;
      }

      if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
        setCancelError('Administrator session expired. Sign in again to cancel bookings.');
        return;
      }

      const res = cancelBooking(session, cancelTarget.id, cancelReason);
      if (!res.ok) {
        setCancelError(res.error ?? 'Failed to cancel booking.');
        return;
      }
      setCancelTarget(null);
      setCancelReason('');
      setTick((t) => t + 1);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <AppShell
      breadcrumb="Admin / Bookings"
      title="Bookings"
      subtitle="Startup reservations, slots, and overrides."
      primaryAction={
        <Link
          to="/bookings/new"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
        >
          <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>New Booking</span>
        </Link>
      }
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Filter Toolbar */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['all', 'confirmed', 'cancelled', 'overridden'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <select
              value={facilityFilter}
              onChange={(e) => setFacilityFilter(e.target.value)}
              aria-label="Filter by facility"
              className="px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Facilities</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-2.5" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search startup, ID, phone, Gmail..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {/* Bookings Table */}
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No bookings found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">Startup Name</th>
                  <th className="py-3 px-4">Startup ID</th>
                  <th className="py-3 px-4">Phone Number</th>
                  <th className="py-3 px-4">Gmail</th>
                  <th className="py-3 px-4">Booking Slot &amp; Date</th>
                  <th className="py-3 px-4">Facility</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((b) => {
                  const t = tenantMap.get(b.tenantId);
                  const phone = b.tenantPhone || t?.phoneNumber || '—';
                  const gmail = b.tenantEmail || t?.email || '—';
                  const cancelReq = latestRequestByBookingId.get(b.id);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {b.tenantName}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {b.tenantId}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {phone}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {gmail}
                      </td>
                      <td className="py-3.5 px-4 text-xs tabular-nums whitespace-nowrap">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 block">
                          {formatTime12h(b.startTime)} – {formatTime12h(b.endTime)}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatReadableDate(b.date)} · {formatDuration(b.startTime, b.endTime)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {b.facilityName}
                      </td>
                      <td className="py-3.5 px-4 space-y-1">
                        <BookingStatusLabel status={b.status} overrideStatus={b.overrideStatus} />
                        {cancelReq?.status === 'pending' && (
                          <div className="block">
                            <CancellationRequestStatusLabel status="pending" />
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-3">
                        <Link
                          to={`/bookings/${b.id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                        >
                          <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Ticket</span>
                        </Link>
                        {b.status === 'confirmed' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(b)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                            >
                              <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(b);
                                setCancelReason('');
                                setCancelError(null);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:text-rose-900 dark:hover:text-rose-300"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Cancel</span>
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Booking Modal (with Override Detection) */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Edit Booking {editTarget.id}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Facility
                </label>
                <select
                  value={editFacilityId}
                  onChange={(e) => {
                    setEditFacilityId(e.target.value);
                    setEditConflicts([]);
                    setEditOverrideConfirmed(false);
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tenant
                </label>
                <select
                  value={editTenantId}
                  onChange={(e) => setEditTenantId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.companyName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => {
                    setEditDate(e.target.value);
                    setEditConflicts([]);
                    setEditOverrideConfirmed(false);
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Start Time
                </label>
                <select
                  value={editStartTime}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setEditStartTime(nextStart);
                    if (timeToMinutes(editEndTime) <= timeToMinutes(nextStart)) {
                      const nextEnd = generateTimeOptions(
                        editFacility?.operatingStart ?? '09:00',
                        editFacility?.operatingEnd ?? '18:00',
                        settings.bookingIntervalMinutes,
                        true
                      ).find((t) => timeToMinutes(t) > timeToMinutes(nextStart));
                      if (nextEnd) setEditEndTime(nextEnd);
                    }
                    setEditConflicts([]);
                    setEditOverrideConfirmed(false);
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                >
                  {startOptions.map((t) => (
                    <option key={t} value={t}>
                      {formatTime12h(t)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  End Time
                </label>
                <select
                  value={editEndTime}
                  onChange={(e) => {
                    setEditEndTime(e.target.value);
                    setEditConflicts([]);
                    setEditOverrideConfirmed(false);
                  }}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                >
                  {endOptions.map((t) => (
                    <option key={t} value={t}>
                      {formatTime12h(t)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Purpose
              </label>
              <input
                type="text"
                value={editPurpose}
                onChange={(e) => setEditPurpose(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>

            {editConflicts.length > 0 && (
              <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 space-y-2.5 text-xs text-amber-950 dark:text-amber-200">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-bold">
                      WARNING: This booking overlaps with an existing booking. Do you want to continue?
                    </p>
                    <p className="mt-1">
                      Conflicts:{' '}
                      {editConflicts
                        .map((c) => `${c.bookingId} (${c.tenantName} · ${c.startTime}–${c.endTime})`)
                        .join(', ')}
                    </p>
                  </div>
                </div>
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editOverrideConfirmed}
                    onChange={(e) => setEditOverrideConfirmed(e.target.checked)}
                  />
                  <span>Confirm Administrator Override</span>
                </label>
                {editOverrideConfirmed && (
                  <textarea
                    rows={2}
                    value={editOverrideReason}
                    onChange={(e) => setEditOverrideReason(e.target.value)}
                    placeholder="Enter mandatory override reason..."
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-amber-300 dark:border-amber-700 rounded-lg"
                  />
                )}
              </div>
            )}

            {editError && <p className="text-xs text-rose-700 dark:text-rose-400">{editError}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Cancel {cancelTarget.tenantName} ({cancelTarget.id})
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reason
              </label>
              <textarea
                rows={2}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            {cancelError && <p className="text-xs text-rose-700 dark:text-rose-400">{cancelError}</p>}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Keep
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleConfirmCancel}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-700 rounded-lg hover:bg-rose-800 disabled:opacity-60"
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
