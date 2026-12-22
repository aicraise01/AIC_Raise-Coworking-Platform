import {
  AdminAccount,
  AuditAction,
  AuditLogEntry,
  AuthSession,
  BookingConflictSummary,
  BookingRecord,
  CancellationRequestRecord,
  CreateBookingInput,
  EmailDispatchLogEntry,
  EnvironmentMode,
  Facility,
  FacilityStatus,
  OverrideRecord,
  ServiceResult,
  SlotAvailability,
  SystemSettings,
  TenantAccount,
  TenantNotificationRecord,
  TenantRegistrationRequestRecord,
  TenantStatus,
  UpdateBookingInput,
  UserRole,
} from '../types/booking';
import { hashPasswordSync } from '../utils/passwordHash';
import {
  generateTimeOptions,
  getTodayIST,
  intervalsOverlap,
  minutesToTime,
  timeToMinutes,
} from '../utils/timeSlots';

const ENV_CONFIG_KEY = 'aic_raise_env_mode_v1';
const DB_KEY_PREFIX = 'aic_raise_db_';
const SESSION_KEY = 'aic_raise_session_v1';

interface StoredTenant extends TenantAccount {
  passwordHash: string;
}

interface StoredAdmin extends AdminAccount {
  passwordHash: string;
}

interface PlatformDatabase {
  environment: EnvironmentMode;
  settings: SystemSettings;
  facilities: Facility[];
  tenants: StoredTenant[];
  admins: StoredAdmin[];
  bookings: BookingRecord[];
  cancellationRequests: CancellationRequestRecord[];
  registrationRequests: TenantRegistrationRequestRecord[];
  tenantNotifications: TenantNotificationRecord[];
  emailLogs: EmailDispatchLogEntry[];
  overrides: OverrideRecord[];
  auditLogs: AuditLogEntry[];
  bookingSequence: number;
  cancellationRequestSequence: number;
  registrationSequence: number;
  notificationSequence: number;
  emailLogSequence: number;
  overrideSequence: number;
  auditSequence: number;
}

function generateVerificationRef(bookingId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < bookingId.length; i++) {
    hash ^= bookingId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const token = (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `AICR-VERIFY/${bookingId}/${token}`;
}

function createBaseFacilities(nowIso: string): Facility[] {
  return [
    {
      id: 'fac-conference-hall',
      name: 'Conference Hall',
      slug: 'conference-hall',
      floorZone: 'Level 2 · East Wing',
      capacity: 24,
      description:
        'Executive boardroom and investor presentation hall equipped with dual-screen 4K conferencing, acoustic baffling, and tiered guest seating.',
      amenities: ['4K Dual Display', 'Video Conferencing Bar', 'Acoustic Baffling', 'Wireless Presentation'],
      operatingStart: '09:00',
      operatingEnd: '18:00',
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
      amenities: ['Modular Lounge Seating', 'Rolling Whiteboards', 'Espresso Bar Access', 'High-Speed Mesh Wi-Fi'],
      operatingStart: '09:00',
      operatingEnd: '18:00',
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
      amenities: ['Tiered Amphitheater', 'Glass Whiteboard Wall', '40-Seat Flexible Desks', 'Lapel & PA Audio'],
      operatingStart: '09:00',
      operatingEnd: '18:00',
      imageUrl: '/assets/aistudio/IMG_20240927_111202.jpg_9a149ce2.jpeg',
      status: 'active',
      updatedAt: nowIso,
    },
  ];
}

function createInitialDatabase(env: EnvironmentMode): PlatformDatabase {
  const nowIso = new Date().toISOString();
  const baseSettings: SystemSettings = {
    timezone: 'Asia/Kolkata',
    defaultOperatingStart: '09:00',
    defaultOperatingEnd: '18:00',
    bookingIntervalMinutes: 30,
    maxBookingHours: 8,
    updatedAt: nowIso,
    updatedBy: 'System Initialization',
  };

  const admins: StoredAdmin[] = [
    {
      id: 'adm-01',
      name: 'AIC RAISE Super Admin',
      email: 'raiseaic@gmail.com',
      username: 'raiseaic',
      passwordHash: '__SERVER_MANAGED__',
      title: 'Super Administrator',
      isSuperAdmin: true,
      mustChangePassword: false,
    },
  ];

  // DEPLOYMENT mode strictly starts with zero dummy tenants or dummy bookings
  if (env === 'DEPLOYMENT') {
    return {
      environment: 'DEPLOYMENT',
      settings: baseSettings,
      facilities: createBaseFacilities(nowIso),
      tenants: [],
      admins,
      bookings: [],
      cancellationRequests: [],
      registrationRequests: [],
      tenantNotifications: [],
      emailLogs: [],
      overrides: [],
      auditLogs: [
        {
          id: 'AUD-1001',
          timestamp: nowIso,
          actorId: 'system',
          actorName: 'System Config',
          actorRole: 'admin',
          action: 'SETTINGS_UPDATED',
          targetType: 'settings',
          targetId: 'DEPLOYMENT',
          summary: 'Initialized clean DEPLOYMENT environment with zero dummy data',
          details: 'Timezone: Asia/Kolkata · Default Hours: 09:00–18:00 · Interval: 30m',
        },
      ],
      bookingSequence: 2001,
      cancellationRequestSequence: 101,
      registrationSequence: 101,
      notificationSequence: 101,
      emailLogSequence: 101,
      overrideSequence: 101,
      auditSequence: 1002,
    };
  }

  // TESTING mode also starts clean with zero demo tenant credentials or mock bookings
  return {
    environment: 'TESTING',
    settings: baseSettings,
    facilities: createBaseFacilities(nowIso),
    tenants: [],
    admins,
    bookings: [],
    cancellationRequests: [],
    registrationRequests: [],
    tenantNotifications: [],
    emailLogs: [],
    overrides: [],
    auditLogs: [
      {
        id: 'AUD-1001',
        timestamp: nowIso,
        actorId: 'system',
        actorName: 'System Config',
        actorRole: 'admin',
        action: 'SETTINGS_UPDATED',
        targetType: 'settings',
        targetId: 'TESTING',
        summary: 'Initialized clean TESTING workspace without demo credentials',
        details: 'Timezone: Asia/Kolkata · Default Hours: 09:00–18:00 · Interval: 30m',
      },
    ],
    bookingSequence: 1001,
    cancellationRequestSequence: 101,
    registrationSequence: 101,
    notificationSequence: 101,
    emailLogSequence: 101,
    overrideSequence: 101,
    auditSequence: 1002,
  };
}

export function isDeploymentLockedOnClient(): boolean {
  return Boolean(import.meta.env?.PROD || import.meta.env?.VITE_APP_ENV === 'DEPLOYMENT');
}

export function getActiveEnvironment(): EnvironmentMode {
  if (isDeploymentLockedOnClient()) return 'DEPLOYMENT';
  const stored = localStorage.getItem(ENV_CONFIG_KEY);
  return stored === 'TESTING' ? 'TESTING' : 'DEPLOYMENT';
}

export function switchSimulationEnvironment(
  session: AuthSession,
  targetEnv: EnvironmentMode
): ServiceResult<EnvironmentMode> {
  if (isDeploymentLockedOnClient()) {
    return {
      ok: false,
      error: 'Environment switching is disabled in DEPLOYMENT mode.',
    };
  }
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can inspect or switch simulation environments.' };
  }
  localStorage.setItem(ENV_CONFIG_KEY, targetEnv);
  // Keep admin logged in under the new strictly isolated environment database
  const nextSession: AuthSession = {
    ...session,
    environment: targetEnv,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
  loadDb(targetEnv); // Ensure target DB exists cleanly
  return { ok: true, data: targetEnv };
}

function getDbStorageKey(env: EnvironmentMode): string {
  return `${DB_KEY_PREFIX}${env.toLowerCase()}_v1`;
}

function loadDb(forcedEnv?: EnvironmentMode): PlatformDatabase {
  const env = forcedEnv ?? getActiveEnvironment();
  const key = getDbStorageKey(env);
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as PlatformDatabase;
      if (parsed && parsed.environment === env && Array.isArray(parsed.facilities)) {
        const legacyImageMap: Record<string, string> = {
          'fac-conference-hall': '/assets/aistudio/Board-room-450.jpg_f7dd6044.jpeg',
          'fac-chill-out': '/assets/aistudio/Chillout-Space-1-scaled.jpg_2d7bfd45.jpeg',
          'fac-learning-loft': '/assets/aistudio/IMG_20240927_111202.jpg_9a149ce2.jpeg',
        };
        let migrated = false;
        for (const fac of parsed.facilities) {
          const updatedUrl = legacyImageMap[fac.id];
          if (updatedUrl && (!fac.imageUrl || fac.imageUrl.startsWith('/src/assets/images/'))) {
            fac.imageUrl = updatedUrl;
            migrated = true;
          }
        }
        for (const t of parsed.tenants) {
          const legacyT = t as StoredTenant & { password?: string };
          if (typeof legacyT.password === 'string') {
            delete legacyT.password;
            migrated = true;
          }
          if (!legacyT.passwordHash) {
            legacyT.passwordHash = '__SERVER_MANAGED__';
            migrated = true;
          }
          if (typeof legacyT.emailVerified !== 'boolean') {
            legacyT.emailVerified = true;
            migrated = true;
          }
        }
        for (const a of parsed.admins) {
          const legacyA = a as StoredAdmin & { password?: string };
          if (typeof legacyA.password === 'string') {
            delete legacyA.password;
            migrated = true;
          }
          if (legacyA.email === 'admin@aicraise.org' || legacyA.username === 'aic.admin') {
            legacyA.name = 'AIC RAISE Super Admin';
            legacyA.email = 'raiseaic@gmail.com';
            legacyA.username = 'raiseaic';
            legacyA.title = 'Super Administrator';
            legacyA.isSuperAdmin = true;
            migrated = true;
          }
          if (legacyA.passwordHash !== '__SERVER_MANAGED__') {
            legacyA.passwordHash = '__SERVER_MANAGED__';
            migrated = true;
          }
        }
        for (const b of parsed.bookings) {
          const matchTenant = parsed.tenants.find((t) => t.id === b.tenantId);
          if (matchTenant) {
            if (!b.tenantPhone) {
              b.tenantPhone = matchTenant.phoneNumber;
              migrated = true;
            }
            if (!b.tenantEmail) {
              b.tenantEmail = matchTenant.email;
              migrated = true;
            }
          }
        }
        if (!Array.isArray(parsed.cancellationRequests)) {
          parsed.cancellationRequests = [];
          migrated = true;
        }
        if (!Array.isArray(parsed.registrationRequests)) {
          parsed.registrationRequests = [];
          migrated = true;
        }
        if (!Array.isArray(parsed.tenantNotifications)) {
          parsed.tenantNotifications = [];
          migrated = true;
        }
        if (!Array.isArray(parsed.emailLogs)) {
          parsed.emailLogs = [];
          migrated = true;
        }
        if (typeof parsed.cancellationRequestSequence !== 'number') {
          parsed.cancellationRequestSequence = 101 + parsed.cancellationRequests.length;
          migrated = true;
        }
        if (typeof parsed.registrationSequence !== 'number') {
          parsed.registrationSequence = 101 + parsed.registrationRequests.length;
          migrated = true;
        }
        if (typeof parsed.notificationSequence !== 'number') {
          parsed.notificationSequence = 101 + parsed.tenantNotifications.length;
          migrated = true;
        }
        if (typeof parsed.emailLogSequence !== 'number') {
          parsed.emailLogSequence = 101 + parsed.emailLogs.length;
          migrated = true;
        }
        if (migrated) {
          saveDb(parsed);
        }
        return parsed;
      }
    }
  } catch {
    // Re-seed if corrupted
  }
  const initial = createInitialDatabase(env);
  saveDb(initial);
  return initial;
}

