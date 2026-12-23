import {
  DEFAULT_CONCERN_NOTIFICATION_EMAIL,
  type AdminAccount,
  type AuditLogEntry,
  type BookingRecord,
  type CancellationRequestRecord,
  type ConcernTicketRecord,
  type EmailDispatchLogEntry,
  type EnvironmentMode,
  type Facility,
  type OverrideRecord,
  type SystemSettings,
  type TenantAccount,
  type TenantNotificationRecord,
  type TenantRegistrationRequestRecord,
  type TenantStatus,
} from '../src/types/booking.js';
import { AUTHORIZED_STARTUPS, resolveInitialStartupSecret } from './authorizedStartups.js';
import { hashPasswordScrypt, verifyPasswordScrypt } from './securityCore.js';
import { requireSupabaseAdminClient } from './supabaseClient.js';

export interface StoredAdminRecord extends AdminAccount {
  passwordHash: string;
  isSuperAdmin?: boolean;
  mustChangePassword?: boolean;
}

export interface StoredTenantRecord extends TenantAccount {
  passwordHash: string;
}

export interface OtpVerificationRecord {
  id: string;
  email: string;
  purpose: 'verify_email' | 'reset_password';
  otpHash: string;
  status: 'pending' | 'verified' | 'expired' | 'failed';
  attempts: number;
  expiresAt: string;
  verifiedAt?: string;
  createdAt: string;
}

export interface OtpAuditSummary {
  id: string;
  email: string;
  purpose: 'verify_email' | 'reset_password';
  status: 'pending' | 'verified' | 'expired' | 'failed';
  attempts: number;
  expiresAt: string;
  verifiedAt?: string;
  createdAt: string;
}

const TENANT_PUBLIC_COLUMNS =
  'env_mode,id,company_name,contact_name,phone_number,email,username,cabin_number,cohort,company_type,email_verified,registration_request_id,admin_approval_status,booking_access_enabled,must_change_password,status,created_at,updated_at';

const ADMIN_PUBLIC_COLUMNS = 'env_mode,id,name,email,username,title';

const OTP_AUDIT_COLUMNS =
  'env_mode,id,email,purpose,status,attempts,expires_at,verified_at,created_at';

function mapTenantRow(row: Record<string, unknown>): TenantAccount {
  const status = String(row.status) as TenantStatus;
  const rawApproval = row.admin_approval_status ? String(row.admin_approval_status) : '';
  const adminApprovalStatus =
    rawApproval === 'approved' || rawApproval === 'rejected' || rawApproval === 'pending'
      ? rawApproval
      : status === 'active'
        ? 'approved'
        : status === 'rejected'
          ? 'rejected'
          : 'pending';
  return {
    id: String(row.id),
    companyName: String(row.company_name),
    contactName: String(row.contact_name),
    phoneNumber: String(row.phone_number ?? ''),
    email: row.email ? String(row.email) : '',
    username: String(row.username),
    cabinNumber: String(row.cabin_number ?? ''),
    cohort: String(row.cohort ?? ''),
    companyType: row.company_type ? String(row.company_type) : undefined,
    emailVerified: typeof row.email_verified === 'boolean' ? row.email_verified : true,
    registrationRequestId: row.registration_request_id
      ? String(row.registration_request_id)
      : undefined,
    adminApprovalStatus,
    bookingAccessEnabled:
      typeof row.booking_access_enabled === 'boolean'
        ? row.booking_access_enabled
        : status === 'active',
    mustChangePassword: Boolean(row.must_change_password),
    status,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapFacilityRow(row: Record<string, unknown>): Facility {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    floorZone: String(row.floor_zone),
    capacity: Number(row.capacity),
    description: String(row.description),
    amenities: Array.isArray(row.amenities) ? row.amenities.map(String) : [],
    operatingStart: String(row.operating_start),
    operatingEnd: String(row.operating_end),
    imageUrl: String(row.image_url ?? ''),
    status: String(row.status) as Facility['status'],
    updatedAt: String(row.updated_at),
  };
}

function mapBookingRow(row: Record<string, unknown>): BookingRecord {
  return {
    id: String(row.id),
    facilityId: String(row.facility_id),
    facilityName: String(row.facility_name),
    tenantId: String(row.tenant_id),
    tenantName: String(row.tenant_name),
    tenantPhone: row.tenant_phone ? String(row.tenant_phone) : undefined,
    tenantEmail: row.tenant_email ? String(row.tenant_email) : undefined,
    createdBy: String(row.created_by),
    bookedByRole: String(row.booked_by_role) as BookingRecord['bookedByRole'],
    date: String(row.booking_date),
    startTime: String(row.start_time),
    endTime: String(row.end_time),
    purpose: String(row.purpose),
    attendeesCount: typeof row.attendees_count === 'number' ? row.attendees_count : undefined,
    status: String(row.status) as BookingRecord['status'],
    overrideStatus: String(row.override_status) as BookingRecord['overrideStatus'],
    overrideReason: row.override_reason ? String(row.override_reason) : undefined,
    overriddenByBookingId: row.overridden_by_booking_id
      ? String(row.overridden_by_booking_id)
      : undefined,
    cancellationReason: row.cancellation_reason ? String(row.cancellation_reason) : undefined,
    verificationRef: String(row.verification_ref),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapCancellationRow(row: Record<string, unknown>): CancellationRequestRecord {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    facilityId: String(row.facility_id),
    facilityName: String(row.facility_name),
    tenantId: String(row.tenant_id),
    companyName: String(row.company_name),
    tenantName: String(row.tenant_name),
    tenantEmail: row.tenant_email ? String(row.tenant_email) : undefined,
    bookingDate: String(row.booking_date),
    bookingStartTime: String(row.booking_start_time),
    bookingEndTime: String(row.booking_end_time),
    reason: String(row.reason),
    status: String(row.status) as CancellationRequestRecord['status'],
    submittedAt: String(row.submitted_at),
    submittedById: String(row.submitted_by_id),
    submittedByName: String(row.submitted_by_name),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : undefined,
    reviewedById: row.reviewed_by_id ? String(row.reviewed_by_id) : undefined,
    reviewedByName: row.reviewed_by_name ? String(row.reviewed_by_name) : undefined,
    adminDecisionNote: row.admin_decision_note ? String(row.admin_decision_note) : undefined,
  };
}

function mapRegistrationRow(row: Record<string, unknown>): TenantRegistrationRequestRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    companyName: String(row.company_name),
    startupName: String(row.startup_name),
    officialEmail: String(row.official_email),
    contactPersonName: String(row.contact_person_name),
    companyType: String(row.company_type),
    emailVerified: Boolean(row.email_verified),
    termsAccepted: Boolean(row.terms_accepted),
    termsAcceptedAt: String(row.terms_accepted_at),
    status: String(row.status) as TenantRegistrationRequestRecord['status'],
    submittedAt: String(row.submitted_at),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : undefined,
    reviewedById: row.reviewed_by_id ? String(row.reviewed_by_id) : undefined,
    reviewedByName: row.reviewed_by_name ? String(row.reviewed_by_name) : undefined,
    decisionNote: row.decision_note ? String(row.decision_note) : undefined,
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id),
    timestamp: String(row.timestamp),
    actorId: String(row.actor_id),
    actorName: String(row.actor_name),
    actorRole: String(row.actor_role) as AuditLogEntry['actorRole'],
    action: String(row.action) as AuditLogEntry['action'],
    targetType: String(row.target_type) as AuditLogEntry['targetType'],
    targetId: String(row.target_id),
    summary: String(row.summary),
    beforeValue: row.before_value ? String(row.before_value) : undefined,
    afterValue: row.after_value ? String(row.after_value) : undefined,
    details: row.details ? String(row.details) : undefined,
  };
}

