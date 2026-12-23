-- ============================================================================
-- AIC RAISE Facility Booking — Production Schema & RLS Migration (Step 1)
-- Project: vpvnaspzbqjsvufpjfzm
-- Safety: Non-destructive, idempotent, transaction-wrapped, env_mode isolated
-- ============================================================================

BEGIN;

-- 1. System Settings
CREATE TABLE IF NOT EXISTS public.system_settings (
  env_mode TEXT PRIMARY KEY CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  default_operating_start TEXT NOT NULL DEFAULT '09:00',
  default_operating_end TEXT NOT NULL DEFAULT '18:00',
  booking_interval_minutes INTEGER NOT NULL DEFAULT 30 CHECK (booking_interval_minutes IN (30, 60)),
  max_booking_hours INTEGER NOT NULL DEFAULT 8 CHECK (max_booking_hours BETWEEN 1 AND 12),
  concern_notification_email TEXT NOT NULL DEFAULT 'srineshgopalakrishnan01@gmail.com',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL
);

ALTER TABLE public.system_settings
  ADD COLUMN IF NOT EXISTS concern_notification_email TEXT NOT NULL DEFAULT 'srineshgopalakrishnan01@gmail.com';

-- 2. Facilities
CREATE TABLE IF NOT EXISTS public.facilities (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  floor_zone TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity >= 1),
  description TEXT NOT NULL,
  amenities JSONB NOT NULL DEFAULT '[]'::jsonb,
  operating_start TEXT NOT NULL,
  operating_end TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (env_mode, id)
);

-- 3. Administrators
CREATE TABLE IF NOT EXISTS public.admins (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  title TEXT NOT NULL,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (env_mode, id),
  UNIQUE (env_mode, email),
  UNIQUE (env_mode, username)
);

ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_single_super_admin_per_env
  ON public.admins (env_mode)
  WHERE is_super_admin = TRUE;

-- 4. Tenants (includes onboarding, EMAIL_REQUIRED, and Supabase Auth linkage columns)
CREATE TABLE IF NOT EXISTS public.tenants (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  serial_no INTEGER,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone_number TEXT NOT NULL DEFAULT 'Pending Verification',
  email TEXT,
  username TEXT NOT NULL,
  password_hash TEXT,
  cabin_number TEXT NOT NULL DEFAULT 'Assigned upon onboarding',
  cohort TEXT NOT NULL DEFAULT '',
  company_type TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  registration_request_id TEXT,
  import_source TEXT,
  account_creation_status TEXT CHECK (
    account_creation_status IS NULL
    OR account_creation_status IN ('AUTH_CREATED', 'EMAIL_REQUIRED', 'DISABLED', 'SELF_REGISTERED')
  ),
  admin_approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    admin_approval_status IN ('pending', 'approved', 'rejected')
  ),
  booking_access_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  supabase_auth_user_id UUID,
  reviewed_at TIMESTAMPTZ,
  reviewed_by_id TEXT,
  reviewed_by_name TEXT,
  decision_note TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'inactive', 'pending_approval', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (env_mode, id),
  UNIQUE (env_mode, username)
);

-- Safe conditional upgrade guards if public.tenants already existed from an earlier draft
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS serial_no INTEGER;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS import_source TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS account_creation_status TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS admin_approval_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS booking_access_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS supabase_auth_user_id UUID;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS reviewed_by_id TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS reviewed_by_name TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS decision_note TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tenants'::regclass
      AND conname = 'tenants_env_mode_email_key'
  ) THEN
    ALTER TABLE public.tenants DROP CONSTRAINT tenants_env_mode_email_key;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tenants'
      AND column_name = 'email' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.tenants ALTER COLUMN email DROP NOT NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tenants'
      AND column_name = 'password_hash' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.tenants ALTER COLUMN password_hash DROP NOT NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_unique_email_per_env
  ON public.tenants (env_mode, LOWER(email))
  WHERE email IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_serial_no_per_env
  ON public.tenants (env_mode, serial_no)
  WHERE serial_no IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_auth_user_per_env
  ON public.tenants (env_mode, supabase_auth_user_id)
  WHERE supabase_auth_user_id IS NOT NULL;

-- 5. Tenant Registration Requests
CREATE TABLE IF NOT EXISTS public.registration_requests (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  company_name TEXT NOT NULL,
  startup_name TEXT NOT NULL,
  official_email TEXT NOT NULL,
  contact_person_name TEXT NOT NULL,
  company_type TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  terms_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  terms_accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by_id TEXT,
  reviewed_by_name TEXT,
  decision_note TEXT,
  PRIMARY KEY (env_mode, id),
  CONSTRAINT fk_reg_tenant
    FOREIGN KEY (env_mode, tenant_id) REFERENCES public.tenants (env_mode, id) ON DELETE CASCADE
);

-- 6. Bookings
CREATE TABLE IF NOT EXISTS public.bookings (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  facility_id TEXT NOT NULL,
  facility_name TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  tenant_name TEXT NOT NULL,
  tenant_phone TEXT,
  tenant_email TEXT,
  created_by TEXT NOT NULL,
  booked_by_role TEXT NOT NULL CHECK (booked_by_role IN ('tenant', 'admin')),
  booking_date DATE NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  purpose TEXT NOT NULL,
  attendees_count INTEGER,
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled', 'overridden')),
  override_status TEXT NOT NULL DEFAULT 'none' CHECK (override_status IN ('none', 'priority_override', 'overridden_by_admin')),
  override_reason TEXT,
  overridden_by_booking_id TEXT,
  cancellation_reason TEXT,
  verification_ref TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (env_mode, id),
  CONSTRAINT fk_booking_facility
    FOREIGN KEY (env_mode, facility_id) REFERENCES public.facilities (env_mode, id) ON DELETE RESTRICT,
  CONSTRAINT fk_booking_tenant
    FOREIGN KEY (env_mode, tenant_id) REFERENCES public.tenants (env_mode, id) ON DELETE RESTRICT
);

