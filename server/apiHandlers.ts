import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  CONTROLLED_STARTUP_ACCESS_ENABLED,
  findAuthorizedStartupByEmail,
  resolveInitialStartupSecret,
} from './authorizedStartups.js';
import {
  getEmailServiceStatus,
  getResendMessageDeliveryStatus,
  sendTransactionalEmail,
  type EmailEventType,
} from './emailService.js';
import {
  cleanEnvValue,
  createOtpChallenge,
  generateOtpCode,
  hashOtpCode,
  hashPasswordScrypt,
  isDeploymentRuntime,
  signOtpChallengeRef,
  signSessionToken,
  signVerifiedEmailProof,
  timingSafePasswordMatch,
  verifyOtpChallenge,
  verifyOtpChallengeRef,
  verifyOtpHash,
  verifyPasswordScrypt,
  verifySessionToken,
  verifyVerifiedEmailProof,
  type SessionClaims,
} from './securityCore.js';
import { isSupabaseConfigured } from './supabaseClient.js';
import { supabaseDbService, type StoredAdminRecord } from './supabaseDbService.js';
import {
  DEFAULT_CONCERN_NOTIFICATION_EMAIL,
  type AuditLogEntry,
  BookingRecord,
  CancellationRequestRecord,
  ConcernTicketRecord,
  EmailDispatchLogEntry,
  EnvironmentMode,
  Facility,
  OverrideRecord,
  SlotAvailability,
  SystemSettings,
  TenantNotificationRecord,
  TenantRegistrationRequestRecord,
  TenantStatus,
} from '../src/types/booking.js';

interface ExtendedRequest extends IncomingMessage {
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, unknown>;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req: ExtendedRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function extractAction(req: ExtendedRequest): string {
  const paramAction = req.params?.action;
  if (typeof paramAction === 'string' && paramAction.trim()) {
    return paramAction.trim();
  }
  const queryAction = req.query?.action;
  if (typeof queryAction === 'string' && queryAction.trim()) {
    return queryAction.trim();
  }
  if (Array.isArray(queryAction) && typeof queryAction[0] === 'string' && queryAction[0].trim()) {
    return queryAction[0].trim();
  }
  const urlPath = (req.url || '').split('?')[0];
  const segments = urlPath.split('/').filter(Boolean);
  return segments[segments.length - 1] || '';
}

function extractQueryParam(req: ExtendedRequest, key: string): string | undefined {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return fromQuery.trim();
  }
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string' && fromQuery[0].trim()) {
    return fromQuery[0].trim();
  }
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    const val = parsed.searchParams.get(key);
    return val ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

function resolveEnvMode(raw: unknown): EnvironmentMode {
  return raw === 'DEPLOYMENT' ? 'DEPLOYMENT' : 'TESTING';
}

function resolveRequestEnvironment(
  raw: unknown,
  claims?: SessionClaims | null
): EnvironmentMode {
  if (isDeploymentRuntime()) {
    return 'DEPLOYMENT';
  }
  if (claims) {
    return resolveEnvMode(claims.environment);
  }
  return resolveEnvMode(raw);
}

function getISTClockNow(): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const pick = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const hourNum = Number(pick('hour')) % 24;
  const minNum = Number(pick('minute'));
  return {
    date: `${pick('year')}-${pick('month')}-${pick('day')}`,
    minutes: hourNum * 60 + minNum,
  };
}

function parseTimeToMinutes(hhmm: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

function minutesToHHMM(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatSlotWindowReadable(startTime: string, endTime: string, date: string): string {
  return `${date} (${startTime}–${endTime} IST)`;
}

function generateBookingVerificationRef(bookingId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < bookingId.length; i++) {
    hash ^= bookingId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const token = (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `AICR-VERIFY/${bookingId}/${token}`;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function makeShortId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

function isMissingSchemaTableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('schema cache') ||
    msg.includes('does not exist') ||
    msg.includes('pgrst205') ||
    msg.includes('42p01')
  );
}

function verifyStoredPasswordOnServer(password: string, storedHash: string): boolean {
  if (!password || !storedHash) return false;
  if (storedHash.startsWith('scrypt$')) {
    return verifyPasswordScrypt(password, storedHash);
  }
  // Support pbkdf2_sha256$<iterations>$<saltHex>$<hashHex> for seamless migration
  const parts = storedHash.split('$');
  if (parts.length === 4 && parts[0] === 'pbkdf2_sha256') {
    const iterations = Number(parts[1]);
    const salt = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 1000 || !salt || !expectedHex) {
      return false;
    }
    try {
      const derived = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  return false;
}

const fallbackAuditLogsByEnv = new Map<EnvironmentMode, AuditLogEntry[]>();
const fallbackEmailLogsByEnv = new Map<EnvironmentMode, EmailDispatchLogEntry[]>();

const OTP_EXPIRY_SECONDS = 300; // 5 minutes
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_WINDOW_MS = 15 * 60 * 1000;
const OTP_MAX_REQUESTS_PER_EMAIL = 5;
const OTP_MAX_SEND_PER_IP = 15;
const OTP_MAX_VERIFY_PER_IP = 35;

const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS_PER_IP = 40;
const LOGIN_MAX_FAILURES_PER_ACCOUNT = 10;

const ipRateBuckets = new Map<string, number[]>();
const loginFailureBuckets = new Map<string, number[]>();
const emailOtpSendTimestamps = new Map<string, number[]>();
const consumedOtpIds = new Set<string>();

function validateStrongStartupPassword(password: string): string | null {
  if (password.length < 10) {
    return 'New password must be at least 10 characters long.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'New password must include at least one letter and one number.';
  }
  return null;
}

function getClientIp(req: ExtendedRequest): string {
  const xff = req.headers['x-forwarded-for'];
  const first = Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff.split(',')[0] : '';
  const raw = (first || req.socket?.remoteAddress || 'unknown').trim();
  return raw || 'unknown';
}

function consumeSlidingWindowLimit(
  store: Map<string, number[]>,
  key: string,
  windowMs: number,
  maxRequests: number,
  recordHit = true
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (store.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    store.set(key, recent);
    return { allowed: false, retryAfterSeconds };
  }
  if (recordHit) {
    recent.push(now);
  }
  store.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function recordEmailOtpSendTimestamp(envMode: EnvironmentMode, email: string): void {
  const key = `${envMode}:verify_email:${email.trim().toLowerCase()}`;
  const now = Date.now();
  const cutoff = now - OTP_RATE_WINDOW_MS;
  const recent = (emailOtpSendTimestamps.get(key) ?? []).filter((ts) => ts > cutoff);
  recent.push(now);
  emailOtpSendTimestamps.set(key, recent);
}

function getEmailOtpCooldownAndQuota(
  envMode: EnvironmentMode,
  email: string,
  recentDbCreatedAtIso: string[]
): { cooldownSeconds: number; rateLimited: boolean; retryAfterSeconds: number } {
  const key = `${envMode}:verify_email:${email.trim().toLowerCase()}`;
  const now = Date.now();
  const cutoff = now - OTP_RATE_WINDOW_MS;
  const memTimes = (emailOtpSendTimestamps.get(key) ?? []).filter((ts) => ts > cutoff);
  const dbTimes = recentDbCreatedAtIso
    .map((iso) => Date.parse(iso))
    .filter((ts) => Number.isFinite(ts) && ts > cutoff);
  const merged = Array.from(new Set([...memTimes, ...dbTimes])).sort((a, b) => b - a);
  const latest = merged[0];
  if (latest) {
    const elapsedMs = now - latest;
    const cooldownMs = OTP_RESEND_COOLDOWN_SECONDS * 1000;
    if (elapsedMs < cooldownMs) {
      return {
        cooldownSeconds: Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000)),
        rateLimited: false,
        retryAfterSeconds: Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000)),
      };
    }
  }
  if (merged.length >= OTP_MAX_REQUESTS_PER_EMAIL) {
    const oldest = merged[merged.length - 1] ?? now;
    return {
      cooldownSeconds: 0,
      rateLimited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + OTP_RATE_WINDOW_MS - now) / 1000)),
    };
  }
  return { cooldownSeconds: 0, rateLimited: false, retryAfterSeconds: 0 };
}

function recordFallbackAuditLog(envMode: EnvironmentMode, entry: AuditLogEntry): void {
  const existing = fallbackAuditLogsByEnv.get(envMode) ?? [];
  existing.unshift(entry);
  if (existing.length > 250) {
    existing.length = 250;
  }
  fallbackAuditLogsByEnv.set(envMode, existing);
}

function recordFallbackEmailLog(envMode: EnvironmentMode, entry: EmailDispatchLogEntry): void {
  const existing = fallbackEmailLogsByEnv.get(envMode) ?? [];
  existing.unshift(entry);
  if (existing.length > 250) {
    existing.length = 250;
  }
  fallbackEmailLogsByEnv.set(envMode, existing);
}

async function safeRecordEmailLog(
  envMode: EnvironmentMode,
  recipient: string,
  eventType: EmailEventType,
  subject: string,
  deliveryStatus: 'sent' | 'queued_preview' | 'failed',
  detail?: string
): Promise<void> {
  const logEntry: EmailDispatchLogEntry = {
    id: makeShortId('EML'),
    timestamp: new Date().toISOString(),
    recipient: recipient.trim().toLowerCase(),
    eventType,
    subject,
    deliveryStatus,
    detail,
  };
  if (!isSupabaseConfigured()) {
    recordFallbackEmailLog(envMode, logEntry);
    return;
  }
  try {
    await supabaseDbService.createEmailLog(envMode, logEntry);
  } catch (err) {
    if (isMissingSchemaTableError(err)) {
      recordFallbackEmailLog(envMode, logEntry);
      return;
    }
    console.error('Failed to persist Supabase email log:', err);
  }
}

async function safeAppendAuditLog(envMode: EnvironmentMode, entry: AuditLogEntry): Promise<void> {
  if (!isSupabaseConfigured()) {
    recordFallbackAuditLog(envMode, entry);
    return;
  }
  try {
    await supabaseDbService.appendAuditLog(envMode, entry);
  } catch (err) {
    if (isMissingSchemaTableError(err)) {
      recordFallbackAuditLog(envMode, entry);
      return;
    }
    console.error('Failed to persist Supabase audit log:', err);
  }
}

const DEFAULT_SUPER_ADMIN_EMAIL = 'raiseaic@gmail.com';
const fallbackSuperAdminsByEnv = new Map<EnvironmentMode, StoredAdminRecord>();

function getDesignatedSuperAdminEmail(): string {
  const configured = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (configured && isValidEmail(configured)) {
    return configured;
  }
  return DEFAULT_SUPER_ADMIN_EMAIL;
}

function getConfiguredInitialAdminPassword(): string {
  return process.env.ADMIN_INITIAL_PASSWORD?.trim() || '';
}

function deriveAdminUsername(email: string): string {
  const localPart = email.split('@')[0] || 'raiseaic';
  return localPart.replace(/[^a-z0-9._-]/gi, '').toLowerCase() || 'raiseaic';
}

function toPublicAdminProfile(admin: StoredAdminRecord) {
  return {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    username: admin.username,
    title: admin.title,
    isSuperAdmin: admin.isSuperAdmin === true,
    mustChangePassword: Boolean(admin.mustChangePassword),
  };
}

function createInitialSuperAdminRecord(
  email: string,
  passwordHash: string,
  mustChangePassword: boolean
): StoredAdminRecord {
  return {
    id: 'adm-01',
    name: 'AIC RAISE Super Admin',
    email,
    username: deriveAdminUsername(email),
    passwordHash,
    title: 'Super Administrator',
    isSuperAdmin: true,
    mustChangePassword,
  };
}

async function resolveSuperAdminStoreState(envMode: EnvironmentMode): Promise<{
  storage: 'supabase' | 'memory';
  existingSuperAdmin: StoredAdminRecord | null;
}> {
  if (isSupabaseConfigured()) {
    try {
      const existingSuperAdmin = await supabaseDbService.findSuperAdmin(envMode);
      return { storage: 'supabase', existingSuperAdmin };
    } catch (err) {
      if (!isMissingSchemaTableError(err)) {
        throw err;
      }
    }
  }
  return {
    storage: 'memory',
    existingSuperAdmin: fallbackSuperAdminsByEnv.get(envMode) ?? null,
  };
}

async function findStoredAdminByIdentifier(
  envMode: EnvironmentMode,
  identifier: string
): Promise<{ storage: 'supabase' | 'memory'; admin: StoredAdminRecord | null }> {
  const cleanId = identifier.trim().toLowerCase();
  if (isSupabaseConfigured()) {
    try {
      const admin = await supabaseDbService.findAdminForAuth(envMode, cleanId);
      return { storage: 'supabase', admin };
    } catch (err) {
      if (!isMissingSchemaTableError(err)) {
        throw err;
      }
    }
  }
  const mem = fallbackSuperAdminsByEnv.get(envMode) ?? null;
  if (
    mem &&
    (mem.email.toLowerCase() === cleanId ||
      mem.username.toLowerCase() === cleanId ||
      mem.id.toLowerCase() === cleanId)
  ) {
    return { storage: 'memory', admin: mem };
  }
  return { storage: 'memory', admin: null };
}

async function authenticateSuperAdmin(
  envMode: EnvironmentMode,
  identifier: string,
  password: string
): Promise<{
  ok: boolean;
  setupRequired?: boolean;
  designatedEmail?: string;
  admin?: ReturnType<typeof toPublicAdminProfile>;
}> {
  const cleanId = identifier.trim().toLowerCase();
  if (!cleanId || !password) return { ok: false };

  const designatedEmail = getDesignatedSuperAdminEmail();
  const configuredInitialPassword = getConfiguredInitialAdminPassword();

  const { storage, admin: matchingAdmin } = await findStoredAdminByIdentifier(envMode, cleanId);

  // 1. If an admin record already exists for this identifier, verify ONLY against its stored hash.
  // Never overwrite an existing admin account or fall back to ADMIN_INITIAL_PASSWORD.
  if (matchingAdmin) {
    if (!verifyStoredPasswordOnServer(password, matchingAdmin.passwordHash)) {
      return { ok: false };
    }
    return {
      ok: true,
      admin: toPublicAdminProfile(matchingAdmin),
    };
  }

  // 2. Check if a Super Admin already exists in this environment; never create a duplicate.
  const storeState = await resolveSuperAdminStoreState(envMode);
  if (storeState.existingSuperAdmin) {
    return { ok: false };
  }

  // 3. No admin exists yet: ONLY the designated ADMIN_EMAIL may bootstrap initial Super Admin access.
  if (cleanId !== designatedEmail) {
    return { ok: false };
  }

  if (!configuredInitialPassword) {
    return { ok: false, setupRequired: true, designatedEmail };
  }

  if (!timingSafePasswordMatch(password, configuredInitialPassword)) {
    return { ok: false };
  }

  const initialRecord = createInitialSuperAdminRecord(
    designatedEmail,
    hashPasswordScrypt(password),
    true
  );

  if (storage === 'supabase' && storeState.storage === 'supabase') {
    const insertRes = await supabaseDbService.createInitialSuperAdminIfAbsent(envMode, initialRecord);
    if (!insertRes.existing) {
      return { ok: false };
    }
    if (!insertRes.created && !verifyStoredPasswordOnServer(password, insertRes.existing.passwordHash)) {
      return { ok: false };
    }
    return {
      ok: true,
      admin: toPublicAdminProfile(insertRes.existing),
    };
  }

  if (!fallbackSuperAdminsByEnv.has(envMode)) {
    fallbackSuperAdminsByEnv.set(envMode, initialRecord);
  }
  const activeMem = fallbackSuperAdminsByEnv.get(envMode)!;
  if (!verifyStoredPasswordOnServer(password, activeMem.passwordHash)) {
    return { ok: false };
  }
  return {
    ok: true,
    admin: toPublicAdminProfile(activeMem),
  };
}

function buildAdminAuthPayload(
  envMode: EnvironmentMode,
  admin: ReturnType<typeof toPublicAdminProfile>
) {
  const issuedAt = new Date().toISOString();
  const mustChangePassword = Boolean(admin.mustChangePassword);
  const token = signSessionToken({
    userId: admin.id,
    role: 'admin',
    isSuperAdmin: admin.isSuperAdmin === true,
    mustChangePassword,
    displayName: admin.name,
    email: admin.email,
    organization: 'AIC RAISE Administration',
    environment: envMode,
  });

  return {
    token,
    requiresPasswordChange: mustChangePassword,
    session: {
      token: `sess_adm_${admin.id}_${Date.now()}`,
      role: 'admin' as const,
      userId: admin.id,
      displayName: admin.name,
      organization: 'AIC RAISE Administration',
      email: admin.email,
      environment: envMode,
      issuedAt,
      isSuperAdmin: admin.isSuperAdmin === true,
      mustChangePassword,
    },
    adminProfile: admin,
  };
}

