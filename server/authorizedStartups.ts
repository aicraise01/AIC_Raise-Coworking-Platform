import { cleanEnvValue } from './securityCore.js';

/**
 * Temporary controlled-access onboarding policy:
 * - Only the 5 authorized startup accounts below may authenticate.
 * - Mandatory email OTP verification is temporarily bypassed.
 * - Public self-registration is temporarily disabled.
 */
export const CONTROLLED_STARTUP_ACCESS_ENABLED = true;

export interface AuthorizedStartupSpec {
  id: string;
  companyName: string;
  contactName: string;
  phoneNumber: string;
  email: string;
  username: string;
  cabinNumber: string;
  cohort: string;
  companyType: string;
  secretEnvName: string;
}

export const AUTHORIZED_STARTUPS: readonly AuthorizedStartupSpec[] = [
  {
    id: 'COSTA001',
    companyName: 'COSTA DEVICE',
    contactName: 'Charles (COSTA DEVICE)',
    phoneNumber: '9942236216',
    email: 'charles@costadevices.com',
    username: 'costa001',
    cabinNumber: 'AIC RAISE Incubatee',
    cohort: 'Authorized Startup',
    companyType: 'Incubated Startup',
    secretEnvName: 'STARTUP_PASSWORD_COSTA001',
  },
  {
    id: 'FAHIMA002',
    companyName: 'FAHIMA',
    contactName: 'Fahima Farook',
    phoneNumber: '8042798545',
    email: 'fahimafarook510@gmail.com',
    username: 'fahima002',
    cabinNumber: 'AIC RAISE Incubatee',
    cohort: 'Authorized Startup',
    companyType: 'Incubated Startup',
    secretEnvName: 'STARTUP_PASSWORD_FAHIMA002',
  },
  {
    id: 'BANNARI003',
    companyName: 'BANNARI Amman HR Solutions',
    contactName: 'BANNARI Amman HR Solutions',
    phoneNumber: '8848655006',
    email: 'bannariammanhrsolutions@gmail.com',
    username: 'bannari003',
    cabinNumber: 'AIC RAISE Incubatee',
    cohort: 'Authorized Startup',
    companyType: 'Incubated Startup',
    secretEnvName: 'STARTUP_PASSWORD_BANNARI003',
  },
  {
    id: 'BUYO004',
    companyName: 'BUYO FUEL',
    contactName: 'BUYO FUEL',
    phoneNumber: '9043677775',
    email: 'accounts@buyofuel.com',
    username: 'buyo004',
    cabinNumber: 'AIC RAISE Incubatee',
    cohort: 'Authorized Startup',
    companyType: 'Incubated Startup',
    secretEnvName: 'STARTUP_PASSWORD_BUYO004',
  },
  {
    id: 'VIRTUE005',
    companyName: 'SETHUPATHY (VIRTUE)',
    contactName: 'Sethupathy',
    phoneNumber: '8610384884',
    email: 'sethupathys@virtuecorporate.com',
    username: 'virtue005',
    cabinNumber: 'AIC RAISE Incubatee',
    cohort: 'Authorized Startup',
    companyType: 'Incubated Startup',
    secretEnvName: 'STARTUP_PASSWORD_VIRTUE005',
  },
  {
    id: 'TEST006',
    companyName: 'Srinesh Test Startup',
    contactName: 'Srinesh',
    phoneNumber: 'Pending Verification',
    email: 'srineshgoplalakrishnan01@gmail.com',
    username: 'srinesh006',
    cabinNumber: 'AIC RAISE Incubatee',
    cohort: 'Authorized Startup',
    companyType: 'Incubated Startup',
    secretEnvName: 'STARTUP_PASSWORD_TEST006',
  },
] as const;

const STARTUP_BY_EMAIL = new Map<string, AuthorizedStartupSpec>(
  AUTHORIZED_STARTUPS.map((s) => [s.email.trim().toLowerCase(), s])
);

const STARTUP_BY_ID = new Map<string, AuthorizedStartupSpec>(
  AUTHORIZED_STARTUPS.map((s) => [s.id.trim().toUpperCase(), s])
);

export function normalizeStartupEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAuthorizedStartupEmail(email: string): boolean {
  return STARTUP_BY_EMAIL.has(normalizeStartupEmail(email));
}

export function findAuthorizedStartupByEmail(email: string): AuthorizedStartupSpec | null {
  return STARTUP_BY_EMAIL.get(normalizeStartupEmail(email)) ?? null;
}

export function findAuthorizedStartupById(startupId: string): AuthorizedStartupSpec | null {
  return STARTUP_BY_ID.get(startupId.trim().toUpperCase()) ?? null;
}

/**
 * Resolves the administrator-supplied initial temporary password strictly from
 * server-side environment secrets. Never hardcodes or invents any fallback password.
 */
export function resolveInitialStartupSecret(startup: AuthorizedStartupSpec): string {
  const perStartup = cleanEnvValue(process.env[startup.secretEnvName]);
  if (perStartup) {
    return perStartup;
  }
  const sharedInitial = cleanEnvValue(process.env.AUTHORIZED_STARTUP_INITIAL_PASSWORD);
  return sharedInitial || '';
}
