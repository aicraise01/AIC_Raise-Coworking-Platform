import { AppShell } from '../components/AppShell';
import { AccountSettingsCard } from '../components/AccountSettingsCard';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../context/AuthContext';

export function TenantSettingsPage() {
  const { session } = useAuth();
  if (!session || session.role !== 'tenant') return null;

  return (
    <AppShell
      breadcrumb="Startup / Settings"
      title="Settings"
      subtitle="Account details, password, and preferences."
    >
      <div className="max-w-3xl space-y-6">
        <AccountSettingsCard />

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Appearance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Switch between light and dark theme.
            </p>
          </div>
          <ThemeToggle />
        </div>
      </div>
    </AppShell>
  );
}
