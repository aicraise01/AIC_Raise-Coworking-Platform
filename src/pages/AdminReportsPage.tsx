import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import {
  getWorkspaceAccessToken,
  isValidGoogleId,
  uploadBlobToDriveFolder,
} from '../services/googleWorkspaceService';
import {
  getAuditLogsForAdmin,
  getBookingsForSession,
  getFacilities,
  getGoogleStorageConfigForAdmin,
  getOverridesForAdmin,
  getTenantsForAdmin,
  recordReportExportAudit,
  recordStorageAuditEvent,
} from '../services/platformService';
import {
  fetchAdminAuditLogs,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  recordReportExportOnServer,
} from '../services/emailClientService';
import { AuditLogEntry } from '../types/booking';
import { buildMultiSheetExcelBlob, downloadBookingsCsv, exportMultiSheetExcel } from '../utils/exports';
import { timeToMinutes } from '../utils/timeSlots';

export function AdminReportsPage() {
  const { session, environment } = useAuth();
  const [syncTick, setSyncTick] = useState(0);
  const [remoteAuditLogs, setRemoteAuditLogs] = useState<AuditLogEntry[]>([]);
  const [facilityFilter, setFacilityFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [confirmDriveUpload, setConfirmDriveUpload] = useState<{
    folderId: string;
    filename: string;
    blob: Blob;
  } | null>(null);

  useEffect(() => {
    const refresh = () => setSyncTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    if (session && session.role === 'admin' && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
      void fetchAdminAuditLogs(environment).then((res) => {
        if (res.ok && res.logs) setRemoteAuditLogs(res.logs);
      });
    }
    return () => window.removeEventListener('aic-raise-db-updated', refresh);
  }, [session, environment]);

  const facilities = useMemo(() => {
    void syncTick;
    return getFacilities();
  }, [syncTick]);

  const allBookings = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void syncTick;
    return getBookingsForSession(session);
  }, [session, syncTick]);

  const filtered = useMemo(() => {
    return allBookings.filter((b) => {
      if (facilityFilter !== 'all' && b.facilityId !== facilityFilter) return false;
      if (startDate && b.date < startDate) return false;
      if (endDate && b.date > endDate) return false;
      return true;
    });
  }, [allBookings, facilityFilter, startDate, endDate]);

  if (!session || session.role !== 'admin') return null;

  const tenants = getTenantsForAdmin(session).data ?? [];
  const overrides = getOverridesForAdmin(session).data ?? [];
  const localAuditLogs = getAuditLogsForAdmin(session).data ?? [];
  const auditMap = new Map<string, AuditLogEntry>();
  for (const entry of localAuditLogs) auditMap.set(entry.id, entry);
  for (const entry of remoteAuditLogs) auditMap.set(entry.id, entry);
  const auditLogs = Array.from(auditMap.values()).sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp)
  );

  const confirmed = filtered.filter((b) => b.status === 'confirmed');
  const cancelled = filtered.filter((b) => b.status === 'cancelled');
  const overridden = filtered.filter((b) => b.status === 'overridden');
  const totalHours =
    confirmed.reduce(
      (acc, b) => acc + (timeToMinutes(b.endTime) - timeToMinutes(b.startTime)),
      0
    ) / 60;

  const handleExportExcel = () => {
    setExportError(null);
    exportMultiSheetExcel({
      bookings: filtered,
      tenants,
      facilities,
      overrides,
      auditLogs,
      environment,
    });
    const summaryText = `Env: ${environment} · Facility: ${facilityFilter} · Dates: ${startDate || 'All'} to ${
      endDate || 'All'
    } (${filtered.length} records)`;
    recordReportExportAudit(session, 'XLSX', summaryText, filtered.length);
    void recordReportExportOnServer({ format: 'XLSX', summary: summaryText, environment });
    setExportNote(`Downloaded ${filtered.length} records to Excel (.xlsx).`);
  };

  const handlePrepareDriveUpload = () => {
    setExportError(null);
    setExportNote(null);

    if (!getWorkspaceAccessToken()) {
      setExportError(
        'Google Workspace is not connected in this session. Authorize your Google account under Settings → Google Drive Storage first.'
      );
      return;
    }

    const storageRes = getGoogleStorageConfigForAdmin(session);
    if (!storageRes.ok || !storageRes.data) {
      setExportError(storageRes.error ?? 'Unable to load Google Drive storage config.');
      return;
    }

    const cfg = storageRes.data;
    const envTarget = environment === 'DEPLOYMENT' ? cfg.deployment : cfg.testing;
    const targetFolderId = envTarget.exportsFolderId || envTarget.folderId || cfg.rootFolderId;

    if (!isValidGoogleId(targetFolderId)) {
      setExportError('Configure a valid Google Drive folder ID under Settings → Google Drive Storage.');
      return;
    }

    const { blob, filename } = buildMultiSheetExcelBlob({
      bookings: filtered,
      tenants,
      facilities,
      overrides,
      auditLogs,
      environment,
    });

    setConfirmDriveUpload({ folderId: targetFolderId, filename, blob });
  };

  const handleConfirmDriveUpload = async () => {
    if (!confirmDriveUpload) return;
    const { folderId, filename, blob } = confirmDriveUpload;
    setConfirmDriveUpload(null);
    setUploadingDrive(true);
    setExportError(null);
    try {
      const uploaded = await uploadBlobToDriveFolder(
        folderId,
        filename,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        blob
      );
      const driveSummary = `Saved to Google Drive folder ${folderId} (${uploaded.id}) · Facility: ${facilityFilter} (${filtered.length} records)`;
      recordReportExportAudit(session, 'XLSX', driveSummary, filtered.length);
      void recordReportExportOnServer({ format: 'XLSX', summary: driveSummary, environment });
      recordStorageAuditEvent(
        session,
        'DRIVE_EXPORT_UPLOADED',
        uploaded.id,
        `Uploaded Excel report "${uploaded.name}" to Google Drive`,
        { details: `Folder ID: ${folderId} · Records: ${filtered.length}` }
      );
      setExportNote(`Saved "${uploaded.name}" directly to administrator Google Drive storage.`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed uploading report to Google Drive.');
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleExportCsv = () => {
    setExportError(null);
    downloadBookingsCsv(filtered, `aic-raise-${environment.toLowerCase()}-bookings`);
    const csvSummary = `Env: ${environment} · Facility: ${facilityFilter} (${filtered.length} records)`;
    recordReportExportAudit(session, 'CSV', csvSummary, filtered.length);
    void recordReportExportOnServer({ format: 'CSV', summary: csvSummary, environment });
    setExportNote(`Exported ${filtered.length} filtered booking records to CSV.`);
  };

  return (
    <AppShell
      breadcrumb="Admin / Reports"
      title="Reports"
      subtitle="Export records to Excel, CSV, or Drive."
      primaryAction={
        <button
          type="button"
          onClick={handleExportExcel}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
        >
          <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Export Excel (.xlsx)</span>
        </button>
      }
    >
      <div className="space-y-6">
        {/* Filter & Export Controls */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Facility Scope
              </label>
              <select
                value={facilityFilter}
                onChange={(e) => setFacilityFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="all">All Facilities</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                From Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                To Date
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePrepareDriveUpload}
              disabled={uploadingDrive}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{uploadingDrive ? 'Uploading...' : 'Save .xlsx to Drive'}</span>
            </button>
          </div>
        </div>

        {exportError && (
          <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
            <span>{exportError}</span>
            <Link
              to="/admin/settings/storage"
              className="font-semibold underline text-rose-900 dark:text-rose-200 whitespace-nowrap"
            >
              Open Google Drive Storage Settings
            </Link>
          </div>
        )}

        {exportNote && (
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
            {exportNote}
          </div>
        )}

        {/* KPI Summary */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Filtered Records</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {filtered.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Confirmed Bookings</p>
            <p className="font-display text-3xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
              {confirmed.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Booked Hours</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {totalHours.toFixed(1)}h
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Cancelled / Overridden</p>
            <p className="font-display text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {cancelled.length} / {overridden.length}
            </p>
          </div>
        </section>

        {/* Facility Breakdown Table */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Facility Summary
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Includes Startup Name, ID, Phone, Gmail, Slot &amp; Date
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">Facility</th>
                  <th className="py-3 px-4">Capacity</th>
                  <th className="py-3 px-4 text-right">Confirmed</th>
                  <th className="py-3 px-4 text-right">Cancelled</th>
                  <th className="py-3 px-4 text-right">Overridden</th>
                  <th className="py-3 px-4 text-right">Booked Hours</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {facilities.map((f) => {
                  const fAll = filtered.filter((b) => b.facilityId === f.id);
                  const fConf = fAll.filter((b) => b.status === 'confirmed');
                  const fCanc = fAll.filter((b) => b.status === 'cancelled');
                  const fOver = fAll.filter((b) => b.status === 'overridden');
                  const hrs =
                    fConf.reduce(
                      (acc, b) => acc + (timeToMinutes(b.endTime) - timeToMinutes(b.startTime)),
                      0
                    ) / 60;

                  return (
                    <tr key={f.id}>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{f.name}</td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 tabular-nums">
                        {f.capacity} seats
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {fConf.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                        {fCanc.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {fOver.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {hrs.toFixed(1)} hrs
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {confirmDriveUpload && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-drive-confirm"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 id="report-drive-confirm" className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Save Excel (.xlsx) Export to Google Drive?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              This will upload the filtered 6-sheet Excel workbook directly to your administrator
              Google Drive storage folder.
            </p>
            <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-700 dark:text-slate-200 space-y-1">
              <p>File: {confirmDriveUpload.filename}</p>
              <p>Folder ID: {confirmDriveUpload.folderId}</p>
              <p>Booking Rows: {filtered.length}</p>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDriveUpload(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDriveUpload}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
              >
                Confirm Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