function throwDbError(operation: string, error: { message: string } | null): never {
  throw new Error(`Supabase ${operation} failed: ${error?.message ?? 'Unknown database error'}`);
}

let activeStartupSyncPromise: Promise<void> | null = null;

export const supabaseDbService = {
  // ---------------- System Settings ----------------
  async getSystemSettings(envMode: EnvironmentMode): Promise<SystemSettings | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('system_settings')
      .select('*')
      .eq('env_mode', envMode)
      .maybeSingle();
    if (error) throwDbError('getSystemSettings', error);
    if (!data) return null;
    const row = data as Record<string, unknown>;
    return {
      timezone: 'Asia/Kolkata',
      defaultOperatingStart: String(row.default_operating_start),
      defaultOperatingEnd: String(row.default_operating_end),
      bookingIntervalMinutes: Number(row.booking_interval_minutes) === 60 ? 60 : 30,
      maxBookingHours: Number(row.max_booking_hours),
      concernNotificationEmail:
        typeof row.concern_notification_email === 'string' && row.concern_notification_email.trim()
          ? row.concern_notification_email.trim()
          : DEFAULT_CONCERN_NOTIFICATION_EMAIL,
      updatedAt: String(row.updated_at),
      updatedBy: String(row.updated_by),
    };
  },

  async upsertSystemSettings(envMode: EnvironmentMode, settings: SystemSettings): Promise<void> {
    const db = requireSupabaseAdminClient();
    const concernEmail =
      settings.concernNotificationEmail?.trim().toLowerCase() || DEFAULT_CONCERN_NOTIFICATION_EMAIL;
    const basePayload = {
      env_mode: envMode,
      timezone: settings.timezone,
      default_operating_start: settings.defaultOperatingStart,
      default_operating_end: settings.defaultOperatingEnd,
      booking_interval_minutes: settings.bookingIntervalMinutes,
      max_booking_hours: settings.maxBookingHours,
      updated_at: settings.updatedAt,
      updated_by: settings.updatedBy,
    };
    const { error } = await db
      .from('system_settings')
      .upsert({ ...basePayload, concern_notification_email: concernEmail }, { onConflict: 'env_mode' });
    if (error) {
      // Fallback if concern_notification_email column has not been migrated in Supabase yet
      if (String(error.message || '').toLowerCase().includes('concern_notification_email')) {
        const { error: fbErr } = await db
          .from('system_settings')
          .upsert(basePayload, { onConflict: 'env_mode' });
        if (fbErr) throwDbError('upsertSystemSettings', fbErr);
        return;
      }
      throwDbError('upsertSystemSettings', error);
    }
  },

  // ---------------- Facilities ----------------
  async listFacilities(envMode: EnvironmentMode): Promise<Facility[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('facilities')
      .select('*')
      .eq('env_mode', envMode)
      .order('name', { ascending: true });
    if (error) throwDbError('listFacilities', error);
    return (data ?? []).map((row) => mapFacilityRow(row as Record<string, unknown>));
  },

  async getFacilityById(envMode: EnvironmentMode, id: string): Promise<Facility | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('facilities')
      .select('*')
      .eq('env_mode', envMode)
      .eq('id', id)
      .maybeSingle();
    if (error) throwDbError('getFacilityById', error);
    return data ? mapFacilityRow(data as Record<string, unknown>) : null;
  },

  async upsertFacility(envMode: EnvironmentMode, facility: Facility): Promise<Facility> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('facilities')
      .upsert(
        {
          env_mode: envMode,
          id: facility.id,
          name: facility.name,
          slug: facility.slug,
          floor_zone: facility.floorZone,
          capacity: facility.capacity,
          description: facility.description,
          amenities: facility.amenities,
          operating_start: facility.operatingStart,
          operating_end: facility.operatingEnd,
          image_url: facility.imageUrl,
          status: facility.status,
          updated_at: facility.updatedAt,
        },
        { onConflict: 'env_mode,id' }
      )
      .select('*')
      .single();
    if (error) throwDbError('upsertFacility', error);
    return mapFacilityRow(data as Record<string, unknown>);
  },

  async ensureBasePlatformSeed(envMode: EnvironmentMode): Promise<{
    settings: SystemSettings;
    facilities: Facility[];
  }> {
    const nowIso = new Date().toISOString();
    let settings = await this.getSystemSettings(envMode);
    if (!settings) {
      const defaultSettings: SystemSettings = {
        timezone: 'Asia/Kolkata',
        defaultOperatingStart: '09:00',
        defaultOperatingEnd: '18:00',
        bookingIntervalMinutes: 30,
        maxBookingHours: 8,
        updatedAt: nowIso,
        updatedBy: 'System Initialization',
      };
      await this.upsertSystemSettings(envMode, defaultSettings);
      settings = (await this.getSystemSettings(envMode)) ?? defaultSettings;
    }

    let facilities = await this.listFacilities(envMode);
    if (facilities.length === 0) {
      const canonicalFacilities: Facility[] = [
        {
          id: 'fac-conference-hall',
          name: 'Conference Hall',
          slug: 'conference-hall',
          floorZone: 'Level 2 · East Wing',
          capacity: 24,
          description:
            'Executive boardroom and investor presentation hall equipped with dual-screen 4K conferencing, acoustic baffling, and tiered guest seating.',
          amenities: [
            '4K Dual Display',
            'Video Conferencing Bar',
            'Acoustic Baffling',
            'Wireless Presentation',
          ],
          operatingStart: settings.defaultOperatingStart || '09:00',
          operatingEnd: settings.defaultOperatingEnd || '18:00',
          imageUrl: '/assets/aistudio/Board-room-450.jpg_f7dd6044.jpeg',
          status: 'active',
          updatedAt: nowIso,
        },
        {
          id: 'fac-chill-out',
          name: 'Chill Out',
          slug: 'chill-out',
          floorZone: 'Level 1 · Atrium North',
          capacity: 16,
          description:
            'Sunlit collaborative lounge designed for founder standups, informal mentor coffee chats, product sprints, and cross-cohort brainstorming.',
          amenities: [
            'Modular Lounge Seating',
            'Rolling Whiteboards',
            'Espresso Bar Access',
            'High-Speed Mesh Wi-Fi',
          ],
          operatingStart: settings.defaultOperatingStart || '09:00',
          operatingEnd: settings.defaultOperatingEnd || '18:00',
          imageUrl: '/assets/aistudio/Chillout-Space-1-scaled.jpg_2d7bfd45.jpeg',
          status: 'active',
          updatedAt: nowIso,
        },
        {
          id: 'fac-learning-loft',
          name: 'Learning Loft',
          slug: 'learning-loft',
          floorZone: 'Level 3 · Mezzanine Studio',
          capacity: 40,
          description:
            'Elevated seminar and hands-on workshop loft featuring movable training desks, glass writing walls, and tiered amphitheater seating.',
          amenities: [
            'Tiered Amphitheater',
            'Glass Whiteboard Wall',
            '40-Seat Flexible Desks',
            'Lapel & PA Audio',
          ],
          operatingStart: settings.defaultOperatingStart || '09:00',
          operatingEnd: settings.defaultOperatingEnd || '18:00',
          imageUrl: '/assets/aistudio/IMG_20240927_111202.jpg_9a149ce2.jpeg',
          status: 'active',
          updatedAt: nowIso,
        },
      ];
      for (const fac of canonicalFacilities) {
        await this.upsertFacility(envMode, fac);
      }
      facilities = await this.listFacilities(envMode);
    }

    return { settings, facilities };
  },

  // ---------------- Admins ----------------
  async listAdmins(envMode: EnvironmentMode): Promise<AdminAccount[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('admins')
      .select(ADMIN_PUBLIC_COLUMNS)
      .eq('env_mode', envMode);
    if (error) throwDbError('listAdmins', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      username: String(row.username),
      title: String(row.title),
    }));
  },

  async findAdminForAuth(
    envMode: EnvironmentMode,
    identifier: string
  ): Promise<StoredAdminRecord | null> {
    const normalized = identifier.trim().toLowerCase();
    if (!normalized) return null;
    const db = requireSupabaseAdminClient();

    const byEmail = await db
      .from('admins')
      .select('id,name,email,username,password_hash,title,is_super_admin,must_change_password')
      .eq('env_mode', envMode)
      .eq('email', normalized)
      .maybeSingle();
    if (byEmail.error) throwDbError('findAdminForAuth(email)', byEmail.error);

    const row =
      byEmail.data ??
      (await (async () => {
        const byUser = await db
          .from('admins')
          .select('id,name,email,username,password_hash,title,is_super_admin,must_change_password')
          .eq('env_mode', envMode)
          .eq('username', normalized)
          .maybeSingle();
        if (byUser.error) throwDbError('findAdminForAuth(username)', byUser.error);
        return byUser.data;
      })());

    if (!row) return null;
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      username: String(row.username),
      passwordHash: String(row.password_hash),
      title: String(row.title),
      isSuperAdmin: typeof row.is_super_admin === 'boolean' ? row.is_super_admin : row.id === 'adm-01',
      mustChangePassword: Boolean(row.must_change_password),
    };
  },

  async findSuperAdmin(envMode: EnvironmentMode): Promise<StoredAdminRecord | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('admins')
      .select('id,name,email,username,password_hash,title,is_super_admin,must_change_password')
      .eq('env_mode', envMode)
      .order('created_at', { ascending: true });
    if (error) throwDbError('findSuperAdmin', error);
    const rows = data ?? [];
    const superRow = rows.find((r) => r.is_super_admin === true) ?? rows.find((r) => r.id === 'adm-01') ?? rows[0];
    if (!superRow) return null;
    return {
      id: String(superRow.id),
      name: String(superRow.name),
      email: String(superRow.email),
      username: String(superRow.username),
      passwordHash: String(superRow.password_hash),
      title: String(superRow.title),
      isSuperAdmin:
        typeof superRow.is_super_admin === 'boolean' ? superRow.is_super_admin : superRow.id === 'adm-01',
      mustChangePassword: Boolean(superRow.must_change_password),
    };
  },

  async createInitialSuperAdminIfAbsent(
    envMode: EnvironmentMode,
    admin: StoredAdminRecord
  ): Promise<{ created: boolean; existing: StoredAdminRecord | null }> {
    const existing = await this.findSuperAdmin(envMode);
    if (existing) {
      return { created: false, existing };
    }
    const db = requireSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const { data, error } = await db
      .from('admins')
      .insert({
        env_mode: envMode,
        id: admin.id,
        name: admin.name,
        email: admin.email.trim().toLowerCase(),
        username: admin.username.trim().toLowerCase(),
        password_hash: admin.passwordHash,
        title: admin.title,
        is_super_admin: true,
        must_change_password: admin.mustChangePassword ?? true,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('id,name,email,username,password_hash,title,is_super_admin,must_change_password')
      .single();

    if (error) {
      // Unique violation means another request bootstrapped first — never overwrite
      if (error.code === '23505') {
        return { created: false, existing: await this.findSuperAdmin(envMode) };
      }
      throwDbError('createInitialSuperAdminIfAbsent', error);
    }

    return {
      created: true,
      existing: {
        id: String(data.id),
        name: String(data.name),
        email: String(data.email),
        username: String(data.username),
        passwordHash: String(data.password_hash),
        title: String(data.title),
        isSuperAdmin: true,
        mustChangePassword: Boolean(data.must_change_password),
      },
    };
  },

  async updateAdminPasswordHash(
    envMode: EnvironmentMode,
    adminId: string,
    passwordHash: string,
    mustChangePassword = false
  ): Promise<boolean> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('admins')
      .update({
        password_hash: passwordHash,
        must_change_password: mustChangePassword,
        updated_at: new Date().toISOString(),
      })
      .eq('env_mode', envMode)
      .eq('id', adminId)
      .select('id')
      .maybeSingle();
    if (error) throwDbError('updateAdminPasswordHash', error);
    return Boolean(data);
  },

  async upsertAdmin(envMode: EnvironmentMode, admin: StoredAdminRecord): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db.from('admins').upsert(
      {
        env_mode: envMode,
        id: admin.id,
        name: admin.name,
        email: admin.email.trim().toLowerCase(),
        username: admin.username.trim().toLowerCase(),
        password_hash: admin.passwordHash,
        title: admin.title,
        is_super_admin: Boolean(admin.isSuperAdmin),
        must_change_password: Boolean(admin.mustChangePassword),
      },
      { onConflict: 'env_mode,id' }
    );
    if (error) throwDbError('upsertAdmin', error);
  },

  // ---------------- Tenants ----------------
  async listTenants(envMode: EnvironmentMode, status?: TenantStatus): Promise<TenantAccount[]> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('tenants')
      .select(TENANT_PUBLIC_COLUMNS)
      .eq('env_mode', envMode)
      .order('created_at', { ascending: false });
    if (status) {
      query = query.eq('status', status);
    }
    const { data, error } = await query;
    if (error) throwDbError('listTenants', error);
    return (data ?? []).map((row) => mapTenantRow(row as unknown as Record<string, unknown>));
  },

  async getTenantById(envMode: EnvironmentMode, id: string): Promise<TenantAccount | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .select(TENANT_PUBLIC_COLUMNS)
      .eq('env_mode', envMode)
      .eq('id', id)
      .maybeSingle();
    if (error) throwDbError('getTenantById', error);
    return data ? mapTenantRow(data as unknown as Record<string, unknown>) : null;
  },

  async findTenantByEmailAny(envMode: EnvironmentMode, email: string): Promise<TenantAccount | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .select(TENANT_PUBLIC_COLUMNS)
      .eq('env_mode', envMode)
      .eq('email', normalized)
      .maybeSingle();
    if (error) throwDbError('findTenantByEmailAny', error);
    return data ? mapTenantRow(data as unknown as Record<string, unknown>) : null;
  },

  async findActiveOrPendingTenantByEmail(
    envMode: EnvironmentMode,
    email: string
  ): Promise<TenantAccount | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .select(TENANT_PUBLIC_COLUMNS)
      .eq('env_mode', envMode)
      .eq('email', normalized)
      .neq('status', 'rejected')
      .maybeSingle();
    if (error) throwDbError('findActiveOrPendingTenantByEmail', error);
    return data ? mapTenantRow(data as unknown as Record<string, unknown>) : null;
  },

  async findActiveOrPendingTenantByCompany(
    envMode: EnvironmentMode,
    companyName: string
  ): Promise<TenantAccount | null> {
    const clean = companyName.trim();
    if (!clean) return null;
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .select(TENANT_PUBLIC_COLUMNS)
      .eq('env_mode', envMode)
      .ilike('company_name', clean)
      .neq('status', 'rejected')
      .limit(1)
      .maybeSingle();
    if (error) throwDbError('findActiveOrPendingTenantByCompany', error);
    return data ? mapTenantRow(data as unknown as Record<string, unknown>) : null;
  },

  async generateUniqueTenantUsername(
    envMode: EnvironmentMode,
    companyName: string,
    excludeTenantId?: string
  ): Promise<string> {
    const base =
      companyName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 18) || 'startup.team';
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .select('id,username')
      .eq('env_mode', envMode)
      .ilike('username', `${base}%`);
    if (error) throwDbError('generateUniqueTenantUsername', error);

    const taken = new Set(
      (data ?? [])
        .filter((row) => !excludeTenantId || String(row.id) !== excludeTenantId)
        .map((row) => String(row.username).toLowerCase())
    );
    let candidate = base;
    let counter = 2;
    while (taken.has(candidate)) {
      candidate = `${base}.${counter++}`;
    }
    return candidate;
  },

  async findTenantForAuth(
    envMode: EnvironmentMode,
    identifier: string
  ): Promise<StoredTenantRecord | null> {
    const normalized = identifier.trim().toLowerCase();
    if (!normalized) return null;
    const db = requireSupabaseAdminClient();

    const byEmail = await db
      .from('tenants')
      .select('*')
      .eq('env_mode', envMode)
      .eq('email', normalized)
      .maybeSingle();
    if (byEmail.error) throwDbError('findTenantForAuth(email)', byEmail.error);

    const row =
      byEmail.data ??
      (await (async () => {
        const byUser = await db
          .from('tenants')
          .select('*')
          .eq('env_mode', envMode)
          .eq('username', normalized)
          .maybeSingle();
        if (byUser.error) throwDbError('findTenantForAuth(username)', byUser.error);
        return byUser.data;
      })());

    if (!row) return null;
    const rec = row as Record<string, unknown>;
    return {
      ...mapTenantRow(rec),
      passwordHash: rec.password_hash ? String(rec.password_hash) : '',
    };
  },

  async upsertTenant(envMode: EnvironmentMode, tenant: StoredTenantRecord): Promise<TenantAccount> {
    const db = requireSupabaseAdminClient();
    const derivedApproval =
      tenant.adminApprovalStatus ??
      (tenant.status === 'active'
        ? 'approved'
        : tenant.status === 'rejected'
          ? 'rejected'
          : 'pending');
    const derivedBookingAccess =
      typeof tenant.bookingAccessEnabled === 'boolean'
        ? tenant.bookingAccessEnabled
        : tenant.status === 'active';
    const { data, error } = await db
      .from('tenants')
      .upsert(
        {
          env_mode: envMode,
          id: tenant.id,
          company_name: tenant.companyName,
          contact_name: tenant.contactName,
          phone_number: tenant.phoneNumber,
          email: tenant.email ? tenant.email.trim().toLowerCase() : null,
          username: tenant.username.trim().toLowerCase(),
          password_hash: tenant.passwordHash || null,
          cabin_number: tenant.cabinNumber,
          cohort: tenant.cohort,
          company_type: tenant.companyType ?? null,
          email_verified: tenant.emailVerified ?? true,
          registration_request_id: tenant.registrationRequestId ?? null,
          admin_approval_status: derivedApproval,
          booking_access_enabled: derivedBookingAccess,
          must_change_password: Boolean(tenant.mustChangePassword),
          status: tenant.status,
          created_at: tenant.createdAt,
          updated_at: tenant.updatedAt,
        },
        { onConflict: 'env_mode,id' }
      )
      .select(TENANT_PUBLIC_COLUMNS)
      .single();
    if (error) throwDbError('upsertTenant', error);
    return mapTenantRow(data as unknown as Record<string, unknown>);
  },

  async updateTenantStatus(
    envMode: EnvironmentMode,
    tenantId: string,
    status: TenantStatus,
    updatedAt = new Date().toISOString(),
    review?: {
      adminApprovalStatus?: 'pending' | 'approved' | 'rejected';
      reviewedAt?: string;
      reviewedById?: string;
      reviewedByName?: string;
      decisionNote?: string;
      bookingAccessEnabled?: boolean;
    }
  ): Promise<TenantAccount> {
    const db = requireSupabaseAdminClient();
    const patch: Record<string, unknown> = {
      status,
      updated_at: updatedAt,
      booking_access_enabled:
        typeof review?.bookingAccessEnabled === 'boolean'
          ? review.bookingAccessEnabled
          : status === 'active',
    };
    if (review?.adminApprovalStatus) {
      patch.admin_approval_status = review.adminApprovalStatus;
    } else if (status === 'active') {
      patch.admin_approval_status = 'approved';
    } else if (status === 'rejected') {
      patch.admin_approval_status = 'rejected';
    } else if (status === 'pending_approval') {
      patch.admin_approval_status = 'pending';
    }
    if (review?.reviewedAt !== undefined) patch.reviewed_at = review.reviewedAt;
    if (review?.reviewedById !== undefined) patch.reviewed_by_id = review.reviewedById;
    if (review?.reviewedByName !== undefined) patch.reviewed_by_name = review.reviewedByName;
    if (review?.decisionNote !== undefined) patch.decision_note = review.decisionNote || null;

    const { data, error } = await db
      .from('tenants')
      .update(patch)
      .eq('env_mode', envMode)
      .eq('id', tenantId)
      .select(TENANT_PUBLIC_COLUMNS)
      .single();
    if (error) throwDbError('updateTenantStatus', error);
    return mapTenantRow(data as unknown as Record<string, unknown>);
  },

  async updateTenantDetails(
    envMode: EnvironmentMode,
    tenantId: string,
    patch: {
      companyName?: string;
      contactName?: string;
      phoneNumber?: string;
      email?: string;
      cabinNumber?: string;
      cohort?: string;
      passwordHash?: string;
      mustChangePassword?: boolean;
      updatedAt?: string;
    }
  ): Promise<TenantAccount> {
    const db = requireSupabaseAdminClient();
    const updateData: Record<string, unknown> = {
      updated_at: patch.updatedAt ?? new Date().toISOString(),
    };
    if (patch.companyName !== undefined) updateData.company_name = patch.companyName;
    if (patch.contactName !== undefined) updateData.contact_name = patch.contactName;
    if (patch.phoneNumber !== undefined) updateData.phone_number = patch.phoneNumber;
    if (patch.email !== undefined) updateData.email = patch.email.trim().toLowerCase();
    if (patch.cabinNumber !== undefined) updateData.cabin_number = patch.cabinNumber;
    if (patch.cohort !== undefined) updateData.cohort = patch.cohort;
    if (patch.passwordHash !== undefined) updateData.password_hash = patch.passwordHash;
    if (patch.mustChangePassword !== undefined) {
      updateData.must_change_password = patch.mustChangePassword;
    }

    const { data, error } = await db
      .from('tenants')
      .update(updateData)
      .eq('env_mode', envMode)
      .eq('id', tenantId)
      .select(TENANT_PUBLIC_COLUMNS)
      .single();
    if (error) throwDbError('updateTenantDetails', error);
    return mapTenantRow(data as unknown as Record<string, unknown>);
  },

  async updateTenantPasswordById(
    envMode: EnvironmentMode,
    tenantId: string,
    passwordHash: string,
    mustChangePassword = false
  ): Promise<TenantAccount | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .update({
        password_hash: passwordHash,
        must_change_password: mustChangePassword,
        updated_at: new Date().toISOString(),
      })
      .eq('env_mode', envMode)
      .eq('id', tenantId)
      .select(TENANT_PUBLIC_COLUMNS)
      .maybeSingle();
    if (error) throwDbError('updateTenantPasswordById', error);
    return data ? mapTenantRow(data as unknown as Record<string, unknown>) : null;
  },

  async updateTenantPasswordHashByEmail(
    envMode: EnvironmentMode,
    email: string,
    passwordHash: string
  ): Promise<boolean> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenants')
      .update({
        password_hash: passwordHash,
        must_change_password: false,
        updated_at: new Date().toISOString(),
      })
      .eq('env_mode', envMode)
      .eq('email', email.trim().toLowerCase())
      .neq('status', 'rejected')
      .select('id')
      .maybeSingle();
    if (error) throwDbError('updateTenantPasswordHashByEmail', error);
    return Boolean(data);
  },

  async syncAuthorizedStartupsInSupabase(envMode: EnvironmentMode): Promise<void> {
    if (envMode !== 'DEPLOYMENT') {
      return;
    }
    if (activeStartupSyncPromise) {
      return activeStartupSyncPromise;
    }

    activeStartupSyncPromise = (async () => {
      const db = requireSupabaseAdminClient();
      const { data: existingRows, error: listErr } = await db
        .from('tenants')
        .select(
          'id,company_name,phone_number,email,password_hash,must_change_password,status,admin_approval_status,booking_access_enabled,email_verified'
        )
        .eq('env_mode', 'DEPLOYMENT');

      if (listErr) throwDbError('syncAuthorizedStartupsInSupabase(select)', listErr);

      const rows = (existingRows ?? []) as Array<Record<string, unknown>>;
      const byId = new Map<string, Record<string, unknown>>();
      const byEmail = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        byId.set(String(row.id).trim().toUpperCase(), row);
        if (row.email) {
          byEmail.set(String(row.email).trim().toLowerCase(), row);
        }
      }

      const nowIso = new Date().toISOString();
      for (const startup of AUTHORIZED_STARTUPS) {
        const normalizedEmail = startup.email.trim().toLowerCase();
        const existing = byId.get(startup.id.toUpperCase()) ?? byEmail.get(normalizedEmail);
        const initialSecret = resolveInitialStartupSecret(startup);

        if (!existing) {
          await this.upsertTenant('DEPLOYMENT', {
            id: startup.id,
            companyName: startup.companyName,
            contactName: startup.contactName,
            phoneNumber: startup.phoneNumber,
            email: normalizedEmail,
            username: startup.username,
            passwordHash: initialSecret ? hashPasswordScrypt(initialSecret) : '',
            cabinNumber: startup.cabinNumber,
            cohort: startup.cohort,
            companyType: startup.companyType,
            emailVerified: true,
            adminApprovalStatus: 'approved',
            bookingAccessEnabled: true,
            mustChangePassword: true,
            status: 'active',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          continue;
        }

        const existingHash = existing.password_hash ? String(existing.password_hash) : '';
        const existingMustChange = Boolean(existing.must_change_password);
        const existingStatus = String(existing.status);
        const targetId = String(existing.id);

        const patch: Record<string, unknown> = {};
        if (String(existing.company_name ?? '') !== startup.companyName) {
          patch.company_name = startup.companyName;
        }
        if (String(existing.phone_number ?? '') !== startup.phoneNumber) {
          patch.phone_number = startup.phoneNumber;
        }
        if (String(existing.email ?? '').trim().toLowerCase() !== normalizedEmail) {
          patch.email = normalizedEmail;
        }
        if (existing.email_verified !== true) {
          patch.email_verified = true;
        }
        if (String(existing.admin_approval_status ?? '') !== 'approved') {
          patch.admin_approval_status = 'approved';
        }
        // Preserve explicit Super Admin deactivation ('inactive'); otherwise activate
        if (existingStatus !== 'inactive' && existingStatus !== 'active') {
          patch.status = 'active';
          patch.booking_access_enabled = true;
        } else if (existingStatus === 'active' && existing.booking_access_enabled !== true) {
          patch.booking_access_enabled = true;
        }

        // Only populate/sync initial temporary password when user has not already changed it
        if (!existingHash && initialSecret) {
          patch.password_hash = hashPasswordScrypt(initialSecret);
          patch.must_change_password = true;
        } else if (
          existingMustChange &&
          initialSecret &&
          !verifyPasswordScrypt(initialSecret, existingHash)
        ) {
          patch.password_hash = hashPasswordScrypt(initialSecret);
          patch.must_change_password = true;
        }

        if (Object.keys(patch).length > 0) {
          patch.updated_at = nowIso;
          const { error: updateErr } = await db
            .from('tenants')
            .update(patch)
            .eq('env_mode', 'DEPLOYMENT')
            .eq('id', targetId);
          if (updateErr) throwDbError(`syncAuthorizedStartupsInSupabase(${targetId})`, updateErr);
        }
      }
    })().finally(() => {
      activeStartupSyncPromise = null;
    });

    return activeStartupSyncPromise;
  },

  // ---------------- Registration Requests ----------------
  async listRegistrationRequests(
    envMode: EnvironmentMode,
    status?: TenantRegistrationRequestRecord['status']
  ): Promise<TenantRegistrationRequestRecord[]> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('registration_requests')
      .select('*')
      .eq('env_mode', envMode)
      .order('submitted_at', { ascending: false });
    if (status) {
      query = query.eq('status', status);
    }
    const { data, error } = await query;
    if (error) throwDbError('listRegistrationRequests', error);
    return (data ?? []).map((row) => mapRegistrationRow(row as Record<string, unknown>));
  },

  async getRegistrationRequestById(
    envMode: EnvironmentMode,
    id: string
  ): Promise<TenantRegistrationRequestRecord | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('registration_requests')
      .select('*')
      .eq('env_mode', envMode)
      .eq('id', id)
      .maybeSingle();
    if (error) throwDbError('getRegistrationRequestById', error);
    return data ? mapRegistrationRow(data as Record<string, unknown>) : null;
  },

  async findActiveOrPendingRegistrationByEmail(
    envMode: EnvironmentMode,
    email: string
  ): Promise<TenantRegistrationRequestRecord | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('registration_requests')
      .select('*')
      .eq('env_mode', envMode)
      .eq('official_email', normalized)
      .neq('status', 'rejected')
      .order('submitted_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throwDbError('findActiveOrPendingRegistrationByEmail', error);
    return data ? mapRegistrationRow(data as Record<string, unknown>) : null;
  },

  async upsertRegistrationRequest(
    envMode: EnvironmentMode,
    request: TenantRegistrationRequestRecord
  ): Promise<TenantRegistrationRequestRecord> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('registration_requests')
      .upsert(
        {
          env_mode: envMode,
          id: request.id,
          tenant_id: request.tenantId,
          company_name: request.companyName,
          startup_name: request.startupName,
          official_email: request.officialEmail.trim().toLowerCase(),
          contact_person_name: request.contactPersonName,
          company_type: request.companyType,
          email_verified: request.emailVerified,
          terms_accepted: request.termsAccepted,
          terms_accepted_at: request.termsAcceptedAt,
          status: request.status,
          submitted_at: request.submittedAt,
          reviewed_at: request.reviewedAt ?? null,
          reviewed_by_id: request.reviewedById ?? null,
          reviewed_by_name: request.reviewedByName ?? null,
          decision_note: request.decisionNote ?? null,
        },
        { onConflict: 'env_mode,id' }
      )
      .select('*')
      .single();
    if (error) throwDbError('upsertRegistrationRequest', error);
    return mapRegistrationRow(data as Record<string, unknown>);
  },

  async updateRegistrationRequestReview(
    envMode: EnvironmentMode,
    requestId: string,
    patch: {
      status: 'approved' | 'rejected';
      reviewedAt: string;
      reviewedById: string;
      reviewedByName: string;
      decisionNote?: string;
    }
  ): Promise<TenantRegistrationRequestRecord> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('registration_requests')
      .update({
        status: patch.status,
        reviewed_at: patch.reviewedAt,
        reviewed_by_id: patch.reviewedById,
        reviewed_by_name: patch.reviewedByName,
        decision_note: patch.decisionNote ?? null,
      })
      .eq('env_mode', envMode)
      .eq('id', requestId)
      .select('*')
      .single();
    if (error) throwDbError('updateRegistrationRequestReview', error);
    return mapRegistrationRow(data as Record<string, unknown>);
  },

  // ---------------- Bookings ----------------
  async listBookings(
    envMode: EnvironmentMode,
    filters?: {
      tenantId?: string;
      facilityId?: string;
      date?: string;
      startDate?: string;
      endDate?: string;
      status?: BookingRecord['status'];
    }
  ): Promise<BookingRecord[]> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('bookings')
      .select('*')
      .eq('env_mode', envMode)
      .order('booking_date', { ascending: false })
      .order('start_time', { ascending: false });

    if (filters?.tenantId) query = query.eq('tenant_id', filters.tenantId);
    if (filters?.facilityId) query = query.eq('facility_id', filters.facilityId);
    if (filters?.date) query = query.eq('booking_date', filters.date);
    if (filters?.startDate) query = query.gte('booking_date', filters.startDate);
    if (filters?.endDate) query = query.lte('booking_date', filters.endDate);
    if (filters?.status) query = query.eq('status', filters.status);

    const { data, error } = await query;
    if (error) throwDbError('listBookings', error);
    return (data ?? []).map((row) => mapBookingRow(row as Record<string, unknown>));
  },

  async getBookingById(envMode: EnvironmentMode, bookingId: string): Promise<BookingRecord | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('bookings')
      .select('*')
      .eq('env_mode', envMode)
      .eq('id', bookingId)
      .maybeSingle();
    if (error) throwDbError('getBookingById', error);
    return data ? mapBookingRow(data as Record<string, unknown>) : null;
  },

  async upsertBooking(envMode: EnvironmentMode, booking: BookingRecord): Promise<BookingRecord> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('bookings')
      .upsert(
        {
          env_mode: envMode,
          id: booking.id,
          facility_id: booking.facilityId,
          facility_name: booking.facilityName,
          tenant_id: booking.tenantId,
          tenant_name: booking.tenantName,
          tenant_phone: booking.tenantPhone ?? null,
          tenant_email: booking.tenantEmail ?? null,
          created_by: booking.createdBy,
          booked_by_role: booking.bookedByRole,
          booking_date: booking.date,
          start_time: booking.startTime,
          end_time: booking.endTime,
          purpose: booking.purpose,
          attendees_count: booking.attendeesCount ?? null,
          status: booking.status,
          override_status: booking.overrideStatus,
          override_reason: booking.overrideReason ?? null,
          overridden_by_booking_id: booking.overriddenByBookingId ?? null,
          cancellation_reason: booking.cancellationReason ?? null,
          verification_ref: booking.verificationRef,
          created_at: booking.createdAt,
          updated_at: booking.updatedAt,
        },
        { onConflict: 'env_mode,id' }
      )
      .select('*')
      .single();
    if (error) throwDbError('upsertBooking', error);
    return mapBookingRow(data as Record<string, unknown>);
  },

  // ---------------- Cancellation Requests ----------------
  async listCancellationRequests(
    envMode: EnvironmentMode,
    filters?: {
      tenantId?: string;
      bookingId?: string;
      status?: CancellationRequestRecord['status'];
    }
  ): Promise<CancellationRequestRecord[]> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('cancellation_requests')
      .select('*')
      .eq('env_mode', envMode)
      .order('submitted_at', { ascending: false });

    if (filters?.tenantId) query = query.eq('tenant_id', filters.tenantId);
    if (filters?.bookingId) query = query.eq('booking_id', filters.bookingId);
    if (filters?.status) query = query.eq('status', filters.status);

    const { data, error } = await query;
    if (error) throwDbError('listCancellationRequests', error);
    return (data ?? []).map((row) => mapCancellationRow(row as Record<string, unknown>));
  },

  async getCancellationRequestById(
    envMode: EnvironmentMode,
    id: string
  ): Promise<CancellationRequestRecord | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('cancellation_requests')
      .select('*')
      .eq('env_mode', envMode)
      .eq('id', id)
      .maybeSingle();
    if (error) throwDbError('getCancellationRequestById', error);
    return data ? mapCancellationRow(data as Record<string, unknown>) : null;
  },

  async upsertCancellationRequest(
    envMode: EnvironmentMode,
    request: CancellationRequestRecord
  ): Promise<CancellationRequestRecord> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('cancellation_requests')
      .upsert(
        {
          env_mode: envMode,
          id: request.id,
          booking_id: request.bookingId,
          facility_id: request.facilityId,
          facility_name: request.facilityName,
          tenant_id: request.tenantId,
          company_name: request.companyName,
          tenant_name: request.tenantName,
          tenant_email: request.tenantEmail ?? null,
          booking_date: request.bookingDate,
          booking_start_time: request.bookingStartTime,
          booking_end_time: request.bookingEndTime,
          reason: request.reason,
          status: request.status,
          submitted_at: request.submittedAt,
          submitted_by_id: request.submittedById,
          submitted_by_name: request.submittedByName,
          reviewed_at: request.reviewedAt ?? null,
          reviewed_by_id: request.reviewedById ?? null,
          reviewed_by_name: request.reviewedByName ?? null,
          admin_decision_note: request.adminDecisionNote ?? null,
        },
        { onConflict: 'env_mode,id' }
      )
      .select('*')
      .single();
    if (error) throwDbError('upsertCancellationRequest', error);
    return mapCancellationRow(data as Record<string, unknown>);
  },

  // ---------------- Slot Overrides ----------------
  async listOverrides(envMode: EnvironmentMode): Promise<OverrideRecord[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('slot_overrides')
      .select('*')
      .eq('env_mode', envMode)
      .order('timestamp', { ascending: false });
    if (error) throwDbError('listOverrides', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      timestamp: String(row.timestamp),
      adminId: String(row.admin_id),
      adminName: String(row.admin_name),
      affectedBookingId: String(row.affected_booking_id),
      newOrPriorityBookingId: String(row.new_or_priority_booking_id),
      facilityName: String(row.facility_name),
      date: String(row.booking_date),
      reason: String(row.reason),
      beforeSnapshot: String(row.before_snapshot),
      afterSnapshot: String(row.after_snapshot),
    }));
  },

  async upsertOverride(envMode: EnvironmentMode, override: OverrideRecord): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db.from('slot_overrides').upsert(
      {
        env_mode: envMode,
        id: override.id,
        timestamp: override.timestamp,
        admin_id: override.adminId,
        admin_name: override.adminName,
        affected_booking_id: override.affectedBookingId,
        new_or_priority_booking_id: override.newOrPriorityBookingId,
        facility_name: override.facilityName,
        booking_date: override.date,
        reason: override.reason,
        before_snapshot: override.beforeSnapshot,
        after_snapshot: override.afterSnapshot,
      },
      { onConflict: 'env_mode,id' }
    );
    if (error) throwDbError('upsertOverride', error);
  },

  // ---------------- Tenant Notifications ----------------
  async listTenantNotifications(
    envMode: EnvironmentMode,
    tenantId: string
  ): Promise<TenantNotificationRecord[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('tenant_notifications')
      .select('*')
      .eq('env_mode', envMode)
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false });
    if (error) throwDbError('listTenantNotifications', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      tenantId: String(row.tenant_id),
      bookingId: String(row.booking_id),
      requestId: String(row.request_id),
      type: String(row.type) as TenantNotificationRecord['type'],
      title: String(row.title),
      message: String(row.message),
      createdAt: String(row.created_at),
      read: Boolean(row.read),
    }));
  },

  async upsertTenantNotification(
    envMode: EnvironmentMode,
    notification: TenantNotificationRecord
  ): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db.from('tenant_notifications').upsert(
      {
        env_mode: envMode,
        id: notification.id,
        tenant_id: notification.tenantId,
        booking_id: notification.bookingId,
        request_id: notification.requestId,
        type: notification.type,
        title: notification.title,
        message: notification.message,
        created_at: notification.createdAt,
        read: notification.read,
      },
      { onConflict: 'env_mode,id' }
    );
    if (error) throwDbError('upsertTenantNotification', error);
  },

  async markTenantNotificationsRead(
    envMode: EnvironmentMode,
    tenantId: string,
    notificationId?: string
  ): Promise<void> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('tenant_notifications')
      .update({ read: true })
      .eq('env_mode', envMode)
      .eq('tenant_id', tenantId);
    if (notificationId) {
      query = query.eq('id', notificationId);
    }
    const { error } = await query;
    if (error) throwDbError('markTenantNotificationsRead', error);
  },

  // ---------------- Email Dispatch Logs ----------------
  async listEmailLogs(envMode: EnvironmentMode, limit = 200): Promise<EmailDispatchLogEntry[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('email_logs')
      .select('*')
      .eq('env_mode', envMode)
      .order('timestamp', { ascending: false })
      .limit(limit);
    if (error) throwDbError('listEmailLogs', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      timestamp: String(row.timestamp),
      recipient: String(row.recipient),
      eventType: String(row.event_type) as EmailDispatchLogEntry['eventType'],
      subject: String(row.subject),
      deliveryStatus: String(row.delivery_status) as EmailDispatchLogEntry['deliveryStatus'],
      detail: row.detail ? String(row.detail) : undefined,
    }));
  },

  async createEmailLog(envMode: EnvironmentMode, log: EmailDispatchLogEntry): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db.from('email_logs').upsert(
      {
        env_mode: envMode,
        id: log.id,
        timestamp: log.timestamp,
        recipient: log.recipient,
        event_type: log.eventType,
        subject: log.subject,
        delivery_status: log.deliveryStatus,
        detail: log.detail ?? null,
      },
      { onConflict: 'env_mode,id' }
    );
    if (error) throwDbError('createEmailLog', error);
  },

  // ---------------- OTP Verifications (Hashed Only) ----------------
  async recordOtpVerification(envMode: EnvironmentMode, record: OtpVerificationRecord): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db.from('otp_verifications').upsert(
      {
        env_mode: envMode,
        id: record.id,
        email: record.email.trim().toLowerCase(),
        purpose: record.purpose,
        otp_hash: record.otpHash,
        status: record.status,
        attempts: record.attempts,
        expires_at: record.expiresAt,
        verified_at: record.verifiedAt ?? null,
        created_at: record.createdAt,
      },
      { onConflict: 'env_mode,id' }
    );
    if (error) throwDbError('recordOtpVerification', error);
  },

  async getOtpVerificationById(
    envMode: EnvironmentMode,
    id: string
  ): Promise<OtpVerificationRecord | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('otp_verifications')
      .select('*')
      .eq('env_mode', envMode)
      .eq('id', id)
      .maybeSingle();
    if (error) throwDbError('getOtpVerificationById', error);
    if (!data) return null;
    const row = data as Record<string, unknown>;
    return {
      id: String(row.id),
      email: String(row.email),
      purpose: String(row.purpose) as OtpVerificationRecord['purpose'],
      otpHash: String(row.otp_hash),
      status: String(row.status) as OtpVerificationRecord['status'],
      attempts: Number(row.attempts),
      expiresAt: String(row.expires_at),
      verifiedAt: row.verified_at ? String(row.verified_at) : undefined,
      createdAt: String(row.created_at),
    };
  },

  async updateOtpVerification(
    envMode: EnvironmentMode,
    id: string,
    patch: {
      status?: OtpVerificationRecord['status'];
      attempts?: number;
      verifiedAt?: string;
    }
  ): Promise<void> {
    const db = requireSupabaseAdminClient();
    const updateData: Record<string, unknown> = {};
    if (patch.status !== undefined) updateData.status = patch.status;
    if (patch.attempts !== undefined) updateData.attempts = patch.attempts;
    if (patch.verifiedAt !== undefined) updateData.verified_at = patch.verifiedAt;
    const { error } = await db
      .from('otp_verifications')
      .update(updateData)
      .eq('env_mode', envMode)
      .eq('id', id);
    if (error) throwDbError('updateOtpVerification', error);
  },

  async listRecentOtpVerifications(
    envMode: EnvironmentMode,
    email: string,
    purpose: OtpVerificationRecord['purpose'],
    sinceIso: string
  ): Promise<OtpAuditSummary[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('otp_verifications')
      .select(OTP_AUDIT_COLUMNS)
      .eq('env_mode', envMode)
      .eq('email', email.trim().toLowerCase())
      .eq('purpose', purpose)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false });
    if (error) throwDbError('listRecentOtpVerifications', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      email: String(row.email),
      purpose: String(row.purpose) as OtpAuditSummary['purpose'],
      status: String(row.status) as OtpAuditSummary['status'],
      attempts: Number(row.attempts),
      expiresAt: String(row.expires_at),
      verifiedAt: row.verified_at ? String(row.verified_at) : undefined,
      createdAt: String(row.created_at),
    }));
  },

  async expirePendingOtpsForEmail(
    envMode: EnvironmentMode,
    email: string,
    purpose: OtpVerificationRecord['purpose']
  ): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db
      .from('otp_verifications')
      .update({ status: 'expired' })
      .eq('env_mode', envMode)
      .eq('email', email.trim().toLowerCase())
      .eq('purpose', purpose)
      .eq('status', 'pending');
    if (error) throwDbError('expirePendingOtpsForEmail', error);
  },

  async markOtpProofConsumed(
    envMode: EnvironmentMode,
    otpId: string,
    currentHash: string
  ): Promise<boolean> {
    if (!currentHash || currentHash.startsWith('CONSUMED:')) {
      return false;
    }
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('otp_verifications')
      .update({ otp_hash: `CONSUMED:${currentHash}` })
      .eq('env_mode', envMode)
      .eq('id', otpId)
      .eq('status', 'verified')
      .eq('otp_hash', currentHash)
      .select('id')
      .maybeSingle();
    if (error) throwDbError('markOtpProofConsumed', error);
    return Boolean(data);
  },

  async listOtpAuditSummaries(envMode: EnvironmentMode, limit = 500): Promise<OtpAuditSummary[]> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('otp_verifications')
      .select(OTP_AUDIT_COLUMNS)
      .eq('env_mode', envMode)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throwDbError('listOtpAuditSummaries', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      email: String(row.email),
      purpose: String(row.purpose) as OtpAuditSummary['purpose'],
      status: String(row.status) as OtpAuditSummary['status'],
      attempts: Number(row.attempts),
      expiresAt: String(row.expires_at),
      verifiedAt: row.verified_at ? String(row.verified_at) : undefined,
      createdAt: String(row.created_at),
    }));
  },

  // ---------------- Audit Logs ----------------
  async listAuditLogs(
    envMode: EnvironmentMode,
    filters?: { startIso?: string; endIso?: string; limit?: number }
  ): Promise<AuditLogEntry[]> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('audit_logs')
      .select('*')
      .eq('env_mode', envMode)
      .order('timestamp', { ascending: false })
      .limit(filters?.limit ?? 500);

    if (filters?.startIso) query = query.gte('timestamp', filters.startIso);
    if (filters?.endIso) query = query.lte('timestamp', filters.endIso);

    const { data, error } = await query;
    if (error) throwDbError('listAuditLogs', error);
    return (data ?? []).map((row) => mapAuditRow(row as Record<string, unknown>));
  },

  async appendAuditLog(envMode: EnvironmentMode, entry: AuditLogEntry): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db.from('audit_logs').upsert(
      {
        env_mode: envMode,
        id: entry.id,
        timestamp: entry.timestamp,
        actor_id: entry.actorId,
        actor_name: entry.actorName,
        actor_role: entry.actorRole,
        action: entry.action,
        target_type: entry.targetType,
        target_id: entry.targetId,
        summary: entry.summary,
        before_value: entry.beforeValue ?? null,
        after_value: entry.afterValue ?? null,
        details: entry.details ?? null,
      },
      { onConflict: 'env_mode,id' }
    );
    if (error) throwDbError('appendAuditLog', error);
  },

  // ---------------- Concern Tickets ("Flag a Concern") ----------------
  async listConcernTickets(
    envMode: EnvironmentMode,
    tenantId?: string
  ): Promise<ConcernTicketRecord[]> {
    const db = requireSupabaseAdminClient();
    let query = db
      .from('concern_tickets')
      .select('*')
      .eq('env_mode', envMode)
      .order('created_at', { ascending: false });
    if (tenantId) {
      query = query.eq('tenant_id', tenantId);
    }
    const { data, error } = await query;
    if (error) throwDbError('listConcernTickets', error);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      tenantId: String(row.tenant_id),
      tenantName: String(row.tenant_name),
      tenantEmail: String(row.tenant_email),
      category: String(row.category),
      message: String(row.message),
      status: row.status === 'closed' ? 'closed' : 'open',
      closedByRole:
        row.closed_by_role === 'admin' || row.closed_by_role === 'tenant'
          ? row.closed_by_role
          : undefined,
      closedByName: row.closed_by_name ? String(row.closed_by_name) : undefined,
      createdAt: String(row.created_at),
      closedAt: row.closed_at ? String(row.closed_at) : undefined,
    }));
  },

  async getConcernTicketById(
    envMode: EnvironmentMode,
    ticketId: string
  ): Promise<ConcernTicketRecord | null> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('concern_tickets')
      .select('*')
      .eq('env_mode', envMode)
      .eq('id', ticketId)
      .maybeSingle();
    if (error) throwDbError('getConcernTicketById', error);
    if (!data) return null;
    return {
      id: String(data.id),
      tenantId: String(data.tenant_id),
      tenantName: String(data.tenant_name),
      tenantEmail: String(data.tenant_email),
      category: String(data.category),
      message: String(data.message),
      status: data.status === 'closed' ? 'closed' : 'open',
      closedByRole:
        data.closed_by_role === 'admin' || data.closed_by_role === 'tenant'
          ? data.closed_by_role
          : undefined,
      closedByName: data.closed_by_name ? String(data.closed_by_name) : undefined,
      createdAt: String(data.created_at),
      closedAt: data.closed_at ? String(data.closed_at) : undefined,
    };
  },

  async createConcernTicket(
    envMode: EnvironmentMode,
    ticket: ConcernTicketRecord
  ): Promise<ConcernTicketRecord> {
    const db = requireSupabaseAdminClient();
    const { data, error } = await db
      .from('concern_tickets')
      .insert({
        env_mode: envMode,
        id: ticket.id,
        tenant_id: ticket.tenantId,
        tenant_name: ticket.tenantName,
        tenant_email: ticket.tenantEmail,
        category: ticket.category,
        message: ticket.message,
        status: ticket.status,
        created_at: ticket.createdAt,
      })
      .select('*')
      .single();
    if (error) throwDbError('createConcernTicket', error);
    return {
      id: String(data.id),
      tenantId: String(data.tenant_id),
      tenantName: String(data.tenant_name),
      tenantEmail: String(data.tenant_email),
      category: String(data.category),
      message: String(data.message),
      status: data.status === 'closed' ? 'closed' : 'open',
      createdAt: String(data.created_at),
    };
  },

  async closeConcernTicketByAdmin(
    envMode: EnvironmentMode,
    ticketId: string,
    closedByName: string
  ): Promise<ConcernTicketRecord | null> {
    const db = requireSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const { data, error } = await db
      .from('concern_tickets')
      .update({
        status: 'closed',
        closed_by_role: 'admin',
        closed_by_name: closedByName,
        closed_at: nowIso,
      })
      .eq('env_mode', envMode)
      .eq('id', ticketId)
      .select('*')
      .maybeSingle();
    if (error) throwDbError('closeConcernTicketByAdmin', error);
    if (!data) return null;
    return {
      id: String(data.id),
      tenantId: String(data.tenant_id),
      tenantName: String(data.tenant_name),
      tenantEmail: String(data.tenant_email),
      category: String(data.category),
      message: String(data.message),
      status: 'closed',
      closedByRole: 'admin',
      closedByName: String(data.closed_by_name),
      createdAt: String(data.created_at),
      closedAt: String(data.closed_at),
    };
  },

  async deleteConcernTicket(envMode: EnvironmentMode, ticketId: string): Promise<void> {
    const db = requireSupabaseAdminClient();
    const { error } = await db
      .from('concern_tickets')
      .delete()
      .eq('env_mode', envMode)
      .eq('id', ticketId);
    if (error) throwDbError('deleteConcernTicket', error);
  },
};
