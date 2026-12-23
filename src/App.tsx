import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { UserRole } from './types/booking';
import { LoginPage } from './pages/LoginPage';
import { TenantDashboardPage } from './pages/TenantDashboardPage';
import { FacilityAvailabilityPage } from './pages/FacilityAvailabilityPage';
import { NewBookingPage } from './pages/NewBookingPage';
import { MyBookingsPage } from './pages/MyBookingsPage';
import { BookingDetailsPage } from './pages/BookingDetailsPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminTenantsPage } from './pages/AdminTenantsPage';
import { AdminBookingsPage } from './pages/AdminBookingsPage';
import { AdminFacilitiesPage } from './pages/AdminFacilitiesPage';
import { AdminReportsPage } from './pages/AdminReportsPage';
import { AdminAuditLogsPage } from './pages/AdminAuditLogsPage';
import { AdminSettingsPage } from './pages/AdminSettingsPage';
import { TenantSettingsPage } from './pages/TenantSettingsPage';
import { FlagConcernPage } from './pages/FlagConcernPage';
import { AdminConcernsPage } from './pages/AdminConcernsPage';
import { AdminCancellationRequestsPage } from './pages/AdminCancellationRequestsPage';
import { TicketDownloadPage } from './pages/TicketDownloadPage';
import { isAuthorizedActiveSession } from './services/platformService';
import { getInMemoryApiToken } from './services/emailClientService';
import { AdminPasswordChangeGate } from './components/AdminPasswordChangeGate';
import { TenantPasswordChangeGate } from './components/TenantPasswordChangeGate';

function RequireAuth({
  allowedRole,
  children,
}: {
  allowedRole?: UserRole;
  children: React.ReactNode;
}) {
  const { session, isValidatingSession } = useAuth();
  if (isValidatingSession) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs font-medium text-slate-600 dark:text-slate-300">
        Verifying session...
      </div>
    );
  }
  if (!session || !isAuthorizedActiveSession(session)) {
    return <Navigate to="/login" replace />;
  }
  if (session.role === 'admin' && session.mustChangePassword === true) {
    if (!getInMemoryApiToken()) {
      return <Navigate to="/login" replace />;
    }
    return <AdminPasswordChangeGate />;
  }
  if (session.role === 'tenant' && session.mustChangePassword === true) {
    if (!getInMemoryApiToken()) {
      return <Navigate to="/login" replace />;
    }
    return <TenantPasswordChangeGate />;
  }
  if (allowedRole && session.role !== allowedRole) {
    return <Navigate to={session.role === 'admin' ? '/admin' : '/tenant'} replace />;
  }
  return <>{children}</>;
}

function RootRedirect() {
  const { session, isValidatingSession } = useAuth();
  if (isValidatingSession) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs font-medium text-slate-600 dark:text-slate-300">
        Verifying session...
      </div>
    );
  }
  if (!session || !isAuthorizedActiveSession(session)) return <Navigate to="/login" replace />;
  return <Navigate to={session.role === 'admin' ? '/admin' : '/tenant'} replace />;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/ticket/:id" element={<TicketDownloadPage />} />

          {/* Tenant Routes */}
          <Route
            path="/tenant"
            element={
              <RequireAuth allowedRole="tenant">
                <TenantDashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/my-bookings"
            element={
              <RequireAuth allowedRole="tenant">
                <MyBookingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth allowedRole="tenant">
                <TenantSettingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/concerns"
            element={
              <RequireAuth allowedRole="tenant">
                <FlagConcernPage />
              </RequireAuth>
            }
          />

          {/* Shared Authenticated Routes */}
          <Route
            path="/availability"
            element={
              <RequireAuth>
                <FacilityAvailabilityPage />
              </RequireAuth>
            }
          />
          <Route
            path="/bookings/new"
            element={
              <RequireAuth>
                <NewBookingPage />
              </RequireAuth>
            }
          />
          <Route
            path="/bookings/:id"
            element={
              <RequireAuth>
                <BookingDetailsPage />
              </RequireAuth>
            }
          />

          {/* Administrator Routes */}
          <Route
            path="/admin"
            element={
              <RequireAuth allowedRole="admin">
                <AdminDashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/cancellations"
            element={
              <RequireAuth allowedRole="admin">
                <AdminCancellationRequestsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/concerns"
            element={
              <RequireAuth allowedRole="admin">
                <AdminConcernsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/tenants"
            element={
              <RequireAuth allowedRole="admin">
                <AdminTenantsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/bookings"
            element={
              <RequireAuth allowedRole="admin">
                <AdminBookingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/facilities"
            element={
              <RequireAuth allowedRole="admin">
                <AdminFacilitiesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/reports"
            element={
              <RequireAuth allowedRole="admin">
                <AdminReportsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/audit-logs"
            element={
              <RequireAuth allowedRole="admin">
                <AdminAuditLogsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/settings"
            element={
              <RequireAuth allowedRole="admin">
                <AdminSettingsPage />
              </RequireAuth>
            }
          />

          <Route path="*" element={<RootRedirect />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