export async function handleAuthRoute(req: ExtendedRequest, res: ServerResponse): Promise<void> {
  const action = extractAction(req);

  if (action === 'session') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const claims = verifySessionToken(req.headers.authorization);
    if (!claims) {
      sendJson(res, 401, { ok: false, error: 'Session token missing or expired.' });
      return;
    }

    const envMode = resolveRequestEnvironment(claims.environment, claims);
    try {
      if (claims.role === 'admin') {
        const lookup = await findStoredAdminByIdentifier(envMode, claims.email || claims.userId);
        if (isSupabaseConfigured() && !lookup.admin) {
          sendJson(res, 401, { ok: false, error: 'Administrator session is no longer valid.' });
          return;
        }
        const admin = lookup.admin;
        const mustChangePassword = Boolean(admin?.mustChangePassword ?? claims.mustChangePassword);
        const isSuperAdmin = Boolean(admin?.isSuperAdmin ?? claims.isSuperAdmin);
        sendJson(res, 200, {
          ok: true,
          deploymentLocked: isDeploymentRuntime(),
          requiresPasswordChange: mustChangePassword,
          session: {
            token: 'server-verified',
            role: 'admin',
            userId: admin?.id || claims.userId,
            displayName: admin?.name || claims.displayName || 'AIC RAISE Super Admin',
            organization: claims.organization || 'AIC RAISE Administration',
            email: admin?.email || claims.email,
            environment: envMode,
            issuedAt: new Date().toISOString(),
            isSuperAdmin,
            mustChangePassword,
          },
          adminProfile: admin ? toPublicAdminProfile(admin) : undefined,
        });
        return;
      }

      if (isSupabaseConfigured()) {
        if (envMode === 'DEPLOYMENT') {
          await supabaseDbService.syncAuthorizedStartupsInSupabase('DEPLOYMENT');
        }
        const tenant =
          (await supabaseDbService.getTenantById(envMode, claims.userId)) ||
          (claims.email ? await supabaseDbService.findTenantForAuth(envMode, claims.email) : null);

        if (!tenant) {
          sendJson(res, 401, { ok: false, error: 'Tenant account not found.' });
          return;
        }
        if (
          (!CONTROLLED_STARTUP_ACCESS_ENABLED && !tenant.emailVerified) ||
          tenant.status !== 'active' ||
          tenant.adminApprovalStatus !== 'approved' ||
          tenant.bookingAccessEnabled === false
        ) {
          sendJson(res, 403, {
            ok: false,
            error: 'Tenant access is pending approval, rejected, or deactivated.',
          });
          return;
        }

        const mustChangePassword = Boolean(tenant.mustChangePassword);
        sendJson(res, 200, {
          ok: true,
          deploymentLocked: isDeploymentRuntime(),
          requiresPasswordChange: mustChangePassword,
          session: {
            token: 'server-verified',
            role: 'tenant',
            userId: tenant.id,
            displayName: tenant.contactName,
            organization: tenant.companyName,
            email: tenant.email,
            environment: envMode,
            issuedAt: new Date().toISOString(),
            mustChangePassword,
          },
          tenantProfile: tenant,
        });
        return;
      }

      if (isDeploymentRuntime()) {
        sendJson(res, 503, {
          ok: false,
          error: 'Database backend is required in DEPLOYMENT runtime.',
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        deploymentLocked: false,
        session: {
          token: 'server-verified',
          role: 'tenant',
          userId: claims.userId,
          displayName: claims.displayName || claims.organization || 'Tenant Member',
          organization: claims.organization || 'AIC RAISE Tenant',
          email: claims.email,
          environment: envMode,
          issuedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify session.',
      });
    }
    return;
  }

  if (action === 'admin-status') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const envMode = resolveRequestEnvironment(extractQueryParam(req, 'env'));
    try {
      const designatedEmail = getDesignatedSuperAdminEmail();
      const initialPasswordConfigured = Boolean(getConfiguredInitialAdminPassword());
      const state = await resolveSuperAdminStoreState(envMode);
      const isInitialized = Boolean(state.existingSuperAdmin);
      sendJson(res, 200, {
        ok: true,
        environment: envMode,
        deploymentLocked: isDeploymentRuntime(),
        designatedEmail,
        isInitialized,
        initialPasswordConfigured,
        requiresFirstRunClaim: !isInitialized && !initialPasswordConfigured,
        schemaReady: state.storage === 'supabase',
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to check Super Admin status.',
      });
    }
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    return;
  }

  if (action === 'hash-password') {
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 6) {
      sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
      return;
    }
    const passwordHash = hashPasswordScrypt(password);
    sendJson(res, 200, { ok: true, passwordHash });
    return;
  }

  if (action === 'verify-password') {
    const password = typeof body.password === 'string' ? body.password : '';
    const passwordHash = typeof body.passwordHash === 'string' ? body.passwordHash : '';
    const valid = verifyStoredPasswordOnServer(password, passwordHash);
    sendJson(res, 200, { ok: true, valid });
    return;
  }

  if (action === 'admin-login') {
    const clientIp = getClientIp(req);
    const ipLimit = consumeSlidingWindowLimit(
      ipRateBuckets,
      `login_ip:${clientIp}`,
      LOGIN_RATE_WINDOW_MS,
      LOGIN_MAX_ATTEMPTS_PER_IP
    );
    if (!ipLimit.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        error: `Too many sign-in attempts. Please wait ${ipLimit.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    const identifier = typeof body.identifier === 'string' ? body.identifier.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const envMode = resolveRequestEnvironment(body.environment);

    if (!identifier || !password) {
      sendJson(res, 400, { ok: false, error: 'Enter both your Super Admin email and password.' });
      return;
    }

    const acctLimit = consumeSlidingWindowLimit(
      loginFailureBuckets,
      `login_fail:${envMode}:admin:${identifier}`,
      LOGIN_RATE_WINDOW_MS,
      LOGIN_MAX_FAILURES_PER_ACCOUNT,
      false
    );
    if (!acctLimit.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: acctLimit.retryAfterSeconds,
        error: `Too many failed sign-in attempts for this account. Please wait ${acctLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    try {
      const authRes = await authenticateSuperAdmin(envMode, identifier, password);
      if (authRes.setupRequired) {
        sendJson(res, 403, {
          ok: false,
          setupRequired: true,
          designatedEmail: authRes.designatedEmail,
          error:
            'Initial Super Admin password is not configured yet. Complete first-time setup or configure ADMIN_INITIAL_PASSWORD on the server.',
        });
        return;
      }

      if (!authRes.ok || !authRes.admin) {
        consumeSlidingWindowLimit(
          loginFailureBuckets,
          `login_fail:${envMode}:admin:${identifier}`,
          LOGIN_RATE_WINDOW_MS,
          LOGIN_MAX_FAILURES_PER_ACCOUNT,
          true
        );
        sendJson(res, 401, { ok: false, error: 'Invalid administrator credentials.' });
        return;
      }
      loginFailureBuckets.delete(`login_fail:${envMode}:admin:${identifier}`);

      const payload = buildAdminAuthPayload(envMode, authRes.admin);
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: payload.session.issuedAt,
        actorId: authRes.admin.id,
        actorName: authRes.admin.name,
        actorRole: 'admin',
        action: 'AUTH_SIGN_IN',
        targetType: 'session',
        targetId: authRes.admin.id,
        summary: `Super Admin signed in: ${authRes.admin.email}${
          payload.requiresPasswordChange ? ' (password change required)' : ''
        }`,
      });

      sendJson(res, 200, { ok: true, ...payload });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to authenticate Super Admin.',
      });
    }
    return;
  }

  if (action === 'bootstrap-super-admin') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const envMode = resolveRequestEnvironment(body.environment);
    const designatedEmail = getDesignatedSuperAdminEmail();

    if (getConfiguredInitialAdminPassword()) {
      sendJson(res, 403, {
        ok: false,
        error:
          'ADMIN_INITIAL_PASSWORD is configured on the server. Sign in with the configured initial password.',
      });
      return;
    }

    if (email !== designatedEmail) {
      sendJson(res, 403, {
        ok: false,
        error: `Only the designated Super Admin email (${designatedEmail}) can initialize Super Admin access.`,
      });
      return;
    }

    if (newPassword.length < 10) {
      sendJson(res, 400, {
        ok: false,
        error: 'Super Admin password must be at least 10 characters long.',
      });
      return;
    }

    try {
      const state = await resolveSuperAdminStoreState(envMode);
      if (state.existingSuperAdmin) {
        sendJson(res, 409, {
          ok: false,
          error: 'Super Admin account is already initialized and cannot be overwritten.',
        });
        return;
      }

      const initialRecord = createInitialSuperAdminRecord(
        designatedEmail,
        hashPasswordScrypt(newPassword),
        false
      );

      let activeRecord: StoredAdminRecord | null = null;
      if (state.storage === 'supabase') {
        const insertRes = await supabaseDbService.createInitialSuperAdminIfAbsent(
          envMode,
          initialRecord
        );
        if (!insertRes.created || !insertRes.existing) {
          sendJson(res, 409, {
            ok: false,
            error: 'Super Admin account is already initialized and cannot be overwritten.',
          });
          return;
        }
        activeRecord = insertRes.existing;
      } else {
        if (fallbackSuperAdminsByEnv.has(envMode)) {
          sendJson(res, 409, {
            ok: false,
            error: 'Super Admin account is already initialized and cannot be overwritten.',
          });
          return;
        }
        fallbackSuperAdminsByEnv.set(envMode, initialRecord);
        activeRecord = initialRecord;
      }

      const profile = toPublicAdminProfile(activeRecord);
      const payload = buildAdminAuthPayload(envMode, profile);
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: payload.session.issuedAt,
        actorId: profile.id,
        actorName: profile.name,
        actorRole: 'admin',
        action: 'AUTH_SIGN_IN',
        targetType: 'session',
        targetId: profile.id,
        summary: `Designated Super Admin account initialized: ${profile.email}`,
      });
      sendJson(res, 201, { ok: true, ...payload });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to initialize Super Admin account.',
      });
    }
    return;
  }

  if (action === 'change-admin-password') {
    const claims = verifySessionToken(req.headers.authorization);
    if (!claims) {
      sendJson(res, 401, { ok: false, error: 'Authentication token missing or expired.' });
      return;
    }
    if (claims.role !== 'admin' || claims.isSuperAdmin !== true) {
      sendJson(res, 403, {
        ok: false,
        error: 'Only the authenticated Super Administrator can change this password.',
      });
      return;
    }

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const envMode = resolveRequestEnvironment(body.environment, claims);

    if (!currentPassword || !newPassword) {
      sendJson(res, 400, { ok: false, error: 'Current password and new password are required.' });
      return;
    }
    if (newPassword.length < 10) {
      sendJson(res, 400, {
        ok: false,
        error: 'New Super Admin password must be at least 10 characters long.',
      });
      return;
    }
    if (newPassword === currentPassword) {
      sendJson(res, 400, {
        ok: false,
        error: 'New password must be different from your current password.',
      });
      return;
    }

    const configuredInitialPassword = getConfiguredInitialAdminPassword();
    if (
      configuredInitialPassword &&
      timingSafePasswordMatch(newPassword, configuredInitialPassword)
    ) {
      sendJson(res, 400, {
        ok: false,
        error: 'New password cannot reuse the initial bootstrap password.',
      });
      return;
    }

    try {
      const lookup = await findStoredAdminByIdentifier(envMode, claims.email || claims.userId);
      if (!lookup.admin) {
        sendJson(res, 404, { ok: false, error: 'Administrator account not found.' });
        return;
      }
      if (!verifyStoredPasswordOnServer(currentPassword, lookup.admin.passwordHash)) {
        sendJson(res, 401, { ok: false, error: 'Current password is incorrect.' });
        return;
      }

      const nextHash = hashPasswordScrypt(newPassword);
      if (lookup.storage === 'supabase') {
        const updated = await supabaseDbService.updateAdminPasswordHash(
          envMode,
          lookup.admin.id,
          nextHash,
          false
        );
        if (!updated) {
          sendJson(res, 500, { ok: false, error: 'Failed to update administrator password.' });
          return;
        }
      } else {
        fallbackSuperAdminsByEnv.set(envMode, {
          ...lookup.admin,
          passwordHash: nextHash,
          mustChangePassword: false,
        });
      }

      const updatedProfile = toPublicAdminProfile({
        ...lookup.admin,
        passwordHash: nextHash,
        mustChangePassword: false,
      });
      const payload = buildAdminAuthPayload(envMode, updatedProfile);

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: payload.session.issuedAt,
        actorId: updatedProfile.id,
        actorName: updatedProfile.name,
        actorRole: 'admin',
        action: 'ADMIN_PASSWORD_CHANGED',
        targetType: 'session',
        targetId: updatedProfile.id,
        summary: `Super Admin completed password update for ${updatedProfile.email}`,
      });

      sendJson(res, 200, { ok: true, ...payload });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update administrator password.',
      });
    }
    return;
  }

  if (action === 'change-tenant-password') {
    const claims = verifySessionToken(req.headers.authorization);
    if (!claims) {
      sendJson(res, 401, { ok: false, error: 'Authentication token missing or expired.' });
      return;
    }
    if (claims.role !== 'tenant') {
      sendJson(res, 403, {
        ok: false,
        error: 'Only authenticated startup accounts may use this endpoint.',
      });
      return;
    }

    const rateCheck = consumeSlidingWindowLimit(
      ipRateBuckets,
      `tenant_pw_change:${claims.userId}:${getClientIp(req)}`,
      LOGIN_RATE_WINDOW_MS,
      20
    );
    if (!rateCheck.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
        error: `Too many password update attempts. Please wait ${rateCheck.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword =
      typeof body.confirmPassword === 'string' ? body.confirmPassword : undefined;
    const envMode = resolveRequestEnvironment(body.environment, claims);

    if (!currentPassword || !newPassword) {
      sendJson(res, 400, {
        ok: false,
        error: 'Current temporary password and new password are required.',
      });
      return;
    }
    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      sendJson(res, 400, { ok: false, error: 'New password and confirmation do not match.' });
      return;
    }
    const policyErr = validateStrongStartupPassword(newPassword);
    if (policyErr) {
      sendJson(res, 400, { ok: false, error: policyErr });
      return;
    }
    if (newPassword === currentPassword) {
      sendJson(res, 400, {
        ok: false,
        error: 'New password must be different from your temporary password.',
      });
      return;
    }

    if (!isSupabaseConfigured()) {
      sendJson(res, 503, { ok: false, error: 'Authentication database is not configured.' });
      return;
    }

    try {
      const storedTenant = await supabaseDbService.findTenantForAuth(
        envMode,
        claims.email || claims.userId
      );
      if (!storedTenant) {
        sendJson(res, 404, { ok: false, error: 'Startup account not found.' });
        return;
      }
      if (
        storedTenant.status !== 'active' ||
        storedTenant.adminApprovalStatus !== 'approved' ||
        storedTenant.bookingAccessEnabled === false
      ) {
        sendJson(res, 403, {
          ok: false,
          error: 'This startup account is inactive or disabled.',
        });
        return;
      }
      if (!storedTenant.passwordHash || !verifyStoredPasswordOnServer(currentPassword, storedTenant.passwordHash)) {
        sendJson(res, 401, { ok: false, error: 'Current temporary password is incorrect.' });
        return;
      }

      const startupSpec = findAuthorizedStartupByEmail(storedTenant.email);
      const initialSecret = startupSpec ? resolveInitialStartupSecret(startupSpec) : '';
      if (initialSecret && timingSafePasswordMatch(newPassword, initialSecret)) {
        sendJson(res, 400, {
          ok: false,
          error: 'New password cannot reuse the temporary initial password.',
        });
        return;
      }

      const nextHash = hashPasswordScrypt(newPassword);
      const updatedTenant = await supabaseDbService.updateTenantPasswordById(
        envMode,
        storedTenant.id,
        nextHash,
        false
      );
      if (!updatedTenant) {
        sendJson(res, 500, { ok: false, error: 'Failed to update startup password.' });
        return;
      }

      const issuedAt = new Date().toISOString();
      const token = signSessionToken({
        userId: updatedTenant.id,
        role: 'tenant',
        isSuperAdmin: false,
        mustChangePassword: false,
        displayName: updatedTenant.contactName,
        email: updatedTenant.email,
        organization: updatedTenant.companyName,
        environment: envMode,
      });

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: issuedAt,
        actorId: updatedTenant.id,
        actorName: updatedTenant.contactName,
        actorRole: 'tenant',
        action: 'PASSWORD_RESET_COMPLETED',
        targetType: 'tenant',
        targetId: updatedTenant.id,
        summary: `Startup completed password update: ${updatedTenant.companyName}`,
        details: `Startup ID: ${updatedTenant.id} · Email: ${updatedTenant.email}`,
      });

      sendJson(res, 200, {
        ok: true,
        token,
        requiresPasswordChange: false,
        session: {
          token: `sess_ten_${updatedTenant.id}_${Date.now()}`,
          role: 'tenant',
          userId: updatedTenant.id,
          displayName: updatedTenant.contactName,
          organization: updatedTenant.companyName,
          email: updatedTenant.email,
          environment: envMode,
          issuedAt,
          mustChangePassword: false,
        },
        tenantProfile: updatedTenant,
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update startup password.',
      });
    }
    return;
  }

  if (action === 'issue-session') {
    const clientIp = getClientIp(req);
    const ipLimit = consumeSlidingWindowLimit(
      ipRateBuckets,
      `login_ip:${clientIp}`,
      LOGIN_RATE_WINDOW_MS,
      LOGIN_MAX_ATTEMPTS_PER_IP
    );
    if (!ipLimit.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        error: `Too many authentication attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.`,
      });
      return;
    }

    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const role = body.role === 'admin' ? 'admin' : body.role === 'tenant' ? 'tenant' : null;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const envMode = resolveRequestEnvironment(body.environment);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!role || !password) {
      sendJson(res, 401, { ok: false, error: 'Invalid credentials.' });
      return;
    }

    if (role === 'admin') {
      const authRes = await authenticateSuperAdmin(envMode, email || userId, password);
      if (authRes.setupRequired) {
        sendJson(res, 403, {
          ok: false,
          setupRequired: true,
          designatedEmail: authRes.designatedEmail,
          error: 'Initial Super Admin setup required before signing in.',
        });
        return;
      }
      if (!authRes.ok || !authRes.admin) {
        sendJson(res, 401, { ok: false, error: 'Invalid administrator credentials.' });
        return;
      }
      const payload = buildAdminAuthPayload(envMode, authRes.admin);
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: payload.session.issuedAt,
        actorId: authRes.admin.id,
        actorName: authRes.admin.name,
        actorRole: 'admin',
        action: 'AUTH_SIGN_IN',
        targetType: 'session',
        targetId: authRes.admin.id,
        summary: `Super Admin signed in: ${authRes.admin.email}`,
      });
      sendJson(res, 200, {
        ok: true,
        token: payload.token,
        requiresPasswordChange: payload.requiresPasswordChange,
      });
      return;
    }

    if (!isValidEmail(email)) {
      sendJson(res, 400, { ok: false, error: 'A valid registered startup email is required.' });
      return;
    }

    if (!isSupabaseConfigured()) {
      sendJson(res, 503, {
        ok: false,
        error: 'Database authentication backend is not configured.',
      });
      return;
    }

    try {
      if (envMode === 'DEPLOYMENT') {
        await supabaseDbService.syncAuthorizedStartupsInSupabase('DEPLOYMENT');
      }
      const remoteTenant = await supabaseDbService.findTenantForAuth(envMode, email);
      if (!remoteTenant || !remoteTenant.passwordHash || !verifyStoredPasswordOnServer(password, remoteTenant.passwordHash)) {
        sendJson(res, 401, { ok: false, error: 'Invalid tenant credentials.' });
        return;
      }
      if (
        (!CONTROLLED_STARTUP_ACCESS_ENABLED && !remoteTenant.emailVerified) ||
        remoteTenant.status !== 'active' ||
        remoteTenant.adminApprovalStatus !== 'approved' ||
        remoteTenant.bookingAccessEnabled !== true
      ) {
        sendJson(res, 403, {
          ok: false,
          error: 'Tenant account is not active or enabled for sign-in.',
        });
        return;
      }

      const mustChangePassword = Boolean(remoteTenant.mustChangePassword);
      const token = signSessionToken({
        userId: remoteTenant.id,
        role: 'tenant',
        isSuperAdmin: false,
        mustChangePassword,
        displayName: remoteTenant.contactName,
        email: remoteTenant.email,
        organization: remoteTenant.companyName,
        environment: envMode,
      });
      sendJson(res, 200, { ok: true, token, requiresPasswordChange: mustChangePassword });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify tenant session.',
      });
    }
    return;
  }

  if (action === 'tenant-login') {
    const clientIp = getClientIp(req);
    const ipLimit = consumeSlidingWindowLimit(
      ipRateBuckets,
      `login_ip:${clientIp}`,
      LOGIN_RATE_WINDOW_MS,
      LOGIN_MAX_ATTEMPTS_PER_IP
    );
    if (!ipLimit.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        error: `Too many sign-in attempts from this network. Please wait ${ipLimit.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    const identifier = typeof body.identifier === 'string' ? body.identifier.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const envMode = resolveRequestEnvironment(body.environment);

    if (!identifier || !password) {
      sendJson(res, 400, { ok: false, error: 'Enter both your registered startup email and password.' });
      return;
    }

    if (!isValidEmail(identifier)) {
      sendJson(res, 400, { ok: false, error: 'Enter a valid registered startup email address.' });
      return;
    }

    const acctKey = `login_fail:${envMode}:tenant:${identifier}`;
    const acctLimit = consumeSlidingWindowLimit(
      loginFailureBuckets,
      acctKey,
      LOGIN_RATE_WINDOW_MS,
      LOGIN_MAX_FAILURES_PER_ACCOUNT,
      false
    );
    if (!acctLimit.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: acctLimit.retryAfterSeconds,
        error: `Too many failed sign-in attempts. Please wait ${acctLimit.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    if (!isSupabaseConfigured()) {
      sendJson(res, 503, {
        ok: false,
        error: 'Database authentication backend is not configured.',
      });
      return;
    }

    try {
      if (envMode === 'DEPLOYMENT') {
        await supabaseDbService.syncAuthorizedStartupsInSupabase('DEPLOYMENT');
      }

      const storedTenant = await supabaseDbService.findTenantForAuth(envMode, identifier);
      if (!storedTenant) {
        consumeSlidingWindowLimit(
          loginFailureBuckets,
          acctKey,
          LOGIN_RATE_WINDOW_MS,
          LOGIN_MAX_FAILURES_PER_ACCOUNT,
          true
        );
        sendJson(res, 401, {
          ok: false,
          error: 'Startup account is not provisioned in the active environment.',
        });
        return;
      }

      if (!storedTenant.passwordHash) {
        sendJson(res, 403, {
          ok: false,
          error:
            'Initial temporary password has not been configured on the server for this startup account. Contact AIC RAISE administration.',
        });
        return;
      }

      if (!verifyStoredPasswordOnServer(password, storedTenant.passwordHash)) {
        consumeSlidingWindowLimit(
          loginFailureBuckets,
          acctKey,
          LOGIN_RATE_WINDOW_MS,
          LOGIN_MAX_FAILURES_PER_ACCOUNT,
          true
        );
        sendJson(res, 401, {
          ok: false,
          error: 'Invalid email or password.',
        });
        return;
      }

      loginFailureBuckets.delete(acctKey);

      if (!CONTROLLED_STARTUP_ACCESS_ENABLED && !storedTenant.emailVerified) {
        sendJson(res, 403, {
          ok: false,
          needsEmailVerification: true,
          verificationEmail: storedTenant.email,
          error: 'Please verify your official company email address before signing in.',
        });
        return;
      }

      if (
        storedTenant.status === 'pending_approval' ||
        storedTenant.adminApprovalStatus === 'pending'
      ) {
        sendJson(res, 403, {
          ok: false,
          error:
            'Your registration request is currently Pending Approval. Please wait for a Super Administrator to approve your account.',
        });
        return;
      }

      if (
        storedTenant.status === 'rejected' ||
        storedTenant.adminApprovalStatus === 'rejected'
      ) {
        sendJson(res, 403, {
          ok: false,
          error:
            'Your registration request was not approved by AIC RAISE administration. Contact support for details.',
        });
        return;
      }

      if (
        storedTenant.status !== 'active' ||
        storedTenant.adminApprovalStatus !== 'approved' ||
        storedTenant.bookingAccessEnabled !== true
      ) {
        sendJson(res, 403, {
          ok: false,
          error: 'This startup account is inactive or booking access is disabled. Contact AIC RAISE administration.',
        });
        return;
      }

      const issuedAt = new Date().toISOString();
      const mustChangePassword = Boolean(storedTenant.mustChangePassword);
      const token = signSessionToken({
        userId: storedTenant.id,
        role: 'tenant',
        isSuperAdmin: false,
        mustChangePassword,
        displayName: storedTenant.contactName,
        email: storedTenant.email,
        organization: storedTenant.companyName,
        environment: envMode,
      });

      const { passwordHash: _removed, ...safeTenant } = storedTenant;
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: issuedAt,
        actorId: storedTenant.id,
        actorName: storedTenant.contactName,
        actorRole: 'tenant',
        action: 'AUTH_SIGN_IN',
        targetType: 'session',
        targetId: storedTenant.id,
        summary: `Tenant signed in: ${storedTenant.companyName}${
          mustChangePassword ? ' (temporary password change required)' : ''
        }`,
        details: `Startup ID: ${storedTenant.id} · Email: ${storedTenant.email}`,
      });

      sendJson(res, 200, {
        ok: true,
        token,
        requiresPasswordChange: mustChangePassword,
        session: {
          token: `sess_ten_${storedTenant.id}_${Date.now()}`,
          role: 'tenant',
          userId: storedTenant.id,
          displayName: storedTenant.contactName,
          organization: storedTenant.companyName,
          email: storedTenant.email,
          environment: envMode,
          issuedAt,
          mustChangePassword,
        },
        tenantProfile: safeTenant,
      });
    } catch (err) {
      if (isMissingSchemaTableError(err)) {
        sendJson(res, 503, {
          ok: false,
          schemaNotReady: true,
          error: 'Database schema is not initialized yet.',
        });
        return;
      }
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to authenticate tenant against database.',
      });
    }
    return;
  }

  if (action === 'send-registration-otp' || action === 'send-verification') {
    if (CONTROLLED_STARTUP_ACCESS_ENABLED) {
      sendJson(res, 403, {
        ok: false,
        registrationDisabled: true,
        otpTemporarilyDisabled: true,
        error:
          'Public startup self-registration and email OTP verification are temporarily disabled during controlled onboarding.',
      });
      return;
    }
    const isFullRegistrationSend = action === 'send-registration-otp';
    const email = (
      typeof body.officialEmail === 'string'
        ? body.officialEmail
        : typeof body.email === 'string'
          ? body.email
          : ''
    )
      .trim()
      .toLowerCase();
    const companyName =
      typeof body.companyName === 'string' ? body.companyName.trim() : isFullRegistrationSend ? '' : 'Startup Team';
    const contactName = (
      typeof body.contactPersonName === 'string'
        ? body.contactPersonName
        : typeof body.contactName === 'string'
          ? body.contactName
          : isFullRegistrationSend
            ? ''
            : 'Member'
    ).trim();
    const companyType = typeof body.companyType === 'string' ? body.companyType.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    const acceptTerms = body.acceptTerms === true;
    const registrationSessionId =
      typeof body.registrationSessionId === 'string' ? body.registrationSessionId.trim() : '';
    const envMode = resolveRequestEnvironment(body.environment);

    const ipCheck = consumeSlidingWindowLimit(
      ipRateBuckets,
      `otp_send:${getClientIp(req)}`,
      OTP_RATE_WINDOW_MS,
      OTP_MAX_SEND_PER_IP
    );
    if (!ipCheck.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: ipCheck.retryAfterSeconds,
        error: `Too many OTP requests from this network. Please wait ${ipCheck.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    if (isFullRegistrationSend) {
      if (contactName.length < 2) {
        sendJson(res, 400, { ok: false, error: 'Enter your full name.' });
        return;
      }
      if (companyName.length < 2) {
        sendJson(res, 400, { ok: false, error: 'Enter a valid Company / Startup Name.' });
        return;
      }
      if (!companyType) {
        sendJson(res, 400, { ok: false, error: 'Select a Company Type.' });
        return;
      }
      if (password.length < 8) {
        sendJson(res, 400, { ok: false, error: 'Password must be at least 8 characters long.' });
        return;
      }
      if (password !== confirmPassword) {
        sendJson(res, 400, { ok: false, error: 'Password and Confirm Password do not match.' });
        return;
      }
      if (!acceptTerms) {
        sendJson(res, 400, {
          ok: false,
          error: 'You must accept the Terms and Conditions to continue.',
        });
        return;
      }
      if (registrationSessionId.length < 8) {
        sendJson(res, 400, {
          ok: false,
          error: 'Missing or invalid registration session identifier. Please refresh and try again.',
        });
        return;
      }
    }

    if (!isValidEmail(email)) {
      sendJson(res, 400, { ok: false, error: 'Enter a valid official company email address.' });
      return;
    }
    if (email === getDesignatedSuperAdminEmail()) {
      sendJson(res, 403, {
        ok: false,
        error:
          'This email is reserved for the designated AIC RAISE Super Administrator account and cannot be used for public tenant registration.',
      });
      return;
    }

    try {
      if (isSupabaseConfigured()) {
        try {
          const [existingTenant, existingReq] = await Promise.all([
            supabaseDbService.findActiveOrPendingTenantByEmail(envMode, email),
            supabaseDbService.findActiveOrPendingRegistrationByEmail(envMode, email),
          ]);
          if (existingTenant || existingReq) {
            sendJson(res, 409, {
              ok: false,
              error:
                'A tenant account or pending registration request with this official email already exists.',
            });
            return;
          }

          if (companyName && companyName !== 'Startup Team' && companyName !== 'AIC RAISE Tenant') {
            const existingCompany = await supabaseDbService.findActiveOrPendingTenantByCompany(
              envMode,
              companyName
            );
            if (existingCompany) {
              sendJson(res, 409, {
                ok: false,
                error:
                  'A registration for this Company / Startup Name already exists or is pending approval.',
              });
              return;
            }
          }

          const windowStartIso = new Date(Date.now() - OTP_RATE_WINDOW_MS).toISOString();
          const recentOtps = await supabaseDbService.listRecentOtpVerifications(
            envMode,
            email,
            'verify_email',
            windowStartIso
          );
          const successfulOrActiveOtps = recentOtps.filter((r) => r.status !== 'failed');
          const quota = getEmailOtpCooldownAndQuota(
            envMode,
            email,
            successfulOrActiveOtps.map((r) => r.createdAt)
          );
          if (quota.cooldownSeconds > 0) {
            sendJson(res, 429, {
              ok: false,
              cooldownSeconds: quota.cooldownSeconds,
              retryAfterSeconds: quota.cooldownSeconds,
              error: `Please wait ${quota.cooldownSeconds} seconds before requesting another OTP.`,
            });
            return;
          }
          if (quota.rateLimited) {
            sendJson(res, 429, {
              ok: false,
              retryAfterSeconds: quota.retryAfterSeconds,
              error:
                'Maximum OTP requests reached for this email address. Please try again in 15 minutes.',
            });
            return;
          }

          await supabaseDbService.expirePendingOtpsForEmail(envMode, email, 'verify_email');

          const code = generateOtpCode();
          const otpId = makeShortId('OTP');
          const expUnix = Math.floor(Date.now() / 1000) + OTP_EXPIRY_SECONDS;
          const expiresAt = new Date(expUnix * 1000).toISOString();
          const createdAt = new Date().toISOString();
          const otpHash = hashOtpCode('verify_email', email, otpId, code, registrationSessionId);

          await supabaseDbService.recordOtpVerification(envMode, {
            id: otpId,
            email,
            purpose: 'verify_email',
            otpHash,
            status: 'pending',
            attempts: 0,
            expiresAt,
            createdAt,
          });

          const verifyToken = signOtpChallengeRef({
            otpId,
            email,
            purpose: 'verify_email',
            ...(registrationSessionId ? { sessionId: registrationSessionId } : {}),
            exp: expUnix,
          });

          const emailRes = await sendTransactionalEmail({
            to: email,
            eventType: 'registration_verification',
            data: {
              companyName: companyName || 'Startup Team',
              contactName: contactName || 'Member',
              code,
            },
          });

          await safeRecordEmailLog(
            envMode,
            email,
            'registration_verification',
            emailRes.subject,
            emailRes.deliveryStatus,
            emailRes.detail
          );

          if (!emailRes.ok) {
            await supabaseDbService.updateOtpVerification(envMode, otpId, { status: 'failed' });
            sendJson(res, 502, {
              ok: false,
              cooldownSeconds: 0,
              deliveryStatus: emailRes.deliveryStatus,
              providerStatus: emailRes.providerStatus,
              provider: emailRes.provider,
              error:
                emailRes.detail ||
                'Unable to dispatch verification OTP email via mail provider. Please verify email settings and try again.',
            });
            return;
          }

          recordEmailOtpSendTimestamp(envMode, email);
          sendJson(res, 200, {
            ok: true,
            verifyToken,
            expiresAt,
            expiresInSeconds: OTP_EXPIRY_SECONDS,
            cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
            ...(registrationSessionId ? { registrationSessionId } : {}),
            deliveryStatus: emailRes.deliveryStatus,
            providerStatus: emailRes.providerStatus,
            messageId: emailRes.messageId,
            provider: emailRes.provider,
            detail: emailRes.detail,
          });
          return;
        } catch (dbErr) {
          if (!isMissingSchemaTableError(dbErr)) {
            throw dbErr;
          }
          // Fall through to stateless HMAC OTP challenge if Supabase schema tables are not yet applied
        }
      }

      const memQuota = getEmailOtpCooldownAndQuota(envMode, email, []);
      if (memQuota.cooldownSeconds > 0) {
        sendJson(res, 429, {
          ok: false,
          cooldownSeconds: memQuota.cooldownSeconds,
          retryAfterSeconds: memQuota.cooldownSeconds,
          error: `Please wait ${memQuota.cooldownSeconds} seconds before requesting another OTP.`,
        });
        return;
      }
      if (memQuota.rateLimited) {
        sendJson(res, 429, {
          ok: false,
          retryAfterSeconds: memQuota.retryAfterSeconds,
          error: 'Maximum OTP requests reached for this email address. Please try again later.',
        });
        return;
      }

      const challenge = createOtpChallenge(
        email,
        'verify_email',
        OTP_EXPIRY_SECONDS,
        registrationSessionId
      );
      const emailRes = await sendTransactionalEmail({
        to: email,
        eventType: 'registration_verification',
        data: {
          companyName: companyName || 'Startup Team',
          contactName: contactName || 'Member',
          code: challenge.code,
        },
      });

      if (!emailRes.ok) {
        sendJson(res, 502, {
          ok: false,
          cooldownSeconds: 0,
          deliveryStatus: emailRes.deliveryStatus,
          providerStatus: emailRes.providerStatus,
          provider: emailRes.provider,
          error: emailRes.detail || 'Unable to dispatch verification OTP email.',
        });
        return;
      }

      recordEmailOtpSendTimestamp(envMode, email);
      sendJson(res, 200, {
        ok: true,
        verifyToken: challenge.token,
        expiresAt: challenge.expiresAt,
        expiresInSeconds: OTP_EXPIRY_SECONDS,
        cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
        ...(registrationSessionId ? { registrationSessionId } : {}),
        deliveryStatus: emailRes.deliveryStatus,
        providerStatus: emailRes.providerStatus,
        messageId: emailRes.messageId,
        provider: emailRes.provider,
        detail: emailRes.detail,
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to send OTP verification code.',
      });
    }
    return;
  }

  if (action === 'verify-registration-otp' || action === 'verify-email') {
    if (CONTROLLED_STARTUP_ACCESS_ENABLED) {
      sendJson(res, 403, {
        ok: false,
        registrationDisabled: true,
        otpTemporarilyDisabled: true,
        error:
          'Public startup self-registration and email OTP verification are temporarily disabled during controlled onboarding.',
      });
      return;
    }
    const isFullRegistrationVerify = action === 'verify-registration-otp';
    const email = (
      typeof body.officialEmail === 'string'
        ? body.officialEmail
        : typeof body.email === 'string'
          ? body.email
          : ''
    )
      .trim()
      .toLowerCase();
    const code = (typeof body.otp === 'string' ? body.otp : typeof body.code === 'string' ? body.code : '').trim();
    const verifyToken = typeof body.verifyToken === 'string' ? body.verifyToken.trim() : '';
    const registrationSessionId =
      typeof body.registrationSessionId === 'string' ? body.registrationSessionId.trim() : '';
    const envMode = resolveRequestEnvironment(body.environment);

    const ipCheck = consumeSlidingWindowLimit(
      ipRateBuckets,
      `otp_verify:${getClientIp(req)}`,
      OTP_RATE_WINDOW_MS,
      OTP_MAX_VERIFY_PER_IP
    );
    if (!ipCheck.allowed) {
      sendJson(res, 429, {
        ok: false,
        retryAfterSeconds: ipCheck.retryAfterSeconds,
        error: `Too many OTP verification attempts. Please wait ${ipCheck.retryAfterSeconds} seconds.`,
      });
      return;
    }

    if (isFullRegistrationVerify && registrationSessionId.length < 8) {
      sendJson(res, 400, {
        ok: false,
        error: 'Missing or invalid registration session identifier.',
      });
      return;
    }

    if (!isValidEmail(email) || !/^\d{6}$/.test(code) || !verifyToken) {
      sendJson(res, 400, {
        ok: false,
        error: 'Valid email, 6-digit verification code, and challenge token are required.',
      });
      return;
    }

    try {
      const ref = verifyOtpChallengeRef(verifyToken, true);
      if (ref && isSupabaseConfigured()) {
        if (ref.email !== email || ref.purpose !== 'verify_email') {
          sendJson(res, 400, { ok: false, error: 'Verification challenge does not match this email address.' });
          return;
        }
        if ((ref.sessionId || '') !== registrationSessionId) {
          sendJson(res, 400, {
            ok: false,
            error: 'Verification challenge does not match the active registration session.',
          });
          return;
        }

        const otpRec = await supabaseDbService.getOtpVerificationById(envMode, ref.otpId);
        if (!otpRec || otpRec.email !== email || otpRec.purpose !== 'verify_email') {
          sendJson(res, 400, { ok: false, error: 'Verification challenge record not found.' });
          return;
        }

        if (
          otpRec.status === 'verified' ||
          otpRec.otpHash.startsWith('CONSUMED:') ||
          consumedOtpIds.has(otpRec.id)
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'This verification code has already been used. Request a new code if needed.',
          });
          return;
        }

        if (
          otpRec.status === 'expired' ||
          Date.now() > Date.parse(otpRec.expiresAt) ||
          ref.exp < Math.floor(Date.now() / 1000)
        ) {
          await supabaseDbService.updateOtpVerification(envMode, otpRec.id, { status: 'expired' });
          sendJson(res, 400, {
            ok: false,
            error: 'Verification code has expired. Please request a new code.',
          });
          return;
        }

        if (otpRec.status === 'failed' || otpRec.attempts >= OTP_MAX_ATTEMPTS) {
          await supabaseDbService.updateOtpVerification(envMode, otpRec.id, { status: 'failed' });
          sendJson(res, 429, {
            ok: false,
            error: 'Maximum verification attempts exceeded. Please request a new 6-digit code.',
          });
          return;
        }

        const nextAttempts = otpRec.attempts + 1;
        const valid = verifyOtpHash(
          'verify_email',
          email,
          otpRec.id,
          code,
          otpRec.otpHash,
          registrationSessionId
        );
        if (!valid) {
          const lockedOut = nextAttempts >= OTP_MAX_ATTEMPTS;
          await supabaseDbService.updateOtpVerification(envMode, otpRec.id, {
            attempts: nextAttempts,
            status: lockedOut ? 'failed' : 'pending',
          });
          if (lockedOut) {
            sendJson(res, 429, {
              ok: false,
              attemptsRemaining: 0,
              error: 'Maximum verification attempts exceeded. Please request a new 6-digit code.',
            });
            return;
          }
          sendJson(res, 400, {
            ok: false,
            attemptsRemaining: OTP_MAX_ATTEMPTS - nextAttempts,
            error: `Invalid verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempt(s) remaining.`,
          });
          return;
        }

        await supabaseDbService.updateOtpVerification(envMode, otpRec.id, {
          attempts: nextAttempts,
          status: 'verified',
          verifiedAt: new Date().toISOString(),
        });

        const verifiedProofToken = signVerifiedEmailProof(
          email,
          otpRec.id,
          'verify_email',
          1800,
          registrationSessionId
        );
        sendJson(res, 200, {
          ok: true,
          verified: true,
          emailVerified: true,
          verifiedProofToken,
          ...(registrationSessionId ? { registrationSessionId } : {}),
        });
        return;
      }

      const valid = verifyOtpChallenge(email, 'verify_email', code, verifyToken, registrationSessionId);
      if (!valid) {
        sendJson(res, 400, { ok: false, error: 'Invalid or expired verification code.' });
        return;
      }
      const verifiedProofToken = signVerifiedEmailProof(
        email,
        'local-hmac',
        'verify_email',
        1800,
        registrationSessionId
      );
      sendJson(res, 200, {
        ok: true,
        verified: true,
        emailVerified: true,
        verifiedProofToken,
        ...(registrationSessionId ? { registrationSessionId } : {}),
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify OTP code.',
      });
    }
    return;
  }

  if (action === 'submit-registration') {
    if (CONTROLLED_STARTUP_ACCESS_ENABLED) {
      sendJson(res, 403, {
        ok: false,
        registrationDisabled: true,
        error:
          'Public startup self-registration is temporarily disabled. Only authorized startups may access the portal.',
      });
      return;
    }
    // Strictly block public self-assignment of admin privilege or auto-approval
    if (
      body.role !== undefined ||
      body.isSuperAdmin !== undefined ||
      body.status !== undefined ||
      body.adminApprovalStatus !== undefined ||
      body.bookingAccessEnabled !== undefined
    ) {
      sendJson(res, 403, {
        ok: false,
        error: 'Public registration cannot specify account roles or approval status.',
      });
      return;
    }

    const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
    const officialEmail = typeof body.officialEmail === 'string' ? body.officialEmail.trim().toLowerCase() : '';
    const contactPersonName =
      typeof body.contactPersonName === 'string' ? body.contactPersonName.trim() : '';
    const companyType = typeof body.companyType === 'string' ? body.companyType.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : undefined;
    const acceptTerms = body.acceptTerms === true;
    const verifiedProofToken =
      typeof body.verifiedProofToken === 'string' ? body.verifiedProofToken.trim() : '';
    const registrationSessionId =
      typeof body.registrationSessionId === 'string' ? body.registrationSessionId.trim() : '';
    const envMode = resolveRequestEnvironment(body.environment);

    if (companyName.length < 2) {
      sendJson(res, 400, { ok: false, error: 'Enter a valid Company / Startup Name.' });
      return;
    }
    if (!isValidEmail(officialEmail)) {
      sendJson(res, 400, { ok: false, error: 'Enter a valid Official Company Email address.' });
      return;
    }
    if (officialEmail === getDesignatedSuperAdminEmail()) {
      sendJson(res, 403, {
        ok: false,
        error:
          'This email is reserved for the designated AIC RAISE Super Administrator account and cannot be used for public tenant registration.',
      });
      return;
    }
    if (contactPersonName.length < 2) {
      sendJson(res, 400, { ok: false, error: 'Enter the Contact Person Name.' });
      return;
    }
    if (!companyType) {
      sendJson(res, 400, { ok: false, error: 'Select a Company Type.' });
      return;
    }
    if (password.length < 8) {
      sendJson(res, 400, { ok: false, error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      sendJson(res, 400, { ok: false, error: 'Password and Confirm Password do not match.' });
      return;
    }
    if (!acceptTerms) {
      sendJson(res, 400, { ok: false, error: 'You must accept the Terms and Conditions to register.' });
      return;
    }

    const proof = verifyVerifiedEmailProof(
      officialEmail,
      verifiedProofToken,
      'verify_email',
      registrationSessionId
    );
    if (!proof.valid || !proof.otpId) {
      sendJson(res, 400, {
        ok: false,
        error: 'Email OTP verification is required before submitting your registration request.',
      });
      return;
    }

    if (consumedOtpIds.has(proof.otpId)) {
      sendJson(res, 400, {
        ok: false,
        error: 'This email verification proof has already been used. Please verify your email again.',
      });
      return;
    }

    if (!isSupabaseConfigured()) {
      sendJson(res, 503, {
        ok: false,
        supabaseUnavailable: true,
        error: 'Database backend is not configured.',
      });
      return;
    }

    try {
      let existingEmailTenant = null;
      let existingEmailReq = null;
      let existingCompanyTenant = null;
      let otpRec = null;

      try {
        if (proof.otpId !== 'local-hmac') {
          otpRec = await supabaseDbService.getOtpVerificationById(envMode, proof.otpId);
          if (
            !otpRec ||
            otpRec.status !== 'verified' ||
            otpRec.purpose !== 'verify_email' ||
            otpRec.email !== officialEmail ||
            otpRec.otpHash.startsWith('CONSUMED:')
          ) {
            sendJson(res, 400, {
              ok: false,
              error: 'OTP verification record is invalid, unverified, or already used. Please verify your email again.',
            });
            return;
          }
        }

        [existingEmailTenant, existingEmailReq, existingCompanyTenant] = await Promise.all([
          supabaseDbService.findActiveOrPendingTenantByEmail(envMode, officialEmail),
          supabaseDbService.findActiveOrPendingRegistrationByEmail(envMode, officialEmail),
          supabaseDbService.findActiveOrPendingTenantByCompany(envMode, companyName),
        ]);
      } catch (dbErr) {
        if (isMissingSchemaTableError(dbErr)) {
          sendJson(res, 503, {
            ok: false,
            supabaseUnavailable: true,
            schemaNotReady: true,
            error: 'Supabase schema tables are not initialized yet.',
          });
          return;
        }
        throw dbErr;
      }

      if (proof.otpId === 'local-hmac' || !otpRec) {
        sendJson(res, 400, {
          ok: false,
          error: 'Email verification record could not be matched. Please request a fresh OTP code.',
        });
        return;
      }

      if (existingEmailTenant || existingEmailReq) {
        sendJson(res, 409, {
          ok: false,
          error:
            'An account or pending registration request with this official email already exists.',
        });
        return;
      }

      if (existingCompanyTenant) {
        sendJson(res, 409, {
          ok: false,
          error: 'A registration for this Company / Startup Name already exists or is pending approval.',
        });
        return;
      }

      const proofConsumed = await supabaseDbService.markOtpProofConsumed(
        envMode,
        otpRec.id,
        otpRec.otpHash
      );
      if (!proofConsumed) {
        sendJson(res, 400, {
          ok: false,
          error: 'This email verification proof has already been used. Please verify your email again.',
        });
        return;
      }
      consumedOtpIds.add(otpRec.id);

      // If an earlier rejected tenant exists with this email, reuse tenantId to respect UNIQUE (env_mode, email)
      const previousRejected = await supabaseDbService.findTenantByEmailAny(envMode, officialEmail);
      const tenantId = previousRejected?.id || `ten-${crypto.randomUUID().slice(0, 8)}`;
      const reqId = makeShortId('REG');
      const username = await supabaseDbService.generateUniqueTenantUsername(
        envMode,
        companyName,
        tenantId
      );
      const nowIso = new Date().toISOString();
      const passwordHash = hashPasswordScrypt(password);

      await supabaseDbService.upsertTenant(envMode, {
        id: tenantId,
        companyName,
        contactName: contactPersonName,
        phoneNumber: 'Pending Verification',
        email: officialEmail,
        username,
        passwordHash,
        cabinNumber: 'Assigned upon onboarding',
        cohort: companyType,
        companyType,
        emailVerified: true,
        registrationRequestId: reqId,
        adminApprovalStatus: 'pending',
        bookingAccessEnabled: false,
        status: 'pending_approval',
        createdAt: previousRejected?.createdAt ?? nowIso,
        updatedAt: nowIso,
      });

      const createdRequest = await supabaseDbService.upsertRegistrationRequest(envMode, {
        id: reqId,
        tenantId,
        companyName,
        startupName: companyName,
        officialEmail,
        contactPersonName,
        companyType,
        emailVerified: true,
        termsAccepted: true,
        termsAcceptedAt: nowIso,
        status: 'pending',
        submittedAt: nowIso,
      });

      await Promise.all([
        safeAppendAuditLog(envMode, {
          id: makeShortId('AUD'),
          timestamp: nowIso,
          actorId: tenantId,
          actorName: contactPersonName,
          actorRole: 'tenant',
          action: 'TENANT_EMAIL_VERIFIED',
          targetType: 'registration_request',
          targetId: reqId,
          summary: `Verified official company email for ${companyName}`,
          afterValue: `Email verified: ${officialEmail}`,
        }),
        safeAppendAuditLog(envMode, {
          id: makeShortId('AUD'),
          timestamp: nowIso,
          actorId: tenantId,
          actorName: contactPersonName,
          actorRole: 'tenant',
          action: 'TENANT_REGISTRATION_SUBMITTED',
          targetType: 'registration_request',
          targetId: reqId,
          summary: `Submitted tenant registration request for ${companyName}`,
          afterValue: 'Account Status: PENDING APPROVAL · Approval Status: PENDING',
          details: `Official Email: ${officialEmail} · Company Type: ${companyType} · Email OTP verified`,
        }),
      ]);

      const emailResult = await sendTransactionalEmail({
        to: officialEmail,
        eventType: 'registration_received',
        data: {
          companyName,
          contactName: contactPersonName,
          companyType,
          requestId: reqId,
        },
      });
      await safeRecordEmailLog(
        envMode,
        officialEmail,
        'registration_received',
        emailResult.subject,
        emailResult.deliveryStatus,
        emailResult.detail
      );

      const adminAlertEmail = process.env.ADMIN_NOTIFICATION_EMAIL?.trim();
      if (adminAlertEmail && isValidEmail(adminAlertEmail)) {
        const alertRes = await sendTransactionalEmail({
          to: adminAlertEmail,
          eventType: 'registration_received',
          data: {
            companyName,
            contactName: `Administrator Alert (${contactPersonName})`,
            companyType,
            requestId: reqId,
          },
        });
        await safeRecordEmailLog(
          envMode,
          adminAlertEmail,
          'registration_received',
          alertRes.subject,
          alertRes.deliveryStatus,
          alertRes.detail
        );
      }

      sendJson(res, 201, {
        ok: true,
        request: createdRequest,
        emailResult,
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to submit registration request.',
      });
    }
    return;
  }

  if (action === 'forgot-password') {
    if (CONTROLLED_STARTUP_ACCESS_ENABLED) {
      sendJson(res, 403, {
        ok: false,
        otpTemporarilyDisabled: true,
        error:
          'Self-service email OTP password reset is temporarily disabled. Contact AIC RAISE administration for password assistance.',
      });
      return;
    }
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const fallbackContactName =
      typeof body.contactName === 'string' && body.contactName.trim()
        ? body.contactName.trim()
        : 'Member';
    const envMode = resolveRequestEnvironment(body.environment);
    const localKnown = body.localKnown === true;

    if (!isValidEmail(email)) {
      sendJson(res, 400, { error: 'Enter a valid company email address.' });
      return;
    }

    try {
      if (isSupabaseConfigured()) {
        try {
          const remoteTenant = await supabaseDbService.findActiveOrPendingTenantByEmail(envMode, email);
          if (remoteTenant) {
            const code = generateOtpCode();
            const otpId = makeShortId('OTP');
            const expUnix = Math.floor(Date.now() / 1000) + 900;
            const expiresAt = new Date(expUnix * 1000).toISOString();
            const createdAt = new Date().toISOString();
            const otpHash = hashOtpCode('reset_password', email, otpId, code);

            await supabaseDbService.recordOtpVerification(envMode, {
              id: otpId,
              email,
              purpose: 'reset_password',
              otpHash,
              status: 'pending',
              attempts: 0,
              expiresAt,
              createdAt,
            });

            const resetToken = signOtpChallengeRef({
              otpId,
              email,
              purpose: 'reset_password',
              exp: expUnix,
            });

            const emailRes = await sendTransactionalEmail({
              to: email,
              eventType: 'password_reset',
              data: {
                contactName: remoteTenant.contactName || fallbackContactName,
                code,
              },
            });

            await safeRecordEmailLog(
              envMode,
              email,
              'password_reset',
              emailRes.subject,
              emailRes.deliveryStatus,
              emailRes.detail
            );

            sendJson(res, 200, {
              ok: emailRes.ok,
              resetToken,
              expiresAt,
              deliveryStatus: emailRes.deliveryStatus,
              provider: emailRes.provider,
              detail: emailRes.detail,
            });
            return;
          }

          if (!localKnown) {
            sendJson(res, 404, {
              ok: false,
              error: 'No active or pending tenant account matched that company email address.',
            });
            return;
          }
        } catch (dbErr) {
          if (!isMissingSchemaTableError(dbErr)) {
            throw dbErr;
          }
          if (!localKnown) {
            sendJson(res, 404, {
              ok: false,
              error: 'No tenant account matched that company email address.',
            });
            return;
          }
        }
      }

      const challenge = createOtpChallenge(email, 'reset_password');
      const emailRes = await sendTransactionalEmail({
        to: email,
        eventType: 'password_reset',
        data: {
          contactName: fallbackContactName,
          code: challenge.code,
        },
      });

      await safeRecordEmailLog(
        envMode,
        email,
        'password_reset',
        emailRes.subject,
        emailRes.deliveryStatus,
        emailRes.detail
      );

      sendJson(res, 200, {
        ok: emailRes.ok,
        resetToken: challenge.token,
        expiresAt: challenge.expiresAt,
        deliveryStatus: emailRes.deliveryStatus,
        provider: emailRes.provider,
        detail: emailRes.detail,
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to send password reset code.',
      });
    }
    return;
  }

  if (action === 'reset-password') {
    if (CONTROLLED_STARTUP_ACCESS_ENABLED) {
      sendJson(res, 403, {
        ok: false,
        otpTemporarilyDisabled: true,
        error:
          'Self-service email OTP password reset is temporarily disabled. Contact AIC RAISE administration for password assistance.',
      });
      return;
    }
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const resetToken = typeof body.resetToken === 'string' ? body.resetToken.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const envMode = resolveRequestEnvironment(body.environment);

    if (!isValidEmail(email) || !/^\d{6}$/.test(code) || !resetToken) {
      sendJson(res, 400, { error: 'Valid email, 6-digit reset code, and reset token are required.' });
      return;
    }
    if (newPassword.length < 8) {
      sendJson(res, 400, { error: 'New password must be at least 8 characters.' });
      return;
    }

    try {
      const ref = verifyOtpChallengeRef(resetToken);
      if (ref && isSupabaseConfigured()) {
        if (ref.email !== email || ref.purpose !== 'reset_password') {
          sendJson(res, 400, { error: 'Password reset challenge does not match this email address.' });
          return;
        }

        const otpRec = await supabaseDbService.getOtpVerificationById(envMode, ref.otpId);
        if (!otpRec || otpRec.email !== email || otpRec.purpose !== 'reset_password') {
          sendJson(res, 400, { error: 'Password reset challenge record not found.' });
          return;
        }

        if (otpRec.status === 'verified') {
          sendJson(res, 400, {
            error: 'This password reset code has already been used. Request a new code if needed.',
          });
          return;
        }

        if (otpRec.status === 'expired' || Date.now() > Date.parse(otpRec.expiresAt)) {
          await supabaseDbService.updateOtpVerification(envMode, otpRec.id, { status: 'expired' });
          sendJson(res, 400, { error: 'Password reset code has expired. Please request a new code.' });
          return;
        }

        if (otpRec.status === 'failed' || otpRec.attempts >= 5) {
          await supabaseDbService.updateOtpVerification(envMode, otpRec.id, { status: 'failed' });
          sendJson(res, 429, {
            error: 'Maximum verification attempts exceeded. Please request a new reset code.',
          });
          return;
        }

        const nextAttempts = otpRec.attempts + 1;
        const valid = verifyOtpHash('reset_password', email, otpRec.id, code, otpRec.otpHash);
        if (!valid) {
          await supabaseDbService.updateOtpVerification(envMode, otpRec.id, {
            attempts: nextAttempts,
            status: nextAttempts >= 5 ? 'failed' : 'pending',
          });
          sendJson(res, 400, { error: 'Invalid password reset code.' });
          return;
        }

        await supabaseDbService.updateOtpVerification(envMode, otpRec.id, {
          attempts: nextAttempts,
          status: 'verified',
          verifiedAt: new Date().toISOString(),
        });

        const passwordHash = hashPasswordScrypt(newPassword);
        const updatedRemote = await supabaseDbService.updateTenantPasswordHashByEmail(
          envMode,
          email,
          passwordHash
        );
        if (!updatedRemote) {
          sendJson(res, 404, { error: 'No active or pending tenant account matched that email address.' });
          return;
        }

        const tenant = await supabaseDbService.findActiveOrPendingTenantByEmail(envMode, email);
        await safeAppendAuditLog(envMode, {
          id: makeShortId('AUD'),
          timestamp: new Date().toISOString(),
          actorId: tenant?.id ?? email,
          actorName: tenant?.contactName ?? email,
          actorRole: 'tenant',
          action: 'PASSWORD_RESET_COMPLETED',
          targetType: 'tenant',
          targetId: tenant?.id ?? email,
          summary: `Completed password reset for ${tenant?.companyName ?? email}`,
          details: `Email: ${email}`,
        });

        sendJson(res, 200, { ok: true, passwordHash, updatedRemote: true });
        return;
      }

      const valid = verifyOtpChallenge(email, 'reset_password', code, resetToken);
      if (!valid) {
        sendJson(res, 400, { error: 'Invalid or expired password reset code.' });
        return;
      }

      const passwordHash = hashPasswordScrypt(newPassword);
      let updatedRemote = false;
      if (isSupabaseConfigured()) {
        try {
          updatedRemote = await supabaseDbService.updateTenantPasswordHashByEmail(
            envMode,
            email,
            passwordHash
          );
        } catch (dbErr) {
          if (!isMissingSchemaTableError(dbErr)) throw dbErr;
        }
      }
      sendJson(res, 200, { ok: true, passwordHash, updatedRemote });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to complete password reset.',
      });
    }
    return;
  }

  sendJson(res, 404, { error: 'Unknown auth endpoint' });
}

export async function handleAdminRoute(req: ExtendedRequest, res: ServerResponse): Promise<void> {
  const claims = verifySessionToken(req.headers.authorization);
  if (!claims) {
    sendJson(res, 401, { error: 'Authentication token missing or expired.' });
    return;
  }
  if (claims.role !== 'admin' || claims.isSuperAdmin !== true) {
    sendJson(res, 403, {
      error: 'Access denied. Only authenticated Super Administrators may perform this action.',
    });
    return;
  }
  if (claims.mustChangePassword === true) {
    sendJson(res, 403, {
      ok: false,
      requiresPasswordChange: true,
      error: 'Password change required on first login before accessing administrator controls.',
    });
    return;
  }

  const action = extractAction(req);

  if (req.method === 'GET') {
    const envMode = resolveRequestEnvironment(extractQueryParam(req, 'env'), claims);
    try {
      if (action === 'registration-requests') {
        const requests = isSupabaseConfigured()
          ? await supabaseDbService.listRegistrationRequests(envMode)
          : [];
        sendJson(res, 200, { ok: true, requests });
        return;
      }
      if (action === 'audit-logs') {
        const logs = isSupabaseConfigured()
          ? await supabaseDbService.listAuditLogs(envMode, { limit: 250 })
          : fallbackAuditLogsByEnv.get(envMode) ?? [];
        sendJson(res, 200, { ok: true, logs });
        return;
      }
      if (action === 'email-logs') {
        const logs = isSupabaseConfigured()
          ? await supabaseDbService.listEmailLogs(envMode, 200)
          : fallbackEmailLogsByEnv.get(envMode) ?? [];
        sendJson(res, 200, { ok: true, logs });
        return;
      }
      if (action === 'tenants') {
        if (isSupabaseConfigured() && envMode === 'DEPLOYMENT') {
          await supabaseDbService.syncAuthorizedStartupsInSupabase('DEPLOYMENT');
        }
        const tenants = isSupabaseConfigured()
          ? await supabaseDbService.listTenants(envMode)
          : [];
        sendJson(res, 200, { ok: true, tenants });
        return;
      }
      sendJson(res, 404, { error: 'Unknown admin endpoint' });
    } catch (err) {
      if (isMissingSchemaTableError(err)) {
        sendJson(res, 200, {
          ok: true,
          schemaNotReady: true,
          requests: [],
          logs:
            action === 'audit-logs'
              ? fallbackAuditLogsByEnv.get(envMode) ?? []
              : action === 'email-logs'
                ? fallbackEmailLogsByEnv.get(envMode) ?? []
                : [],
          tenants: [],
        });
        return;
      }
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load admin records.',
      });
    }
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    return;
  }

  const envMode = resolveRequestEnvironment(body.environment, claims);

  if (action === 'approve-registration' || action === 'reject-registration') {
    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    const note = typeof body.note === 'string' ? body.note.trim() : '';

    if (!requestId) {
      sendJson(res, 400, { ok: false, error: 'Missing required registration request ID.' });
      return;
    }

    const isApprove = action === 'approve-registration';
    if (!isApprove && note.length < 3) {
      sendJson(res, 400, {
        ok: false,
        error: 'Provide a clear rejection reason (at least 3 characters).',
      });
      return;
    }

    const reviewedAt = new Date().toISOString();
    const reviewerName = claims.displayName || 'AIC RAISE Super Admin';

    try {
      if (isSupabaseConfigured()) {
        const existing = await supabaseDbService.getRegistrationRequestById(envMode, requestId);
        if (!existing) {
          sendJson(res, 404, {
            ok: false,
            error: 'Registration request not found in database.',
          });
          return;
        }
        if (existing.status !== 'pending') {
          sendJson(res, 409, {
            ok: false,
            error: `This registration request is already ${existing.status}.`,
          });
          return;
        }
        if (isApprove && !existing.emailVerified) {
          sendJson(res, 400, {
            ok: false,
            error: 'Cannot approve a registration request before email OTP verification.',
          });
          return;
        }

        const updatedRequest = await supabaseDbService.updateRegistrationRequestReview(
          envMode,
          requestId,
          {
            status: isApprove ? 'approved' : 'rejected',
            reviewedAt,
            reviewedById: claims.userId,
            reviewedByName: reviewerName,
            decisionNote: note || undefined,
          }
        );

        const updatedTenant = await supabaseDbService.updateTenantStatus(
          envMode,
          existing.tenantId,
          isApprove ? 'active' : 'rejected',
          reviewedAt,
          {
            adminApprovalStatus: isApprove ? 'approved' : 'rejected',
            bookingAccessEnabled: isApprove,
            reviewedAt,
            reviewedById: claims.userId,
            reviewedByName: reviewerName,
            decisionNote: note || undefined,
          }
        );

        await safeAppendAuditLog(envMode, {
          id: makeShortId('AUD'),
          timestamp: reviewedAt,
          actorId: claims.userId,
          actorName: reviewerName,
          actorRole: 'admin',
          action: isApprove ? 'TENANT_REGISTRATION_APPROVED' : 'TENANT_REGISTRATION_REJECTED',
          targetType: 'registration_request',
          targetId: existing.id,
          summary: `${isApprove ? 'Approved' : 'Rejected'} tenant registration for ${existing.companyName}`,
          beforeValue: 'Status: PENDING APPROVAL',
          afterValue: isApprove
            ? 'Account Status: ACTIVE · Approval Status: APPROVED'
            : 'Account Status: REJECTED · Approval Status: REJECTED',
          details: `Official Email: ${existing.officialEmail} · ${isApprove ? 'Approved' : 'Rejected'} by: ${reviewerName}${note ? ` · Note: ${note}` : ''}`,
        });

        const eventType: EmailEventType = isApprove
          ? 'registration_approved'
          : 'registration_rejected';
        const emailResult = await sendTransactionalEmail({
          to: existing.officialEmail,
          eventType,
          data: {
            companyName: existing.companyName,
            contactName: existing.contactPersonName,
            requestId: existing.id,
            note,
          },
        });

        await safeRecordEmailLog(
          envMode,
          existing.officialEmail,
          eventType,
          emailResult.subject,
          emailResult.deliveryStatus,
          emailResult.detail
        );

        sendJson(res, 200, {
          ok: true,
          approvedBy: claims.userId,
          reviewedByName: reviewerName,
          reviewedAt,
          request: updatedRequest,
          tenant: updatedTenant,
          emailResult,
        });
        return;
      }

      sendJson(res, 404, {
        ok: false,
        error: 'Registration request not found.',
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to process registration decision.',
      });
    }
    return;
  }

  if (action === 'create-tenant') {
    if (!isSupabaseConfigured()) {
      sendJson(res, 503, { ok: false, error: 'Database backend is not configured.' });
      return;
    }
    const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
    const contactName = typeof body.contactName === 'string' ? body.contactName.trim() : '';
    const phoneNumber = typeof body.phoneNumber === 'string' ? body.phoneNumber.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const cabinNumber = typeof body.cabinNumber === 'string' ? body.cabinNumber.trim() : '';
    const cohort = typeof body.cohort === 'string' ? body.cohort.trim() : '';

    if (companyName.length < 2 || contactName.length < 2) {
      sendJson(res, 400, { ok: false, error: 'Company name and contact name are required.' });
      return;
    }
    if (!isValidEmail(email)) {
      sendJson(res, 400, { ok: false, error: 'Enter a valid official company email address.' });
      return;
    }
    if (email === getDesignatedSuperAdminEmail()) {
      sendJson(res, 403, { ok: false, error: 'This email is reserved for Super Admin access.' });
      return;
    }
    if (password.length < 6) {
      sendJson(res, 400, { ok: false, error: 'Password must be at least 6 characters.' });
      return;
    }

    try {
      const [existingEmail, existingCompany] = await Promise.all([
        supabaseDbService.findActiveOrPendingTenantByEmail(envMode, email),
        supabaseDbService.findActiveOrPendingTenantByCompany(envMode, companyName),
      ]);
      if (existingEmail) {
        sendJson(res, 409, { ok: false, error: 'A tenant account with this email already exists.' });
        return;
      }
      if (existingCompany) {
        sendJson(res, 409, { ok: false, error: 'A startup with this company name already exists.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const tenantId = makeShortId('ten').toLowerCase();
      const username = await supabaseDbService.generateUniqueTenantUsername(
        envMode,
        companyName,
        tenantId
      );

      const mustChangePassword =
        typeof body.mustChangePassword === 'boolean' ? body.mustChangePassword : true;

      const created = await supabaseDbService.upsertTenant(envMode, {
        id: tenantId,
        companyName,
        contactName,
        phoneNumber: phoneNumber || 'Pending Verification',
        email,
        username,
        passwordHash: hashPasswordScrypt(password),
        cabinNumber: cabinNumber || 'Assigned upon onboarding',
        cohort: cohort || 'Cohort',
        companyType: cohort || 'Startup',
        emailVerified: true,
        adminApprovalStatus: 'approved',
        bookingAccessEnabled: true,
        mustChangePassword,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'TENANT_CREATED',
        targetType: 'tenant',
        targetId: created.id,
        summary: `Created startup account for ${created.companyName}`,
        afterValue: `Email: ${created.email} · Cabin: ${created.cabinNumber}`,
      });

      sendJson(res, 201, { ok: true, tenant: created });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to create tenant account.',
      });
    }
    return;
  }

  if (action === 'update-tenant') {
    if (!isSupabaseConfigured()) {
      sendJson(res, 503, { ok: false, error: 'Database backend is not configured.' });
      return;
    }
    const tenantId =
      typeof body.tenantId === 'string' && body.tenantId.trim()
        ? body.tenantId.trim()
        : typeof body.id === 'string'
          ? body.id.trim()
          : '';
    if (!tenantId) {
      sendJson(res, 400, { ok: false, error: 'Tenant ID is required.' });
      return;
    }

    try {
      const existing = await supabaseDbService.getTenantById(envMode, tenantId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Tenant account not found.' });
        return;
      }

      const companyName =
        typeof body.companyName === 'string' && body.companyName.trim()
          ? body.companyName.trim()
          : existing.companyName;
      const contactName =
        typeof body.contactName === 'string' && body.contactName.trim()
          ? body.contactName.trim()
          : existing.contactName;
      const phoneNumber =
        typeof body.phoneNumber === 'string' && body.phoneNumber.trim()
          ? body.phoneNumber.trim()
          : existing.phoneNumber;
      const email =
        typeof body.email === 'string' && body.email.trim()
          ? body.email.trim().toLowerCase()
          : existing.email;
      const cabinNumber =
        typeof body.cabinNumber === 'string' ? body.cabinNumber.trim() : existing.cabinNumber;
      const cohort = typeof body.cohort === 'string' ? body.cohort.trim() : existing.cohort;
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

      if (email && !isValidEmail(email)) {
        sendJson(res, 400, { ok: false, error: 'Enter a valid official company email address.' });
        return;
      }
      if (email === getDesignatedSuperAdminEmail()) {
        sendJson(res, 403, { ok: false, error: 'This email is reserved for Super Admin access.' });
        return;
      }
      if (email && email !== existing.email.toLowerCase()) {
        const conflict = await supabaseDbService.findTenantByEmailAny(envMode, email);
        if (conflict && conflict.id !== existing.id) {
          sendJson(res, 409, { ok: false, error: 'Another tenant already uses this email address.' });
          return;
        }
      }
      if (newPassword && newPassword.length < 6) {
        sendJson(res, 400, { ok: false, error: 'New password must be at least 6 characters.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updated = await supabaseDbService.updateTenantDetails(envMode, tenantId, {
        companyName,
        contactName,
        phoneNumber,
        email,
        cabinNumber,
        cohort,
        ...(newPassword ? { passwordHash: hashPasswordScrypt(newPassword) } : {}),
        updatedAt: nowIso,
      });

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'TENANT_UPDATED',
        targetType: 'tenant',
        targetId: updated.id,
        summary: `Updated startup account for ${updated.companyName}`,
        beforeValue: `${existing.companyName} (${existing.email})`,
        afterValue: `${updated.companyName} (${updated.email})`,
      });

      sendJson(res, 200, { ok: true, tenant: updated });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update tenant details.',
      });
    }
    return;
  }

  if (action === 'set-tenant-status') {
    if (!isSupabaseConfigured()) {
      sendJson(res, 503, { ok: false, error: 'Database backend is not configured.' });
      return;
    }
    const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    const status = body.status === 'active' ? 'active' : body.status === 'inactive' ? 'inactive' : null;
    if (!tenantId || !status) {
      sendJson(res, 400, { ok: false, error: 'Tenant ID and valid status (active or inactive) are required.' });
      return;
    }

    try {
      const existing = await supabaseDbService.getTenantById(envMode, tenantId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Tenant account not found.' });
        return;
      }
      if (existing.status === 'pending_approval' || existing.status === 'rejected') {
        sendJson(res, 400, {
          ok: false,
          error: 'Approve or reject pending registrations from Registration Requests.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const updated = await supabaseDbService.updateTenantStatus(
        envMode,
        tenantId,
        status,
        nowIso,
        {
          adminApprovalStatus:
            existing.adminApprovalStatus === 'pending' ? 'approved' : existing.adminApprovalStatus,
          bookingAccessEnabled: status === 'active',
        }
      );

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: status === 'active' ? 'TENANT_REACTIVATED' : 'TENANT_DEACTIVATED',
        targetType: 'tenant',
        targetId: updated.id,
        summary: `${status === 'active' ? 'Activated' : 'Deactivated'} startup account: ${updated.companyName}`,
        beforeValue: existing.status,
        afterValue: updated.status,
      });

      sendJson(res, 200, { ok: true, tenant: updated });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update tenant status.',
      });
    }
    return;
  }

  if (action === 'review-cancellation') {
    await handleCancellationReviewDecision(req, res, body, claims, envMode);
    return;
  }

  sendJson(res, 404, { error: 'Unknown admin endpoint' });
}

