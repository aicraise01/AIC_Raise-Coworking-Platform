export type UserRole = 'tenant' | 'admin';

export type TenantStatus = 'active' | 'inactive' | 'pending_approval' | 'rejected';

export type RegistrationApprovalStatus = 'pending' | 'approved' | 'rejected';

export type FacilityStatus = 'active' | 'inactive';

export type BookingStatus = 'confirmed' | 'cancelled' | 'overridden';

export type OverrideStatus = 'none' | 'priority_override' | 'overridden_by_admin';

export type EnvironmentMode = 'TESTING' | 'DEPLOYMENT';

export type AuditAction =
  | 'AUTH_SIGN_IN'
  | 'ADMIN_PASSWORD_CHANGED'
  | 'PASSWORD_RESET_COMPLETED'
  | 'BOOKING_CREATED'
  | 'BOOKING_UPDATED'
  | 'BOOKING_CANCELLED'
  | 'CANCELLATION_REQUESTED'
  | 'CANCELLATION_APPROVED'
  | 'CANCELLATION_REJECTED'
  | 'SLOT_OVERRIDDEN'
  | 'TENANT_REGISTRATION_SUBMITTED'
  | 'TENANT_EMAIL_VERIFIED'
  | 'TENANT_REGISTRATION_APPROVED'
  | 'TENANT_REGISTRATION_REJECTED'
  | 'TENANT_CREATED'
  | 'TENANT_UPDATED'
  | 'TENANT_DEACTIVATED'
  | 'TENANT_REACTIVATED'
  | 'FACILITY_UPDATED'
  | 'FACILITY_STATUS_CHANGED'
  | 'SETTINGS_UPDATED'
  | 'REPORT_EXPORTED'
  | 'STORAGE_CONFIG_UPDATED'
  | 'STORAGE_AUTH_CONNECTED'
  | 'STORAGE_TEST_RUN'
  | 'DATABASE_SHEET_PROVISIONED'
  | 'DRIVE_EXPORT_UPLOADED'
  | 'DRIVE_FILE_DOWNLOADED';

export interface Facility {
  id: string;
  name: string;
  slug: string;
  floorZone: string;
  capacity: number;
  description: string;
  amenities: string[];
  operatingStart: string; // HH:mm
  operatingEnd: string;   // HH:mm
  imageUrl: string;
  status: FacilityStatus;
  updatedAt: string;
}

export interface TenantAccount {
  id: string;
  companyName: string;
  contactName: string;
  phoneNumber: string;
  email: string;
  username: string;
  cabinNumber: string;
  cohort: string;
  companyType?: string;
  emailVerified?: boolean;
  registrationRequestId?: string;
  adminApprovalStatus?: RegistrationApprovalStatus;
  bookingAccessEnabled?: boolean;
  mustChangePassword?: boolean;
  status: TenantStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TenantRegistrationRequestRecord {
  id: string;
  tenantId: string;
  companyName: string;
  startupName: string;
  officialEmail: string;
  contactPersonName: string;
  companyType: string;
  emailVerified: boolean;
  termsAccepted: boolean;
  termsAcceptedAt: string;
  status: RegistrationApprovalStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewedById?: string;
  reviewedByName?: string;
  decisionNote?: string;
}

export interface EmailDispatchLogEntry {
  id: string;
  timestamp: string;
  recipient: string;
  eventType:
    | 'registration_verification'
    | 'registration_received'
    | 'registration_approved'
    | 'registration_rejected'
    | 'cancellation_received'
    | 'cancellation_approved'
    | 'cancellation_rejected'
    | 'password_reset'
  | 'concern_submitted';
  subject: string;
  deliveryStatus: 'sent' | 'queued_preview' | 'failed';
  detail?: string;
}

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  username: string;
  title: string;
  isSuperAdmin?: boolean;
  mustChangePassword?: boolean;
}

export interface AuthSession {
  token: string;
  role: UserRole;
  userId: string;
  displayName: string;
  organization: string;
  email: string;
  environment: EnvironmentMode;
  issuedAt: string;
  isSuperAdmin?: boolean;
  mustChangePassword?: boolean;
}

export interface BookingRecord {
  id: string;
  facilityId: string;
  facilityName: string;
  tenantId: string;
  tenantName: string;
  tenantPhone?: string;
  tenantEmail?: string;
  createdBy: string;
  bookedByRole: UserRole;
  date: string; // YYYY-MM-DD (Asia/Kolkata)
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  purpose: string;
  attendeesCount?: number;
  status: BookingStatus;
  overrideStatus: OverrideStatus;
  overrideReason?: string;
  overriddenByBookingId?: string;
  cancellationReason?: string;
  verificationRef: string; // Secure opaque verification token for QR code
  createdAt: string;
  updatedAt: string;
}

