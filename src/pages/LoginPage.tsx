import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getFacilities } from '../services/platformService';
import { type AdminSetupStatus, fetchAdminSetupStatus } from '../services/emailClientService';
import { FacilityImage } from '../components/FacilityImage';
import { ThemeToggle } from '../components/ThemeToggle';
import { formatTime12h } from '../utils/timeSlots';

export function LoginPage() {
  const { login, claimInitialSuperAdmin, environment } = useAuth();
  const navigate = useNavigate();
  const facilities = getFacilities();

  // Sign-in state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [selectedSpaceNote, setSelectedSpaceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Super Admin setup status & first-run claim (never hardcodes any password)
  const [adminSetupStatus, setAdminSetupStatus] = useState<AdminSetupStatus | null>(null);
  const [showAdminClaim, setShowAdminClaim] = useState(false);
  const [adminClaimPassword, setAdminClaimPassword] = useState('');
  const [adminClaimConfirm, setAdminClaimConfirm] = useState('');
  const [adminClaimBusy, setAdminClaimBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchAdminSetupStatus(environment).then((res) => {
      if (active && res.ok && res.status) {
        setAdminSetupStatus(res.status);
      }
    });
    return () => {
      active = false;
    };
  }, [environment]);

  const handleSelectSpaceCard = (facilityName: string) => {
    setError(null);
    setSelectedSpaceNote(`Sign in below to check openings and book ${facilityName}.`);
    const el = document.getElementById('signin');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => {
      document.getElementById('login-identifier')?.focus();
    }, 250);
  };

  const handleSubmitSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const normalized = identifier.trim().toLowerCase();
      let status = adminSetupStatus;
      if (!status) {
        const fetched = await fetchAdminSetupStatus(environment);
        if (fetched.ok && fetched.status) {
          status = fetched.status;
          setAdminSetupStatus(fetched.status);
        }
      }

      const designatedEmail = status?.designatedEmail?.trim().toLowerCase() || '';
      const isAdminEmail = Boolean(designatedEmail && normalized === designatedEmail);

      if (isAdminEmail && status?.requiresFirstRunClaim) {
        setShowAdminClaim(true);
        return;
      }

      const res = await login(isAdminEmail ? 'admin' : 'tenant', identifier, password);
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Sign in failed. Please check your credentials.');
        if (res.setupRequired) {
          setAdminSetupStatus((prev) => ({
            designatedEmail: res.designatedEmail || prev?.designatedEmail || normalized,
            isInitialized: false,
            initialPasswordConfigured: false,
            requiresFirstRunClaim: true,
          }));
          setShowAdminClaim(true);
        }
        return;
      }
      navigate(res.data.role === 'admin' ? '/admin' : '/tenant');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitSuperAdminClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const designatedEmail = adminSetupStatus?.designatedEmail || identifier.trim().toLowerCase();

    if (adminClaimPassword.length < 10) {
      setError('Super Admin password must be at least 10 characters long.');
      return;
    }
    if (adminClaimPassword !== adminClaimConfirm) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setAdminClaimBusy(true);
    try {
      const res = await claimInitialSuperAdmin(designatedEmail, adminClaimPassword);
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Could not initialize Super Admin account.');
        return;
      }
      navigate('/admin');
    } finally {
      setAdminClaimBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean Top Navigation */}
      <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-stone-200 dark:border-slate-800 px-6 lg:px-10 h-16 flex items-center justify-between gap-8 sticky top-0 z-30">
        <a
          href="#top"
          className="flex items-center shrink-0 dark:bg-white dark:rounded-lg dark:px-2 dark:py-0.5"
          aria-label="AIC RAISE Home"
        >
          <img
            src="/assets/aistudio/AIC_Rathinam__1__c167b52f.png"
            alt="AIC RAISE"
            className="h-9 sm:h-10 w-auto max-w-[260px] object-contain"
          />
        </a>

        <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600 dark:text-slate-300">
          <a
            href="#spaces"
            className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Spaces
          </a>
          <a
            href="#how-it-works"
            className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            How Booking Works
          </a>
          <a
            href="#signin"
            className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Member Login
          </a>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <ThemeToggle />
          <a
            href="#signin"
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            Sign In
          </a>
        </div>
      </header>

      <main id="top" className="flex-1 max-w-7xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-12 space-y-16">
        {/* Hero & Controlled Sign-In Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Campus Photo & Everyday Introduction */}
          <div className="lg:col-span-7 relative rounded-2xl overflow-hidden border border-stone-200 dark:border-slate-800 min-h-[430px] flex flex-col justify-end shadow-sm">
            <FacilityImage
              src="/assets/aistudio/AIC_Raise_.jpg_4ef719b8.jpeg"
              alt="AIC RAISE campus building and courtyard"
              title="AIC RAISE Campus"
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/10" />
            <div className="relative z-10 p-8 sm:p-10 text-white max-w-2xl">
              <p className="text-sm font-medium text-blue-200">
                AIC RAISE · Rathinam Campus
              </p>
              <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight leading-[1.15] text-balance mt-2">
                Shared rooms for your team, ready when you are.
              </h1>
              <p className="text-base text-slate-100/90 mt-3 max-w-xl leading-relaxed">
                Check open hours and reserve the Conference Hall, Chill Out Lounge, or Learning Loft for meetings, workshops, and team sessions.
              </p>
              <div className="mt-6 pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-slate-200">
                <span>Open Monday – Saturday, 9:00 AM to 6:00 PM</span>
                <span aria-hidden="true">·</span>
                <span>30-minute or multi-hour bookings</span>
              </div>
            </div>
          </div>

          {/* Unified Sign In Box (auto-routes startups & administrators by account role) */}
          <div
            id="signin"
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-7 sm:p-8 flex flex-col justify-between shadow-sm"
          >
            <div>
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {showAdminClaim ? 'First-time admin setup' : 'Sign in'}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {showAdminClaim
                    ? 'Create a private password for your designated administrator account.'
                    : 'Sign in with your authorized email address and password.'}
                </p>
              </div>

              {/* FIRST-RUN SUPER ADMIN CLAIM */}
              {showAdminClaim && adminSetupStatus?.requiresFirstRunClaim ? (
                <form onSubmit={handleSubmitSuperAdminClaim} className="mt-5 space-y-4">
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <p className="font-semibold">First-Time Super Admin Setup</p>
                    <p className="leading-relaxed">
                      Only the designated email <strong>{adminSetupStatus.designatedEmail}</strong>{' '}
                      may claim initial Super Admin access. No default password is hardcoded.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-claim-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Designated Super Admin Email
                    </label>
                    <input
                      id="admin-claim-email"
                      type="email"
                      readOnly
                      value={adminSetupStatus.designatedEmail}
                      className="w-full px-3.5 py-2.5 text-sm bg-stone-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-stone-300 dark:border-slate-700 rounded-lg cursor-not-allowed"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-claim-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Create Super Admin Password (min 10 characters)
                    </label>
                    <input
                      id="admin-claim-password"
                      type="password"
                      required
                      minLength={10}
                      value={adminClaimPassword}
                      onChange={(e) => setAdminClaimPassword(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Create a strong private password"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-stone-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-claim-confirm"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Confirm Super Admin Password
                    </label>
                    <input
                      id="admin-claim-confirm"
                      type="password"
                      required
                      minLength={10}
                      value={adminClaimConfirm}
                      onChange={(e) => setAdminClaimConfirm(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Confirm your password"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-stone-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={adminClaimBusy}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
                  >
                    <span>
                      {adminClaimBusy
                        ? 'Initializing Super Admin...'
                        : 'Initialize Super Admin & Sign In'}
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAdminClaim(false);
                      setError(null);
                    }}
                    className="w-full py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    Back to sign in
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSubmitSignIn} className="mt-5 space-y-4">
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Email address
                    </label>
                    <input
                      id="login-identifier"
                      type="email"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="name@company.com"
                      autoComplete="email"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-stone-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Password
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      autoComplete="current-password"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-stone-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    />
                  </div>

                  {selectedSpaceNote && !error && (
                    <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200">
                      {selectedSpaceNote}
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
                  >
                    <span>{isSubmitting ? 'Signing in...' : 'Sign in'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </form>
              )}
            </div>

            <div className="mt-6 pt-4 border-t border-stone-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 leading-relaxed space-y-1">
              <p className="font-medium text-slate-700 dark:text-slate-300">
                Authorized Portal Access
              </p>
              <p>
                Only pre-authorized AIC RAISE accounts may sign in. You will be directed to the
                appropriate dashboard automatically based on your account role.
              </p>
            </div>
          </div>
        </section>

        {/* Campus Spaces Showcase */}
        <section id="spaces" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-stone-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Explore campus spaces
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Select any room below to sign in and view open time slots.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {facilities.length} Shared Rooms
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-7">
            {facilities.map((facility) => (
              <article
                key={facility.id}
                onClick={() => handleSelectSpaceCard(facility.name)}
                className="group border border-stone-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900 cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors flex flex-col"
              >
                <div className="aspect-[4/3] w-full overflow-hidden bg-stone-100 dark:bg-slate-800">
                  <FacilityImage
                    src={facility.imageUrl}
                    alt={facility.name}
                    title={facility.name}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                  />
                </div>
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {facility.floorZone} · Up to {facility.capacity} people
                      </span>
                      <span
                        className={
                          facility.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold shrink-0'
                            : 'text-amber-700 dark:text-amber-400 font-semibold shrink-0'
                        }
                      >
                        {facility.status === 'active' ? 'Open today' : 'Unavailable'}
                      </span>
                    </div>

                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                      {facility.name}
                    </h3>

                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                      {facility.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-stone-100 dark:border-slate-800 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatTime12h(facility.operatingStart)} – {formatTime12h(facility.operatingEnd)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectSpaceCard(facility.name);
                      }}
                      className="text-xs font-semibold text-blue-700 dark:text-blue-400 group-hover:underline whitespace-nowrap"
                    >
                      Book this room →
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Everyday Guide / How Booking Works */}
        <section
          id="how-it-works"
          className="border-t border-stone-200 dark:border-slate-800 pt-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start"
        >
          <div className="lg:col-span-5 space-y-3">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Simple room scheduling
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              No back-and-forth emails or paper sign-up sheets. Live room availability updates right away so two teams never double-book the same space.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
              Need help with a large event? Visit the campus reception desk during working hours.
            </p>
          </div>

          <div className="lg:col-span-7 divide-y divide-stone-200 dark:divide-slate-800 border-t border-b border-stone-200 dark:border-slate-800">
            <div className="py-5 flex items-baseline gap-4">
              <span className="text-sm font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                1.
              </span>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Check open times for your room
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Browse half-hour availability blocks across the Conference Hall, Chill Out Lounge, and Learning Loft.
                </p>
              </div>
            </div>

            <div className="py-5 flex items-baseline gap-4">
              <span className="text-sm font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                2.
              </span>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Reserve your slot in seconds
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Pick your date and time window—already booked hours are locked automatically to avoid scheduling clashes.
                </p>
              </div>
            </div>

            <div className="py-5 flex items-baseline gap-4">
              <span className="text-sm font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                3.
              </span>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Save or print your booking pass
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Download a confirmation ticket as PDF or image with a quick check-in code whenever you need it.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 lg:px-10 py-6 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>© {new Date().getFullYear()} AIC RAISE · Rathinam Campus, Coimbatore</span>
          <span>Shared Facility Booking Portal</span>
        </div>
      </footer>
    </div>
  );
}