async function handleCancellationReviewDecision(
  _req: ExtendedRequest,
  res: ServerResponse,
  body: Record<string, unknown>,
  claims: SessionClaims,
  envMode: EnvironmentMode
): Promise<void> {
  if (!isSupabaseConfigured()) {
    sendJson(res, 503, { ok: false, error: 'Database backend is not configured.' });
    return;
  }
  const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
  const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';

  if (!decision || !requestId) {
    sendJson(res, 400, { ok: false, error: 'Missing cancellation request ID or decision.' });
    return;
  }
  if (decision === 'reject' && note.length < 3) {
    sendJson(res, 400, {
      ok: false,
      error: 'Provide a clear reason when rejecting a cancellation request.',
    });
    return;
  }

  try {
    const existingReq = await supabaseDbService.getCancellationRequestById(envMode, requestId);
    if (!existingReq) {
      sendJson(res, 404, { ok: false, error: 'Cancellation request not found in database.' });
      return;
    }
    if (existingReq.status !== 'pending') {
      sendJson(res, 409, {
        ok: false,
        error: `This cancellation request has already been ${existingReq.status}.`,
      });
      return;
    }

    const booking = await supabaseDbService.getBookingById(envMode, existingReq.bookingId);
    if (!booking) {
      sendJson(res, 404, { ok: false, error: 'Associated booking not found in database.' });
      return;
    }

    const reviewedAt = new Date().toISOString();
    const reviewerName = claims.displayName || 'AIC RAISE Super Admin';
    const isApprove = decision === 'approve';

    const updatedReq: CancellationRequestRecord = await supabaseDbService.upsertCancellationRequest(
      envMode,
      {
        ...existingReq,
        status: isApprove ? 'approved' : 'rejected',
        reviewedAt,
        reviewedById: claims.userId,
        reviewedByName: reviewerName,
        adminDecisionNote: note || undefined,
      }
    );

    let updatedBooking = booking;
    if (isApprove && booking.status === 'confirmed') {
      updatedBooking = await supabaseDbService.upsertBooking(envMode, {
        ...booking,
        status: 'cancelled',
        cancellationReason: `Tenant Request Approved: ${existingReq.reason}${
          note ? ` · Admin Note: ${note}` : ''
        }`,
        updatedAt: reviewedAt,
      });
    }

    const slotLabel = formatSlotWindowReadable(
      existingReq.bookingStartTime,
      existingReq.bookingEndTime,
      existingReq.bookingDate
    );

    const notification: TenantNotificationRecord = {
      id: makeShortId('NTF'),
      tenantId: existingReq.tenantId,
      bookingId: existingReq.bookingId,
      requestId: existingReq.id,
      type: isApprove ? 'cancellation_approved' : 'cancellation_rejected',
      title: isApprove ? 'Booking Cancellation Approved' : 'Booking Cancellation Rejected',
      message: isApprove
        ? `Your cancellation request for ${existingReq.facilityName} (${slotLabel}) was approved. The slot has been released.`
        : `Your cancellation request for ${existingReq.facilityName} (${slotLabel}) was rejected.${
            note ? ` Reason: ${note}` : ''
          }`,
      createdAt: reviewedAt,
      read: false,
    };
    await supabaseDbService.upsertTenantNotification(envMode, notification);

    await safeAppendAuditLog(envMode, {
      id: makeShortId('AUD'),
      timestamp: reviewedAt,
      actorId: claims.userId,
      actorName: reviewerName,
      actorRole: 'admin',
      action: isApprove ? 'CANCELLATION_APPROVED' : 'CANCELLATION_REJECTED',
      targetType: 'cancellation_request',
      targetId: existingReq.id,
      summary: `${isApprove ? 'Approved' : 'Rejected'} cancellation for ${existingReq.companyName} (${existingReq.bookingId})`,
      beforeValue: `Booking Status: ${booking.status}`,
      afterValue: isApprove ? 'Booking Status: cancelled · Slot released' : 'Booking Status: confirmed',
      details: `Tenant Reason: ${existingReq.reason}${note ? ` · Admin Note: ${note}` : ''}`,
    });

    const recipient = (booking.tenantEmail || existingReq.tenantEmail || '').trim().toLowerCase();
    let emailResult = null;
    if (isValidEmail(recipient)) {
      const eventType: EmailEventType = isApprove
        ? 'cancellation_approved'
        : 'cancellation_rejected';
      emailResult = await sendTransactionalEmail({
        to: recipient,
        eventType,
        data: {
          contactName: booking.tenantName || existingReq.tenantName,
          bookingId: existingReq.bookingId,
          requestId: existingReq.id,
          facilityName: existingReq.facilityName,
          bookingSlot: slotLabel,
          note,
        },
      });
      await safeRecordEmailLog(
        envMode,
        recipient,
        eventType,
        emailResult.subject,
        emailResult.deliveryStatus,
        emailResult.detail
      );
    }

    sendJson(res, 200, {
      ok: true,
      request: updatedReq,
      booking: updatedBooking,
      notification,
      reviewedBy: claims.userId,
      reviewedAt,
      emailResult,
    });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to process cancellation review.',
    });
  }
}