function saveDb(db: PlatformDatabase): void {
  localStorage.setItem(getDbStorageKey(db.environment), JSON.stringify(db));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('aic-raise-db-updated'));
  }
}

function appendAudit(
  db: PlatformDatabase,
  session: AuthSession,
  action: AuditAction,
  targetType: AuditLogEntry['targetType'],
  targetId: string,
  summary: string,
  opts?: { beforeValue?: string; afterValue?: string; details?: string }
): void {
  const entry: AuditLogEntry = {
    id: `AUD-${db.auditSequence++}`,
    timestamp: new Date().toISOString(),
    actorId: session.userId,
    actorName: session.displayName,
    actorRole: session.role,
    action,
    targetType,
    targetId,
    summary,
    beforeValue: opts?.beforeValue,
    afterValue: opts?.afterValue,
    details: opts?.details,
  };
  db.auditLogs.unshift(entry);
}

function stripTenantSecret(tenant: StoredTenant): TenantAccount {
  const { passwordHash: _passwordHash, ...safe } = tenant;
  delete (safe as TenantAccount & { password?: string }).password;
  return safe;
}

export function getActiveSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed.environment !== getActiveEnvironment()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isAuthorizedActiveSession(session: AuthSession | null): boolean {
  if (!session) return false;
  if (session.environment !== getActiveEnvironment()) return false;
  const db = loadDb(session.environment);
  if (session.role === 'admin') {
    return db.admins.some((a) => a.id === session.userId);
  }
  const tenant = db.tenants.find((t) => t.id === session.userId);
  return Boolean(
    tenant &&
      tenant.status === 'active' &&
      tenant.adminApprovalStatus !== 'pending' &&
      tenant.adminApprovalStatus !== 'rejected' &&
      tenant.bookingAccessEnabled !== false
  );
}

export function signOut(): void {
  localStorage.removeItem(SESSION_KEY);
}

export interface AuthCandidateAccount {
  userId: string;
  role: UserRole;
  displayName: string;
  organization: string;
  email: string;
  passwordHash: string;
  status: TenantStatus | 'active';
  emailVerified: boolean;
  environment: EnvironmentMode;
}

export function lookupAccountForAuth(
  role: UserRole,
  identifier: string
): ServiceResult<AuthCandidateAccount> {
  const env = getActiveEnvironment();
  const db = loadDb(env);
  const normalized = identifier.trim().toLowerCase();

  if (!normalized) {
    return { ok: false, error: 'Enter your company email (or username) and password.' };
  }

  if (role === 'tenant') {
    const tenant = db.tenants.find(
      (t) => t.email.toLowerCase() === normalized || t.username.toLowerCase() === normalized
    );
    if (!tenant) {
      return {
        ok: false,
        error: 'Invalid tenant credentials. Check your email or register a new tenant account.',
      };
    }
    return {
      ok: true,
      data: {
        userId: tenant.id,
        role: 'tenant',
        displayName: tenant.contactName,
        organization: tenant.companyName,
        email: tenant.email,
        passwordHash: tenant.passwordHash,
        status: tenant.status,
        emailVerified: tenant.emailVerified !== false,
        environment: env,
      },
    };
  }

  return {
    ok: false,
    error: 'Administrator authentication is handled exclusively on the server.',
  };
}

export function validatePostPasswordAccess(
  account: AuthCandidateAccount
): ServiceResult<{ needsEmailVerification?: boolean; email?: string }> {
  if (account.role === 'admin') {
    return { ok: true };
  }
  if (!account.emailVerified) {
    return {
      ok: false,
      error: 'Please verify your official company email address before signing in.',
      data: { needsEmailVerification: true, email: account.email },
    };
  }
  if (account.status === 'pending_approval') {
    return {
      ok: false,
      error:
        'Your registration request is currently Pending Approval. Please wait for an administrator to approve your account.',
    };
  }
  if (account.status === 'rejected') {
    return {
      ok: false,
      error:
        'Your registration request was not approved by AIC RAISE administration. Contact support for details.',
    };
  }
  if (account.status !== 'active') {
    return {
      ok: false,
      error: 'This tenant account has been deactivated. Contact AIC RAISE administration to reactivate access.',
    };
  }
  return { ok: true };
}

