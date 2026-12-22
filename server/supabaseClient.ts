import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseConfigStatus {
  configured: boolean;
  hasUrl: boolean;
  hasSecretKey: boolean;
  urlHost: string | null;
}

export interface SupabaseTableHealth {
  exists: boolean;
  rowCount: number | null;
  error?: string;
}

export interface SupabaseHealthReport {
  ok: boolean;
  provider: 'supabase';
  configured: boolean;
  connected: boolean;
  schemaReady: boolean;
  hasUrl: boolean;
  hasSecretKey: boolean;
  urlHost: string | null;
  missingTables: string[];
  tables: Record<string, SupabaseTableHealth>;
  checkedAt: string;
  message: string;
}

export const SUPABASE_CORE_TABLES = [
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
] as const;

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

function cleanEnvValue(raw: string | undefined, placeholders: string[]): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, '').trim();
  if (!cleaned || placeholders.includes(cleaned)) {
    return '';
  }
  return cleaned;
}

function resolveSupabaseCredentials(): { url: string; secretKey: string } {
  const url = cleanEnvValue(process.env.SUPABASE_URL, [
    'MY_SUPABASE_URL',
    'YOUR_SUPABASE_URL',
  ]);

  const rawSecret =
    cleanEnvValue(process.env.SUPABASE_SECRET_KEY, [
      'MY_SUPABASE_SECRET_KEY',
      'YOUR_SUPABASE_SECRET_KEY',
    ]) ||
    cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY, [
      'MY_SUPABASE_SERVICE_ROLE_KEY',
      'YOUR_SUPABASE_SERVICE_ROLE_KEY',
    ]);

  // Guard against mistakenly pasting the Supabase project URL into SUPABASE_SECRET_KEY
  const secretKey = /^https?:\/\//i.test(rawSecret) ? '' : rawSecret;

  return { url, secretKey };
}

function extractSafeUrlHost(rawUrl: string): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).host;
  } catch {
    return null;
  }
}

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  const { url, secretKey } = resolveSupabaseCredentials();
  const hasUrl = Boolean(url && extractSafeUrlHost(url));
  const hasSecretKey = Boolean(secretKey);
  return {
    configured: hasUrl && hasSecretKey,
    hasUrl,
    hasSecretKey,
    urlHost: hasUrl ? extractSafeUrlHost(url) : null,
  };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfigStatus().configured;
}