export async function handleBookingsRoute(
  req: ExtendedRequest,
  res: ServerResponse
): Promise<void> {
  const action = extractAction(req);

  // Public QR ticket verification & download endpoint (protected by unguessable verificationRef)
  if (req.method === 'GET' && action === 'ticket-verify') {
    const bookingId = extractQueryParam(req, 'id')?.trim() || '';
    const refToken = extractQueryParam(req, 'ref')?.trim() || '';
    if (!bookingId || !refToken) {
      sendJson(res, 400, { ok: false, error: 'Missing booking ID or verification token.' });
      return;
    }
    if (!isSupabaseConfigured()) {
      sendJson(res, 503, { ok: false, error: 'Database backend is not configured.' });
      return;
    }
    try {
      const requestedEnv = extractQueryParam(req, 'env')?.toUpperCase();
      const envCandidates: EnvironmentMode[] =
        requestedEnv === 'TESTING' || requestedEnv === 'DEPLOYMENT'
          ? [requestedEnv]
          : isDeploymentRuntime()
            ? ['DEPLOYMENT', 'TESTING']
            : ['TESTING', 'DEPLOYMENT'];

      for (const envMode of envCandidates) {
        const booking = await supabaseDbService.getBookingById(envMode, bookingId);
        if (booking && booking.verificationRef && timingSafePasswordMatch(refToken, booking.verificationRef)) {
          const { facilities } = await supabaseDbService.ensureBasePlatformSeed(envMode);
          const facility = facilities.find((f) => f.id === booking.facilityId);
          sendJson(res, 200, {
            ok: true,
            booking,
            facility: facility ?? null,
          });
          return;
        }
      }
      sendJson(res, 404, { ok: false, error: 'Ticket not found or verification code is invalid.' });
      return;
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify ticket.',
      });
      return;
    }
  }

  const claims = verifySessionToken(req.headers.authorization);
  if (!claims) {
    sendJson(res, 401, { ok: false, error: 'Authentication token missing or expired.' });
    return;
  }
  if (claims.mustChangePassword === true) {
    sendJson(res, 403, {
      ok: false,
      requiresPasswordChange: true,
      error: 'Password change required on first login before accessing booking operations.',
    });
    return;
  }
  if (!isSupabaseConfigured()) {
    sendJson(res, 503, { ok: false, error: 'Database backend is not configured.' });
    return;
  }

  const queryEnv = extractQueryParam(req, 'env');
  const activeEnvForSession = resolveRequestEnvironment(queryEnv, claims);

  if (claims.role === 'tenant') {
    try {
      const activeTenant = await supabaseDbService.getTenantById(activeEnvForSession, claims.userId);
      if (!activeTenant) {
        sendJson(res, 401, { ok: false, error: 'Startup account not found.' });
        return;
      }
      if (
        activeTenant.status !== 'active' ||
        activeTenant.adminApprovalStatus !== 'approved' ||
        activeTenant.bookingAccessEnabled === false
      ) {
        sendJson(res, 403, {
          ok: false,
          error: 'Startup account is inactive or booking access is disabled.',
        });
        return;
      }
      if (activeTenant.mustChangePassword === true) {
        sendJson(res, 403, {
          ok: false,
          requiresPasswordChange: true,
          error: 'You must change your temporary password before accessing facility bookings.',
        });
        return;
      }
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to validate startup access.',
      });
      return;
    }
  }

  if (req.method === 'GET') {
    const envMode = activeEnvForSession;
    try {
      const { settings, facilities } = await supabaseDbService.ensureBasePlatformSeed(envMode);

      if (action === 'concerns') {
        const tickets = await supabaseDbService.listConcernTickets(
          envMode,
          claims.role === 'admin' ? undefined : claims.userId
        );
        sendJson(res, 200, { ok: true, tickets });
        return;
      }

      if (action === 'bootstrap') {
        const isAdmin = claims.role === 'admin';
        if (isAdmin && envMode === 'DEPLOYMENT') {
          await supabaseDbService.syncAuthorizedStartupsInSupabase('DEPLOYMENT');
        }
        const [allBookings, cancellationRequests, notifications, overrides, tenants] =
          await Promise.all([
            supabaseDbService.listBookings(envMode),
            supabaseDbService.listCancellationRequests(
              envMode,
              isAdmin ? undefined : { tenantId: claims.userId }
            ),
            isAdmin ? Promise.resolve([]) : supabaseDbService.listTenantNotifications(envMode, claims.userId),
            isAdmin ? supabaseDbService.listOverrides(envMode) : Promise.resolve([]),
            isAdmin ? supabaseDbService.listTenants(envMode) : Promise.resolve([]),
          ]);

        // For tenants, scrub other startups' confidential details from shared bookings
        const scopedBookings = isAdmin
          ? allBookings
          : allBookings.map((b) =>
              b.tenantId === claims.userId
                ? b
                : {
                    ...b,
                    tenantId: 'RESERVED',
                    tenantName: 'Reserved Startup',
                    tenantPhone: undefined,
                    tenantEmail: undefined,
                    createdBy: 'RESERVED',
                    purpose: 'Reserved Facility Slot',
                    attendeesCount: undefined,
                    verificationRef: '',
                  }
            );

        sendJson(res, 200, {
          ok: true,
          environment: envMode,
          settings,
          facilities,
          bookings: scopedBookings,
          cancellationRequests,
          notifications,
          overrides,
          tenants,
        });
        return;
      }

      if (action === 'availability') {
        const facilityId = extractQueryParam(req, 'facilityId') || '';
        const date = extractQueryParam(req, 'date') || getISTClockNow().date;
        const excludeBookingId = extractQueryParam(req, 'excludeBookingId') || '';
        if (!facilityId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          sendJson(res, 400, { ok: false, error: 'Valid facilityId and YYYY-MM-DD date are required.' });
          return;
        }
        const facility = facilities.find((f) => f.id === facilityId);
        if (!facility) {
          sendJson(res, 404, { ok: false, error: 'Facility not found.' });
          return;
        }
        const dayBookings = await supabaseDbService.listBookings(envMode, {
          facilityId,
          date,
        });
        const confirmedBookings = dayBookings.filter(
          (b) => b.status === 'confirmed' && b.id !== excludeBookingId
        );
        const cancelledBookings = dayBookings.filter((b) => b.status === 'cancelled');

        const step = settings.bookingIntervalMinutes === 60 ? 60 : 30;
        const openMin = parseTimeToMinutes(facility.operatingStart) ?? 540;
        const closeMin = parseTimeToMinutes(facility.operatingEnd) ?? 1080;
        const slots: SlotAvailability[] = [];

        for (let m = openMin; m + step <= closeMin; m += step) {
          const startTime = minutesToHHMM(m);
          const endTime = minutesToHHMM(m + step);
          const overlappingCancelled = cancelledBookings
            .filter((c) => {
              const cStart = parseTimeToMinutes(c.startTime) ?? 0;
              const cEnd = parseTimeToMinutes(c.endTime) ?? 0;
              return cStart < m + step && cEnd > m;
            })
            .filter((c) => claims.role === 'admin' || c.tenantId === claims.userId)
            .map((c) => ({
              bookingId: c.id,
              date: c.date,
              startTime: c.startTime,
              endTime: c.endTime,
              cancellationReason: c.cancellationReason,
              ...(claims.role === 'admin' ? { tenantName: c.tenantName } : {}),
            }));

          if (facility.status !== 'active') {
            slots.push({
              startTime,
              endTime,
              state: 'closed',
              isOwnBooking: false,
              cancelledCount: overlappingCancelled.length,
              cancelledSlots: overlappingCancelled,
            });
            continue;
          }

          const match = confirmedBookings.find((b) => {
            const bStart = parseTimeToMinutes(b.startTime) ?? 0;
            const bEnd = parseTimeToMinutes(b.endTime) ?? 0;
            return bStart < m + step && bEnd > m;
          });

          if (!match) {
            slots.push({
              startTime,
              endTime,
              state: 'available',
              isOwnBooking: false,
              cancelledCount: overlappingCancelled.length,
              cancelledSlots: overlappingCancelled,
            });
            continue;
          }

          const isOwn = claims.role === 'tenant' && match.tenantId === claims.userId;
          const isAdmin = claims.role === 'admin';
          slots.push({
            startTime,
            endTime,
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
          });
        }

        sendJson(res, 200, { ok: true, facility, date, settings, slots });
        return;
      }

      if (action === 'list') {
        const isAdmin = claims.role === 'admin';
        const bookings = await supabaseDbService.listBookings(
          envMode,
          isAdmin ? undefined : { tenantId: claims.userId }
        );
        sendJson(res, 200, { ok: true, bookings });
        return;
      }

      if (action === 'detail') {
        const bookingId = extractQueryParam(req, 'id') || '';
        if (!bookingId) {
          sendJson(res, 400, { ok: false, error: 'Booking ID is required.' });
          return;
        }
        const booking = await supabaseDbService.getBookingById(envMode, bookingId);
        if (!booking) {
          sendJson(res, 404, { ok: false, error: 'Booking not found.' });
          return;
        }
        if (claims.role === 'tenant' && booking.tenantId !== claims.userId) {
          sendJson(res, 403, { ok: false, error: 'Access denied to this booking record.' });
          return;
        }
        sendJson(res, 200, { ok: true, booking });
        return;
      }

      sendJson(res, 404, { error: 'Unknown booking GET endpoint' });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load booking data.',
      });
    }
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    return;
  }

  const envMode = resolveRequestEnvironment(body.environment, claims);

  try {
    const { settings, facilities } = await supabaseDbService.ensureBasePlatformSeed(envMode);

    if (action === 'create') {
      const facilityId = typeof body.facilityId === 'string' ? body.facilityId.trim() : '';
      const date = typeof body.date === 'string' ? body.date.trim() : '';
      const startTime = typeof body.startTime === 'string' ? body.startTime.trim() : '';
      const endTime = typeof body.endTime === 'string' ? body.endTime.trim() : '';
      const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
      const attendeesCount =
        typeof body.attendeesCount === 'number' && Number.isFinite(body.attendeesCount)
          ? Math.max(1, Math.floor(body.attendeesCount))
          : undefined;
      const allowOverride = body.allowOverride === true;
      const overrideReason =
        typeof body.overrideReason === 'string' ? body.overrideReason.trim() : '';

      const facility = facilities.find((f) => f.id === facilityId);
      if (!facility) {
        sendJson(res, 404, { ok: false, error: 'Selected facility does not exist.' });
        return;
      }
      if (facility.status !== 'active') {
        sendJson(res, 400, { ok: false, error: 'This facility is currently inactive for bookings.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        sendJson(res, 400, { ok: false, error: 'Select a valid booking date (YYYY-MM-DD).' });
        return;
      }

      const startMin = parseTimeToMinutes(startTime);
      const endMin = parseTimeToMinutes(endTime);
      const openMin = parseTimeToMinutes(facility.operatingStart) ?? 540;
      const closeMin = parseTimeToMinutes(facility.operatingEnd) ?? 1080;

      if (startMin === null || endMin === null || endMin <= startMin) {
        sendJson(res, 400, { ok: false, error: 'End time must be after start time.' });
        return;
      }
      if (startMin < openMin || endMin > closeMin) {
        sendJson(res, 400, {
          ok: false,
          error: `Selected time must fall within facility hours (${facility.operatingStart}–${facility.operatingEnd} IST).`,
        });
        return;
      }
      if (endMin - startMin > settings.maxBookingHours * 60) {
        sendJson(res, 400, {
          ok: false,
          error: `Maximum booking duration is ${settings.maxBookingHours} hours.`,
        });
        return;
      }

      const nowIST = getISTClockNow();
      if (date < nowIST.date || (date === nowIST.date && startMin <= nowIST.minutes)) {
        sendJson(res, 400, { ok: false, error: 'Cannot create a booking in a past time slot.' });
        return;
      }
      if (purpose.length < 3) {
        sendJson(res, 400, { ok: false, error: 'Enter a clear meeting or session purpose.' });
        return;
      }

      // Resolve & authorize target tenant
      const requestedTenantId =
        claims.role === 'admin' && typeof body.tenantId === 'string' && body.tenantId.trim()
          ? body.tenantId.trim()
          : claims.userId;

      if (claims.role === 'tenant' && requestedTenantId !== claims.userId) {
        sendJson(res, 403, { ok: false, error: 'Tenants can only create bookings for their own company.' });
        return;
      }

      const tenant = await supabaseDbService.getTenantById(envMode, requestedTenantId);
      if (!tenant) {
        sendJson(res, 404, { ok: false, error: 'Startup tenant account not found in database.' });
        return;
      }
      if (
        (!CONTROLLED_STARTUP_ACCESS_ENABLED && !tenant.emailVerified) ||
        tenant.status !== 'active' ||
        tenant.adminApprovalStatus !== 'approved' ||
        tenant.bookingAccessEnabled !== true
      ) {
        sendJson(res, 403, {
          ok: false,
          error: 'Tenant account must be active and approved before creating bookings.',
        });
        return;
      }

      const existingSameDay = await supabaseDbService.listBookings(envMode, {
        facilityId,
        date,
        status: 'confirmed',
      });
      const conflicts = existingSameDay.filter((b) => {
        const bStart = parseTimeToMinutes(b.startTime) ?? 0;
        const bEnd = parseTimeToMinutes(b.endTime) ?? 0;
        return bStart < endMin && bEnd > startMin;
      });

      if (conflicts.length > 0) {
        if (claims.role !== 'admin' || !allowOverride) {
          sendJson(res, 409, {
            ok: false,
            conflicts,
            error: `Selected slot overlaps with ${conflicts.length} existing confirmed booking(s).`,
          });
          return;
        }
        if (overrideReason.length < 5) {
          sendJson(res, 400, {
            ok: false,
            error: 'Provide an administrative override reason (at least 5 characters).',
          });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const bookingId = makeShortId('BKG');
      const isOverrideAction = conflicts.length > 0 && claims.role === 'admin' && allowOverride;

      const newBooking: BookingRecord = {
        id: bookingId,
        facilityId: facility.id,
        facilityName: facility.name,
        tenantId: tenant.id,
        tenantName: tenant.companyName,
        tenantPhone: tenant.phoneNumber,
        tenantEmail: tenant.email,
        createdBy: claims.userId,
        bookedByRole: claims.role,
        date,
        startTime,
        endTime,
        purpose,
        attendeesCount,
        status: 'confirmed',
        overrideStatus: isOverrideAction ? 'priority_override' : 'none',
        overrideReason: isOverrideAction ? overrideReason : undefined,
        verificationRef: generateBookingVerificationRef(bookingId),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const saved = await supabaseDbService.upsertBooking(envMode, newBooking);

      for (const conflict of conflicts) {
        await supabaseDbService.upsertBooking(envMode, {
          ...conflict,
          status: 'overridden',
          overrideStatus: 'overridden_by_admin',
          overriddenByBookingId: saved.id,
          overrideReason,
          updatedAt: nowIso,
        });

        const ovr: OverrideRecord = {
          id: makeShortId('OVR'),
          timestamp: nowIso,
          adminId: claims.userId,
          adminName: claims.displayName || 'AIC RAISE Super Admin',
          affectedBookingId: conflict.id,
          newOrPriorityBookingId: saved.id,
          facilityName: facility.name,
          date,
          reason: overrideReason,
          beforeSnapshot: `${conflict.id} (${conflict.tenantName}, ${conflict.startTime}–${conflict.endTime}) CONFIRMED`,
          afterSnapshot: `${conflict.id} OVERRIDDEN by ${saved.id} (${tenant.companyName}, ${startTime}–${endTime})`,
        };
        await supabaseDbService.upsertOverride(envMode, ovr);

        await safeAppendAuditLog(envMode, {
          id: makeShortId('AUD'),
          timestamp: nowIso,
          actorId: claims.userId,
          actorName: claims.displayName || 'AIC RAISE Super Admin',
          actorRole: 'admin',
          action: 'SLOT_OVERRIDDEN',
          targetType: 'booking',
          targetId: conflict.id,
          summary: `Overrode ${conflict.id} (${conflict.tenantName}) with priority booking ${saved.id}`,
          beforeValue: `${conflict.facilityName} ${conflict.date} ${conflict.startTime}–${conflict.endTime}`,
          afterValue: `${saved.id} (${tenant.companyName})`,
          details: `Reason: ${overrideReason}`,
        });
      }

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || tenant.contactName,
        actorRole: claims.role,
        action: 'BOOKING_CREATED',
        targetType: 'booking',
        targetId: saved.id,
        summary: `Booked ${facility.name} for ${tenant.companyName} on ${date} (${startTime}–${endTime})`,
        afterValue: saved.verificationRef,
      });

      sendJson(res, 201, { ok: true, booking: saved, overriddenCount: conflicts.length });
      return;
    }

    if (action === 'update') {
      const bookingId = typeof body.bookingId === 'string' ? body.bookingId.trim() : '';
      if (!bookingId) {
        sendJson(res, 400, { ok: false, error: 'Booking ID is required.' });
        return;
      }
      const existing = await supabaseDbService.getBookingById(envMode, bookingId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Booking record not found.' });
        return;
      }
      if (claims.role !== 'admin' && existing.tenantId !== claims.userId) {
        sendJson(res, 403, { ok: false, error: 'You cannot modify another startup booking.' });
        return;
      }
      if (existing.status !== 'confirmed') {
        sendJson(res, 400, { ok: false, error: 'Only confirmed bookings can be updated.' });
        return;
      }

      const requestedTenantId =
        claims.role === 'admin' && typeof body.tenantId === 'string' && body.tenantId.trim()
          ? body.tenantId.trim()
          : existing.tenantId;
      const facilityId =
        typeof body.facilityId === 'string' && body.facilityId.trim()
          ? body.facilityId.trim()
          : existing.facilityId;
      const date = typeof body.date === 'string' && body.date.trim() ? body.date.trim() : existing.date;
      const startTime =
        typeof body.startTime === 'string' && body.startTime.trim()
          ? body.startTime.trim()
          : existing.startTime;
      const endTime =
        typeof body.endTime === 'string' && body.endTime.trim() ? body.endTime.trim() : existing.endTime;
      const purpose =
        typeof body.purpose === 'string' && body.purpose.trim() ? body.purpose.trim() : existing.purpose;
      const attendeesCount =
        typeof body.attendeesCount === 'number' && Number.isFinite(body.attendeesCount)
          ? Math.max(1, Math.floor(body.attendeesCount))
          : existing.attendeesCount;
      const allowOverride = body.allowOverride === true && claims.role === 'admin';
      const overrideReason =
        typeof body.overrideReason === 'string' ? body.overrideReason.trim() : '';

      const facility = facilities.find((f) => f.id === facilityId);
      if (!facility || facility.status !== 'active') {
        sendJson(res, 400, { ok: false, error: 'Selected facility is unavailable.' });
        return;
      }

      let targetTenantName = existing.tenantName;
      let targetTenantPhone = existing.tenantPhone;
      let targetTenantEmail = existing.tenantEmail;
      if (requestedTenantId !== existing.tenantId) {
        const tenant = await supabaseDbService.getTenantById(envMode, requestedTenantId);
        if (!tenant || tenant.status !== 'active') {
          sendJson(res, 404, { ok: false, error: 'Target active tenant account not found.' });
          return;
        }
        targetTenantName = tenant.companyName;
        targetTenantPhone = tenant.phoneNumber;
        targetTenantEmail = tenant.email;
      }

      const startMin = parseTimeToMinutes(startTime);
      const endMin = parseTimeToMinutes(endTime);
      const openMin = parseTimeToMinutes(facility.operatingStart) ?? 540;
      const closeMin = parseTimeToMinutes(facility.operatingEnd) ?? 1080;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || startMin === null || endMin === null || endMin <= startMin) {
        sendJson(res, 400, { ok: false, error: 'Provide a valid date and time range.' });
        return;
      }
      if (startMin < openMin || endMin > closeMin || endMin - startMin > settings.maxBookingHours * 60) {
        sendJson(res, 400, { ok: false, error: 'Selected time falls outside allowed facility schedule.' });
        return;
      }

      const sameDay = await supabaseDbService.listBookings(envMode, {
        facilityId,
        date,
        status: 'confirmed',
      });
      const conflicts = sameDay.filter((b) => {
        if (b.id === existing.id) return false;
        const bStart = parseTimeToMinutes(b.startTime) ?? 0;
        const bEnd = parseTimeToMinutes(b.endTime) ?? 0;
        return bStart < endMin && bEnd > startMin;
      });

      if (conflicts.length > 0) {
        if (!allowOverride) {
          sendJson(res, 409, {
            ok: false,
            conflicts: conflicts.map((c) => ({
              bookingId: c.id,
              tenantName: c.tenantName,
              startTime: c.startTime,
              endTime: c.endTime,
            })),
            error: 'Requested reschedule overlaps another confirmed booking.',
          });
          return;
        }
        if (overrideReason.length < 5) {
          sendJson(res, 400, {
            ok: false,
            error: 'Provide an administrative override reason (at least 5 characters).',
          });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const isOverrideAction = conflicts.length > 0 && allowOverride;
      const updated = await supabaseDbService.upsertBooking(envMode, {
        ...existing,
        tenantId: requestedTenantId,
        tenantName: targetTenantName,
        tenantPhone: targetTenantPhone,
        tenantEmail: targetTenantEmail,
        facilityId: facility.id,
        facilityName: facility.name,
        date,
        startTime,
        endTime,
        purpose,
        attendeesCount,
        overrideStatus: isOverrideAction ? 'priority_override' : existing.overrideStatus,
        overrideReason: isOverrideAction ? overrideReason : existing.overrideReason,
        updatedAt: nowIso,
      });

      for (const conflict of conflicts) {
        await supabaseDbService.upsertBooking(envMode, {
          ...conflict,
          status: 'overridden',
          overrideStatus: 'overridden_by_admin',
          overriddenByBookingId: updated.id,
          overrideReason,
          updatedAt: nowIso,
        });

        await supabaseDbService.upsertOverride(envMode, {
          id: makeShortId('OVR'),
          timestamp: nowIso,
          adminId: claims.userId,
          adminName: claims.displayName || 'AIC RAISE Super Admin',
          affectedBookingId: conflict.id,
          newOrPriorityBookingId: updated.id,
          facilityName: facility.name,
          date,
          reason: overrideReason,
          beforeSnapshot: `${conflict.id} (${conflict.tenantName}, ${conflict.startTime}–${conflict.endTime}) CONFIRMED`,
          afterSnapshot: `${conflict.id} OVERRIDDEN by ${updated.id} (${updated.tenantName}, ${startTime}–${endTime})`,
        });

        await safeAppendAuditLog(envMode, {
          id: makeShortId('AUD'),
          timestamp: nowIso,
          actorId: claims.userId,
          actorName: claims.displayName || 'AIC RAISE Super Admin',
          actorRole: 'admin',
          action: 'SLOT_OVERRIDDEN',
          targetType: 'booking',
          targetId: conflict.id,
          summary: `Overrode ${conflict.id} (${conflict.tenantName}) with updated booking ${updated.id}`,
          beforeValue: `${conflict.facilityName} ${conflict.date} ${conflict.startTime}–${conflict.endTime}`,
          afterValue: `${updated.id} (${updated.tenantName})`,
          details: `Reason: ${overrideReason}`,
        });
      }

      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || existing.tenantName,
        actorRole: claims.role,
        action: 'BOOKING_UPDATED',
        targetType: 'booking',
        targetId: updated.id,
        summary: `Updated booking ${updated.id} (${updated.facilityName})`,
        beforeValue: `${existing.facilityName} ${existing.date} ${existing.startTime}–${existing.endTime}`,
        afterValue: `${updated.facilityName} ${updated.date} ${updated.startTime}–${updated.endTime}`,
      });

      sendJson(res, 200, { ok: true, booking: updated });
      return;
    }

    if (action === 'cancel') {
      if (claims.role !== 'admin') {
        sendJson(res, 403, {
          ok: false,
          error: 'Tenants must submit a cancellation request for administrator approval.',
        });
        return;
      }
      const bookingId = typeof body.bookingId === 'string' ? body.bookingId.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!bookingId || reason.length < 3) {
        sendJson(res, 400, { ok: false, error: 'Booking ID and cancellation reason are required.' });
        return;
      }
      const existing = await supabaseDbService.getBookingById(envMode, bookingId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Booking not found.' });
        return;
      }
      if (existing.status !== 'confirmed') {
        sendJson(res, 409, { ok: false, error: `Booking is already ${existing.status}.` });
        return;
      }
      const nowIso = new Date().toISOString();
      const cancelled = await supabaseDbService.upsertBooking(envMode, {
        ...existing,
        status: 'cancelled',
        cancellationReason: reason,
        updatedAt: nowIso,
      });
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'BOOKING_CANCELLED',
        targetType: 'booking',
        targetId: existing.id,
        summary: `Cancelled booking ${existing.id} (${existing.tenantName})`,
        beforeValue: 'confirmed',
        afterValue: 'cancelled',
        details: `Reason: ${reason}`,
      });
      sendJson(res, 200, { ok: true, booking: cancelled });
      return;
    }

    if (action === 'request-cancellation') {
      const bookingId = typeof body.bookingId === 'string' ? body.bookingId.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!bookingId || reason.length < 5) {
        sendJson(res, 400, {
          ok: false,
          error: 'Provide a clear cancellation reason (at least 5 characters).',
        });
        return;
      }
      const booking = await supabaseDbService.getBookingById(envMode, bookingId);
      if (!booking) {
        sendJson(res, 404, { ok: false, error: 'Booking not found.' });
        return;
      }
      if (claims.role !== 'admin' && booking.tenantId !== claims.userId) {
        sendJson(res, 403, { ok: false, error: 'You cannot request cancellation for another startup booking.' });
        return;
      }
      if (booking.status !== 'confirmed') {
        sendJson(res, 409, { ok: false, error: 'Only confirmed bookings can be cancelled.' });
        return;
      }

      const existingReqs = await supabaseDbService.listCancellationRequests(envMode, {
        bookingId,
        status: 'pending',
      });
      if (existingReqs.length > 0) {
        sendJson(res, 409, {
          ok: false,
          error: 'A pending cancellation request already exists for this booking.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const reqId = makeShortId('CAN');
      const requestRecord: CancellationRequestRecord = {
        id: reqId,
        bookingId: booking.id,
        facilityId: booking.facilityId,
        facilityName: booking.facilityName,
        tenantId: booking.tenantId,
        companyName: booking.tenantName,
        tenantName: claims.displayName || booking.tenantName,
        tenantEmail: booking.tenantEmail || claims.email,
        bookingDate: booking.date,
        bookingStartTime: booking.startTime,
        bookingEndTime: booking.endTime,
        reason,
        status: 'pending',
        submittedAt: nowIso,
        submittedById: claims.userId,
        submittedByName: claims.displayName || booking.tenantName,
      };

      const saved = await supabaseDbService.upsertCancellationRequest(envMode, requestRecord);
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || booking.tenantName,
        actorRole: claims.role,
        action: 'CANCELLATION_REQUESTED',
        targetType: 'cancellation_request',
        targetId: saved.id,
        summary: `Submitted cancellation request ${saved.id} for ${booking.id}`,
        afterValue: 'Status: PENDING',
        details: `Reason: ${reason}`,
      });

      const slotLabel = formatSlotWindowReadable(booking.startTime, booking.endTime, booking.date);
      const tenantRecipient = (booking.tenantEmail || claims.email || '').trim().toLowerCase();
      let emailResult = null;
      if (isValidEmail(tenantRecipient)) {
        emailResult = await sendTransactionalEmail({
          to: tenantRecipient,
          eventType: 'cancellation_received',
          data: {
            contactName: claims.displayName || booking.tenantName,
            bookingId: booking.id,
            requestId: saved.id,
            facilityName: booking.facilityName,
            bookingSlot: slotLabel,
            reason,
          },
        });
        await safeRecordEmailLog(
          envMode,
          tenantRecipient,
          'cancellation_received',
          emailResult.subject,
          emailResult.deliveryStatus,
          emailResult.detail
        );
      }

      const adminAlertEmail = cleanEnvValue(process.env.ADMIN_NOTIFICATION_EMAIL);
      if (adminAlertEmail && isValidEmail(adminAlertEmail)) {
        const alertRes = await sendTransactionalEmail({
          to: adminAlertEmail,
          eventType: 'cancellation_received',
          data: {
            contactName: `Administrator Alert (${booking.tenantName})`,
            bookingId: booking.id,
            requestId: saved.id,
            facilityName: booking.facilityName,
            bookingSlot: slotLabel,
            reason,
          },
        });
        await safeRecordEmailLog(
          envMode,
          adminAlertEmail,
          'cancellation_received',
          alertRes.subject,
          alertRes.deliveryStatus,
          alertRes.detail
        );
      }

      sendJson(res, 201, { ok: true, request: saved, emailResult });
      return;
    }

    if (action === 'review-cancellation') {
      if (claims.role !== 'admin' || claims.isSuperAdmin !== true) {
        sendJson(res, 403, { ok: false, error: 'Super Administrator authorization required.' });
        return;
      }
      await handleCancellationReviewDecision(req, res, body, claims, envMode);
      return;
    }

    if (action === 'notifications-read') {
      const notificationId =
        typeof body.notificationId === 'string' && body.notificationId.trim()
          ? body.notificationId.trim()
          : undefined;
      await supabaseDbService.markTenantNotificationsRead(envMode, claims.userId, notificationId);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (action === 'update-facility') {
      if (claims.role !== 'admin') {
        sendJson(res, 403, { ok: false, error: 'Administrator authorization required.' });
        return;
      }
      const facilityId = typeof body.facilityId === 'string' ? body.facilityId.trim() : '';
      const existing = facilities.find((f) => f.id === facilityId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Facility not found.' });
        return;
      }
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
      const floorZone =
        typeof body.floorZone === 'string' && body.floorZone.trim()
          ? body.floorZone.trim()
          : existing.floorZone;
      const capacity =
        typeof body.capacity === 'number' && Number.isFinite(body.capacity) && body.capacity >= 1
          ? Math.floor(body.capacity)
          : existing.capacity;
      const description =
        typeof body.description === 'string' ? body.description.trim() : existing.description;
      const amenities = Array.isArray(body.amenities)
        ? body.amenities.map((a) => String(a).trim()).filter(Boolean)
        : existing.amenities;
      const operatingStart =
        typeof body.operatingStart === 'string' && parseTimeToMinutes(body.operatingStart) !== null
          ? body.operatingStart
          : existing.operatingStart;
      const operatingEnd =
        typeof body.operatingEnd === 'string' && parseTimeToMinutes(body.operatingEnd) !== null
          ? body.operatingEnd
          : existing.operatingEnd;
      if ((parseTimeToMinutes(operatingEnd) ?? 0) <= (parseTimeToMinutes(operatingStart) ?? 0)) {
        sendJson(res, 400, { ok: false, error: 'Closing time must be after opening time.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updated = await supabaseDbService.upsertFacility(envMode, {
        ...existing,
        name,
        floorZone,
        capacity,
        description,
        amenities,
        operatingStart,
        operatingEnd,
        updatedAt: nowIso,
      });
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'FACILITY_UPDATED',
        targetType: 'facility',
        targetId: updated.id,
        summary: `Updated facility configuration for ${updated.name}`,
        afterValue: `${updated.operatingStart}–${updated.operatingEnd} · ${updated.capacity} seats`,
      });
      sendJson(res, 200, { ok: true, facility: updated });
      return;
    }

    if (action === 'set-facility-status') {
      if (claims.role !== 'admin') {
        sendJson(res, 403, { ok: false, error: 'Administrator authorization required.' });
        return;
      }
      const facilityId = typeof body.facilityId === 'string' ? body.facilityId.trim() : '';
      const status = body.status === 'active' ? 'active' : body.status === 'inactive' ? 'inactive' : null;
      const existing = facilities.find((f) => f.id === facilityId);
      if (!existing || !status) {
        sendJson(res, 404, { ok: false, error: 'Facility not found or invalid status.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const updated = await supabaseDbService.upsertFacility(envMode, {
        ...existing,
        status,
        updatedAt: nowIso,
      });
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'FACILITY_STATUS_CHANGED',
        targetType: 'facility',
        targetId: updated.id,
        summary: `${status === 'active' ? 'Activated' : 'Deactivated'} facility: ${updated.name}`,
        beforeValue: existing.status,
        afterValue: updated.status,
      });
      sendJson(res, 200, { ok: true, facility: updated });
      return;
    }

    if (action === 'create-concern') {
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!category) {
        sendJson(res, 400, { ok: false, error: 'Please select what your concern is related to.' });
        return;
      }
      if (message.length < 5) {
        sendJson(res, 400, { ok: false, error: 'Please describe your concern (at least 5 characters).' });
        return;
      }
      const nowIso = new Date().toISOString();
      const ticket: ConcernTicketRecord = {
        id: makeShortId('TCK'),
        tenantId: claims.userId,
        tenantName: claims.organization || claims.displayName || 'Startup',
        tenantEmail: claims.email,
        category: category.slice(0, 80),
        message: message.slice(0, 4000),
        status: 'open',
        createdAt: nowIso,
      };
      const saved = await supabaseDbService.createConcernTicket(envMode, ticket);

      const recipient =
        settings.concernNotificationEmail?.trim().toLowerCase() || DEFAULT_CONCERN_NOTIFICATION_EMAIL;
      const emailResult = await sendTransactionalEmail({
        to: recipient,
        eventType: 'concern_submitted',
        data: {
          requestId: saved.id,
          companyName: saved.tenantName,
          senderEmail: saved.tenantEmail,
          category: saved.category,
          reason: saved.message,
        },
      });
      await safeRecordEmailLog(
        envMode,
        recipient,
        'concern_submitted',
        emailResult.subject,
        emailResult.deliveryStatus,
        emailResult.detail
      );

      sendJson(res, 201, { ok: true, ticket: saved, emailResult });
      return;
    }

    if (action === 'close-concern') {
      const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim() : '';
      if (!ticketId) {
        sendJson(res, 400, { ok: false, error: 'Ticket ID is required.' });
        return;
      }
      const existing = await supabaseDbService.getConcernTicketById(envMode, ticketId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Concern ticket not found.' });
        return;
      }
      if (claims.role === 'tenant') {
        if (existing.tenantId !== claims.userId) {
          sendJson(res, 403, { ok: false, error: 'You can only close your own concern tickets.' });
          return;
        }
        // Startups can immediately delete/close their own ticket with no admin permission required
        await supabaseDbService.deleteConcernTicket(envMode, ticketId);
        sendJson(res, 200, { ok: true, deleted: true, ticketId });
        return;
      }
      const updated = await supabaseDbService.closeConcernTicketByAdmin(
        envMode,
        ticketId,
        claims.displayName || 'AIC RAISE Admin'
      );
      sendJson(res, 200, { ok: true, deleted: false, ticket: updated });
      return;
    }

    if (action === 'update-settings') {
      if (claims.role !== 'admin') {
        sendJson(res, 403, { ok: false, error: 'Administrator authorization required.' });
        return;
      }
      const defaultOperatingStart =
        typeof body.defaultOperatingStart === 'string'
          ? body.defaultOperatingStart.trim()
          : settings.defaultOperatingStart;
      const defaultOperatingEnd =
        typeof body.defaultOperatingEnd === 'string'
          ? body.defaultOperatingEnd.trim()
          : settings.defaultOperatingEnd;
      const bookingIntervalMinutes = Number(body.bookingIntervalMinutes) === 60 ? 60 : 30;
      const maxBookingHours = Number(body.maxBookingHours);
      const applyHoursToAllFacilities = body.applyHoursToAllFacilities === true;
      const concernNotificationEmail =
        typeof body.concernNotificationEmail === 'string' && body.concernNotificationEmail.trim()
          ? body.concernNotificationEmail.trim().toLowerCase()
          : settings.concernNotificationEmail || DEFAULT_CONCERN_NOTIFICATION_EMAIL;

      const startMin = parseTimeToMinutes(defaultOperatingStart);
      const endMin = parseTimeToMinutes(defaultOperatingEnd);
      if (startMin === null || endMin === null || endMin <= startMin) {
        sendJson(res, 400, { ok: false, error: 'Invalid default operating hours.' });
        return;
      }
      if (!Number.isFinite(maxBookingHours) || maxBookingHours < 1 || maxBookingHours > 12) {
        sendJson(res, 400, { ok: false, error: 'Max booking hours must be between 1 and 12.' });
        return;
      }
      if (!isValidEmail(concernNotificationEmail)) {
        sendJson(res, 400, { ok: false, error: 'Enter a valid concern notification email address.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextSettings: SystemSettings = {
        timezone: 'Asia/Kolkata',
        defaultOperatingStart,
        defaultOperatingEnd,
        bookingIntervalMinutes,
        maxBookingHours: Math.floor(maxBookingHours),
        concernNotificationEmail,
        updatedAt: nowIso,
        updatedBy: claims.displayName || 'AIC RAISE Super Admin',
      };
      await supabaseDbService.upsertSystemSettings(envMode, nextSettings);
      if (applyHoursToAllFacilities) {
        for (const f of facilities) {
          await supabaseDbService.upsertFacility(envMode, {
            ...f,
            operatingStart: defaultOperatingStart,
            operatingEnd: defaultOperatingEnd,
            updatedAt: nowIso,
          });
        }
      }
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: nowIso,
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'SETTINGS_UPDATED',
        targetType: 'settings',
        targetId: envMode,
        summary: `Updated scheduling settings (${defaultOperatingStart}–${defaultOperatingEnd} IST, ${bookingIntervalMinutes}m interval)`,
      });
      const updatedFacilities = await supabaseDbService.listFacilities(envMode);
      sendJson(res, 200, { ok: true, settings: nextSettings, facilities: updatedFacilities });
      return;
    }

    if (action === 'export-audit') {
      if (claims.role !== 'admin') {
        sendJson(res, 403, { ok: false, error: 'Administrator authorization required.' });
        return;
      }
      const format = typeof body.format === 'string' ? body.format.slice(0, 16) : 'XLSX';
      const summary = typeof body.summary === 'string' ? body.summary.slice(0, 200) : 'Booking report export';
      await safeAppendAuditLog(envMode, {
        id: makeShortId('AUD'),
        timestamp: new Date().toISOString(),
        actorId: claims.userId,
        actorName: claims.displayName || 'AIC RAISE Super Admin',
        actorRole: 'admin',
        action: 'REPORT_EXPORTED',
        targetType: 'report',
        targetId: format,
        summary: `Exported ${format} report: ${summary}`,
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: 'Unknown booking POST endpoint' });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to process booking request.',
    });
  }
}