export type CancellationRequestStatus = 'pending' | 'approved' | 'rejected';

export interface CancellationRequestRecord {
  id: string;
  bookingId: string;
  facilityId: string;
  facilityName: string;
  tenantId: string;
  companyName: string;
  tenantName: string;
  tenantEmail?: string;
  bookingDate: string; // YYYY-MM-DD
  bookingStartTime: string; // HH:mm
  bookingEndTime: string; // HH:mm
  reason: string;
  status: CancellationRequestStatus;
  submittedAt: string;
  submittedById: string;
  submittedByName: string;
  reviewedAt?: string;
  reviewedById?: string;
  reviewedByName?: string;
  adminDecisionNote?: string;
}

export interface TenantNotificationRecord {
  id: string;
  tenantId: string;
  bookingId: string;
  requestId: string;
  type: 'cancellation_approved' | 'cancellation_rejected';
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
}

export interface OverrideRecord {
  id: string;
  timestamp: string;
  adminId: string;
  adminName: string;
  affectedBookingId: string;
  newOrPriorityBookingId: string;
  facilityName: string;
  date: string;
  reason: string;
  beforeSnapshot: string;
  afterSnapshot: string;
}

export interface SlotAvailability {
  startTime: string;
  endTime: string;
  state: 'available' | 'booked' | 'closed';
  isOwnBooking: boolean;
  cancelledCount: number;
  cancelledSlots: Array<{
    bookingId: string;
    date: string;
    startTime: string;
    endTime: string;
    cancellationReason?: string;
    tenantName?: string;
  }>;
  // Admin-only or own-booking attribution fields
  bookingId?: string;
  tenantName?: string;
  purpose?: string;
  overrideStatus?: OverrideStatus;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  targetType:
    | 'booking'
    | 'cancellation_request'
    | 'registration_request'
    | 'tenant'
    | 'facility'
    | 'report'
    | 'session'
    | 'settings'
    | 'storage';
  targetId: string;
  summary: string;
  beforeValue?: string;
  afterValue?: string;
  details?: string;
}

export interface SystemSettings {
  timezone: 'Asia/Kolkata';
  defaultOperatingStart: string; // Default 09:00
  defaultOperatingEnd: string;   // Default 18:00
  bookingIntervalMinutes: 30 | 60; // Default 30
  maxBookingHours: number;
  concernNotificationEmail?: string;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_CONCERN_NOTIFICATION_EMAIL = 'srineshgopalakrishnan01@gmail.com';

export const CONCERN_CATEGORIES = [
  'Facility & Equipment',
  'Booking Issue',
  'Cleanliness & Maintenance',
  'Wi-Fi & Utilities',
  'Access & Security',
  'Account & Access',
  'Other / General',
] as const;

export interface ConcernTicketRecord {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantEmail: string;
  category: string;
  message: string;
  status: 'open' | 'closed';
  closedByRole?: 'tenant' | 'admin';
  closedByName?: string;
  createdAt: string;
  closedAt?: string;
}

export interface EnvironmentStorageTarget {
  folderName: string;
  folderId: string;
  ticketsFolderId: string;
  exportsFolderId: string;
  spreadsheetName: string;
  spreadsheetId: string;
  lastSyncedAt?: string;
}

export interface GoogleStorageConfig {
  rootFolderUrl: string;
  rootFolderId: string;
  rootFolderName: string;
  autoUploadExports: boolean;
  connectedEmail?: string;
  lastTestedAt?: string;
  lastTestStatus?: 'passed' | 'failed';
  lastTestMessage?: string;
  testing: EnvironmentStorageTarget;
  deployment: EnvironmentStorageTarget;
  updatedAt: string;
  updatedBy: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface StorageTestStep {
  step: string;
  passed: boolean;
  detail: string;
}

export interface StorageTestResult {
  passed: boolean;
  testedAt: string;
  folderId: string;
  folderName: string;
  spreadsheetChecked: boolean;
  steps: StorageTestStep[];
}

export interface CreateBookingInput {
  facilityId: string;
  tenantId: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
  allowOverride?: boolean;
  overrideReason?: string;
}

export interface UpdateBookingInput {
  bookingId: string;
  facilityId: string;
  tenantId: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
  allowOverride?: boolean;
  overrideReason?: string;
}

export interface BookingConflictSummary {
  bookingId: string;
  startTime: string;
  endTime: string;
  tenantName?: string;
  purpose?: string;
}

export interface ServiceResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  conflicts?: BookingConflictSummary[];
}