-- 7. Cancellation Requests
CREATE TABLE IF NOT EXISTS public.cancellation_requests (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  booking_id TEXT NOT NULL,
  facility_id TEXT NOT NULL,
  facility_name TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  company_name TEXT NOT NULL,
  tenant_name TEXT NOT NULL,
  tenant_email TEXT,
  booking_date DATE NOT NULL,
  booking_start_time TEXT NOT NULL,
  booking_end_time TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_by_id TEXT NOT NULL,
  submitted_by_name TEXT NOT NULL,
  reviewed_at TIMESTAMPTZ,
  reviewed_by_id TEXT,
  reviewed_by_name TEXT,
  admin_decision_note TEXT,
  PRIMARY KEY (env_mode, id),
  CONSTRAINT fk_cancel_booking
    FOREIGN KEY (env_mode, booking_id) REFERENCES public.bookings (env_mode, id) ON DELETE CASCADE,
  CONSTRAINT fk_cancel_tenant
    FOREIGN KEY (env_mode, tenant_id) REFERENCES public.tenants (env_mode, id) ON DELETE CASCADE
);

-- 8. Slot Overrides
CREATE TABLE IF NOT EXISTS public.slot_overrides (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  admin_id TEXT NOT NULL,
  admin_name TEXT NOT NULL,
  affected_booking_id TEXT NOT NULL,
  new_or_priority_booking_id TEXT NOT NULL,
  facility_name TEXT NOT NULL,
  booking_date DATE NOT NULL,
  reason TEXT NOT NULL,
  before_snapshot TEXT NOT NULL,
  after_snapshot TEXT NOT NULL,
  PRIMARY KEY (env_mode, id)
);

-- 9. Tenant Notifications
CREATE TABLE IF NOT EXISTS public.tenant_notifications (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  booking_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('cancellation_approved', 'cancellation_rejected')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (env_mode, id),
  CONSTRAINT fk_notification_tenant
    FOREIGN KEY (env_mode, tenant_id) REFERENCES public.tenants (env_mode, id) ON DELETE CASCADE
);

-- 10. Email Dispatch Logs
CREATE TABLE IF NOT EXISTS public.email_logs (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recipient TEXT NOT NULL,
  event_type TEXT NOT NULL,
  subject TEXT NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('sent', 'queued_preview', 'failed')),
  detail TEXT,
  PRIMARY KEY (env_mode, id)
);

-- 11. OTP Verifications (Hashed OTPs only)
CREATE TABLE IF NOT EXISTS public.otp_verifications (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  otp_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'expired', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (env_mode, id)
);

-- 12. Admin & System Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('tenant', 'admin')),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  before_value TEXT,
  after_value TEXT,
  details TEXT,
  PRIMARY KEY (env_mode, id)
);

-- 13. Startup Concern Tickets ("Flag a Concern")
CREATE TABLE IF NOT EXISTS public.concern_tickets (
  env_mode TEXT NOT NULL CHECK (env_mode IN ('TESTING', 'DEPLOYMENT')),
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  tenant_name TEXT NOT NULL,
  tenant_email TEXT NOT NULL,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by_role TEXT CHECK (closed_by_role IS NULL OR closed_by_role IN ('tenant', 'admin')),
  closed_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  PRIMARY KEY (env_mode, id)
);

-- ============================================================================
-- Performance Indexes
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_tenants_env_status
  ON public.tenants (env_mode, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_env_fac_date
  ON public.bookings (env_mode, facility_id, booking_date, status);
CREATE INDEX IF NOT EXISTS idx_bookings_env_tenant_date
  ON public.bookings (env_mode, tenant_id, booking_date DESC);
CREATE INDEX IF NOT EXISTS idx_cancellations_env_status
  ON public.cancellation_requests (env_mode, status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_registrations_env_status
  ON public.registration_requests (env_mode, status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_env_tenant
  ON public.tenant_notifications (env_mode, tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_logs_env_timestamp
  ON public.email_logs (env_mode, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_otp_env_email_created
  ON public.otp_verifications (env_mode, email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_env_timestamp
  ON public.audit_logs (env_mode, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_concerns_env_status_created
  ON public.concern_tickets (env_mode, status, created_at DESC);

-- ============================================================================
-- Row Level Security (RLS) & Strict Access Hardening
-- ============================================================================
-- Every table denies anon and authenticated PostgREST roles directly.
-- Express / backend API routes authenticate strictly on the server using
-- SUPABASE_SECRET_KEY (service_role).

DO $$
DECLARE
  tbl TEXT;
  anon_pol TEXT;
  auth_pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'system_settings',
    'facilities',
    'admins',
    'tenants',
    'registration_requests',
    'bookings',
    'cancellation_requests',
    'slot_overrides',
    'tenant_notifications',
    'email_logs',
    'otp_verifications',
    'audit_logs',
    'concern_tickets'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated;', tbl);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role;', tbl);

    anon_pol := 'deny_anon_' || tbl;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl AND policyname = anon_pol
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO anon USING (false) WITH CHECK (false);',
        anon_pol, tbl
      );
    END IF;

    auth_pol := 'deny_authenticated_' || tbl;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl AND policyname = auth_pol
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (false) WITH CHECK (false);',
        auth_pol, tbl
      );
    END IF;
  END LOOP;
END $$;

COMMIT;
