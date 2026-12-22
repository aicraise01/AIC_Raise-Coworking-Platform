import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AdminCancellationRequestsPanel } from '../components/AdminCancellationRequestsPanel';
import { useAuth } from '../context/AuthContext';

export function AdminCancellationRequestsPage() {
  const { session, environment } = useAuth();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener('aic-raise-db-updated', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('aic-raise-db-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  if (!session || session.role !== 'admin') return null;
  void tick;

  return (
    <AppShell
      breadcrumb={`Admin (${environment}) / Booking Cancellation Requests`}
      title="Booking Cancellation Requests"
      subtitle="Independently review and approve or reject tenant booking cancellation requests."
      primaryAction={
        <Link
          to="/admin/bookings"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <History className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>All Bookings</span>
        </Link>
      }
    >
      <AdminCancellationRequestsPanel onUpdated={() => setTick((t) => t + 1)} />
    </AppShell>
  );
}