/**
 * Server-only Supabase client authenticated via SUPABASE_SECRET_KEY.
 * Never import this file into frontend `src/` modules.
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  const { url, secretKey } = resolveSupabaseCredentials();
  if (!url || !secretKey || !extractSafeUrlHost(url)) {
    return null;
  }

  const signature = `${url}::${secretKey.length}:${secretKey.slice(0, 4)}`;
  if (cachedClient && cachedSignature === signature) {
    return cachedClient;
  }

  cachedClient = createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        'x-application-name': 'aic-raise-booking-backend',
      },
    },
  });
  cachedSignature = signature;
  return cachedClient;
}

export function requireSupabaseAdminClient(): SupabaseClient {
  const client = getSupabaseAdminClient();
  if (!client) {
    throw new Error(
      'Supabase is not configured on the server. Set SUPABASE_URL and SUPABASE_SECRET_KEY in environment variables.'
    );
  }
  return client;
}

function isMissingTableError(code?: string, message?: string): boolean {
  const normalizedCode = (code || '').toUpperCase();
  const normalizedMsg = (message || '').toLowerCase();
  return (
    normalizedCode === '42P01' ||
    normalizedCode === 'PGRST205' ||
    normalizedMsg.includes('does not exist') ||
    normalizedMsg.includes('schema cache')
  );
}

function isAuthOrNetworkError(code?: string, message?: string): boolean {
  const normalizedMsg = (message || '').toLowerCase();
  return (
    code === '401' ||
    code === '403' ||
    normalizedMsg.includes('invalid api key') ||
    normalizedMsg.includes('jwt') ||
    normalizedMsg.includes('fetch failed') ||
    normalizedMsg.includes('enotfound') ||
    normalizedMsg.includes('econnrefused') ||
    normalizedMsg.includes('etimedout')
  );
}

export async function testSupabaseConnectivity(): Promise<SupabaseHealthReport> {
  const checkedAt = new Date().toISOString();
  const status = getSupabaseConfigStatus();

  if (!status.configured) {
    return {
      ok: false,
      provider: 'supabase',
      configured: false,
      connected: false,
      schemaReady: false,
      hasUrl: status.hasUrl,
      hasSecretKey: status.hasSecretKey,
      urlHost: status.urlHost,
      missingTables: [...SUPABASE_CORE_TABLES],
      tables: {},
      checkedAt,
      message: !status.hasUrl && !status.hasSecretKey
        ? 'Supabase environment variables SUPABASE_URL and SUPABASE_SECRET_KEY are not configured yet.'
        : !status.hasUrl
          ? 'SUPABASE_URL is missing or invalid in server environment variables.'
          : 'SUPABASE_SECRET_KEY is missing in server environment variables.',
    };
  }

  const client = getSupabaseAdminClient();
  if (!client) {
    return {
      ok: false,
      provider: 'supabase',
      configured: false,
      connected: false,
      schemaReady: false,
      hasUrl: status.hasUrl,
      hasSecretKey: status.hasSecretKey,
      urlHost: status.urlHost,
      missingTables: [...SUPABASE_CORE_TABLES],
      tables: {},
      checkedAt,
      message: 'Failed to initialize Supabase client from server environment variables.',
    };
  }

  const tables: Record<string, SupabaseTableHealth> = {};
  const missingTables: string[] = [];
  let connectionError: string | null = null;

  for (const tableName of SUPABASE_CORE_TABLES) {
    try {
      const { count, error } = await client
        .from(tableName)
        .select('env_mode', { count: 'exact' })
        .limit(0);

      if (!error) {
        tables[tableName] = { exists: true, rowCount: typeof count === 'number' ? count : 0 };
      } else if (isMissingTableError(error.code, error.message)) {
        missingTables.push(tableName);
        tables[tableName] = { exists: false, rowCount: null };
      } else if (isAuthOrNetworkError(error.code, error.message)) {
        connectionError = error.message;
        tables[tableName] = { exists: false, rowCount: null, error: 'Connection/authentication failed' };
        break;
      } else {
        const { count: fbCount, error: fallbackError } = await client
          .from(tableName)
          .select('*', { count: 'exact' })
          .limit(0);
        if (!fallbackError) {
          tables[tableName] = { exists: true, rowCount: typeof fbCount === 'number' ? fbCount : null };
        } else if (isMissingTableError(fallbackError.code, fallbackError.message)) {
          missingTables.push(tableName);
          tables[tableName] = { exists: false, rowCount: null };
        } else {
          connectionError = fallbackError.message;
          tables[tableName] = { exists: false, rowCount: null, error: 'Query failed' };
          break;
        }
      }
    } catch (err) {
      connectionError = err instanceof Error ? err.message : 'Unexpected connectivity error';
      tables[tableName] = { exists: false, rowCount: null, error: 'Network error' };
      break;
    }
  }

  if (connectionError) {
    return {
      ok: false,
      provider: 'supabase',
      configured: true,
      connected: false,
      schemaReady: false,
      hasUrl: status.hasUrl,
      hasSecretKey: status.hasSecretKey,
      urlHost: status.urlHost,
      missingTables,
      tables,
      checkedAt,
      message: 'Unable to authenticate or connect to Supabase. Verify SUPABASE_URL and SUPABASE_SECRET_KEY.',
    };
  }

  const schemaReady = missingTables.length === 0;
  return {
    ok: true,
    provider: 'supabase',
    configured: true,
    connected: true,
    schemaReady,
    hasUrl: status.hasUrl,
    hasSecretKey: status.hasSecretKey,
    urlHost: status.urlHost,
    missingTables,
    tables,
    checkedAt,
    message: schemaReady
      ? 'Supabase connected and all core schema tables are ready.'
      : `Supabase connected, but ${missingTables.length} schema table(s) have not been created yet. Apply supabase/schema.sql first.`,
  };
}
