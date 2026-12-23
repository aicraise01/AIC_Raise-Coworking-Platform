import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Edit3, Plus, Power, Search } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AccountStatusLabel } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import {
  createTenantAccount,
  getTenantsForAdmin,
  isDeploymentLockedOnClient,
  setTenantStatus,
  updateTenantAccount,
} from '../services/platformService';
import {
  createTenantOnServer,
  fetchAdminTenants,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  setTenantStatusOnServer,
  updateTenantOnServer,
} from '../services/emailClientService';
import { TenantAccount, TenantStatus } from '../types/booking';

export function AdminTenantsPage() {
  const { session, environment } = useAuth();
  const [tick, setTick] = useState(0);
  const [remoteTenants, setRemoteTenants] = useState<TenantAccount[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TenantStatus>('all');

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [cabinNumber, setCabinNumber] = useState('');
  const [cohort, setCohort] = useState('Cohort 2026');
  const [requirePasswordChange, setRequirePasswordChange] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const refresh = () => setTick((n) => n + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    return () => window.removeEventListener('aic-raise-db-updated', refresh);
  }, []);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !getInMemoryApiToken()) return;
    void fetchAdminTenants(environment).then((res) => {
      if (res.ok && res.tenants) {
        setRemoteTenants(res.tenants);
      }
    });
  }, [session, environment, tick]);

  const tenants = useMemo(() => {
    if (!session || session.role !== 'admin') return [];
    void tick;
    const local = getTenantsForAdmin(session).data ?? [];
    const map = new Map<string, TenantAccount>();
    for (const t of local) map.set(t.id, t);
    for (const t of remoteTenants) map.set(t.id, t);
    return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [session, tick, remoteTenants]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.companyName.toLowerCase().includes(q) ||
        t.contactName.toLowerCase().includes(q) ||
        t.phoneNumber.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.username.toLowerCase().includes(q)
      );
    });
  }, [tenants, statusFilter, query]);

  if (!session || session.role !== 'admin') return null;

  const openCreateModal = () => {
    setModalMode('create');
    setEditingId(null);
    setCompanyName('');
    setContactName('');
    setPhoneNumber('');
    setEmail('');
    setUsername('');
    setPassword('');
    setCabinNumber('');
    setCohort('Cohort 2026');
    setRequirePasswordChange(true);
    setFormError(null);
    setSuccessBanner(null);
  };

  const openEditModal = (t: TenantAccount) => {
    setModalMode('edit');
    setEditingId(t.id);
    setCompanyName(t.companyName);
    setContactName(t.contactName);
    setPhoneNumber(t.phoneNumber);
    setEmail(t.email);
    setUsername(t.username);
    setPassword('');
    setCabinNumber(t.cabinNumber);
    setCohort(t.cohort);
    setFormError(null);
    setSuccessBanner(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setActionError(null);
    setSuccessBanner(null);
    setSubmitting(true);

    try {
      if (getInMemoryApiToken()) {
        if (modalMode === 'create') {
          const res = await createTenantOnServer({
            companyName,
            contactName,
            phoneNumber,
            email,
            username,
            password,
            cabinNumber,
            cohort,
            mustChangePassword: requirePasswordChange,
            environment,
          });
          if (!res.ok || !res.tenant) {
            setFormError(res.error ?? 'Failed to register startup.');
            return;
          }
          setSuccessBanner(
            `Registered "${res.tenant.companyName}" (${res.tenant.email} · username: ${res.tenant.username}). They can now sign in.`
          );
        } else if (modalMode === 'edit' && editingId) {
          const res = await updateTenantOnServer({
            id: editingId,
            companyName,
            contactName,
            phoneNumber,
            email,
            cabinNumber,
            cohort,
            ...(password.trim() ? { newPassword: password.trim() } : {}),
            environment,
          });
          if (!res.ok) {
            setFormError(res.error ?? 'Failed to update startup.');
            return;
          }
        }
        await fetchBookingsBootstrap(environment);
        setModalMode(null);
        setTick((n) => n + 1);
        return;
      }

      if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
        setFormError('Administrator session expired. Sign in again to save startup records.');
        return;
      }

      if (modalMode === 'create') {
        const res = createTenantAccount(session, {
          companyName,
          contactName,
          phoneNumber,
          email,
          username: username || companyName.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12),
          password,
          cabinNumber,
          cohort,
        });
        if (!res.ok || !res.data) {
          setFormError(res.error ?? 'Failed to register startup.');
          return;
        }
        setSuccessBanner(`Registered "${res.data.companyName}" (${res.data.email}).`);
      } else if (modalMode === 'edit' && editingId) {
        const res = updateTenantAccount(session, {
          id: editingId,
          companyName,
          contactName,
          phoneNumber,
          email,
          cabinNumber,
          cohort,
          newPassword: password || undefined,
        });
        if (!res.ok) {
          setFormError(res.error ?? 'Failed to update startup.');
          return;
        }
      }

      setModalMode(null);
      setTick((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (t: TenantAccount) => {
    setActionError(null);
    const nextStatus = t.status === 'active' ? 'inactive' : 'active';

    if (getInMemoryApiToken()) {
      const res = await setTenantStatusOnServer({
        tenantId: t.id,
        status: nextStatus,
        environment,
      });
      if (!res.ok) {
        setActionError(res.error ?? 'Unable to update startup status.');
        return;
      }
      await fetchBookingsBootstrap(environment);
      setTick((n) => n + 1);
      return;
    }

    if (isDeploymentLockedOnClient() || environment === 'DEPLOYMENT') {
      setActionError('Administrator session expired. Sign in again to modify startup status.');
      return;
    }

    setTenantStatus(session, t.id, nextStatus);
    setTick((n) => n + 1);
  };

  return (
    <AppShell
      breadcrumb="Admin / Startups"
      title="Startups"
      subtitle="Manage authorized startup accounts and contact details."
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'active', label: 'Active' },
                { key: 'pending_approval', label: 'Pending Approval' },
                { key: 'inactive', label: 'Inactive' },
                { key: 'rejected', label: 'Rejected' },
              ] as const
            ).map((st) => (
              <button
                key={st.key}
                type="button"
                onClick={() => setStatusFilter(st.key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full sm:w-auto">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-2.5" aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search startup, ID, phone, Gmail..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Register Startup</span>
            </button>
          </div>
        </div>

        {successBanner && (
          <div
            role="status"
            className="mx-4 mt-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{successBanner}</span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mx-4 mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200"
          >
            {actionError}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No startup accounts found.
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
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {t.companyName}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {t.id}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {t.phoneNumber}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {t.email}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      <span className="font-medium text-slate-900 dark:text-slate-100 block">
                        {t.contactName}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">{t.username}</span>
                    </td>
                    <td className="py-3.5 px-4">
                      <AccountStatusLabel status={t.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-3">
                      <button
                        type="button"
                        onClick={() => openEditModal(t)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(t)}
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          t.status === 'active'
                            ? 'text-amber-700 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300'
                            : 'text-emerald-700 dark:text-emerald-400 hover:text-emerald-900 dark:hover:text-emerald-300'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t.status === 'active' ? 'Deactivate' : 'Activate'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4">
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {modalMode === 'create' ? 'Register New Startup' : 'Edit Startup'}
              </h2>
              {modalMode === 'create' && (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  The startup will be activated immediately and allowed to sign in with the email
                  and temporary password below.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Startup Name
                </label>
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Contact Person
                </label>
                <input
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  required
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+91 98422 00000"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Gmail
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@gmail.com"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Username
                </label>
                <input
                  type="text"
                  disabled
                  value={modalMode === 'create' ? '' : username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={modalMode === 'create' ? 'Auto-generated from name' : 'startup.id'}
                  className="w-full px-3 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg font-mono cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Cabin
                </label>
                <input
                  type="text"
                  value={cabinNumber}
                  onChange={(e) => setCabinNumber(e.target.value)}
                  placeholder="Pod B-12"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Cohort
                </label>
                <input
                  type="text"
                  value={cohort}
                  onChange={(e) => setCohort(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {modalMode === 'create' ? 'Temporary Password (min 6 chars)' : 'New Password (optional)'}
                </label>
                <input
                  type="password"
                  required={modalMode === 'create'}
                  minLength={modalMode === 'create' ? 6 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={modalMode === 'create' ? 'Assign initial password' : 'Leave blank to keep'}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg font-mono"
                />
              </div>
            </div>

            {modalMode === 'create' && (
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 select-none cursor-pointer">
                <input
                  type="checkbox"
                  checked={requirePasswordChange}
                  onChange={(e) => setRequirePasswordChange(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600"
                />
                <span>Require startup to change password on first sign-in</span>
              </label>
            )}

            {formError && <p className="text-xs text-rose-700 dark:text-rose-400">{formError}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {submitting
                  ? modalMode === 'create'
                    ? 'Registering...'
                    : 'Saving...'
                  : modalMode === 'create'
                    ? 'Register Startup'
                    : 'Update'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
