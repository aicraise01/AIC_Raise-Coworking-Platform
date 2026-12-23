import { AppShell } from '../components/AppShell';
import { AdminConcernsPanel } from '../components/AdminConcernsPanel';
import { useAuth } from '../context/AuthContext';

export function AdminConcernsPage() {
  const { session } = useAuth();
  if (!session || session.role !== 'admin') return null;

  return (
    <AppShell
      breadcrumb="Admin / Concerns"
      title="Concerns"
      subtitle="Review and close tickets raised by startups."
    >
      <AdminConcernsPanel />
    </AppShell>
  );
}
