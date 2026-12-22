import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, FolderTree, HardDrive, RotateCcw, Settings2, Shield } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { GoogleDriveStoragePanel } from '../components/GoogleDriveStoragePanel';
import { useAuth } from '../context/AuthContext';
import {
  getSystemSettings,
  isDeploymentLockedOnClient,
  resetTestingDatabase,
  updateSystemSettings,
} from '../services/platformService';
import {
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  updateSystemSettingsOnServer,
} from '../services/emailClientService';
import { EnvironmentMode } from '../types/booking';
import { formatTimestampIST } from '../utils/timeSlots';

export function AdminSettingsPage({ initialTab = 'general' }: { initialTab?: 'general' | 'storage' }) {
  const { session, environment, deploymentLocked, setEnvironmentMode } = useAuth();
  const isEnvLocked = deploymentLocked || isDeploymentLockedOnClient();
  const navigate = useNavigate();
  const location = useLocation();
  const initialSettings = getSystemSettings();

  const [activeTab, setActiveTab] = useState<'general' | 'storage'>(
    location.pathname.endsWith('/storage') ? 'storage' : initialTab
  );

  useEffect(() => {
    setActiveTab(location.pathname.endsWith('/storage') ? 'storage' : initialTab);
  }, [location.pathname, initialTab]);

  const [opStart, setOpStart] = useState(initialSettings.defaultOperatingStart);
  const [opEnd, setOpEnd] = useState(initialSettings.defaultOperatingEnd);
  const [interval, setIntervalVal] = useState<30 | 60>(initialSettings.bookingIntervalMinutes);
  const [maxHours, setMaxHours] = useState(initialSettings.maxBookingHours);
  const [applyToAll, setApplyToAll] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const syncForm = () => {
      const fresh = getSystemSettings();
      setOpStart(fresh.defaultOperatingStart);
      setOpEnd(fresh.defaultOperatingEnd);
      setIntervalVal(fresh.bookingIntervalMinutes);
      setMaxHours(fresh.maxBookingHours);
    };
    window.addEventListener('aic-raise-db-updated', syncForm);
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    return () => window.removeEventListener('aic-raise-db-updated', syncForm);
  }, [session, environment]);

  if (!session || session.role !== 'admin') return null;

  const handleTabSwitch = (next: 'general' | 'storage') => {
    setActiveTab(next);
    navigate(next === 'storage' ? '/admin/settings/storage' : '/admin/settings', {
      replace: true,
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setError(null);
    setSaving(true);

    try {
      if (getInMemoryApiToken()) {
        const res = await updateSystemSettingsOnServer({
          defaultOperatingStart: opStart,
          defaultOperatingEnd: opEnd,
          bookingIntervalMinutes: interval,
          maxBookingHours: maxHours,
          applyHoursToAllFacilities: applyToAll,
          environment,
        });
        if (!res.ok) {
          setError(res.error ?? 'Failed to save settings.');
          return;
        }
        await fetchBookingsBootstrap(environment);
        setStatusMessage(
          `Saved scheduling settings (${opStart}–${opEnd} IST, ${interval}-minute intervals).`
        );
        return;
      }

      if (isEnvLocked || environment === 'DEPLOYMENT') {
        setError('Administrator session expired. Sign in again to save scheduling settings.');
        return;
      }

      const res = updateSystemSettings(session, {
        defaultOperatingStart: opStart,
        defaultOperatingEnd: opEnd,
        bookingIntervalMinutes: interval,
        maxBookingHours: maxHours,
        applyHoursToAllFacilities: applyToAll,
      });
      if (!res.ok) {
        setError(res.error ?? 'Failed to save settings.');
        return;
      }
      setStatusMessage(
        `Saved scheduling settings (${opStart}–${opEnd} IST, ${interval}-minute intervals).`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleEnvironmentPreviewSwitch = (target: EnvironmentMode) => {
    if (isEnvLocked && target !== 'DEPLOYMENT') {
      setError('Production workspace is locked to DEPLOYMENT.');
      return;
    }
    setStatusMessage(null);
    setError(null);
    const res = setEnvironmentMode(target);
    if (!res.ok) {
      setError(res.error ?? 'Failed to switch environment.');
      return;
    }
    const fresh = getSystemSettings();
    setOpStart(fresh.defaultOperatingStart);
    setOpEnd(fresh.defaultOperatingEnd);
    setIntervalVal(fresh.bookingIntervalMinutes);
    setMaxHours(fresh.maxBookingHours);
    setStatusMessage(
      target === 'DEPLOYMENT'
        ? 'Switched to isolated DEPLOYMENT workspace.'
        : 'Switched to isolated TESTING store with simulated dummy tenants and bookings.'
    );
  };

  const handleResetDemo = () => {
    if (isEnvLocked || environment === 'DEPLOYMENT') return;
    resetTestingDatabase();
    setStatusMessage('Reset TESTING database to clean initial demonstration records.');
  };

  return (
    <AppShell
      breadcrumb={activeTab === 'storage' ? 'Admin / Settings / Drive Storage' : 'Admin / Settings'}
      title={activeTab === 'storage' ? 'Google Drive Storage' : 'Settings'}
      subtitle={
        activeTab === 'storage'
          ? 'Drive folders, Google Sheets DB, and exports.'
          : 'Hours, intervals, and environment mode.'
      }
    >
      <div className="space-y-6">
        {/* Settings Sub-Navigation */}
        <div
          className="inline-flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
          role="tablist"
          aria-label="Settings sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            onClick={() => handleTabSwitch('general')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'general'
                ? 'bg-slate-900 dark:bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>General</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'storage'}
            onClick={() => handleTabSwitch('storage')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'storage'
                ? 'bg-blue-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Google Drive Storage</span>
          </button>
        </div>

        {activeTab === 'storage' ? (
          <GoogleDriveStoragePanel />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Operating Hours & Interval Policy */}
            <form
              onSubmit={handleSaveSettings}
              className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Scheduling
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Updated {formatTimestampIST(initialSettings.updatedAt)}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Timezone
                  </label>
                  <input
                    type="text"
                    disabled
                    value="Asia/Kolkata (IST)"
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Slot Interval
                  </label>
                  <select
                    value={interval}
                    onChange={(e) => setIntervalVal(Number(e.target.value) as 30 | 60)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value={30}>30 minutes</option>
                    <option value={60}>60 minutes</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Opening Time
                  </label>
                  <input
                    type="time"
                    value={opStart}
                    onChange={(e) => setOpStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Closing Time
                  </label>
                  <input
                    type="time"
                    value={opEnd}
                    onChange={(e) => setOpEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Max Hours per Booking
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={maxHours}
                  onChange={(e) => setMaxHours(Number(e.target.value))}
                  className="w-full sm:w-40 px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyToAll}
                  onChange={(e) => setApplyToAll(e.target.checked)}
                />
                <span>Apply hours to all 3 facilities</span>
              </label>

              {error && <p className="text-xs text-rose-700 dark:text-rose-400">{error}</p>}
              {statusMessage && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{statusMessage}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </form>

            {/* Right: Environment Switch */}
            <div className="lg:col-span-6 space-y-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Shield className="w-5 h-5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                    <span>Environment</span>
                  </h2>
                  <span
                    className={`text-xs font-mono font-semibold px-2 py-1 rounded border ${
                      environment === 'TESTING'
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {isEnvLocked ? 'Locked to DEPLOYMENT (Production)' : environment}
                  </span>
                </div>

                {isEnvLocked ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg p-3">
                    Production workspace isolation is enforced. Switching to the TESTING demo store is disabled.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => handleEnvironmentPreviewSwitch('TESTING')}
                      className={`p-3.5 rounded-lg border text-left transition-colors ${
                        environment === 'TESTING'
                          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-400 dark:border-amber-600 text-amber-950 dark:text-amber-200'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      <p className="text-xs font-bold">TESTING</p>
                      <p className="text-[11px] mt-1 opacity-80">Sample startups &amp; bookings</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleEnvironmentPreviewSwitch('DEPLOYMENT')}
                      className={`p-3.5 rounded-lg border text-left transition-colors ${
                        environment === 'DEPLOYMENT'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 dark:border-emerald-600 text-emerald-950 dark:text-emerald-200'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      <p className="text-xs font-bold">DEPLOYMENT</p>
                      <p className="text-[11px] mt-1 opacity-80">Clean live workspace</p>
                    </button>
                  </div>
                )}

                {!isEnvLocked && environment === 'TESTING' && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={handleResetDemo}
                      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reset Demo Data</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <FolderTree className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" aria-hidden="true" />
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                      Google Drive Storage
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Folders, Google Sheets &amp; Excel sync
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleTabSwitch('storage')}
                  className="px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 whitespace-nowrap shrink-0"
                >
                  Configure
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
