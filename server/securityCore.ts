import crypto from 'node:crypto';

let ephemeralSigningKey: Buffer | null = null;
let warnedDerivedKey = false;

export function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^['"]|['"]$/g, '').trim();
}

export function isDeploymentRuntime(): boolean {
  return (
    cleanEnvValue(process.env.APP_ENV).toUpperCase() === 'DEPLOYMENT' ||
    cleanEnvValue(process.env.VITE_APP_ENV).toUpperCase() === 'DEPLOYMENT' ||
    cleanEnvValue(process.env.NODE_ENV).toLowerCase() === 'production'
  );
}

function getSigningKey(): Buffer {
  const configured = cleanEnvValue(process.env.SESSION_SIGNING_SECRET);
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  const serverSecret = cleanEnvValue(process.env.SUPABASE_SECRET_KEY);
  if (serverSecret && serverSecret.length >= 16) {
    if (isDeploymentRuntime() && !warnedDerivedKey) {
      warnedDerivedKey = true;
      console.warn(
        '[security] SESSION_SIGNING_SECRET is not set; using deterministic server-derived signing key. Configure SESSION_SIGNING_SECRET in production.'
      );
    }
    return crypto
      .createHmac('sha256', 'aic-raise-server-signing-key-v1')
      .update(serverSecret)
      .digest();
  }
  if (isDeploymentRuntime()) {
    throw new Error(
      'SESSION_SIGNING_SECRET (at least 16 characters) is required in DEPLOYMENT/production runtime.'
    );
  }
  if (!ephemeralSigningKey) {
    ephemeralSigningKey = crypto.randomBytes(32);
  }
  return ephemeralSigningKey;
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function timingSafePasswordMatch(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const candidateDigest = crypto.createHash('sha256').update(candidate).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex || !Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: n, r, p });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface SessionClaims {
  userId: string;
  role: 'tenant' | 'admin';
  isSuperAdmin?: boolean;
  mustChangePassword?: boolean;
  displayName?: string;
  email: string;
  organization: string;
  environment: string;
  exp: number;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function signSessionToken(claims: Omit<SessionClaims, 'exp'>, ttlSeconds = 86400): string {
  const payload: SessionClaims = {
    ...claims,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encodedPayload).digest();
  return `${encodedPayload}.${toBase64Url(sig)}`;
}

export function verifySessionToken(authHeader?: string): SessionClaims | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const encodedPayload = token.slice(0, dotIdx);
  const encodedSig = token.slice(dotIdx + 1);
  if (!encodedPayload || !encodedSig) return null;

  try {
    const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encodedPayload).digest();
    const actualSig = fromBase64Url(encodedSig);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }
    const decoded = JSON.parse(fromBase64Url(encodedPayload).toString('utf8')) as SessionClaims;
    if (!decoded || typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (decoded.role !== 'admin' && decoded.role !== 'tenant') return null;
    return decoded;
  } catch {
    return null;
  }
}

export type OtpPurpose = 'verify_email' | 'reset_password';

interface OtpPayload {
  email: string;
  purpose: OtpPurpose;
  salt: string;
  codeHash: string;
  exp: number;
}

export interface OtpChallengeRefPayload {
  otpId: string;
  email: string;
  purpose: OtpPurpose;
  sessionId?: string;
  exp: number;
}

