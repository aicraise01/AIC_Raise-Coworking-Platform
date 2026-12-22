/**
 * AIC RAISE — Stage 2 Non-Destructive Supabase Migration Tool
 *
 * Capabilities:
 *   --dry-run (default) : Validates records, foreign keys, duplicates, overlaps, and secret scrubbing.
 *   --backup-only       : Saves a secret-redacted backup JSON of source records without touching Supabase.
 *   --execute           : Idempotently inserts non-existing records (ON CONFLICT DO NOTHING) in FK order.
 *   --rollback <file>   : Safely removes ONLY rows newly inserted by the specified migration manifest.
 *
 * Security invariants:
 *   - Never migrates plaintext passwords, password hashes, session tokens, or plaintext OTP codes.
 *   - Never deletes browser localStorage data or overwrites pre-existing Supabase records.
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  BookingRecord,
  CancellationRequestRecord,
  EmailDispatchLogEntry,
  EnvironmentMode,
  Facility,
  OverrideRecord,
  SystemSettings,
  TenantAccount,
  TenantNotificationRecord,
  TenantRegistrationRequestRecord,
  AdminAccount,
} from '../src/types/booking.js';
import {
  CONTROLLED_STARTUP_ACCESS_ENABLED,
  isAuthorizedStartupEmail,
} from '../server/authorizedStartups.js';
import { getSupabaseAdminClient, testSupabaseConnectivity } from '../server/supabaseClient.js';

const LOCKED_PASSWORD_SENTINEL = 'LOCKED_PASSWORD_RESET_REQUIRED';
const LEGACY_DEMO_TENANT_IDS = new Set(['ten-101', 'ten-102', 'ten-103', 'ten-104']);
const LEGACY_DEMO_EMAILS = new Set([
  'arjun.kovaiagritech@gmail.com',
  'divya.nilamed@gmail.com',
  'karthik.vortex@gmail.com',
  'meera.sustaingrid@gmail.com',
  'admin@aicraise.org',
]);
const LEGACY_DEMO_USERNAMES = new Set([
  'kovai.agri',
  'nila.med',
  'vortex.bot',
  'sustain.grid',
  'aic.admin',
]);

interface RawEnvSnapshot {
  environment: EnvironmentMode;
  settings?: SystemSettings;
  facilities?: Facility[];
  admins?: AdminAccount[];
  tenants?: TenantAccount[];
  registrationRequests?: TenantRegistrationRequestRecord[];
  bookings?: BookingRecord[];
  cancellationRequests?: CancellationRequestRecord[];
  overrides?: OverrideRecord[];
  tenantNotifications?: TenantNotificationRecord[];
  emailLogs?: EmailDispatchLogEntry[];
  auditLogs?: AuditLogEntry[];
}

interface BackupSnapshotFile {
  generatedAt: string;
  sourceType: 'browser_export' | 'baseline_seed_dry_run';
  redactedFields: string[];
  environments: Partial<Record<EnvironmentMode, RawEnvSnapshot>>;
}

interface ValidationIssue {
  severity: 'error' | 'warning';
  environment: EnvironmentMode;
  table: string;
  recordId?: string;
  code: string;
  message: string;
}

interface MigrationManifest {
  migrationId: string;
  executedAt: string;
  backupFile: string;
  insertedKeys: Array<{ table: string; envMode: EnvironmentMode; id: string }>;
  skippedExistingKeys: Array<{ table: string; envMode: EnvironmentMode; id: string }>;
}

const DEPENDENCY_ORDER = [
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
  'audit_logs',
] as const;

const FORBIDDEN_SECRET_KEYS = new Set([
  'password',
  'passwordHash',
  'password_hash',
  'newPassword',
  'otp',
  'code',
  'previewCode',
  'verifyToken',
  'resetToken',
  'token',
]);

function scrubSensitiveFields<T extends object>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(key)) {
      continue;
    }
    clean[key] = value;
  }
  return clean as T;
}

function isValidIsoTimestamp(val: unknown): boolean {
  if (typeof val !== 'string' || !val.trim()) return false;
  const parsed = Date.parse(val);
  return Number.isFinite(parsed);
}

function isValidDateYmd(val: unknown): boolean {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function intervalsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return timeToMinutes(aStart) < timeToMinutes(bEnd) && timeToMinutes(bStart) < timeToMinutes(aEnd);
}

function getTodayIST(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function addDaysYmd(ymd: string, delta: number): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function buildBaselineSeedSnapshots(): Record<EnvironmentMode, RawEnvSnapshot> {
  const nowIso = new Date().toISOString();

  const facilities: Facility[] = [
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

  const baseSettings: SystemSettings = {
    timezone: 'Asia/Kolkata',
    defaultOperatingStart: '09:00',
    defaultOperatingEnd: '18:00',
    bookingIntervalMinutes: 30,
    maxBookingHours: 8,
    updatedAt: nowIso,
    updatedBy: 'System Initialization',
  };

  const deploymentAuditLogs: AuditLogEntry[] = [
    {
      id: 'AUD-1001',
      timestamp: nowIso,
      actorId: 'system',
      actorName: 'System Config',
      actorRole: 'admin',
      action: 'SETTINGS_UPDATED',
      targetType: 'settings',
      targetId: 'DEPLOYMENT',
      summary: 'Initialized clean DEPLOYMENT baseline without demo accounts',
      details: 'Timezone: Asia/Kolkata · Default Hours: 09:00–18:00 · Interval: 30m',
    },
  ];

  return {
    TESTING: {
      environment: 'TESTING',
      settings: baseSettings,
      facilities,
      admins: [],
      tenants: [],
      registrationRequests: [],
      bookings: [],
      cancellationRequests: [],
      overrides: [],
      tenantNotifications: [],
      emailLogs: [],
      auditLogs: [],
    },
    DEPLOYMENT: {
      environment: 'DEPLOYMENT',
      settings: baseSettings,
      facilities,
      admins: [],
      tenants: [],
      registrationRequests: [],
      bookings: [],
      cancellationRequests: [],
      overrides: [],
      tenantNotifications: [],
      emailLogs: [],
      auditLogs: deploymentAuditLogs,
    },
  };
}

function normalizeAndScrubSnapshot(raw: RawEnvSnapshot): RawEnvSnapshot {
  return {
    environment: raw.environment,
    settings: raw.settings,
    facilities: (raw.facilities ?? []).map((f) => scrubSensitiveFields({ ...f })),
    admins: (raw.admins ?? []).map((a) => scrubSensitiveFields({ ...a })),
    tenants: (raw.tenants ?? []).map((t) => scrubSensitiveFields({ ...t })),
    registrationRequests: (raw.registrationRequests ?? []).map((r) => scrubSensitiveFields({ ...r })),
    bookings: (raw.bookings ?? []).map((b) => scrubSensitiveFields({ ...b })),
    cancellationRequests: (raw.cancellationRequests ?? []).map((c) => scrubSensitiveFields({ ...c })),
    overrides: (raw.overrides ?? []).map((o) => scrubSensitiveFields({ ...o })),
    tenantNotifications: (raw.tenantNotifications ?? []).map((n) => scrubSensitiveFields({ ...n })),
    emailLogs: (raw.emailLogs ?? []).map((e) => scrubSensitiveFields({ ...e })),
    auditLogs: (raw.auditLogs ?? []).map((a) => scrubSensitiveFields({ ...a })),
  };
}

function validateSnapshot(snapshot: RawEnvSnapshot): ValidationIssue[] {
  const env = snapshot.environment;
  const issues: ValidationIssue[] = [];

  const facilityIds = new Set<string>();
  for (const f of snapshot.facilities ?? []) {
    if (facilityIds.has(f.id)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'facilities',
        recordId: f.id,
        code: 'DUPLICATE_ID',
        message: `Duplicate facility ID ${f.id} in source snapshot.`,
      });
    }
    facilityIds.add(f.id);
    if (!isValidIsoTimestamp(f.updatedAt)) {
      issues.push({
        severity: 'warning',
        environment: env,
        table: 'facilities',
        recordId: f.id,
        code: 'INVALID_TIMESTAMP',
        message: `Facility ${f.id} has missing/invalid updatedAt; current timestamp will be defaulted.`,
      });
    }
  }

  const adminIds = new Set<string>();
  const adminEmails = new Set<string>();
  const adminUsernames = new Set<string>();
  for (const a of snapshot.admins ?? []) {
    const email = a.email.trim().toLowerCase();
    const username = a.username.trim().toLowerCase();
    if (
      env === 'DEPLOYMENT' &&
      (LEGACY_DEMO_EMAILS.has(email) || LEGACY_DEMO_USERNAMES.has(username))
    ) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'admins',
        recordId: a.id,
        code: 'LEGACY_ADMIN_FORBIDDEN_IN_DEPLOYMENT',
        message: `Legacy demo admin ${a.id} (${email}) cannot be imported into DEPLOYMENT.`,
      });
    }
    if (adminIds.has(a.id) || adminEmails.has(email) || adminUsernames.has(username)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'admins',
        recordId: a.id,
        code: 'DUPLICATE_ADMIN',
        message: `Duplicate admin ID/email/username for ${a.id} (${email}).`,
      });
    }
    adminIds.add(a.id);
    adminEmails.add(email);
    adminUsernames.add(username);
  }

  const tenantIds = new Set<string>();
  const tenantEmails = new Map<string, string>();
  const tenantUsernames = new Map<string, string>();
  for (const t of snapshot.tenants ?? []) {
    const email = t.email.trim().toLowerCase();
    const username = t.username.trim().toLowerCase();
    if (env === 'DEPLOYMENT') {
      if (
        LEGACY_DEMO_TENANT_IDS.has(t.id.toLowerCase()) ||
        LEGACY_DEMO_EMAILS.has(email) ||
        LEGACY_DEMO_USERNAMES.has(username)
      ) {
        issues.push({
          severity: 'error',
          environment: env,
          table: 'tenants',
          recordId: t.id,
          code: 'DEMO_ACCOUNT_FORBIDDEN_IN_DEPLOYMENT',
          message: `Legacy demo tenant ${t.id} (${email}) is blocked from DEPLOYMENT migration.`,
        });
      } else if (CONTROLLED_STARTUP_ACCESS_ENABLED && !isAuthorizedStartupEmail(email)) {
        issues.push({
          severity: 'error',
          environment: env,
          table: 'tenants',
          recordId: t.id,
          code: 'UNAUTHORIZED_STARTUP_IN_DEPLOYMENT',
          message: `Tenant ${t.id} (${email}) is not in the five authorized AIC RAISE startup accounts.`,
        });
      }
    }
    if (tenantIds.has(t.id)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'tenants',
        recordId: t.id,
        code: 'DUPLICATE_ID',
        message: `Duplicate tenant ID ${t.id}.`,
      });
    }
    if (tenantEmails.has(email)) {
      issues.push({
        severity: t.status === 'rejected' ? 'warning' : 'error',
        environment: env,
        table: 'tenants',
        recordId: t.id,
        code: 'DUPLICATE_TENANT_EMAIL',
        message: `Email ${email} appears on both ${tenantEmails.get(email)} and ${t.id} (status: ${t.status}). Unique constraint (env_mode, email) requires deduplicating rejected duplicates prior to insert.`,
      });
    }
    if (tenantUsernames.has(username)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'tenants',
        recordId: t.id,
        code: 'DUPLICATE_TENANT_USERNAME',
        message: `Username ${username} conflicts between ${tenantUsernames.get(username)} and ${t.id}.`,
      });
    }
    tenantIds.add(t.id);
    tenantEmails.set(email, t.id);
    tenantUsernames.set(username, t.id);
    if (!isValidIsoTimestamp(t.createdAt) || !isValidIsoTimestamp(t.updatedAt)) {
      issues.push({
        severity: 'warning',
        environment: env,
        table: 'tenants',
        recordId: t.id,
        code: 'INVALID_TIMESTAMP',
        message: `Tenant ${t.id} has non-ISO createdAt/updatedAt.`,
      });
    }
  }

  const regIds = new Set<string>();
  for (const r of snapshot.registrationRequests ?? []) {
    if (regIds.has(r.id)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'registration_requests',
        recordId: r.id,
        code: 'DUPLICATE_ID',
        message: `Duplicate registration request ID ${r.id}.`,
      });
    }
    regIds.add(r.id);
    if (!tenantIds.has(r.tenantId)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'registration_requests',
        recordId: r.id,
        code: 'ORPHAN_FK_TENANT',
        message: `Registration ${r.id} references missing tenant_id ${r.tenantId}.`,
      });
    }
    if (!isValidIsoTimestamp(r.submittedAt)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'registration_requests',
        recordId: r.id,
        code: 'INVALID_TIMESTAMP',
        message: `Registration ${r.id} has invalid submittedAt timestamp.`,
      });
    }
  }

  const bookingIds = new Set<string>();
  const confirmedByFacDate = new Map<string, BookingRecord[]>();
  for (const b of snapshot.bookings ?? []) {
    if (bookingIds.has(b.id)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'bookings',
        recordId: b.id,
        code: 'DUPLICATE_ID',
        message: `Duplicate booking ID ${b.id}.`,
      });
    }
    bookingIds.add(b.id);
    if (!facilityIds.has(b.facilityId)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'bookings',
        recordId: b.id,
        code: 'ORPHAN_FK_FACILITY',
        message: `Booking ${b.id} references missing facility_id ${b.facilityId}.`,
      });
    }
    if (!tenantIds.has(b.tenantId)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'bookings',
        recordId: b.id,
        code: 'ORPHAN_FK_TENANT',
        message: `Booking ${b.id} references missing tenant_id ${b.tenantId}.`,
      });
    }
    if (!isValidDateYmd(b.date)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'bookings',
        recordId: b.id,
        code: 'INVALID_DATE',
        message: `Booking ${b.id} has invalid date ${b.date}.`,
      });
    }
    if (b.status === 'confirmed') {
      const key = `${b.facilityId}::${b.date}`;
      const existingList = confirmedByFacDate.get(key) ?? [];
      for (const other of existingList) {
        if (intervalsOverlap(b.startTime, b.endTime, other.startTime, other.endTime)) {
          issues.push({
            severity: 'error',
            environment: env,
            table: 'bookings',
            recordId: b.id,
            code: 'OVERLAPPING_CONFIRMED_BOOKING',
            message: `Confirmed booking ${b.id} (${b.startTime}-${b.endTime}) overlaps ${other.id} (${other.startTime}-${other.endTime}) on ${b.date}.`,
          });
        }
      }
      existingList.push(b);
      confirmedByFacDate.set(key, existingList);
    }
  }

  const cancelIds = new Set<string>();
  for (const c of snapshot.cancellationRequests ?? []) {
    if (cancelIds.has(c.id)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'cancellation_requests',
        recordId: c.id,
        code: 'DUPLICATE_ID',
        message: `Duplicate cancellation request ID ${c.id}.`,
      });
    }
    cancelIds.add(c.id);
    if (!bookingIds.has(c.bookingId)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'cancellation_requests',
        recordId: c.id,
        code: 'ORPHAN_FK_BOOKING',
        message: `Cancellation ${c.id} references missing booking_id ${c.bookingId}.`,
      });
    }
    if (!tenantIds.has(c.tenantId)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'cancellation_requests',
        recordId: c.id,
        code: 'ORPHAN_FK_TENANT',
        message: `Cancellation ${c.id} references missing tenant_id ${c.tenantId}.`,
      });
    }
  }

  const auditIds = new Set<string>();
  for (const a of snapshot.auditLogs ?? []) {
    if (auditIds.has(a.id)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'audit_logs',
        recordId: a.id,
        code: 'DUPLICATE_ID',
        message: `Duplicate audit log ID ${a.id}.`,
      });
    }
    auditIds.add(a.id);
    if (!isValidIsoTimestamp(a.timestamp)) {
      issues.push({
        severity: 'error',
        environment: env,
        table: 'audit_logs',
        recordId: a.id,
        code: 'INVALID_TIMESTAMP',
        message: `Audit log ${a.id} has invalid timestamp.`,
      });
    }
  }

  return issues;
}

function summarizeCounts(snapshot: RawEnvSnapshot): Record<string, number> {
  return {
    system_settings: snapshot.settings ? 1 : 0,
    facilities: snapshot.facilities?.length ?? 0,
    admins: snapshot.admins?.length ?? 0,
    tenants: snapshot.tenants?.length ?? 0,
    registration_requests: snapshot.registrationRequests?.length ?? 0,
    bookings: snapshot.bookings?.length ?? 0,
    cancellation_requests: snapshot.cancellationRequests?.length ?? 0,
    slot_overrides: snapshot.overrides?.length ?? 0,
    tenant_notifications: snapshot.tenantNotifications?.length ?? 0,
    email_logs: snapshot.emailLogs?.length ?? 0,
    audit_logs: snapshot.auditLogs?.length ?? 0,
  };
}

function loadInputSnapshots(inputPath?: string): {
  sourceType: 'browser_export' | 'baseline_seed_dry_run';
  snapshots: Partial<Record<EnvironmentMode, RawEnvSnapshot>>;
} {
  if (!inputPath) {
    const seeds = buildBaselineSeedSnapshots();
    return {
      sourceType: 'baseline_seed_dry_run',
      snapshots: {
        TESTING: normalizeAndScrubSnapshot(seeds.TESTING),
        DEPLOYMENT: normalizeAndScrubSnapshot(seeds.DEPLOYMENT),
      },
    };
  }

  const resolved = path.resolve(process.cwd(), inputPath);
  const rawJson = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Record<string, unknown>;
  const snapshots: Partial<Record<EnvironmentMode, RawEnvSnapshot>> = {};

  if (rawJson.aic_raise_db_testing_v1 && typeof rawJson.aic_raise_db_testing_v1 === 'object') {
    snapshots.TESTING = normalizeAndScrubSnapshot(
      rawJson.aic_raise_db_testing_v1 as RawEnvSnapshot
    );
  }
  if (rawJson.aic_raise_db_deployment_v1 && typeof rawJson.aic_raise_db_deployment_v1 === 'object') {
    snapshots.DEPLOYMENT = normalizeAndScrubSnapshot(
      rawJson.aic_raise_db_deployment_v1 as RawEnvSnapshot
    );
  }
  if (rawJson.environment === 'TESTING' || rawJson.environment === 'DEPLOYMENT') {
    const env = rawJson.environment as EnvironmentMode;
    snapshots[env] = normalizeAndScrubSnapshot(rawJson as unknown as RawEnvSnapshot);
  }

  return { sourceType: 'browser_export', snapshots };
}

function writeBackupFile(backup: BackupSnapshotFile): string {
  const dir = path.resolve(process.cwd(), '.migration-backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = path.join(dir, `aic-raise-backup-${stamp}.json`);
  fs.writeFileSync(filePath, JSON.stringify(backup, null, 2), 'utf8');
  return filePath;
}

async function fetchRemoteHealth(): Promise<{
  connected: boolean;
  schemaReady: boolean;
  tables: Record<string, { exists: boolean; rowCount: number | null }>;
  source: string;
}> {
  const direct = await testSupabaseConnectivity();
  if (direct.configured) {
    return {
      connected: direct.connected,
      schemaReady: direct.schemaReady,
      tables: direct.tables,
      source: 'direct_env',
    };
  }

  try {
    const res = await fetch('http://127.0.0.1:3000/api/db/health');
    if (res.ok) {
      const json = (await res.json()) as {
        connected?: boolean;
        schemaReady?: boolean;
        tables?: Record<string, { exists: boolean; rowCount: number | null }>;
      };
      return {
        connected: Boolean(json.connected),
        schemaReady: Boolean(json.schemaReady),
        tables: json.tables ?? {},
        source: 'local_api_health_probe',
      };
    }
  } catch {
    // Ignore when local server isn't running
  }

  return {
    connected: false,
    schemaReady: false,
    tables: {},
    source: 'unconfigured',
  };
}

async function runDryRun(inputPath?: string, saveBackup = false): Promise<void> {
  const { sourceType, snapshots } = loadInputSnapshots(inputPath);
  const allIssues: ValidationIssue[] = [];
  const countsByEnv: Record<string, Record<string, number>> = {};

  for (const env of ['TESTING', 'DEPLOYMENT'] as const) {
    const snap = snapshots[env];
    if (!snap) continue;
    allIssues.push(...validateSnapshot(snap));
    countsByEnv[env] = summarizeCounts(snap);
  }

  const backup: BackupSnapshotFile = {
    generatedAt: new Date().toISOString(),
    sourceType,
    redactedFields: [...FORBIDDEN_SECRET_KEYS],
    environments: snapshots,
  };

  let backupPath: string | null = null;
  if (saveBackup) {
    backupPath = writeBackupFile(backup);
  }

  const remote = await fetchRemoteHealth();
  const blockingErrors = allIssues.filter((i) => i.severity === 'error');

  const report = {
    mode: saveBackup ? 'BACKUP_AND_DRY_RUN' : 'DRY_RUN_ONLY',
    destructiveActionsPerformed: false,
    localStorageModified: false,
    databaseModified: false,
    secretsScrubbed: [...FORBIDDEN_SECRET_KEYS],
    sourceType,
    backupPath,
    supabaseHealth: remote,
    dependencyOrder: [...DEPENDENCY_ORDER],
    recordsPreparedByEnvironment: countsByEnv,
    validation: {
      passed: blockingErrors.length === 0,
      errorCount: blockingErrors.length,
      warningCount: allIssues.filter((i) => i.severity === 'warning').length,
      issues: allIssues,
    },
  };

  console.log(JSON.stringify(report, null, 2));
}

async function executeMigration(inputPath?: string, includeTesting = false): Promise<void> {
  if (!inputPath) {
    throw new Error(
      'Refusing to run --execute without an explicit --input <export.json> snapshot file.'
    );
  }
  const client = getSupabaseAdminClient();
  if (!client) {
    throw new Error(
      'Cannot execute migration: SUPABASE_URL and SUPABASE_SECRET_KEY must be set in this process environment.'
    );
  }

  const health = await testSupabaseConnectivity();
  if (!health.connected || !health.schemaReady) {
    throw new Error(`Supabase pre-flight check failed: ${health.message}`);
  }

  const { sourceType, snapshots } = loadInputSnapshots(inputPath);
  const targetEnvs: EnvironmentMode[] = includeTesting
    ? ['TESTING', 'DEPLOYMENT']
    : ['DEPLOYMENT'];
  const issues: ValidationIssue[] = [];
  for (const env of targetEnvs) {
    const snap = snapshots[env];
    if (snap) issues.push(...validateSnapshot(snap));
  }
  const blockingErrors = issues.filter((i) => i.severity === 'error');
  if (blockingErrors.length > 0) {
    throw new Error(
      `Migration aborted due to ${blockingErrors.length} blocking validation error(s): ${blockingErrors[0].message}`
    );
  }

  const backupFile = writeBackupFile({
    generatedAt: new Date().toISOString(),
    sourceType,
    redactedFields: [...FORBIDDEN_SECRET_KEYS],
    environments: snapshots,
  });

  const manifest: MigrationManifest = {
    migrationId: `mig-${Date.now()}`,
    executedAt: new Date().toISOString(),
    backupFile,
    insertedKeys: [],
    skippedExistingKeys: [],
  };

  async function upsertNonOverwriting(
    table: string,
    envMode: EnvironmentMode,
    rows: Array<Record<string, unknown>>,
    conflictColumn: string,
    idField = 'id'
  ): Promise<void> {
    if (rows.length === 0) return;
    const { data, error } = await client!
      .from(table)
      .upsert(rows, { onConflict: conflictColumn, ignoreDuplicates: true })
      .select(idField);
    if (error) {
      throw new Error(`Insert failed on ${table} (${envMode}): ${error.message}`);
    }
    const insertedSet = new Set(
      (data ?? []).map((r) => String((r as unknown as Record<string, unknown>)[idField]))
    );
    for (const row of rows) {
      const rowId = String(row[idField] ?? envMode);
      if (insertedSet.has(rowId)) {
        manifest.insertedKeys.push({ table, envMode, id: rowId });
      } else {
        manifest.skippedExistingKeys.push({ table, envMode, id: rowId });
      }
    }
  }

  for (const env of targetEnvs) {
    const snap = snapshots[env];
    if (!snap) continue;

    if (snap.settings) {
      await upsertNonOverwriting(
        'system_settings',
        env,
        [
          {
            env_mode: env,
            timezone: snap.settings.timezone,
            default_operating_start: snap.settings.defaultOperatingStart,
            default_operating_end: snap.settings.defaultOperatingEnd,
            booking_interval_minutes: snap.settings.bookingIntervalMinutes,
            max_booking_hours: snap.settings.maxBookingHours,
            updated_at: snap.settings.updatedAt,
            updated_by: snap.settings.updatedBy,
          },
        ],
        'env_mode',
        'env_mode'
      );
    }

    await upsertNonOverwriting(
      'facilities',
      env,
      (snap.facilities ?? []).map((f) => ({
        env_mode: env,
        id: f.id,
        name: f.name,
        slug: f.slug,
        floor_zone: f.floorZone,
        capacity: f.capacity,
        description: f.description,
        amenities: f.amenities,
        operating_start: f.operatingStart,
        operating_end: f.operatingEnd,
        image_url: f.imageUrl,
        status: f.status,
        updated_at: f.updatedAt,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'admins',
      env,
      (snap.admins ?? []).map((a) => ({
        env_mode: env,
        id: a.id,
        name: a.name,
        email: a.email.trim().toLowerCase(),
        username: a.username.trim().toLowerCase(),
        password_hash: LOCKED_PASSWORD_SENTINEL,
        title: a.title,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'tenants',
      env,
      (snap.tenants ?? []).map((t) => ({
        env_mode: env,
        id: t.id,
        company_name: t.companyName,
        contact_name: t.contactName,
        phone_number: t.phoneNumber,
        email: t.email.trim().toLowerCase(),
        username: t.username.trim().toLowerCase(),
        password_hash: LOCKED_PASSWORD_SENTINEL,
        cabin_number: t.cabinNumber,
        cohort: t.cohort,
        company_type: t.companyType ?? null,
        email_verified: t.emailVerified ?? true,
        registration_request_id: t.registrationRequestId ?? null,
        status: t.status,
        created_at: t.createdAt,
        updated_at: t.updatedAt,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'registration_requests',
      env,
      (snap.registrationRequests ?? []).map((r) => ({
        env_mode: env,
        id: r.id,
        tenant_id: r.tenantId,
        company_name: r.companyName,
        startup_name: r.startupName,
        official_email: r.officialEmail.trim().toLowerCase(),
        contact_person_name: r.contactPersonName,
        company_type: r.companyType,
        email_verified: r.emailVerified,
        terms_accepted: r.termsAccepted,
        terms_accepted_at: r.termsAcceptedAt,
        status: r.status,
        submitted_at: r.submittedAt,
        reviewed_at: r.reviewedAt ?? null,
        reviewed_by_id: r.reviewedById ?? null,
        reviewed_by_name: r.reviewedByName ?? null,
        decision_note: r.decisionNote ?? null,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'bookings',
      env,
      (snap.bookings ?? []).map((b) => ({
        env_mode: env,
        id: b.id,
        facility_id: b.facilityId,
        facility_name: b.facilityName,
        tenant_id: b.tenantId,
        tenant_name: b.tenantName,
        tenant_phone: b.tenantPhone ?? null,
        tenant_email: b.tenantEmail ?? null,
        created_by: b.createdBy,
        booked_by_role: b.bookedByRole,
        booking_date: b.date,
        start_time: b.startTime,
        end_time: b.endTime,
        purpose: b.purpose,
        attendees_count: b.attendeesCount ?? null,
        status: b.status,
        override_status: b.overrideStatus,
        override_reason: b.overrideReason ?? null,
        overridden_by_booking_id: b.overriddenByBookingId ?? null,
        cancellation_reason: b.cancellationReason ?? null,
        verification_ref: b.verificationRef,
        created_at: b.createdAt,
        updated_at: b.updatedAt,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'cancellation_requests',
      env,
      (snap.cancellationRequests ?? []).map((c) => ({
        env_mode: env,
        id: c.id,
        booking_id: c.bookingId,
        facility_id: c.facilityId,
        facility_name: c.facilityName,
        tenant_id: c.tenantId,
        company_name: c.companyName,
        tenant_name: c.tenantName,
        tenant_email: c.tenantEmail ?? null,
        booking_date: c.bookingDate,
        booking_start_time: c.bookingStartTime,
        booking_end_time: c.bookingEndTime,
        reason: c.reason,
        status: c.status,
        submitted_at: c.submittedAt,
        submitted_by_id: c.submittedById,
        submitted_by_name: c.submittedByName,
        reviewed_at: c.reviewedAt ?? null,
        reviewed_by_id: c.reviewedById ?? null,
        reviewed_by_name: c.reviewedByName ?? null,
        admin_decision_note: c.adminDecisionNote ?? null,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'slot_overrides',
      env,
      (snap.overrides ?? []).map((o) => ({
        env_mode: env,
        id: o.id,
        timestamp: o.timestamp,
        admin_id: o.adminId,
        admin_name: o.adminName,
        affected_booking_id: o.affectedBookingId,
        new_or_priority_booking_id: o.newOrPriorityBookingId,
        facility_name: o.facilityName,
        booking_date: o.date,
        reason: o.reason,
        before_snapshot: o.beforeSnapshot,
        after_snapshot: o.afterSnapshot,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'tenant_notifications',
      env,
      (snap.tenantNotifications ?? []).map((n) => ({
        env_mode: env,
        id: n.id,
        tenant_id: n.tenantId,
        booking_id: n.bookingId,
        request_id: n.requestId,
        type: n.type,
        title: n.title,
        message: n.message,
        created_at: n.createdAt,
        read: n.read,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'email_logs',
      env,
      (snap.emailLogs ?? []).map((e) => ({
        env_mode: env,
        id: e.id,
        timestamp: e.timestamp,
        recipient: e.recipient,
        event_type: e.eventType,
        subject: e.subject,
        delivery_status: e.deliveryStatus,
        detail: e.detail ?? null,
      })),
      'env_mode,id'
    );

    await upsertNonOverwriting(
      'audit_logs',
      env,
      (snap.auditLogs ?? []).map((a) => ({
        env_mode: env,
        id: a.id,
        timestamp: a.timestamp,
        actor_id: a.actorId,
        actor_name: a.actorName,
        actor_role: a.actorRole,
        action: a.action,
        target_type: a.targetType,
        target_id: a.targetId,
        summary: a.summary,
        before_value: a.beforeValue ?? null,
        after_value: a.afterValue ?? null,
        details: a.details ?? null,
      })),
      'env_mode,id'
    );
  }

  const manifestPath = path.join(
    path.dirname(backupFile),
    `${manifest.migrationId}-manifest.json`
  );
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  console.log(
    JSON.stringify(
      {
        mode: 'EXECUTE',
        migrationId: manifest.migrationId,
        backupFile,
        manifestPath,
        insertedCount: manifest.insertedKeys.length,
        skippedExistingCount: manifest.skippedExistingKeys.length,
      },
      null,
      2
    )
  );
}

async function runRollback(manifestPath: string): Promise<void> {
  const client = getSupabaseAdminClient();
  if (!client) {
    throw new Error('Cannot rollback: SUPABASE_URL and SUPABASE_SECRET_KEY are required.');
  }

  const resolved = path.resolve(process.cwd(), manifestPath);
  const manifest = JSON.parse(fs.readFileSync(resolved, 'utf8')) as MigrationManifest;
  const reverseOrder = [...DEPENDENCY_ORDER].reverse();
  let removed = 0;

  for (const table of reverseOrder) {
    const entries = manifest.insertedKeys.filter((k) => k.table === table);
    for (const entry of entries) {
      const idColumn = table === 'system_settings' ? 'env_mode' : 'id';
      const { error } = await client
        .from(table)
        .delete()
        .eq('env_mode', entry.envMode)
        .eq(idColumn, entry.id);
      if (error) {
        throw new Error(`Rollback failed on ${table} (${entry.envMode}:${entry.id}): ${error.message}`);
      }
      removed++;
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: 'ROLLBACK',
        migrationId: manifest.migrationId,
        removedRows: removed,
        preservedPreExistingRows: manifest.skippedExistingKeys.length,
      },
      null,
      2
    )
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf('--input');
  const inputPath = inputIdx >= 0 ? args[inputIdx + 1] : undefined;

  if (args.includes('--execute')) {
    await executeMigration(inputPath, args.includes('--include-testing'));
    return;
  }

  const rollbackIdx = args.indexOf('--rollback');
  if (rollbackIdx >= 0) {
    const manifestArg = args[rollbackIdx + 1];
    if (!manifestArg) throw new Error('Provide manifest path after --rollback');
    await runRollback(manifestArg);
    return;
  }

  await runDryRun(inputPath, args.includes('--backup-only'));
}

main().catch((err) => {
  console.error('Migration tool error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