export function finalizeSignInSession(
  role: UserRole,
  userId: string,
  upgradedScryptHash?: string
): ServiceResult<AuthSession> {
  const env = getActiveEnvironment();
  const db = loadDb(env);

  if (role === 'tenant') {
    const tenant = db.tenants.find((t) => t.id === userId);
    if (!tenant || tenant.status !== 'active' || tenant.emailVerified === false) {
      return { ok: false, error: 'Account is not active for sign-in.' };
    }
    if (upgradedScryptHash && upgradedScryptHash.startsWith('scrypt$')) {
      tenant.passwordHash = upgradedScryptHash;
    }
    const session: AuthSession = {
      token: `sess_ten_${tenant.id}_${Date.now()}`,
      role: 'tenant',
      userId: tenant.id,
      displayName: tenant.contactName,
      organization: tenant.companyName,
      email: tenant.email,
      environment: env,
      issuedAt: new Date().toISOString(),
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    appendAudit(db, session, 'AUTH_SIGN_IN', 'session', tenant.id, `Tenant signed in: ${tenant.companyName}`);
    saveDb(db);
    return { ok: true, data: session };
  }

  const admin = db.admins.find((a) => a.id === userId);
  if (!admin) {
    return { ok: false, error: 'Administrator account not found.' };
  }
  if (upgradedScryptHash && upgradedScryptHash.startsWith('scrypt$')) {
    admin.passwordHash = upgradedScryptHash;
  }
  const session: AuthSession = {
    token: `sess_adm_${admin.id}_${Date.now()}`,
    role: 'admin',
    userId: admin.id,
    displayName: admin.name,
    organization: 'AIC RAISE Administration',
    email: admin.email,
    environment: env,
    issuedAt: new Date().toISOString(),
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  appendAudit(db, session, 'AUTH_SIGN_IN', 'session', admin.id, `Administrator signed in: ${admin.name}`);
  saveDb(db);
  return { ok: true, data: session };
}

export function syncAuthenticatedSupabaseTenantProfile(
  tenantProfile: TenantAccount,
  session: AuthSession
): ServiceResult<AuthSession> {
  if (
    !tenantProfile ||
    tenantProfile.status !== 'active' ||
    tenantProfile.adminApprovalStatus === 'pending' ||
    tenantProfile.adminApprovalStatus === 'rejected' ||
    tenantProfile.bookingAccessEnabled === false
  ) {
    return { ok: false, error: 'Account is not active and approved for sign-in.' };
  }
  const db = loadDb(session.environment);
  const existingIdx = db.tenants.findIndex((t) => t.id === tenantProfile.id);
  const runtimeTenant: StoredTenant = {
    ...tenantProfile,
    passwordHash: '__SUPABASE_MANAGED__',
  };
  if (existingIdx >= 0) {
    db.tenants[existingIdx] = runtimeTenant;
  } else {
    db.tenants.unshift(runtimeTenant);
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  saveDb(db);
  return { ok: true, data: session };
}

export interface WorkspaceServerSnapshot {
  environment: EnvironmentMode;
  settings?: SystemSettings;
  facilities?: Facility[];
  bookings?: BookingRecord[];
  cancellationRequests?: CancellationRequestRecord[];
  notifications?: TenantNotificationRecord[];
  overrides?: OverrideRecord[];
  tenants?: TenantAccount[];
  auditLogs?: AuditLogEntry[];
  registrationRequests?: TenantRegistrationRequestRecord[];
  emailLogs?: EmailDispatchLogEntry[];
}

export function syncWorkspaceFromServerSnapshot(snapshot: WorkspaceServerSnapshot): void {
  const env = snapshot.environment ?? getActiveEnvironment();
  const db = loadDb(env);
  const activeSession = getActiveSession();

  if (snapshot.settings) {
    db.settings = { ...snapshot.settings };
  }
  if (Array.isArray(snapshot.facilities) && snapshot.facilities.length > 0) {
    db.facilities = snapshot.facilities.map((f) => ({ ...f, amenities: [...f.amenities] }));
  }
  if (Array.isArray(snapshot.bookings)) {
    db.bookings = snapshot.bookings.map((b) => ({ ...b }));
  }
  if (Array.isArray(snapshot.cancellationRequests)) {
    db.cancellationRequests = snapshot.cancellationRequests.map((r) => ({ ...r }));
  }
  if (Array.isArray(snapshot.notifications)) {
    db.tenantNotifications = snapshot.notifications.map((n) => ({ ...n }));
  }
  if (
    Array.isArray(snapshot.overrides) &&
    (activeSession?.role === 'admin' || snapshot.overrides.length > 0)
  ) {
    db.overrides = snapshot.overrides.map((o) => ({ ...o }));
  }
  if (
    Array.isArray(snapshot.tenants) &&
    (activeSession?.role === 'admin' || snapshot.tenants.length > 0)
  ) {
    db.tenants = snapshot.tenants.map((t) => ({
      ...t,
      passwordHash: '__SUPABASE_MANAGED__',
    }));
  }
  if (
    Array.isArray(snapshot.auditLogs) &&
    (activeSession?.role === 'admin' || snapshot.auditLogs.length > 0)
  ) {
    db.auditLogs = snapshot.auditLogs.map((a) => ({ ...a }));
  }
  if (Array.isArray(snapshot.registrationRequests)) {
    db.registrationRequests = snapshot.registrationRequests.map((r) => ({ ...r }));
  }
  if (Array.isArray(snapshot.emailLogs)) {
    db.emailLogs = snapshot.emailLogs.map((l) => ({ ...l }));
  }

  saveDb(db);
}

export function syncAuthenticatedAdminSession(
  adminProfile: AdminAccount,
  session: AuthSession,
  auditAction?: 'AUTH_SIGN_IN' | 'ADMIN_PASSWORD_CHANGED'
): ServiceResult<AuthSession> {
  if (!adminProfile || session.role !== 'admin') {
    return { ok: false, error: 'Invalid administrator session.' };
  }
  const db = loadDb(session.environment);
  const safeAdmin: StoredAdmin = {
    ...adminProfile,
    passwordHash: '__SERVER_MANAGED__',
  };
  const existingIdx = db.admins.findIndex(
    (a) => a.id === adminProfile.id || a.email.toLowerCase() === adminProfile.email.toLowerCase()
  );
  if (existingIdx >= 0) {
    db.admins[existingIdx] = safeAdmin;
  } else {
    db.admins.unshift(safeAdmin);
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  if (auditAction === 'ADMIN_PASSWORD_CHANGED') {
    appendAudit(
      db,
      session,
      'ADMIN_PASSWORD_CHANGED',
      'session',
      adminProfile.id,
      `Super Admin updated password: ${adminProfile.email}`
    );
  } else if (auditAction === 'AUTH_SIGN_IN') {
    appendAudit(
      db,
      session,
      'AUTH_SIGN_IN',
      'session',
      adminProfile.id,
      `Super Admin signed in: ${adminProfile.email}`
    );
  }
  saveDb(db);
  return { ok: true, data: session };
}

export function signIn(_role: UserRole, _identifier: string, _password: string): ServiceResult<AuthSession> {
  return {
    ok: false,
    error: 'Direct local sign-in is disabled. Authenticate via server API.',
  };
}

function slugifyCompanyUsername(companyName: string, db: PlatformDatabase): string {
  const base =
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 18) || 'startup.team';

  let candidate = base;
  let counter = 2;
  while (db.tenants.some((t) => t.username.toLowerCase() === candidate)) {
    candidate = `${base}.${counter++}`;
  }
  return candidate;
}

export interface SubmitTenantRegistrationInput {
  companyName: string;
  officialEmail: string;
  contactPersonName: string;
  passwordHash: string;
  companyType: string;
  acceptTerms: boolean;
}

export function submitTenantRegistration(
  input: SubmitTenantRegistrationInput
): ServiceResult<TenantRegistrationRequestRecord> {
  const db = loadDb();
  const companyName = input.companyName.trim();
  const normalizedCompany = companyName.toLowerCase();
  const officialEmail = input.officialEmail.trim().toLowerCase();
  const contactPersonName = input.contactPersonName.trim();
  const companyType = input.companyType.trim();

  if (companyName.length < 2) {
    return { ok: false, error: 'Enter a valid Company / Startup Name.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(officialEmail)) {
    return { ok: false, error: 'Enter a valid Official Company Email address.' };
  }
  if (contactPersonName.length < 2) {
    return { ok: false, error: 'Enter the Contact Person Name.' };
  }
  if (!companyType) {
    return { ok: false, error: 'Select a Company Type.' };
  }
  if (!input.acceptTerms) {
    return { ok: false, error: 'You must accept the Terms and Conditions to register.' };
  }
  if (
    !input.passwordHash ||
    (!input.passwordHash.startsWith('scrypt$') && !input.passwordHash.startsWith('pbkdf2_sha256$'))
  ) {
    return { ok: false, error: 'Secure password hashing is required before saving registration.' };
  }

  // Prevent duplicate registrations by email or company name (unless a prior request was rejected)
  const duplicateEmail =
    db.tenants.some((t) => t.status !== 'rejected' && t.email.toLowerCase() === officialEmail) ||
    db.registrationRequests.some(
      (r) => r.status !== 'rejected' && r.officialEmail.toLowerCase() === officialEmail
    );
  if (duplicateEmail) {
    return {
      ok: false,
      error: 'An account or pending registration request with this official email already exists.',
    };
  }

  const duplicateCompany =
    db.tenants.some(
      (t) => t.status !== 'rejected' && t.companyName.trim().toLowerCase() === normalizedCompany
    ) ||
    db.registrationRequests.some(
      (r) => r.status !== 'rejected' && r.companyName.trim().toLowerCase() === normalizedCompany
    );
  if (duplicateCompany) {
    return {
      ok: false,
      error: 'A registration for this Company / Startup Name already exists or is pending approval.',
    };
  }

  const nowIso = new Date().toISOString();
  const nextNum = 101 + db.tenants.length;
  const tenantId = `ten-${nextNum}`;
  const reqId = `REG-${db.registrationSequence++}`;
  const username = slugifyCompanyUsername(companyName, db);

  const newTenant: StoredTenant = {
    id: tenantId,
    companyName,
    contactName: contactPersonName,
    phoneNumber: 'Pending Verification',
    email: officialEmail,
    username,
    passwordHash: input.passwordHash,
    cabinNumber: 'Assigned upon onboarding',
    cohort: companyType,
    companyType,
    emailVerified: false,
    registrationRequestId: reqId,
    status: 'pending_approval',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const regRequest: TenantRegistrationRequestRecord = {
    id: reqId,
    tenantId,
    companyName,
    startupName: companyName,
    officialEmail,
    contactPersonName,
    companyType,
    emailVerified: false,
    termsAccepted: true,
    termsAcceptedAt: nowIso,
    status: 'pending',
    submittedAt: nowIso,
  };

  db.tenants.unshift(newTenant);
  db.registrationRequests.unshift(regRequest);

  db.auditLogs.unshift({
    id: `AUD-${db.auditSequence++}`,
    timestamp: nowIso,
    actorId: tenantId,
    actorName: contactPersonName,
    actorRole: 'tenant',
    action: 'TENANT_REGISTRATION_SUBMITTED',
    targetType: 'registration_request',
    targetId: reqId,
    summary: `Submitted tenant registration request for ${companyName}`,
    afterValue: 'Account Status: PENDING APPROVAL · Approval Status: PENDING',
    details: `Official Email: ${officialEmail} · Company Type: ${companyType} · Terms accepted`,
  });

  saveDb(db);
  return { ok: true, data: regRequest };
}

export function markRegistrationEmailVerified(email: string): ServiceResult<{
  companyName: string;
  contactPersonName: string;
  officialEmail: string;
  requestId?: string;
}> {
  const db = loadDb();
  const normalized = email.trim().toLowerCase();
  const tenant = db.tenants.find((t) => t.status !== 'rejected' && t.email.toLowerCase() === normalized);
  if (!tenant) {
    return { ok: false, error: 'Matching tenant account not found for verification.' };
  }

  const nowIso = new Date().toISOString();
  tenant.emailVerified = true;
  tenant.updatedAt = nowIso;

  const req = db.registrationRequests.find(
    (r) => r.tenantId === tenant.id && r.status !== 'rejected'
  );
  if (req) {
    req.emailVerified = true;
  }

  db.auditLogs.unshift({
    id: `AUD-${db.auditSequence++}`,
    timestamp: nowIso,
    actorId: tenant.id,
    actorName: tenant.contactName,
    actorRole: 'tenant',
    action: 'TENANT_EMAIL_VERIFIED',
    targetType: 'registration_request',
    targetId: req?.id ?? tenant.id,
    summary: `Verified official company email for ${tenant.companyName}`,
    afterValue: `Email verified: ${tenant.email}`,
  });

  saveDb(db);
  return {
    ok: true,
    data: {
      companyName: tenant.companyName,
      contactPersonName: tenant.contactName,
      officialEmail: tenant.email,
      requestId: req?.id,
    },
  };
}

export function getTenantRegistrationRequestsForAdmin(
  session: AuthSession
): ServiceResult<TenantRegistrationRequestRecord[]> {
  if (!session || session.role !== 'admin') {
    return { ok: false, error: 'Administrator access required.' };
  }
  const db = loadDb();
  const sorted = [...db.registrationRequests].sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );
  return { ok: true, data: sorted };
}

export function reviewTenantRegistration(
  session: AuthSession,
  requestId: string,
  decision: 'approve' | 'reject',
  decisionNote?: string
): ServiceResult<{ request: TenantRegistrationRequestRecord; tenant: TenantAccount }> {
  if (!session || session.role !== 'admin') {
    return {
      ok: false,
      error: 'Access denied. Only administrators may approve or reject tenant registrations.',
    };
  }

  const db = loadDb();
  const request = db.registrationRequests.find((r) => r.id === requestId);
  if (!request) {
    return { ok: false, error: 'Tenant registration request not found.' };
  }
  if (request.status !== 'pending') {
    return { ok: false, error: `This registration request is already ${request.status}.` };
  }

  const tenant = db.tenants.find((t) => t.id === request.tenantId);
  if (!tenant) {
    return { ok: false, error: 'Linked tenant account record was not found.' };
  }

  const nowIso = new Date().toISOString();
  const cleanNote = decisionNote?.trim() || undefined;

  if (decision === 'approve') {
    tenant.status = 'active';
    tenant.updatedAt = nowIso;
    request.status = 'approved';
    request.reviewedAt = nowIso;
    request.reviewedById = session.userId;
    request.reviewedByName = session.displayName;
    request.decisionNote = cleanNote;

    appendAudit(
      db,
      session,
      'TENANT_REGISTRATION_APPROVED',
      'registration_request',
      request.id,
      `Approved tenant registration for ${request.companyName}`,
      {
        beforeValue: 'Status: PENDING APPROVAL',
        afterValue: 'Account Status: ACTIVE · Approval Status: APPROVED',
        details: `Official Email: ${request.officialEmail} · Approved by: ${session.displayName}${cleanNote ? ` · Note: ${cleanNote}` : ''}`,
      }
    );

    saveDb(db);
    return { ok: true, data: { request, tenant: stripTenantSecret(tenant) } };
  }

  tenant.status = 'rejected';
  tenant.updatedAt = nowIso;
  request.status = 'rejected';
  request.reviewedAt = nowIso;
  request.reviewedById = session.userId;
  request.reviewedByName = session.displayName;
  request.decisionNote = cleanNote;

  appendAudit(
    db,
    session,
    'TENANT_REGISTRATION_REJECTED',
    'registration_request',
    request.id,
    `Rejected tenant registration for ${request.companyName}`,
    {
      beforeValue: 'Status: PENDING APPROVAL',
      afterValue: 'Account Status: REJECTED · Approval Status: REJECTED',
      details: `Official Email: ${request.officialEmail} · Rejected by: ${session.displayName}${cleanNote ? ` · Reason: ${cleanNote}` : ''}`,
    }
  );

  saveDb(db);
  return { ok: true, data: { request, tenant: stripTenantSecret(tenant) } };
}

export function findTenantByEmailForPasswordReset(email: string): ServiceResult<{
  id: string;
  contactName: string;
  companyName: string;
  email: string;
  status: TenantStatus;
}> {
  const db = loadDb();
  const normalized = email.trim().toLowerCase();
  const tenant = db.tenants.find((t) => t.status !== 'rejected' && t.email.toLowerCase() === normalized);
  if (!tenant) {
    return { ok: false, error: 'No tenant account matched that company email address.' };
  }
  return {
    ok: true,
    data: {
      id: tenant.id,
      contactName: tenant.contactName,
      companyName: tenant.companyName,
      email: tenant.email,
      status: tenant.status,
    },
  };
}

export function updateTenantPasswordByEmail(email: string, newPasswordOrHash: string): ServiceResult<boolean> {
  const db = loadDb();
  const normalized = email.trim().toLowerCase();
  const tenant = db.tenants.find((t) => t.status !== 'rejected' && t.email.toLowerCase() === normalized);
  if (!tenant) {
    return { ok: false, error: 'No tenant account matched that email address.' };
  }
  const hashed =
    newPasswordOrHash.startsWith('scrypt$') || newPasswordOrHash.startsWith('pbkdf2_sha256$')
      ? newPasswordOrHash
      : hashPasswordSync(newPasswordOrHash);

  const nowIso = new Date().toISOString();
  tenant.passwordHash = hashed;
  tenant.updatedAt = nowIso;

  db.auditLogs.unshift({
    id: `AUD-${db.auditSequence++}`,
    timestamp: nowIso,
    actorId: tenant.id,
    actorName: tenant.contactName,
    actorRole: 'tenant',
    action: 'PASSWORD_RESET_COMPLETED',
    targetType: 'tenant',
    targetId: tenant.id,
    summary: `Completed password reset for ${tenant.companyName}`,
    details: `Email: ${tenant.email}`,
  });

  saveDb(db);
  return { ok: true, data: true };
}

export function recordEmailDispatchLog(
  entry: Omit<EmailDispatchLogEntry, 'id' | 'timestamp'>
): void {
  const db = loadDb();
  db.emailLogs.unshift({
    id: `EML-${db.emailLogSequence++}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (db.emailLogs.length > 200) {
    db.emailLogs.length = 200;
  }
  saveDb(db);
}

export function getEmailDispatchLogsForAdmin(
  session: AuthSession
): ServiceResult<EmailDispatchLogEntry[]> {
  if (!session || session.role !== 'admin') {
    return { ok: false, error: 'Administrator access required.' };
  }
  const db = loadDb();
  return { ok: true, data: [...db.emailLogs] };
}

export function getSystemSettings(): SystemSettings {
  const db = loadDb();
  return { ...db.settings };
}

export function updateSystemSettings(
  session: AuthSession,
  input: {
    defaultOperatingStart: string;
    defaultOperatingEnd: string;
    bookingIntervalMinutes: 30 | 60;
    maxBookingHours: number;
    applyHoursToAllFacilities: boolean;
  }
): ServiceResult<SystemSettings> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can update system settings.' };
  }
  if (timeToMinutes(input.defaultOperatingEnd) <= timeToMinutes(input.defaultOperatingStart)) {
    return { ok: false, error: 'Closing time must be later than opening time.' };
  }
  if (input.maxBookingHours < 1 || input.maxBookingHours > 12) {
    return { ok: false, error: 'Max booking duration must be between 1 and 12 hours.' };
  }

  const db = loadDb();
  const prev = `${db.settings.defaultOperatingStart}–${db.settings.defaultOperatingEnd}, ${db.settings.bookingIntervalMinutes}m`;
  const nowIso = new Date().toISOString();

  db.settings = {
    timezone: 'Asia/Kolkata',
    defaultOperatingStart: input.defaultOperatingStart,
    defaultOperatingEnd: input.defaultOperatingEnd,
    bookingIntervalMinutes: input.bookingIntervalMinutes,
    maxBookingHours: input.maxBookingHours,
    updatedAt: nowIso,
    updatedBy: session.displayName,
  };

  if (input.applyHoursToAllFacilities) {
    for (const fac of db.facilities) {
      fac.operatingStart = input.defaultOperatingStart;
      fac.operatingEnd = input.defaultOperatingEnd;
      fac.updatedAt = nowIso;
    }
  }

  const next = `${db.settings.defaultOperatingStart}–${db.settings.defaultOperatingEnd}, ${db.settings.bookingIntervalMinutes}m`;
  appendAudit(db, session, 'SETTINGS_UPDATED', 'settings', db.environment, 'Updated scheduling configuration', {
    beforeValue: prev,
    afterValue: next,
    details: input.applyHoursToAllFacilities ? 'Applied new operating hours to all facilities' : 'Saved as default policy',
  });

  saveDb(db);
  return { ok: true, data: { ...db.settings } };
}

export function getFacilities(): Facility[] {
  const db = loadDb();
  return db.facilities.map((f) => ({ ...f, amenities: [...f.amenities] }));
}

export function getFacilityById(facilityId: string): Facility | undefined {
  return getFacilities().find((f) => f.id === facilityId);
}

/**
 * Role-scoped availability timeline.
 * - Available slots: state === 'available'
 * - Booked slots: state === 'booked' (anonymized for other tenants)
 * - Cancelled slots on that slot window are surfaced in cancelledCount / cancelledSlots without blocking new bookings
 */
export function getFacilityDayAvailability(
  facilityId: string,
  date: string,
  session: AuthSession | null,
  excludeBookingId?: string
): SlotAvailability[] {
  const db = loadDb();
  const facility = db.facilities.find((f) => f.id === facilityId);
  if (!facility) return [];

  const interval = db.settings.bookingIntervalMinutes;
  const starts = generateTimeOptions(facility.operatingStart, facility.operatingEnd, interval, false);

  const confirmedForDay = db.bookings.filter(
    (b) =>
      b.facilityId === facilityId &&
      b.date === date &&
      b.status === 'confirmed' &&
      b.id !== excludeBookingId
  );

  const cancelledForDay = db.bookings.filter(
    (b) => b.facilityId === facilityId && b.date === date && b.status === 'cancelled'
  );

  return starts.map((slotStart) => {
    const slotEnd = minutesToTime(timeToMinutes(slotStart) + interval);

    const overlappingCancelled = cancelledForDay
      .filter((c) => intervalsOverlap(slotStart, slotEnd, c.startTime, c.endTime))
      .filter((c) => session?.role === 'admin' || c.tenantId === session?.userId)
      .map((c) => ({
        bookingId: c.id,
        date: c.date,
        startTime: c.startTime,
        endTime: c.endTime,
        cancellationReason: c.cancellationReason,
        ...(session?.role === 'admin' ? { tenantName: c.tenantName } : {}),
      }));

    if (facility.status !== 'active') {
      return {
        startTime: slotStart,
        endTime: slotEnd,
        state: 'closed',
        isOwnBooking: false,
        cancelledCount: overlappingCancelled.length,
        cancelledSlots: overlappingCancelled,
      };
    }

    const match = confirmedForDay.find((b) => intervalsOverlap(slotStart, slotEnd, b.startTime, b.endTime));
    if (!match) {
      return {
        startTime: slotStart,
        endTime: slotEnd,
        state: 'available',
        isOwnBooking: false,
        cancelledCount: overlappingCancelled.length,
        cancelledSlots: overlappingCancelled,
      };
    }

    const isOwn = session?.role === 'tenant' && match.tenantId === session.userId;
    const isAdmin = session?.role === 'admin';

    return {
      startTime: slotStart,
      endTime: slotEnd,
      state: 'booked',
      isOwnBooking: isOwn,
      cancelledCount: overlappingCancelled.length,
      cancelledSlots: overlappingCancelled,
      ...(isAdmin
        ? {
            bookingId: match.id,
            tenantName: match.tenantName,
            purpose: match.purpose,
            overrideStatus: match.overrideStatus,
          }
        : isOwn
        ? {
            bookingId: match.id,
            purpose: match.purpose,
            overrideStatus: match.overrideStatus,
          }
        : {}),
    };
  });
}

export function getBookingsForSession(session: AuthSession): BookingRecord[] {
  const db = loadDb();
  const records =
    session.role === 'admin' ? db.bookings : db.bookings.filter((b) => b.tenantId === session.userId);

  return [...records].sort((a, b) => {
    const dateCompare = b.date.localeCompare(a.date);
    if (dateCompare !== 0) return dateCompare;
    return b.startTime.localeCompare(a.startTime);
  });
}

export function getBookingByIdForSession(
  bookingId: string,
  session: AuthSession
): ServiceResult<BookingRecord> {
  const db = loadDb();
  const booking = db.bookings.find((b) => b.id === bookingId);
  if (!booking) {
    return { ok: false, error: 'Booking record not found.' };
  }
  if (session.role === 'tenant' && booking.tenantId !== session.userId) {
    return { ok: false, error: 'Access denied. You may only view your own booking records.' };
  }
  return { ok: true, data: booking };
}

function validateBookingPayload(
  db: PlatformDatabase,
  session: AuthSession,
  input: CreateBookingInput,
  excludeBookingId?: string
): {
  error?: string;
  facility?: Facility;
  tenant?: StoredTenant;
  conflicts: BookingRecord[];
} {
  const facility = db.facilities.find((f) => f.id === input.facilityId);
  if (!facility) {
    return { error: 'Selected facility was not found.', conflicts: [] };
  }
  if (facility.status !== 'active') {
    return {
      error: `${facility.name} is currently deactivated for maintenance or scheduling hold.`,
      conflicts: [],
    };
  }

  const tenant = db.tenants.find((t) => t.id === input.tenantId);
  if (!tenant) {
    return { error: 'Selected tenant account was not found.', conflicts: [] };
  }
  if (tenant.status !== 'active') {
    return {
      error: `Tenant account (${tenant.companyName}) is inactive and cannot hold new bookings.`,
      conflicts: [],
    };
  }

  if (session.role === 'tenant' && tenant.id !== session.userId) {
    return { error: 'Tenants may only create bookings for their own organization.', conflicts: [] };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    return { error: 'Please select a valid booking date.', conflicts: [] };
  }

  const today = getTodayIST();
  if (input.date < today && session.role !== 'admin') {
    return { error: 'Bookings cannot be scheduled in the past.', conflicts: [] };
  }

  const startMins = timeToMinutes(input.startTime);
  const endMins = timeToMinutes(input.endTime);
  const opStart = timeToMinutes(facility.operatingStart);
  const opEnd = timeToMinutes(facility.operatingEnd);
  const step = db.settings.bookingIntervalMinutes;

  if (Number.isNaN(startMins) || Number.isNaN(endMins) || endMins <= startMins) {
    return { error: 'End time must be strictly after start time.', conflicts: [] };
  }

  if (startMins % step !== 0 || endMins % step !== 0) {
    return { error: `Booking times must align to ${step}-minute intervals.`, conflicts: [] };
  }

  if (startMins < opStart || endMins > opEnd) {
    return {
      error: `${facility.name} operates between ${facility.operatingStart} and ${facility.operatingEnd} (Asia/Kolkata).`,
      conflicts: [],
    };
  }

  if (endMins - startMins > db.settings.maxBookingHours * 60) {
    return {
      error: `Single bookings cannot exceed ${db.settings.maxBookingHours} hours.`,
      conflicts: [],
    };
  }

  if (!input.purpose.trim() || input.purpose.trim().length < 3) {
    return { error: 'Please provide a brief meeting or session purpose (at least 3 characters).', conflicts: [] };
  }

  const conflicts = db.bookings.filter(
    (b) =>
      b.id !== excludeBookingId &&
      b.facilityId === input.facilityId &&
      b.date === input.date &&
      b.status === 'confirmed' &&
      intervalsOverlap(input.startTime, input.endTime, b.startTime, b.endTime)
  );

  return { facility, tenant, conflicts };
}

function toConflictSummary(conflicts: BookingRecord[], role: UserRole): BookingConflictSummary[] {
  return conflicts.map((c) => ({
    bookingId: c.id,
    startTime: c.startTime,
    endTime: c.endTime,
    ...(role === 'admin' ? { tenantName: c.tenantName, purpose: c.purpose } : {}),
  }));
}

export function createBooking(
  session: AuthSession,
  input: CreateBookingInput
): ServiceResult<BookingRecord> {
  const db = loadDb();
  const { error, facility, tenant, conflicts } = validateBookingPayload(db, session, input);
  if (error || !facility || !tenant) {
    return { ok: false, error: error ?? 'Validation failed.' };
  }

  if (conflicts.length > 0) {
    if (session.role !== 'admin' || !input.allowOverride) {
      return {
        ok: false,
        error:
          session.role === 'admin'
            ? 'WARNING: This booking overlaps with an existing booking. Explicit override confirmation and reason are required.'
            : 'The selected time interval overlaps with an existing booked slot. Please choose an available window.',
        conflicts: toConflictSummary(conflicts, session.role),
      };
    }

    if (!input.overrideReason || input.overrideReason.trim().length < 5) {
      return {
        ok: false,
        error: 'An explicit override reason (minimum 5 characters) is mandatory.',
        conflicts: toConflictSummary(conflicts, session.role),
      };
    }
  }

  const nowIso = new Date().toISOString();
  const newBookingId = `BK-2026-${db.bookingSequence++}`;
  const isOverride = conflicts.length > 0 && session.role === 'admin' && Boolean(input.allowOverride);

  if (isOverride) {
    const cleanReason = input.overrideReason!.trim();
    for (const conflict of conflicts) {
      const beforeStr = `${conflict.id} · ${conflict.tenantName} · ${conflict.startTime}–${conflict.endTime} · CONFIRMED`;
      conflict.status = 'overridden';
      conflict.overrideStatus = 'overridden_by_admin';
      conflict.overrideReason = cleanReason;
      conflict.overriddenByBookingId = newBookingId;
      conflict.updatedAt = nowIso;

      const afterStr = `${conflict.id} marked OVERRIDDEN; ${newBookingId} confirmed for ${tenant.companyName} (${input.startTime}–${input.endTime})`;

      db.overrides.unshift({
        id: `OVR-${db.overrideSequence++}`,
        timestamp: nowIso,
        adminId: session.userId,
        adminName: session.displayName,
        affectedBookingId: conflict.id,
        newOrPriorityBookingId: newBookingId,
        facilityName: facility.name,
        date: input.date,
        reason: cleanReason,
        beforeSnapshot: beforeStr,
        afterSnapshot: afterStr,
      });

      appendAudit(db, session, 'SLOT_OVERRIDDEN', 'booking', conflict.id, `Overrode ${conflict.id} (${conflict.tenantName}) in ${facility.name}`, {
        beforeValue: beforeStr,
        afterValue: afterStr,
        details: `Reason: ${cleanReason}`,
      });

      for (const req of db.cancellationRequests) {
        if (req.bookingId === conflict.id && req.status === 'pending') {
          req.status = 'rejected';
          req.reviewedAt = nowIso;
          req.reviewedById = session.userId;
          req.reviewedByName = session.displayName;
          req.adminDecisionNote = `Superseded by administrator priority override (${newBookingId})`;
        }
      }
    }
  }

  const created: BookingRecord = {
    id: newBookingId,
    facilityId: facility.id,
    facilityName: facility.name,
    tenantId: tenant.id,
    tenantName: tenant.companyName,
    tenantPhone: tenant.phoneNumber,
    tenantEmail: tenant.email,
    createdBy: session.displayName,
    bookedByRole: session.role,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    purpose: input.purpose.trim(),
    status: 'confirmed',
    overrideStatus: isOverride ? 'priority_override' : 'none',
    ...(isOverride ? { overrideReason: input.overrideReason!.trim() } : {}),
    verificationRef: generateVerificationRef(newBookingId),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  db.bookings.unshift(created);
  appendAudit(db, session, 'BOOKING_CREATED', 'booking', created.id, `Booked ${facility.name} for ${tenant.companyName}`, {
    afterValue: `${created.date} · ${created.startTime}–${created.endTime} · CONFIRMED`,
    details: `${created.purpose}${isOverride ? ` (Admin Override: ${created.overrideReason})` : ''}`,
  });

  saveDb(db);
  return { ok: true, data: created };
}

export function updateBooking(
  session: AuthSession,
  input: UpdateBookingInput
): ServiceResult<BookingRecord> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only AIC RAISE administrators can edit existing bookings.' };
  }

  const db = loadDb();
  const target = db.bookings.find((b) => b.id === input.bookingId);
  if (!target) {
    return { ok: false, error: 'Booking record not found.' };
  }

  if (target.status === 'cancelled' || target.status === 'overridden') {
    return { ok: false, error: `Cannot edit a booking that is already marked as ${target.status}.` };
  }

  const beforeSnapshot = `${target.facilityName} · ${target.tenantName} · ${target.date} ${target.startTime}–${target.endTime}`;
  const { error, facility, tenant, conflicts } = validateBookingPayload(db, session, input, target.id);
  if (error || !facility || !tenant) {
    return { ok: false, error: error ?? 'Validation failed.' };
  }

  if (conflicts.length > 0) {
    if (!input.allowOverride) {
      return {
        ok: false,
        error: 'WARNING: Updated schedule overlaps with an existing booking. Confirm override with a written reason to continue.',
        conflicts: toConflictSummary(conflicts, session.role),
      };
    }
    if (!input.overrideReason || input.overrideReason.trim().length < 5) {
      return {
        ok: false,
        error: 'A written override reason (minimum 5 characters) is mandatory.',
        conflicts: toConflictSummary(conflicts, session.role),
      };
    }
  }

  const nowIso = new Date().toISOString();
  const isOverride = conflicts.length > 0 && Boolean(input.allowOverride);

  if (isOverride) {
    const cleanReason = input.overrideReason!.trim();
    for (const conflict of conflicts) {
      const beforeConflict = `${conflict.id} · ${conflict.tenantName} · ${conflict.startTime}–${conflict.endTime} · CONFIRMED`;
      conflict.status = 'overridden';
      conflict.overrideStatus = 'overridden_by_admin';
      conflict.overrideReason = cleanReason;
      conflict.overriddenByBookingId = target.id;
      conflict.updatedAt = nowIso;

      const afterConflict = `${conflict.id} marked OVERRIDDEN during edit of ${target.id}`;
      db.overrides.unshift({
        id: `OVR-${db.overrideSequence++}`,
        timestamp: nowIso,
        adminId: session.userId,
        adminName: session.displayName,
        affectedBookingId: conflict.id,
        newOrPriorityBookingId: target.id,
        facilityName: facility.name,
        date: input.date,
        reason: cleanReason,
        beforeSnapshot: beforeConflict,
        afterSnapshot: afterConflict,
      });

      appendAudit(db, session, 'SLOT_OVERRIDDEN', 'booking', conflict.id, `Overrode ${conflict.id} (${conflict.tenantName}) while editing ${target.id}`, {
        beforeValue: beforeConflict,
        afterValue: afterConflict,
        details: `Reason: ${cleanReason}`,
      });
    }
  }

  target.facilityId = facility.id;
  target.facilityName = facility.name;
  target.tenantId = tenant.id;
  target.tenantName = tenant.companyName;
  target.tenantPhone = tenant.phoneNumber;
  target.tenantEmail = tenant.email;
  target.date = input.date;
  target.startTime = input.startTime;
  target.endTime = input.endTime;
  target.purpose = input.purpose.trim();
  target.updatedAt = nowIso;
  if (isOverride) {
    target.overrideStatus = 'priority_override';
    target.overrideReason = input.overrideReason!.trim();
  }

  for (const req of db.cancellationRequests) {
    if (req.bookingId === target.id && req.status === 'pending') {
      req.facilityId = target.facilityId;
      req.facilityName = target.facilityName;
      req.bookingDate = target.date;
      req.bookingStartTime = target.startTime;
      req.bookingEndTime = target.endTime;
    }
  }

  const afterSnapshot = `${target.facilityName} · ${target.tenantName} · ${target.date} ${target.startTime}–${target.endTime}`;
  appendAudit(db, session, 'BOOKING_UPDATED', 'booking', target.id, `Updated booking ${target.id}`, {
    beforeValue: beforeSnapshot,
    afterValue: afterSnapshot,
    details: target.purpose,
  });

  saveDb(db);
  return { ok: true, data: target };
}

export function cancelBooking(
  session: AuthSession,
  bookingId: string,
  reason: string
): ServiceResult<BookingRecord> {
  if (session.role !== 'admin') {
    return {
      ok: false,
      error:
        'Tenants cannot directly cancel confirmed bookings. Submit a cancellation request for administrator approval.',
    };
  }

  const db = loadDb();
  const target = db.bookings.find((b) => b.id === bookingId);
  if (!target) {
    return { ok: false, error: 'Booking record not found.' };
  }

  if (target.status !== 'confirmed') {
    return { ok: false, error: `Booking is already ${target.status}.` };
  }

  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    return { ok: false, error: 'Please enter a cancellation reason (at least 3 characters).' };
  }

  const nowIso = new Date().toISOString();
  target.status = 'cancelled';
  target.cancellationReason = cleanReason;
  target.updatedAt = nowIso;

  for (const req of db.cancellationRequests) {
    if (req.bookingId === target.id && req.status === 'pending') {
      req.status = 'approved';
      req.reviewedAt = nowIso;
      req.reviewedById = session.userId;
      req.reviewedByName = session.displayName;
      req.adminDecisionNote = `Approved via direct administrator cancellation: ${cleanReason}`;
      db.tenantNotifications.unshift({
        id: `NTF-${db.notificationSequence++}`,
        tenantId: target.tenantId,
        bookingId: target.id,
        requestId: req.id,
        type: 'cancellation_approved',
        title: 'Cancellation Request Approved',
        message: `Your cancellation request for ${target.facilityName} (${target.id}) has been approved by ${session.displayName}. Your booking is now cancelled.`,
        createdAt: nowIso,
        read: false,
      });
    }
  }

  appendAudit(db, session, 'BOOKING_CANCELLED', 'booking', target.id, `Cancelled booking ${target.id} (${target.facilityName})`, {
    beforeValue: 'Status: CONFIRMED',
    afterValue: 'Status: CANCELLED',
    details: `Reason: ${cleanReason}`,
  });

  saveDb(db);
  return { ok: true, data: target };
}

export function requestBookingCancellation(
  session: AuthSession,
  bookingId: string,
  reason: string
): ServiceResult<CancellationRequestRecord> {
  if (!session || session.role !== 'tenant') {
    return {
      ok: false,
      error: 'Only tenant accounts can submit tenant cancellation requests.',
    };
  }

  const db = loadDb();
  const booking = db.bookings.find((b) => b.id === bookingId);
  if (!booking) {
    return { ok: false, error: 'Booking record not found.' };
  }

  if (booking.tenantId !== session.userId) {
    return {
      ok: false,
      error: 'Access denied. You may only request cancellation for your own bookings.',
    };
  }

  if (booking.status !== 'confirmed') {
    return {
      ok: false,
      error: `Only confirmed bookings can be requested for cancellation (current status: ${booking.status}).`,
    };
  }

  const existingPending = db.cancellationRequests.find(
    (r) => r.bookingId === booking.id && r.status === 'pending'
  );
  if (existingPending) {
    return {
      ok: false,
      error: `A cancellation request (${existingPending.id}) for this booking is already Pending Approval.`,
    };
  }

  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Please enter a reason for cancellation (at least 3 characters).',
    };
  }

  const tenant = db.tenants.find((t) => t.id === booking.tenantId);
  const nowIso = new Date().toISOString();
  const request: CancellationRequestRecord = {
    id: `CR-${db.cancellationRequestSequence++}`,
    bookingId: booking.id,
    facilityId: booking.facilityId,
    facilityName: booking.facilityName,
    tenantId: booking.tenantId,
    companyName: tenant?.companyName ?? booking.tenantName,
    tenantName: session.displayName,
    tenantEmail: booking.tenantEmail ?? tenant?.email,
    bookingDate: booking.date,
    bookingStartTime: booking.startTime,
    bookingEndTime: booking.endTime,
    reason: cleanReason,
    status: 'pending',
    submittedAt: nowIso,
    submittedById: session.userId,
    submittedByName: session.displayName,
  };

  db.cancellationRequests.unshift(request);
  appendAudit(
    db,
    session,
    'CANCELLATION_REQUESTED',
    'cancellation_request',
    request.id,
    `Cancellation requested for ${booking.id} (${booking.facilityName}) by ${request.companyName}`,
    {
      beforeValue: `Booking ${booking.id}: CONFIRMED`,
      afterValue: `Request ${request.id}: PENDING APPROVAL (booking remains CONFIRMED)`,
      details: `Submitted by: ${session.displayName} | Date/Time: ${booking.date} ${booking.startTime}–${booking.endTime} | Reason: ${cleanReason}`,
    }
  );

  saveDb(db);
  return { ok: true, data: request };
}

export function getCancellationRequestsForSession(session: AuthSession): CancellationRequestRecord[] {
  const db = loadDb();
  const scoped =
    session.role === 'admin'
      ? db.cancellationRequests
      : db.cancellationRequests.filter((r) => r.tenantId === session.userId);
  return [...scoped].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
}

export function reviewCancellationRequest(
  session: AuthSession,
  requestId: string,
  decision: 'approve' | 'reject',
  adminNote?: string
): ServiceResult<{ request: CancellationRequestRecord; booking: BookingRecord }> {
  if (!session || session.role !== 'admin') {
    return {
      ok: false,
      error: 'Access denied. Only administrators may approve or reject cancellation requests.',
    };
  }

  const db = loadDb();
  const request = db.cancellationRequests.find((r) => r.id === requestId);
  if (!request) {
    return { ok: false, error: 'Cancellation request not found.' };
  }

  if (request.status !== 'pending') {
    return {
      ok: false,
      error: `This cancellation request has already been marked as ${request.status}.`,
    };
  }

  const booking = db.bookings.find((b) => b.id === request.bookingId);
  if (!booking) {
    return { ok: false, error: 'Associated booking record was not found.' };
  }

  const nowIso = new Date().toISOString();
  const cleanNote = adminNote?.trim() || undefined;

  if (decision === 'approve') {
    if (booking.status !== 'confirmed') {
      return {
        ok: false,
        error: `Cannot approve cancellation because booking ${booking.id} is currently ${booking.status}, not confirmed.`,
      };
    }

    booking.status = 'cancelled';
    booking.cancellationReason = request.reason;
    booking.updatedAt = nowIso;

    request.status = 'approved';
    request.reviewedAt = nowIso;
    request.reviewedById = session.userId;
    request.reviewedByName = session.displayName;
    request.adminDecisionNote = cleanNote;

    db.tenantNotifications.unshift({
      id: `NTF-${db.notificationSequence++}`,
      tenantId: booking.tenantId,
      bookingId: booking.id,
      requestId: request.id,
      type: 'cancellation_approved',
      title: 'Cancellation Request Approved',
      message: `Your cancellation request (${request.id}) for ${booking.facilityName} on ${booking.date} (${booking.startTime}–${booking.endTime}) has been approved. Booking ${booking.id} is now cancelled and the time slot has been released.`,
      createdAt: nowIso,
      read: false,
    });

    appendAudit(
      db,
      session,
      'CANCELLATION_APPROVED',
      'cancellation_request',
      request.id,
      `Approved cancellation for ${booking.id} (${booking.facilityName} · ${request.companyName})`,
      {
        beforeValue: `Booking ${booking.id}: CONFIRMED · Request ${request.id}: PENDING APPROVAL`,
        afterValue: `Booking ${booking.id}: CANCELLED · Request ${request.id}: APPROVED (slot released)`,
        details: `Submitted by: ${request.tenantName} | Approved by: ${session.displayName} | Reason: ${request.reason}${cleanNote ? ` | Admin note: ${cleanNote}` : ''}`,
      }
    );

    saveDb(db);
    return { ok: true, data: { request, booking } };
  }

  // Reject request: original booking strictly remains confirmed
  request.status = 'rejected';
  request.reviewedAt = nowIso;
  request.reviewedById = session.userId;
  request.reviewedByName = session.displayName;
  request.adminDecisionNote = cleanNote;

  db.tenantNotifications.unshift({
    id: `NTF-${db.notificationSequence++}`,
    tenantId: booking.tenantId,
    bookingId: booking.id,
    requestId: request.id,
    type: 'cancellation_rejected',
    title: 'Cancellation Request Rejected',
    message: `Your cancellation request (${request.id}) for ${booking.facilityName} on ${booking.date} (${booking.startTime}–${booking.endTime}) was rejected.${cleanNote ? ` Note: ${cleanNote}` : ''} Booking ${booking.id} remains confirmed.`,
    createdAt: nowIso,
    read: false,
  });

  appendAudit(
    db,
    session,
    'CANCELLATION_REJECTED',
    'cancellation_request',
    request.id,
    `Rejected cancellation request for ${booking.id} (${booking.facilityName} · ${request.companyName})`,
    {
      beforeValue: `Booking ${booking.id}: CONFIRMED · Request ${request.id}: PENDING APPROVAL`,
      afterValue: `Booking ${booking.id}: CONFIRMED · Request ${request.id}: REJECTED`,
      details: `Submitted by: ${request.tenantName} | Rejected by: ${session.displayName} | Reason: ${request.reason}${cleanNote ? ` | Admin note: ${cleanNote}` : ''}`,
    }
  );

  saveDb(db);
  return { ok: true, data: { request, booking } };
}

export function getTenantNotifications(session: AuthSession): TenantNotificationRecord[] {
  if (!session || session.role !== 'tenant') return [];
  const db = loadDb();
  return db.tenantNotifications
    .filter((n) => n.tenantId === session.userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function markTenantNotificationRead(session: AuthSession, notificationId: string): void {
  if (!session || session.role !== 'tenant') return;
  const db = loadDb();
  const target = db.tenantNotifications.find(
    (n) => n.id === notificationId && n.tenantId === session.userId
  );
  if (!target || target.read) return;
  target.read = true;
  saveDb(db);
}

export function markAllTenantNotificationsRead(session: AuthSession): void {
  if (!session || session.role !== 'tenant') return;
  const db = loadDb();
  let changed = false;
  for (const n of db.tenantNotifications) {
    if (n.tenantId === session.userId && !n.read) {
      n.read = true;
      changed = true;
    }
  }
  if (changed) {
    saveDb(db);
  }
}

export function getTenantsForAdmin(session: AuthSession): ServiceResult<TenantAccount[]> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Administrator access required.' };
  }
  const db = loadDb();
  return {
    ok: true,
    data: db.tenants.map(stripTenantSecret),
  };
}

export interface CreateTenantInput {
  companyName: string;
  contactName: string;
  phoneNumber: string;
  email: string;
  username: string;
  password: string;
  cabinNumber: string;
  cohort: string;
}

export function createTenantAccount(
  session: AuthSession,
  input: CreateTenantInput
): ServiceResult<TenantAccount> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can create tenant accounts.' };
  }
  const db = loadDb();
  const email = input.email.trim().toLowerCase();
  const username = input.username.trim().toLowerCase();
  const phoneNumber = input.phoneNumber.trim();

  if (!input.companyName.trim() || !input.contactName.trim() || !phoneNumber || !email || !username) {
    return { ok: false, error: 'Startup name, contact, phone number, Gmail, and username are required.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Enter a valid Gmail / email address.' };
  }
  if (input.password.length < 6) {
    return { ok: false, error: 'Password must be at least 6 characters.' };
  }
  if (
    db.tenants.some(
      (t) =>
        t.status !== 'rejected' &&
        (t.username.toLowerCase() === username ||
          t.email.toLowerCase() === email ||
          t.companyName.trim().toLowerCase() === input.companyName.trim().toLowerCase())
    )
  ) {
    return { ok: false, error: 'A startup account with that company name, username, or email already exists.' };
  }

  const nowIso = new Date().toISOString();
  const nextNum = 101 + db.tenants.length;
  const created: StoredTenant = {
    id: `ten-${nextNum}`,
    companyName: input.companyName.trim(),
    contactName: input.contactName.trim(),
    phoneNumber,
    email,
    username,
    passwordHash: hashPasswordSync(input.password),
    cabinNumber: input.cabinNumber.trim() || 'Open Desk',
    cohort: input.cohort.trim() || 'Cohort 2026',
    companyType: 'Incubated Startup',
    emailVerified: true,
    status: 'active',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  db.tenants.unshift(created);
  appendAudit(db, session, 'TENANT_CREATED', 'tenant', created.id, `Added startup ${created.companyName}`, {
    afterValue: `${created.id} · ${created.phoneNumber} · ${created.email}`,
  });
  saveDb(db);
  return { ok: true, data: stripTenantSecret(created) };
}

export interface UpdateTenantInput {
  id: string;
  companyName: string;
  contactName: string;
  phoneNumber: string;
  email: string;
  cabinNumber: string;
  cohort: string;
  newPassword?: string;
}

export function updateTenantAccount(
  session: AuthSession,
  input: UpdateTenantInput
): ServiceResult<TenantAccount> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can edit startup accounts.' };
  }
  const db = loadDb();
  const tenant = db.tenants.find((t) => t.id === input.id);
  if (!tenant) {
    return { ok: false, error: 'Startup account not found.' };
  }

  const email = input.email.trim().toLowerCase();
  const phoneNumber = input.phoneNumber.trim();
  if (!input.companyName.trim() || !input.contactName.trim() || !phoneNumber || !email) {
    return { ok: false, error: 'Startup name, contact, phone number, and Gmail are required.' };
  }
  if (db.tenants.some((t) => t.id !== tenant.id && t.status !== 'rejected' && t.email.toLowerCase() === email)) {
    return { ok: false, error: 'Another startup already uses this email address.' };
  }

  const beforeVal = `${tenant.companyName} (${tenant.phoneNumber})`;
  tenant.companyName = input.companyName.trim();
  tenant.contactName = input.contactName.trim();
  tenant.phoneNumber = phoneNumber;
  tenant.email = email;
  tenant.cabinNumber = input.cabinNumber.trim() || tenant.cabinNumber;
  tenant.cohort = input.cohort.trim() || tenant.cohort;
  if (input.newPassword && input.newPassword.trim().length >= 6) {
    tenant.passwordHash = hashPasswordSync(input.newPassword.trim());
  }
  tenant.updatedAt = new Date().toISOString();

  for (const b of db.bookings) {
    if (b.tenantId === tenant.id) {
      b.tenantName = tenant.companyName;
      b.tenantPhone = tenant.phoneNumber;
      b.tenantEmail = tenant.email;
    }
  }

  appendAudit(db, session, 'TENANT_UPDATED', 'tenant', tenant.id, `Updated startup: ${tenant.companyName}`, {
    beforeValue: beforeVal,
    afterValue: `${tenant.companyName} · ${tenant.phoneNumber} · ${tenant.email}`,
  });
  saveDb(db);
  return { ok: true, data: stripTenantSecret(tenant) };
}

export function setTenantStatus(
  session: AuthSession,
  tenantId: string,
  status: TenantStatus
): ServiceResult<TenantAccount> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can change tenant account status.' };
  }
  const db = loadDb();
  const tenant = db.tenants.find((t) => t.id === tenantId);
  if (!tenant) {
    return { ok: false, error: 'Tenant account not found.' };
  }
  if (tenant.status === 'pending_approval' || tenant.status === 'rejected') {
    return {
      ok: false,
      error: 'Pending or rejected registrations must be reviewed in Tenant Registration Requests.',
    };
  }

  const prev = tenant.status.toUpperCase();
  tenant.status = status;
  tenant.updatedAt = new Date().toISOString();

  appendAudit(
    db,
    session,
    status === 'active' ? 'TENANT_REACTIVATED' : 'TENANT_DEACTIVATED',
    'tenant',
    tenant.id,
    `${status === 'active' ? 'Reactivated' : 'Deactivated'} tenant account: ${tenant.companyName}`,
    {
      beforeValue: `Status: ${prev}`,
      afterValue: `Status: ${status.toUpperCase()}`,
      details: 'Historical booking records preserved',
    }
  );
  saveDb(db);
  return { ok: true, data: stripTenantSecret(tenant) };
}

export interface UpdateFacilityInput {
  id: string;
  name: string;
  floorZone: string;
  capacity: number;
  description: string;
  amenities: string[];
  operatingStart: string;
  operatingEnd: string;
}

export function updateFacilityDetails(
  session: AuthSession,
  input: UpdateFacilityInput
): ServiceResult<Facility> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can edit facility details.' };
  }
  const db = loadDb();
  const facility = db.facilities.find((f) => f.id === input.id);
  if (!facility) {
    return { ok: false, error: 'Facility not found.' };
  }

  if (!input.name.trim() || input.capacity < 1) {
    return { ok: false, error: 'Facility name and valid capacity (>= 1) are required.' };
  }
  if (timeToMinutes(input.operatingEnd) <= timeToMinutes(input.operatingStart)) {
    return { ok: false, error: 'Closing time must be later than opening time.' };
  }

  const prevSummary = `${facility.name} · Cap ${facility.capacity} · ${facility.operatingStart}–${facility.operatingEnd}`;
  facility.name = input.name.trim();
  facility.floorZone = input.floorZone.trim();
  facility.capacity = input.capacity;
  facility.description = input.description.trim();
  facility.amenities = input.amenities.map((a) => a.trim()).filter(Boolean);
  facility.operatingStart = input.operatingStart;
  facility.operatingEnd = input.operatingEnd;
  facility.updatedAt = new Date().toISOString();

  for (const b of db.bookings) {
    if (b.facilityId === facility.id && b.status === 'confirmed') {
      b.facilityName = facility.name;
    }
  }

  appendAudit(db, session, 'FACILITY_UPDATED', 'facility', facility.id, `Updated facility details: ${facility.name}`, {
    beforeValue: prevSummary,
    afterValue: `${facility.name} · Cap ${facility.capacity} · ${facility.operatingStart}–${facility.operatingEnd}`,
  });
  saveDb(db);
  return { ok: true, data: { ...facility } };
}

export function setFacilityStatus(
  session: AuthSession,
  facilityId: string,
  status: FacilityStatus
): ServiceResult<Facility> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can activate or deactivate facilities.' };
  }
  const db = loadDb();
  const facility = db.facilities.find((f) => f.id === facilityId);
  if (!facility) {
    return { ok: false, error: 'Facility not found.' };
  }

  const prev = facility.status.toUpperCase();
  facility.status = status;
  facility.updatedAt = new Date().toISOString();

  appendAudit(
    db,
    session,
    'FACILITY_STATUS_CHANGED',
    'facility',
    facility.id,
    `${status === 'active' ? 'Activated' : 'Deactivated'} facility: ${facility.name}`,
    {
      beforeValue: `Status: ${prev}`,
      afterValue: `Status: ${status.toUpperCase()}`,
      details:
        status === 'inactive'
          ? 'New tenant bookings paused until reactivated'
          : 'Open for tenant and admin reservations',
    }
  );
  saveDb(db);
  return { ok: true, data: { ...facility } };
}

export function getOverridesForAdmin(session: AuthSession): ServiceResult<OverrideRecord[]> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Administrator access required.' };
  }
  const db = loadDb();
  return { ok: true, data: [...db.overrides] };
}

export function getAuditLogsForAdmin(session: AuthSession): ServiceResult<AuditLogEntry[]> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Administrator access required.' };
  }
  const db = loadDb();
  return { ok: true, data: [...db.auditLogs] };
}

export function recordReportExportAudit(
  session: AuthSession,
  format: 'XLSX' | 'CSV' | 'PRINT_SUMMARY',
  scopeSummary: string,
  rowCount: number
): void {
  if (session.role !== 'admin') return;
  const db = loadDb();
  appendAudit(
    db,
    session,
    'REPORT_EXPORTED',
    'report',
    `RPT-${Date.now()}`,
    `Exported ${format} report (${rowCount} booking records)`,
    { details: scopeSummary }
  );
  saveDb(db);
}

export function resetTestingDatabase(): void {
  const fresh = createInitialDatabase('TESTING');
  saveDb(fresh);
}

const ADMIN_STORAGE_CONFIG_KEY = 'aic_raise_admin_storage_cfg_v1';
const DEFAULT_ROOT_FOLDER_ID = '1MKvO1L1SWlhVsw-yRboeSFpQ-8yQoNgm';

function createDefaultGoogleStorageConfig(): import('../types/booking').GoogleStorageConfig {
  const nowIso = new Date().toISOString();
  return {
    rootFolderUrl: `https://drive.google.com/drive/folders/${DEFAULT_ROOT_FOLDER_ID}`,
    rootFolderId: DEFAULT_ROOT_FOLDER_ID,
    rootFolderName: 'AIC_RAISE_BOOKING',
    autoUploadExports: true,
    testing: {
      folderName: 'TESTING',
      folderId: '',
      ticketsFolderId: '',
      exportsFolderId: '',
      spreadsheetName: 'AIC_RAISE_Testing_Database',
      spreadsheetId: '',
    },
    deployment: {
      folderName: 'DEPLOYMENT',
      folderId: '',
      ticketsFolderId: '',
      exportsFolderId: '',
      spreadsheetName: 'AIC_RAISE_Production_Database',
      spreadsheetId: '',
    },
    updatedAt: nowIso,
    updatedBy: 'System Initialization',
  };
}

export function getGoogleStorageConfigForAdmin(
  session: AuthSession
): ServiceResult<import('../types/booking').GoogleStorageConfig> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Access denied. Google Drive storage settings are restricted to administrators.' };
  }
  try {
    const raw = localStorage.getItem(ADMIN_STORAGE_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as import('../types/booking').GoogleStorageConfig;
      if (parsed && typeof parsed.rootFolderId === 'string' && parsed.testing && parsed.deployment) {
        return { ok: true, data: parsed };
      }
    }
  } catch {
    // Re-seed defaults below
  }
  const defaults = createDefaultGoogleStorageConfig();
  localStorage.setItem(ADMIN_STORAGE_CONFIG_KEY, JSON.stringify(defaults));
  return { ok: true, data: defaults };
}

export function updateGoogleStorageConfig(
  session: AuthSession,
  nextConfig: import('../types/booking').GoogleStorageConfig,
  auditSummary?: string
): ServiceResult<import('../types/booking').GoogleStorageConfig> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Access denied. Only administrators can modify Google Drive storage configuration.' };
  }

  const prevRes = getGoogleStorageConfigForAdmin(session);
  const prev = prevRes.data;
  const saved: import('../types/booking').GoogleStorageConfig = {
    ...nextConfig,
    updatedAt: new Date().toISOString(),
    updatedBy: session.displayName,
  };
  localStorage.setItem(ADMIN_STORAGE_CONFIG_KEY, JSON.stringify(saved));

  const db = loadDb();
  appendAudit(
    db,
    session,
    'STORAGE_CONFIG_UPDATED',
    'storage',
    saved.rootFolderId || 'google-drive-storage',
    auditSummary || `Updated Google Drive storage configuration (${saved.rootFolderName})`,
    {
      beforeValue: prev
        ? `Root: ${prev.rootFolderName} (${prev.rootFolderId}) · Test Sheet: ${prev.testing.spreadsheetId || 'None'} · Prod Sheet: ${prev.deployment.spreadsheetId || 'None'}`
        : undefined,
      afterValue: `Root: ${saved.rootFolderName} (${saved.rootFolderId}) · Test Sheet: ${saved.testing.spreadsheetId || 'None'} · Prod Sheet: ${saved.deployment.spreadsheetId || 'None'}`,
    }
  );
  saveDb(db);
  return { ok: true, data: saved };
}

export function recordStorageAuditEvent(
  session: AuthSession,
  action: AuditAction,
  targetId: string,
  summary: string,
  opts?: { beforeValue?: string; afterValue?: string; details?: string }
): void {
  if (session.role !== 'admin') return;
  const db = loadDb();
  appendAudit(db, session, action, 'storage', targetId, summary, opts);
  saveDb(db);
}

export function getEnvironmentSnapshotForAdmin(session: AuthSession): ServiceResult<{
  environment: EnvironmentMode;
  settings: SystemSettings;
  facilities: Facility[];
  tenants: TenantAccount[];
  bookings: BookingRecord[];
  overrides: OverrideRecord[];
  auditLogs: AuditLogEntry[];
}> {
  if (session.role !== 'admin') {
    return { ok: false, error: 'Access denied. Complete facility database exports are restricted to administrators.' };
  }
  const db = loadDb();
  return {
    ok: true,
    data: {
      environment: db.environment,
      settings: { ...db.settings },
      facilities: db.facilities.map((f) => ({ ...f, amenities: [...f.amenities] })),
      tenants: db.tenants.map(stripTenantSecret),
      bookings: [...db.bookings],
      overrides: [...db.overrides],
      auditLogs: [...db.auditLogs],
    },
  };
}