export async function handleNotificationsRoute(
  req: ExtendedRequest,
  res: ServerResponse
): Promise<void> {
  const action = extractAction(req);

  if (action === 'email-status') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const probeDomain = extractQueryParam(req, 'probe') === '1';
    const status = await getEmailServiceStatus({ probeDomain });
    sendJson(res, 200, { ok: true, ...status });
    return;
  }

  if (action === 'email-delivery') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const claims = verifySessionToken(req.headers.authorization);
    if (!claims || claims.role !== 'admin') {
      sendJson(res, 401, { ok: false, error: 'Administrator authentication required.' });
      return;
    }
    const messageId = extractQueryParam(req, 'messageId') || '';
    if (!messageId) {
      sendJson(res, 400, { ok: false, error: 'messageId query parameter is required.' });
      return;
    }
    const delivery = await getResendMessageDeliveryStatus(messageId);
    sendJson(res, delivery.ok ? 200 : 502, delivery);
    return;
  }

  if (action === 'email') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const claims = verifySessionToken(req.headers.authorization);
    if (!claims) {
      sendJson(res, 401, { error: 'Authenticated session required for email dispatch.' });
      return;
    }
    if (claims.mustChangePassword === true) {
      sendJson(res, 403, {
        requiresPasswordChange: true,
        error: 'Password change required before sending notifications.',
      });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
      return;
    }

    const eventType = typeof body.eventType === 'string' ? (body.eventType as EmailEventType) : null;
    const to = typeof body.to === 'string' ? body.to.trim().toLowerCase() : '';
    const dataRaw = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : {};
    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(dataRaw)) {
      if (typeof v === 'string') {
        data[k] = v.slice(0, 500);
      }
    }

    if (!eventType || !isValidEmail(to)) {
      sendJson(res, 400, { error: 'Valid eventType and recipient email are required.' });
      return;
    }

    if (
      eventType === 'registration_approved' ||
      eventType === 'registration_rejected' ||
      eventType === 'cancellation_approved' ||
      eventType === 'cancellation_rejected' ||
      eventType === 'registration_received'
    ) {
      if (claims.role !== 'admin' || claims.isSuperAdmin !== true) {
        sendJson(res, 403, { error: 'Administrator authorization required for this email event.' });
        return;
      }
    } else if (eventType !== 'cancellation_received') {
      sendJson(res, 400, { error: 'Unsupported email notification event.' });
      return;
    }

    const envMode = resolveRequestEnvironment(body.environment, claims);
    const result = await sendTransactionalEmail({ to, eventType, data });
    await safeRecordEmailLog(envMode, to, eventType, result.subject, result.deliveryStatus, result.detail);

    const adminAlertEmail = cleanEnvValue(process.env.ADMIN_NOTIFICATION_EMAIL);
    if (
      adminAlertEmail &&
      isValidEmail(adminAlertEmail) &&
      (eventType === 'registration_received' || eventType === 'cancellation_received')
    ) {
      const alertRes = await sendTransactionalEmail({
        to: adminAlertEmail,
        eventType,
        data: {
          ...data,
          contactName: `Administrator Alert (${data.contactName || data.companyName || 'Tenant'})`,
        },
      });
      await safeRecordEmailLog(
        envMode,
        adminAlertEmail,
        eventType,
        alertRes.subject,
        alertRes.deliveryStatus,
        alertRes.detail
      );
    }

    sendJson(res, result.ok ? 200 : 502, { ok: result.ok, emailResult: result });
    return;
  }

  sendJson(res, 404, { error: 'Unknown notifications endpoint' });
}