interface VerifiedEmailProofPayload {
  email: string;
  otpId: string;
  purpose: OtpPurpose;
  sessionId?: string;
  nonce: string;
  exp: number;
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpCode(
  purpose: OtpPurpose,
  email: string,
  otpId: string,
  code: string,
  sessionId = ''
): string {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanCode = code.trim();
  const cleanSession = sessionId.trim();
  return crypto
    .createHmac('sha256', getSigningKey())
    .update(`otp:${purpose}:${normalizedEmail}:${otpId}:${cleanSession}:${cleanCode}`)
    .digest('hex');
}

export function verifyOtpHash(
  purpose: OtpPurpose,
  email: string,
  otpId: string,
  submittedCode: string,
  storedHashHex: string,
  sessionId = ''
): boolean {
  const cleanCode = submittedCode.trim();
  if (!/^\d{6}$/.test(cleanCode) || !storedHashHex || storedHashHex.startsWith('CONSUMED:')) {
    return false;
  }
  try {
    const expected = Buffer.from(
      hashOtpCode(purpose, email, otpId, cleanCode, sessionId),
      'hex'
    );
    const actual = Buffer.from(storedHashHex, 'hex');
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function signOtpChallengeRef(payload: OtpChallengeRefPayload): string {
  const encoded = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest();
  return `ref_${encoded}.${toBase64Url(sig)}`;
}

export function verifyOtpChallengeRef(
  token: string,
  allowExpired = false
): OtpChallengeRefPayload | null {
  if (!token || !token.startsWith('ref_')) return null;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = raw.slice(0, dotIdx);
  const encodedSig = raw.slice(dotIdx + 1);
  try {
    const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest();
    const actualSig = fromBase64Url(encodedSig);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }
    const decoded = JSON.parse(fromBase64Url(encoded).toString('utf8')) as OtpChallengeRefPayload;
    if (
      !decoded?.otpId ||
      !decoded?.email ||
      typeof decoded.exp !== 'number' ||
      (!allowExpired && decoded.exp < Math.floor(Date.now() / 1000))
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function signVerifiedEmailProof(
  email: string,
  otpId: string,
  purpose: OtpPurpose = 'verify_email',
  ttlSeconds = 1800,
  sessionId = ''
): string {
  const payload: VerifiedEmailProofPayload = {
    email: email.trim().toLowerCase(),
    otpId,
    purpose,
    sessionId: sessionId.trim() || undefined,
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSigningKey()).update(`proof:${encoded}`).digest();
  return `${encoded}.${toBase64Url(sig)}`;
}

export function verifyVerifiedEmailProof(
  email: string,
  token: string,
  purpose: OtpPurpose = 'verify_email',
  sessionId = ''
): { valid: boolean; otpId?: string; nonce?: string; sessionId?: string } {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanSession = sessionId.trim();
  if (!normalizedEmail || !token) return { valid: false };
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return { valid: false };
  const encoded = token.slice(0, dotIdx);
  const encodedSig = token.slice(dotIdx + 1);
  try {
    const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(`proof:${encoded}`).digest();
    const actualSig = fromBase64Url(encodedSig);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return { valid: false };
    }
    const decoded = JSON.parse(fromBase64Url(encoded).toString('utf8')) as VerifiedEmailProofPayload;
    if (
      decoded.email !== normalizedEmail ||
      decoded.purpose !== purpose ||
      !decoded.otpId ||
      !decoded.nonce ||
      typeof decoded.exp !== 'number' ||
      decoded.exp < Math.floor(Date.now() / 1000)
    ) {
      return { valid: false };
    }
    if ((decoded.sessionId || '') !== cleanSession) {
      return { valid: false };
    }
    return { valid: true, otpId: decoded.otpId, nonce: decoded.nonce, sessionId: decoded.sessionId };
  } catch {
    return { valid: false };
  }
}

export function createOtpChallenge(
  email: string,
  purpose: OtpPurpose,
  ttlSeconds = 300,
  sessionId = ''
): { code: string; token: string; expiresAt: string } {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanSession = sessionId.trim();
  const code = generateOtpCode();
  const salt = crypto.randomBytes(12).toString('hex');
  const codeHash = crypto
    .createHmac('sha256', getSigningKey())
    .update(`${purpose}:${normalizedEmail}:${cleanSession}:${salt}:${code}`)
    .digest('hex');

  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload: OtpPayload & { sessionId?: string } = {
    email: normalizedEmail,
    purpose,
    salt,
    codeHash,
    exp,
    ...(cleanSession ? { sessionId: cleanSession } : {}),
  };

  const encoded = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest();
  return {
    code,
    token: `${encoded}.${toBase64Url(sig)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyOtpChallenge(
  email: string,
  purpose: OtpPurpose,
  submittedCode: string,
  token: string,
  sessionId = ''
): boolean {
  const cleanCode = submittedCode.trim();
  const normalizedEmail = email.trim().toLowerCase();
  const cleanSession = sessionId.trim();
  if (!/^\d{6}$/.test(cleanCode) || !normalizedEmail || !token) return false;

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;
  const encoded = token.slice(0, dotIdx);
  const encodedSig = token.slice(dotIdx + 1);

  try {
    const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded).digest();
    const actualSig = fromBase64Url(encodedSig);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return false;
    }

    const payload = JSON.parse(fromBase64Url(encoded).toString('utf8')) as OtpPayload & {
      sessionId?: string;
    };
    if (
      payload.email !== normalizedEmail ||
      payload.purpose !== purpose ||
      (payload.sessionId || '') !== cleanSession ||
      typeof payload.exp !== 'number' ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return false;
    }

    const expectedHash = crypto
      .createHmac('sha256', getSigningKey())
      .update(`${purpose}:${normalizedEmail}:${cleanSession}:${payload.salt}:${cleanCode}`)
      .digest();
    const storedHash = Buffer.from(payload.codeHash, 'hex');
    if (expectedHash.length !== storedHash.length) return false;
    return crypto.timingSafeEqual(expectedHash, storedHash);
  } catch {
    return false;
  }
}
