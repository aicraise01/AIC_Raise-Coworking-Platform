import {
  AdminAccount,
  AuditLogEntry,
  AuthSession,
  BookingConflictSummary,
  BookingRecord,
  CancellationRequestRecord,
  ConcernTicketRecord,
  EmailDispatchLogEntry,
  EnvironmentMode,
  Facility,
  FacilityStatus,
  OverrideRecord,
  SlotAvailability,
  SystemSettings,
  TenantAccount,
  TenantNotificationRecord,
  TenantRegistrationRequestRecord,
  TenantStatus,
} from '../types/booking';
import { recordEmailDispatchLog, syncWorkspaceFromServerSnapshot } from './platformService';

const API_TOKEN_STORAGE_KEY = 'aic_raise_api_token';

function readStoredApiToken(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(API_TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

// Keep server-signed Bearer token synced with localStorage so page reloads don't log users out.
let memoryApiToken: string | null = readStoredApiToken();

export function setInMemoryApiToken(token: string | null): void {
  memoryApiToken = token;
  try {
    if (typeof window === 'undefined') return;
    if (token) {
      window.localStorage.setItem(API_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(API_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/access errors
  }
}

export function getInMemoryApiToken(): string | null {
  if (!memoryApiToken) {
    memoryApiToken = readStoredApiToken();
  }
  return memoryApiToken;
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (memoryApiToken) {
    headers.Authorization = `Bearer ${memoryApiToken}`;
  }
  return headers;
}

export async function hashPasswordOnServer(password: string): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/hash-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; passwordHash?: string };
    return data.ok && data.passwordHash ? data.passwordHash : null;
  } catch {
    return null;
  }
}

export async function verifyPasswordOnServer(
  password: string,
  passwordHash: string
): Promise<boolean | null> {
  try {
    const res = await fetch('/api/auth/verify-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, passwordHash }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; valid?: boolean };
    return typeof data.valid === 'boolean' ? data.valid : null;
  } catch {
    return null;
  }
}

export async function issueServerSessionToken(payload: {
  userId?: string;
  role: 'tenant' | 'admin';
  email: string;
  organization?: string;
  environment: string;
  password: string;
}): Promise<{
  ok: boolean;
  token?: string;
  requiresPasswordChange?: boolean;
  setupRequired?: boolean;
  designatedEmail?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/issue-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: payload.userId,
        role: payload.role,
        email: payload.email,
        organization: payload.organization,
        environment: payload.environment,
        password: payload.password,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      requiresPasswordChange?: boolean;
      setupRequired?: boolean;
      designatedEmail?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token) {
      return {
        ok: false,
        setupRequired: data.setupRequired,
        designatedEmail: data.designatedEmail,
        error: data.error ?? 'Authentication failed on server.',
      };
    }
    setInMemoryApiToken(data.token);
    return {
      ok: true,
      token: data.token,
      requiresPasswordChange: data.requiresPasswordChange,
    };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function validateSessionOnServer(): Promise<{
  ok: boolean;
  statusCode?: number;
  networkError?: boolean;
  deploymentLocked?: boolean;
  requiresPasswordChange?: boolean;
  session?: AuthSession;
  adminProfile?: AdminAccount;
  tenantProfile?: TenantAccount;
  error?: string;
}> {
  if (!memoryApiToken) {
    return { ok: false, statusCode: 401, error: 'Session token missing. Please sign in.' };
  }
  try {
    const res = await fetch('/api/auth/session', {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      deploymentLocked?: boolean;
      requiresPasswordChange?: boolean;
      session?: AuthSession;
      adminProfile?: AdminAccount;
      tenantProfile?: TenantAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.session) {
      return {
        ok: false,
        statusCode: res.status,
        error: data.error ?? 'Session validation failed.',
      };
    }
    return {
      ok: true,
      statusCode: res.status,
      deploymentLocked: Boolean(data.deploymentLocked),
      requiresPasswordChange: Boolean(data.requiresPasswordChange),
      session: data.session,
      adminProfile: data.adminProfile,
      tenantProfile: data.tenantProfile,
    };
  } catch {
    return {
      ok: false,
      networkError: true,
      error: 'Unable to validate session with authentication server.',
    };
  }
}

export async function tenantLoginViaServer(payload: {
  identifier: string;
  password: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  notInRemoteDb?: boolean;
  networkError?: boolean;
  needsEmailVerification?: boolean;
  verificationEmail?: string;
  requiresPasswordChange?: boolean;
  session?: AuthSession;
  tenantProfile?: TenantAccount;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/tenant-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      notInRemoteDb?: boolean;
      needsEmailVerification?: boolean;
      verificationEmail?: string;
      requiresPasswordChange?: boolean;
      token?: string;
      session?: AuthSession;
      tenantProfile?: TenantAccount;
      error?: string;
    };

    if (data.notInRemoteDb) {
      return { ok: false, notInRemoteDb: true, error: data.error };
    }

    if (!res.ok || !data.ok || !data.token || !data.session || !data.tenantProfile) {
      return {
        ok: false,
        needsEmailVerification: data.needsEmailVerification,
        verificationEmail: data.verificationEmail,
        error: data.error ?? 'Invalid startup credentials.',
      };
    }

    setInMemoryApiToken(data.token);
    return {
      ok: true,
      requiresPasswordChange: Boolean(data.requiresPasswordChange ?? data.session.mustChangePassword),
      session: data.session,
      tenantProfile: data.tenantProfile,
    };
  } catch {
    return {
      ok: false,
      networkError: true,
      error: 'Unable to reach authentication server. Please verify connectivity and try again.',
    };
  }
}

export interface AdminSetupStatus {
  designatedEmail: string;
  isInitialized: boolean;
  initialPasswordConfigured: boolean;
  requiresFirstRunClaim: boolean;
  schemaReady?: boolean;
}

export async function fetchAdminSetupStatus(
  environment: EnvironmentMode
): Promise<{ ok: boolean; status?: AdminSetupStatus; error?: string }> {
  try {
    const res = await fetch(`/api/auth/admin-status?env=${encodeURIComponent(environment)}`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as Partial<AdminSetupStatus> & {
      ok?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.designatedEmail) {
      return { ok: false, error: data.error ?? 'Unable to load Super Admin status.' };
    }
    return {
      ok: true,
      status: {
        designatedEmail: data.designatedEmail,
        isInitialized: Boolean(data.isInitialized),
        initialPasswordConfigured: Boolean(data.initialPasswordConfigured),
        requiresFirstRunClaim: Boolean(data.requiresFirstRunClaim),
        schemaReady: data.schemaReady,
      },
    };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function adminLoginViaServer(payload: {
  identifier: string;
  password: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  setupRequired?: boolean;
  designatedEmail?: string;
  requiresPasswordChange?: boolean;
  session?: AuthSession;
  adminProfile?: AdminAccount;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/admin-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      setupRequired?: boolean;
      designatedEmail?: string;
      requiresPasswordChange?: boolean;
      token?: string;
      session?: AuthSession;
      adminProfile?: AdminAccount;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.token || !data.session || !data.adminProfile) {
      return {
        ok: false,
        setupRequired: data.setupRequired,
        designatedEmail: data.designatedEmail,
        error: data.error ?? 'Invalid administrator credentials.',
      };
    }

    setInMemoryApiToken(data.token);
    return {
      ok: true,
      requiresPasswordChange: Boolean(data.requiresPasswordChange),
      session: data.session,
      adminProfile: data.adminProfile,
    };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function bootstrapSuperAdminOnServer(payload: {
  email: string;
  newPassword: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  session?: AuthSession;
  adminProfile?: AdminAccount;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/bootstrap-super-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      session?: AuthSession;
      adminProfile?: AdminAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token || !data.session || !data.adminProfile) {
      return { ok: false, error: data.error ?? 'Unable to initialize Super Admin account.' };
    }
    setInMemoryApiToken(data.token);
    return {
      ok: true,
      session: data.session,
      adminProfile: data.adminProfile,
    };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function changeAdminPasswordOnServer(payload: {
  currentPassword: string;
  newPassword: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  session?: AuthSession;
  adminProfile?: AdminAccount;
  error?: string;
}> {
  if (!memoryApiToken) {
    return { ok: false, error: 'Administrator server session missing. Please sign in again.' };
  }
  try {
    const res = await fetch('/api/auth/change-admin-password', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      session?: AuthSession;
      adminProfile?: AdminAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token || !data.session || !data.adminProfile) {
      return { ok: false, error: data.error ?? 'Unable to update administrator password.' };
    }
    setInMemoryApiToken(data.token);
    return {
      ok: true,
      session: data.session,
      adminProfile: data.adminProfile,
    };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function changeTenantPasswordOnServer(payload: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  session?: AuthSession;
  tenantProfile?: TenantAccount;
  error?: string;
}> {
  if (!memoryApiToken) {
    return { ok: false, error: 'Startup session token missing. Please sign in again.' };
  }
  try {
    const res = await fetch('/api/auth/change-tenant-password', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      session?: AuthSession;
      tenantProfile?: TenantAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token || !data.session || !data.tenantProfile) {
      return { ok: false, error: data.error ?? 'Unable to update startup password.' };
    }
    setInMemoryApiToken(data.token);
    return {
      ok: true,
      session: data.session,
      tenantProfile: data.tenantProfile,
    };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function sendRegistrationVerificationEmail(payload: {
  email: string;
  companyName: string;
  contactName: string;
  companyType?: string;
  password?: string;
  confirmPassword?: string;
  acceptTerms?: boolean;
  registrationSessionId?: string;
  environment?: EnvironmentMode;
}): Promise<{
  ok: boolean;
  verifyToken?: string;
  expiresAt?: string;
  expiresInSeconds?: number;
  cooldownSeconds?: number;
  registrationSessionId?: string;
  deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  providerStatus?: string;
  messageId?: string;
  provider?: string;
  detail?: string;
  statusCode?: number;
  retryAfterSeconds?: number;
  error?: string;
}> {
  const useRegistrationOtpEndpoint = typeof payload.password === 'string';
  const endpoint = useRegistrationOtpEndpoint
    ? '/api/auth/send-registration-otp'
    : '/api/auth/send-verification';
  const body = useRegistrationOtpEndpoint
    ? {
        contactPersonName: payload.contactName,
        companyName: payload.companyName,
        officialEmail: payload.email,
        companyType: payload.companyType ?? '',
        password: payload.password,
        confirmPassword: payload.confirmPassword ?? '',
        acceptTerms: Boolean(payload.acceptTerms),
        registrationSessionId: payload.registrationSessionId ?? '',
        environment: payload.environment,
      }
    : {
        email: payload.email,
        companyName: payload.companyName,
        contactName: payload.contactName,
        registrationSessionId: payload.registrationSessionId ?? '',
        environment: payload.environment,
      };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      verifyToken?: string;
      expiresAt?: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      retryAfterSeconds?: number;
      registrationSessionId?: string;
      deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
      providerStatus?: string;
      messageId?: string;
      provider?: string;
      detail?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.verifyToken) {
      return {
        ok: false,
        statusCode: res.status,
        cooldownSeconds: data.cooldownSeconds,
        retryAfterSeconds: data.retryAfterSeconds,
        deliveryStatus: data.deliveryStatus,
        provider: data.provider,
        error: data.error ?? 'Failed to send verification code.',
      };
    }
    recordEmailDispatchLog({
      recipient: payload.email,
      eventType: 'registration_verification',
      subject: 'AIC RAISE – Email Verification OTP (Expires in 5 Minutes)',
      deliveryStatus: data.deliveryStatus ?? 'queued_preview',
      detail: data.detail,
    });
    return {
      ok: true,
      verifyToken: data.verifyToken,
      expiresAt: data.expiresAt,
      expiresInSeconds: data.expiresInSeconds ?? 300,
      cooldownSeconds: data.cooldownSeconds ?? 60,
      registrationSessionId: data.registrationSessionId ?? payload.registrationSessionId,
      deliveryStatus: data.deliveryStatus,
      providerStatus: data.providerStatus,
      messageId: data.messageId,
      provider: data.provider,
      detail: data.detail,
    };
  } catch {
    return { ok: false, error: 'Unable to contact email verification service.' };
  }
}

export async function verifyEmailOwnershipCode(payload: {
  email: string;
  code: string;
  verifyToken: string;
  registrationSessionId?: string;
  environment?: EnvironmentMode;
}): Promise<{
  ok: boolean;
  verifiedProofToken?: string;
  registrationSessionId?: string;
  statusCode?: number;
  attemptsRemaining?: number;
  error?: string;
}> {
  const endpoint = payload.registrationSessionId
    ? '/api/auth/verify-registration-otp'
    : '/api/auth/verify-email';
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      verified?: boolean;
      verifiedProofToken?: string;
      registrationSessionId?: string;
      attemptsRemaining?: number;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.verified) {
      return {
        ok: false,
        statusCode: res.status,
        attemptsRemaining: data.attemptsRemaining,
        error: data.error ?? 'Verification code did not match.',
      };
    }
    return {
      ok: true,
      verifiedProofToken: data.verifiedProofToken,
      registrationSessionId: data.registrationSessionId ?? payload.registrationSessionId,
    };
  } catch {
    return { ok: false, error: 'Unable to verify code right now.' };
  }
}

export async function submitVerifiedRegistrationOnServer(payload: {
  companyName: string;
  officialEmail: string;
  contactPersonName: string;
  companyType: string;
  password: string;
  confirmPassword?: string;
  acceptTerms: boolean;
  verifiedProofToken: string;
  registrationSessionId?: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  request?: TenantRegistrationRequestRecord;
  supabaseUnavailable?: boolean;
  deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  detail?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/submit-registration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      request?: TenantRegistrationRequestRecord;
      supabaseUnavailable?: boolean;
      emailResult?: {
        deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
        subject?: string;
        detail?: string;
      };
      error?: string;
    };

    if (!res.ok || !data.ok || !data.request) {
      return {
        ok: false,
        supabaseUnavailable: data.supabaseUnavailable,
        error: data.error ?? 'Could not submit registration request.',
      };
    }

    if (data.emailResult) {
      recordEmailDispatchLog({
        recipient: data.request.officialEmail,
        eventType: 'registration_received',
        subject:
          data.emailResult.subject ?? `AIC RAISE – Registration Request Received (${data.request.id})`,
        deliveryStatus: data.emailResult.deliveryStatus ?? 'queued_preview',
        detail: data.emailResult.detail,
      });
    }

    return {
      ok: true,
      request: data.request,
      deliveryStatus: data.emailResult?.deliveryStatus,
      detail: data.emailResult?.detail,
    };
  } catch {
    return {
      ok: false,
      supabaseUnavailable: true,
      error: 'Unable to reach registration server.',
    };
  }
}

export async function fetchAdminRegistrationRequests(
  environment: EnvironmentMode
): Promise<{ ok: boolean; requests?: TenantRegistrationRequestRecord[]; error?: string }> {
  if (!memoryApiToken) {
    return { ok: false, error: 'Administrator server session missing.' };
  }
  try {
    const res = await fetch(
      `/api/admin/registration-requests?env=${encodeURIComponent(environment)}`,
      {
        method: 'GET',
        headers: authHeaders(),
        cache: 'no-store',
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      requests?: TenantRegistrationRequestRecord[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to load registration requests.' };
    }
    return { ok: true, requests: data.requests ?? [] };
  } catch {
    return { ok: false, error: 'Network error loading registration requests.' };
  }
}

export async function approveOrRejectRegistrationOnServer(payload: {
  mode: 'approve' | 'reject';
  requestId: string;
  email?: string;
  companyName?: string;
  contactName?: string;
  note?: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  statusCode?: number;
  request?: TenantRegistrationRequestRecord | null;
  deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  detail?: string;
  error?: string;
}> {
  const url =
    payload.mode === 'approve'
      ? '/api/admin/approve-registration'
      : '/api/admin/reject-registration';

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        requestId: payload.requestId,
        note: payload.note ?? '',
        environment: payload.environment,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      request?: TenantRegistrationRequestRecord | null;
      emailResult?: {
        deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
        subject?: string;
        detail?: string;
      };
      error?: string;
    };

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        statusCode: res.status,
        error: data.error ?? `Server returned ${res.status}`,
      };
    }

    if (data.emailResult && (data.request?.officialEmail || payload.email)) {
      recordEmailDispatchLog({
        recipient: data.request?.officialEmail || payload.email || '',
        eventType: payload.mode === 'approve' ? 'registration_approved' : 'registration_rejected',
        subject: data.emailResult.subject ?? `AIC RAISE (${payload.mode})`,
        deliveryStatus: data.emailResult.deliveryStatus ?? 'queued_preview',
        detail: data.emailResult.detail,
      });
    }

    return {
      ok: true,
      request: data.request ?? null,
      deliveryStatus: data.emailResult?.deliveryStatus,
      detail: data.emailResult?.detail,
    };
  } catch {
    return { ok: false, error: 'Network error reaching administrator review endpoint.' };
  }
}

export async function createTenantOnServer(payload: {
  companyName: string;
  contactName: string;
  phoneNumber: string;
  email: string;
  username: string;
  password: string;
  cabinNumber: string;
  cohort: string;
  companyType?: string;
  mustChangePassword?: boolean;
  environment: EnvironmentMode;
}): Promise<{ ok: boolean; tenant?: TenantAccount; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/admin/create-tenant', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tenant?: TenantAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.tenant) {
      return { ok: false, error: data.error ?? 'Unable to create tenant account.' };
    }
    return { ok: true, tenant: data.tenant };
  } catch {
    return { ok: false, error: 'Network error creating tenant account.' };
  }
}

export async function updateTenantOnServer(payload: {
  id: string;
  companyName: string;
  contactName: string;
  phoneNumber: string;
  email: string;
  cabinNumber: string;
  cohort: string;
  companyType?: string;
  newPassword?: string;
  environment: EnvironmentMode;
}): Promise<{ ok: boolean; tenant?: TenantAccount; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/admin/update-tenant', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tenant?: TenantAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.tenant) {
      return { ok: false, error: data.error ?? 'Unable to update tenant details.' };
    }
    return { ok: true, tenant: data.tenant };
  } catch {
    return { ok: false, error: 'Network error updating tenant details.' };
  }
}

export async function setTenantStatusOnServer(payload: {
  tenantId: string;
  status: TenantStatus;
  environment: EnvironmentMode;
}): Promise<{ ok: boolean; tenant?: TenantAccount; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/admin/set-tenant-status', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tenant?: TenantAccount;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.tenant) {
      return { ok: false, error: data.error ?? 'Unable to update tenant status.' };
    }
    return { ok: true, tenant: data.tenant };
  } catch {
    return { ok: false, error: 'Network error updating tenant status.' };
  }
}

export async function fetchAdminAuditLogs(
  environment: EnvironmentMode
): Promise<{ ok: boolean; logs?: AuditLogEntry[]; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator server session missing.' };
  try {
    const res = await fetch(`/api/admin/audit-logs?env=${encodeURIComponent(environment)}`, {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      logs?: AuditLogEntry[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to load audit logs.' };
    }
    return { ok: true, logs: data.logs ?? [] };
  } catch {
    return { ok: false, error: 'Network error loading audit logs.' };
  }
}

export async function fetchAdminEmailLogs(
  environment: EnvironmentMode
): Promise<{ ok: boolean; logs?: EmailDispatchLogEntry[]; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator server session missing.' };
  try {
    const res = await fetch(`/api/admin/email-logs?env=${encodeURIComponent(environment)}`, {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      logs?: EmailDispatchLogEntry[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to load email logs.' };
    }
    return { ok: true, logs: data.logs ?? [] };
  } catch {
    return { ok: false, error: 'Network error loading email logs.' };
  }
}

export async function fetchAdminTenants(
  environment: EnvironmentMode
): Promise<{ ok: boolean; tenants?: TenantAccount[]; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator server session missing.' };
  try {
    const res = await fetch(`/api/admin/tenants?env=${encodeURIComponent(environment)}`, {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tenants?: TenantAccount[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to load tenant accounts.' };
    }
    return { ok: true, tenants: data.tenants ?? [] };
  } catch {
    return { ok: false, error: 'Network error loading tenant accounts.' };
  }
}

export async function fetchBookingsBootstrap(environment: EnvironmentMode): Promise<{
  ok: boolean;
  environment?: EnvironmentMode;
  settings?: SystemSettings;
  facilities?: Facility[];
  bookings?: BookingRecord[];
  cancellationRequests?: CancellationRequestRecord[];
  notifications?: TenantNotificationRecord[];
  overrides?: OverrideRecord[];
  tenants?: TenantAccount[];
  error?: string;
}> {
  if (!memoryApiToken) {
    return { ok: false, error: 'Authentication required to load workspace records.' };
  }
  try {
    const res = await fetch(`/api/bookings/bootstrap?env=${encodeURIComponent(environment)}`, {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      environment?: EnvironmentMode;
      settings?: SystemSettings;
      facilities?: Facility[];
      bookings?: BookingRecord[];
      cancellationRequests?: CancellationRequestRecord[];
      notifications?: TenantNotificationRecord[];
      overrides?: OverrideRecord[];
      tenants?: TenantAccount[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to synchronize workspace data.' };
    }

    syncWorkspaceFromServerSnapshot({
      environment: data.environment ?? environment,
      settings: data.settings,
      facilities: data.facilities,
      bookings: data.bookings,
      cancellationRequests: data.cancellationRequests,
      notifications: data.notifications,
      overrides: data.overrides,
      tenants: data.tenants,
    });

    return {
      ok: true,
      environment: data.environment ?? environment,
      settings: data.settings,
      facilities: data.facilities,
      bookings: data.bookings,
      cancellationRequests: data.cancellationRequests,
      notifications: data.notifications,
      overrides: data.overrides,
      tenants: data.tenants,
    };
  } catch {
    return { ok: false, error: 'Unable to reach workspace database server.' };
  }
}

export async function fetchFacilityAvailabilityFromServer(payload: {
  facilityId: string;
  date: string;
  environment: EnvironmentMode;
  excludeBookingId?: string;
}): Promise<{
  ok: boolean;
  facility?: Facility;
  settings?: SystemSettings;
  slots?: SlotAvailability[];
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication required.' };
  try {
    const params = new URLSearchParams({
      env: payload.environment,
      facilityId: payload.facilityId,
      date: payload.date,
    });
    if (payload.excludeBookingId) {
      params.set('excludeBookingId', payload.excludeBookingId);
    }
    const res = await fetch(`/api/bookings/availability?${params.toString()}`, {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      facility?: Facility;
      settings?: SystemSettings;
      slots?: SlotAvailability[];
      error?: string;
    };
    if (!res.ok || !data.ok || !data.slots) {
      return { ok: false, error: data.error ?? 'Unable to load availability.' };
    }
    return {
      ok: true,
      facility: data.facility,
      settings: data.settings,
      slots: data.slots,
    };
  } catch {
    return { ok: false, error: 'Network error loading availability.' };
  }
}

export async function createBookingOnServer(payload: {
  facilityId: string;
  tenantId?: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
  attendeesCount?: number;
  allowOverride?: boolean;
  overrideReason?: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  booking?: BookingRecord;
  conflicts?: BookingConflictSummary[];
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication required.' };
  try {
    const res = await fetch('/api/bookings/create', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      booking?: BookingRecord;
      conflicts?: BookingConflictSummary[];
      error?: string;
    };
    if (!res.ok || !data.ok || !data.booking) {
      return {
        ok: false,
        conflicts: data.conflicts,
        error: data.error ?? 'Could not create booking.',
      };
    }
    return { ok: true, booking: data.booking };
  } catch {
    return { ok: false, error: 'Network error submitting booking.' };
  }
}

export async function updateBookingOnServer(payload: {
  bookingId: string;
  facilityId?: string;
  tenantId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  purpose?: string;
  attendeesCount?: number;
  allowOverride?: boolean;
  overrideReason?: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  booking?: BookingRecord;
  conflicts?: BookingConflictSummary[];
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication required.' };
  try {
    const res = await fetch('/api/bookings/update', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      booking?: BookingRecord;
      conflicts?: BookingConflictSummary[];
      error?: string;
    };
    if (!res.ok || !data.ok || !data.booking) {
      return {
        ok: false,
        conflicts: data.conflicts,
        error: data.error ?? 'Could not update booking.',
      };
    }
    return { ok: true, booking: data.booking };
  } catch {
    return { ok: false, error: 'Network error updating booking.' };
  }
}

export async function cancelBookingOnServer(payload: {
  bookingId: string;
  reason: string;
  environment: EnvironmentMode;
}): Promise<{ ok: boolean; booking?: BookingRecord; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/bookings/cancel', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      booking?: BookingRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.booking) {
      return { ok: false, error: data.error ?? 'Could not cancel booking.' };
    }
    return { ok: true, booking: data.booking };
  } catch {
    return { ok: false, error: 'Network error cancelling booking.' };
  }
}

export async function requestBookingCancellationOnServer(payload: {
  bookingId: string;
  reason: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  request?: CancellationRequestRecord;
  deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  detail?: string;
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication required.' };
  try {
    const res = await fetch('/api/bookings/request-cancellation', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      request?: CancellationRequestRecord;
      emailResult?: {
        deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
        subject?: string;
        detail?: string;
      };
      error?: string;
    };
    if (!res.ok || !data.ok || !data.request) {
      return { ok: false, error: data.error ?? 'Unable to submit cancellation request.' };
    }
    return {
      ok: true,
      request: data.request,
      deliveryStatus: data.emailResult?.deliveryStatus,
      detail: data.emailResult?.detail,
    };
  } catch {
    return { ok: false, error: 'Network error submitting cancellation request.' };
  }
}

export async function reviewCancellationOnServer(payload: {
  decision: 'approve' | 'reject';
  requestId: string;
  note?: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  request?: CancellationRequestRecord;
  booking?: BookingRecord;
  notification?: TenantNotificationRecord;
  deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  detail?: string;
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator server session missing.' };
  try {
    const res = await fetch('/api/bookings/review-cancellation', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      request?: CancellationRequestRecord;
      booking?: BookingRecord;
      notification?: TenantNotificationRecord;
      emailResult?: {
        deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
        subject?: string;
        detail?: string;
      };
      error?: string;
    };
    if (!res.ok || !data.ok || !data.request) {
      return { ok: false, error: data.error ?? 'Could not review cancellation request.' };
    }
    return {
      ok: true,
      request: data.request,
      booking: data.booking,
      notification: data.notification,
      deliveryStatus: data.emailResult?.deliveryStatus,
      detail: data.emailResult?.detail,
    };
  } catch {
    return { ok: false, error: 'Network error reviewing cancellation request.' };
  }
}

export async function markNotificationsReadOnServer(payload: {
  environment: EnvironmentMode;
  notificationId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication required.' };
  try {
    const res = await fetch('/api/bookings/notifications-read', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: Boolean(res.ok && data.ok), error: data.error };
  } catch {
    return { ok: false, error: 'Network error updating notifications.' };
  }
}

export async function updateFacilityOnServer(payload: {
  facilityId: string;
  name: string;
  floorZone: string;
  capacity: number;
  description: string;
  amenities: string[];
  operatingStart: string;
  operatingEnd: string;
  environment: EnvironmentMode;
}): Promise<{ ok: boolean; facility?: Facility; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/bookings/update-facility', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      facility?: Facility;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.facility) {
      return { ok: false, error: data.error ?? 'Unable to update facility.' };
    }
    return { ok: true, facility: data.facility };
  } catch {
    return { ok: false, error: 'Network error updating facility.' };
  }
}

export async function setFacilityStatusOnServer(payload: {
  facilityId: string;
  status: FacilityStatus;
  environment: EnvironmentMode;
}): Promise<{ ok: boolean; facility?: Facility; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/bookings/set-facility-status', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      facility?: Facility;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.facility) {
      return { ok: false, error: data.error ?? 'Unable to update facility status.' };
    }
    return { ok: true, facility: data.facility };
  } catch {
    return { ok: false, error: 'Network error updating facility status.' };
  }
}

export async function updateSystemSettingsOnServer(payload: {
  defaultOperatingStart: string;
  defaultOperatingEnd: string;
  bookingIntervalMinutes: 30 | 60;
  maxBookingHours: number;
  applyHoursToAllFacilities: boolean;
  concernNotificationEmail?: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  settings?: SystemSettings;
  facilities?: Facility[];
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Administrator session missing.' };
  try {
    const res = await fetch('/api/bookings/update-settings', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      settings?: SystemSettings;
      facilities?: Facility[];
      error?: string;
    };
    if (!res.ok || !data.ok || !data.settings) {
      return { ok: false, error: data.error ?? 'Unable to save scheduling settings.' };
    }
    return { ok: true, settings: data.settings, facilities: data.facilities };
  } catch {
    return { ok: false, error: 'Network error saving scheduling settings.' };
  }
}

export async function recordReportExportOnServer(payload: {
  format: 'XLSX' | 'CSV' | 'PRINT_SUMMARY';
  summary: string;
  environment: EnvironmentMode;
}): Promise<void> {
  if (!memoryApiToken) return;
  try {
    await fetch('/api/bookings/export-audit', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking audit telemetry
  }
}

export async function requestPasswordResetCode(payload: {
  email: string;
  contactName: string;
  environment?: EnvironmentMode;
  localKnown?: boolean;
}): Promise<{
  ok: boolean;
  resetToken?: string;
  deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  detail?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      resetToken?: string;
      deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
      detail?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.resetToken) {
      return { ok: false, error: data.error ?? 'Could not send reset code.' };
    }
    recordEmailDispatchLog({
      recipient: payload.email,
      eventType: 'password_reset',
      subject: 'AIC RAISE – Password Reset Verification Code',
      deliveryStatus: data.deliveryStatus ?? 'queued_preview',
      detail: data.detail,
    });
    return {
      ok: true,
      resetToken: data.resetToken,
      deliveryStatus: data.deliveryStatus,
      detail: data.detail,
    };
  } catch {
    return { ok: false, error: 'Unable to reach password reset service.' };
  }
}

export async function verifyAndHashPasswordReset(payload: {
  email: string;
  code: string;
  resetToken: string;
  newPassword: string;
  environment?: EnvironmentMode;
}): Promise<{ ok: boolean; passwordHash?: string; updatedRemote?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      passwordHash?: string;
      updatedRemote?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.passwordHash) {
      return { ok: false, error: data.error ?? 'Invalid reset verification code.' };
    }
    return { ok: true, passwordHash: data.passwordHash, updatedRemote: data.updatedRemote };
  } catch {
    return { ok: false, error: 'Unable to complete password reset right now.' };
  }
}

export async function dispatchLifecycleEmail(payload: {
  to: string;
  eventType: EmailDispatchLogEntry['eventType'];
  data: Record<string, string>;
}): Promise<{ ok: boolean; deliveryStatus: 'sent' | 'queued_preview' | 'failed'; detail?: string }> {
  const isAdminProtected =
    payload.eventType === 'registration_approved' ||
    payload.eventType === 'registration_rejected' ||
    payload.eventType === 'cancellation_approved' ||
    payload.eventType === 'cancellation_rejected';

  let url = '/api/notifications/email';
  let body: Record<string, unknown> = payload;

  if (payload.eventType === 'registration_approved') {
    url = '/api/admin/approve-registration';
    body = {
      requestId: payload.data.requestId ?? '',
      note: payload.data.note ?? '',
    };
  } else if (payload.eventType === 'registration_rejected') {
    url = '/api/admin/reject-registration';
    body = {
      requestId: payload.data.requestId ?? '',
      note: payload.data.note ?? '',
    };
  } else if (
    payload.eventType === 'cancellation_approved' ||
    payload.eventType === 'cancellation_rejected'
  ) {
    url = '/api/admin/review-cancellation';
    body = {
      decision: payload.eventType === 'cancellation_approved' ? 'approve' : 'reject',
      requestId: payload.data.requestId ?? '',
      note: payload.data.note ?? '',
    };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      emailResult?: {
        ok?: boolean;
        deliveryStatus?: 'sent' | 'queued_preview' | 'failed';
        subject?: string;
        detail?: string;
      };
    };

    if (!res.ok) {
      const detail = json.error ?? `Server returned ${res.status}`;
      recordEmailDispatchLog({
        recipient: payload.to,
        eventType: payload.eventType,
        subject: `AIC RAISE (${payload.eventType})`,
        deliveryStatus: 'failed',
        detail,
      });
      if (isAdminProtected && res.status === 401) {
        return { ok: false, deliveryStatus: 'failed', detail };
      }
      return { ok: false, deliveryStatus: 'failed', detail };
    }

    const emailRes = json.emailResult;
    const status = emailRes?.deliveryStatus ?? 'queued_preview';
    recordEmailDispatchLog({
      recipient: payload.to,
      eventType: payload.eventType,
      subject: emailRes?.subject ?? `AIC RAISE (${payload.eventType})`,
      deliveryStatus: status,
      detail: emailRes?.detail,
    });
    return { ok: Boolean(json.ok), deliveryStatus: status, detail: emailRes?.detail };
  } catch {
    const detail = 'Network error reaching email dispatch endpoint.';
    recordEmailDispatchLog({
      recipient: payload.to,
      eventType: payload.eventType,
      subject: `AIC RAISE (${payload.eventType})`,
      deliveryStatus: 'failed',
      detail,
    });
    return { ok: false, deliveryStatus: 'failed', detail };
  }
}

export async function fetchEmailProviderStatus(): Promise<{
  configured: boolean;
  provider: 'resend' | 'smtp' | 'preview';
  isSandboxSender?: boolean;
  fromAddress?: string;
  hasFormattingIssues?: boolean;
}> {
  try {
    const res = await fetch('/api/notifications/email-status', { cache: 'no-store' });
    if (!res.ok) return { configured: false, provider: 'preview' };
    const data = (await res.json()) as {
      configured?: boolean;
      provider?: 'resend' | 'smtp' | 'preview';
      isSandboxSender?: boolean;
      fromAddress?: string;
      hasFormattingIssues?: boolean;
    };
    return {
      configured: Boolean(data.configured),
      provider: data.provider ?? 'preview',
      isSandboxSender: data.isSandboxSender,
      fromAddress: data.fromAddress,
      hasFormattingIssues: data.hasFormattingIssues,
    };
  } catch {
    return { configured: false, provider: 'preview' };
  }
}

export async function fetchConcernTickets(
  environment: EnvironmentMode
): Promise<{ ok: boolean; tickets?: ConcernTicketRecord[]; error?: string }> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication session missing.' };
  try {
    const res = await fetch(`/api/bookings/concerns?env=${encodeURIComponent(environment)}`, {
      method: 'GET',
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tickets?: ConcernTicketRecord[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to load concern tickets.' };
    }
    return { ok: true, tickets: data.tickets ?? [] };
  } catch {
    return { ok: false, error: 'Network error loading concern tickets.' };
  }
}

export async function createConcernTicketOnServer(payload: {
  category: string;
  message: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  ticket?: ConcernTicketRecord;
  emailDeliveryStatus?: 'sent' | 'queued_preview' | 'failed';
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication session missing.' };
  try {
    const res = await fetch('/api/bookings/create-concern', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      ticket?: ConcernTicketRecord;
      emailResult?: { deliveryStatus?: 'sent' | 'queued_preview' | 'failed' };
      error?: string;
    };
    if (!res.ok || !data.ok || !data.ticket) {
      return { ok: false, error: data.error ?? 'Unable to submit concern ticket.' };
    }
    return {
      ok: true,
      ticket: data.ticket,
      emailDeliveryStatus: data.emailResult?.deliveryStatus,
    };
  } catch {
    return { ok: false, error: 'Network error submitting concern ticket.' };
  }
}

export async function closeConcernTicketOnServer(payload: {
  ticketId: string;
  environment: EnvironmentMode;
}): Promise<{
  ok: boolean;
  deleted?: boolean;
  ticket?: ConcernTicketRecord | null;
  error?: string;
}> {
  if (!memoryApiToken) return { ok: false, error: 'Authentication session missing.' };
  try {
    const res = await fetch('/api/bookings/close-concern', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      deleted?: boolean;
      ticket?: ConcernTicketRecord | null;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? 'Unable to close concern ticket.' };
    }
    return { ok: true, deleted: data.deleted, ticket: data.ticket };
  } catch {
    return { ok: false, error: 'Network error closing concern ticket.' };
  }
}
