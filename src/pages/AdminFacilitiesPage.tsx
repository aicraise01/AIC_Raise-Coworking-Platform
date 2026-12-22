import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Power } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { FacilityImage } from '../components/FacilityImage';
import { AccountStatusLabel } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import {
  getFacilities,
  isDeploymentLockedOnClient,
  setFacilityStatus,
  updateFacilityDetails,
} from '../services/platformService';
import {
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  setFacilityStatusOnServer,
  updateFacilityOnServer,
} from '../services/emailClientService';
import { Facility } from '../types/booking';

export function AdminFacilitiesPage() {
  const { session, environment } = useAuth();
  const [tick, setTick] = useState(0);

  const [editing, setEditing] = useState<Facility | null>(null);
  const [name, setName] = useState('');
  const [floorZone, setFloorZone] = useState('');
  const [capacity, setCapacity] = useState(10);
  const [description, setDescription] = useState('');
  const [amenitiesText, setAmenitiesText] = useState('');
  const [operatingStart, setOperatingStart] = useState('09:00');
  const [operatingEnd, setOperatingEnd] = useState('18:00');
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    if (session && getInMemoryApiToken()) {
      void fetchBookingsBootstrap(environment);
    }
    return () => window.removeEventListener('aic-raise-db-updated', refresh);
  }, [session, environment]);

  const facilities = useMemo(() => {
    void tick;
    return getFacilities();
  }, [tick]);

  if (!session || session.role !== 'admin') return null;

  const openEdit = (f: Facility) => {
    setEditing(f);
    setName(f.name);
    setFloorZone(f.floorZone);
    setCapacity(f.capacity);
    setDescription(f.description);
    setAmenitiesText(f.amenities.join(', '));
    setOperatingStart(f.operatingStart);
    setOperatingEnd(f.operatingEnd);
    setError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    setActionError(null);
    setSubmitting(true);
    const amenities = amenitiesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (getInMemoryApiToken()) {
        const res = await updateFacilityOnServer({
          facilityId: editing.id,
          name,
          floorZone,
          capacity,
          description,
          amenities,
          operatingStart,
          operatingEnd,
          environment,
        });
        if (!res.ok) {
          setError(res.error ?? 'Failed to update facility.');
          return;
        }
        await fetchBookingsBootstrap(environment);
        setEditing(null);
        setTick((t) => t + 1);
        return;
      }

      if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
        setError('Administrator session expired. Sign in again to modify facilities.');
        return;
      }

      const res = updateFacilityDetails(session, {
        id: editing.id,
        name,
        floorZone,
        capacity,
        description,
        amenities,
        operatingStart,
        operatingEnd,
      });
      if (!res.ok) {
        setError(res.error ?? 'Failed to update facility.');
        return;
      }
      setEditing(null);
      setTick((t) => t + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (f: Facility) => {
    setActionError(null);
    const nextStatus = f.status === 'active' ? 'inactive' : 'active';

    if (getInMemoryApiToken()) {
      const res = await setFacilityStatusOnServer({
        facilityId: f.id,
        status: nextStatus,
        environment,
      });
      if (!res.ok) {
        setActionError(res.error ?? 'Failed to update facility status.');
        return;
      }
      await fetchBookingsBootstrap(environment);
      setTick((t) => t + 1);
      return;
    }

    if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
      setActionError('Administrator session expired. Sign in again to modify facility status.');
      return;
    }

    setFacilityStatus(session, f.id, nextStatus);
    setTick((t) => t + 1);
  };

  return (
    <AppShell
      breadcrumb="Admin / Facilities"
      title="Facilities"
      subtitle="Manage campus spaces, capacity, and hours."
    >
      {actionError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200"
        >
          {actionError}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {facilities.map((f) => (
          <article
            key={f.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
          >
            <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <FacilityImage
                src={f.imageUrl}
                alt={f.name}
                title={f.name}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="p-5 flex-1 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">{f.floorZone}</span>
                  <AccountStatusLabel status={f.status} />
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {f.name}
                </h2>
                <div className="text-xs text-slate-700 dark:text-slate-300 pt-1 space-y-1 tabular-nums">
                  <p>
                    <span className="text-slate-500 dark:text-slate-400">Capacity:</span>{' '}
                    <strong>{f.capacity}</strong> seats
                  </p>
                  <p>
                    <span className="text-slate-500 dark:text-slate-400">Hours:</span>{' '}
                    <span className="font-mono">
                      {f.operatingStart}–{f.operatingEnd} IST
                    </span>
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openEdit(f)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60"
                >
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleToggleStatus(f)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                    f.status === 'active'
                      ? 'border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                      : 'border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{f.status === 'active' ? 'Deactivate' : 'Activate'}</span>
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>

      {/* Edit Facility Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4">
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Edit {editing.name}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Facility Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Floor / Zone
                </label>
                <input
                  type="text"
                  required
                  value={floorZone}
                  onChange={(e) => setFloorZone(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Seating Capacity
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={capacity}
                  onChange={(e) => setCapacity(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Open (IST)
                  </label>
                  <input
                    type="time"
                    value={operatingStart}
                    onChange={(e) => setOperatingStart(e.target.value)}
                    className="w-full px-2 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Close (IST)
                  </label>
                  <input
                    type="time"
                    value={operatingEnd}
                    onChange={(e) => setOperatingEnd(e.target.value)}
                    className="w-full px-2 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Amenities (comma-separated)
              </label>
              <input
                type="text"
                value={amenitiesText}
                onChange={(e) => setAmenitiesText(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>

            {error && <p className="text-xs text-rose-700 dark:text-rose-400">{error}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Facility'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
