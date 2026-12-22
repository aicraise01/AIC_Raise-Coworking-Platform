import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  AuditLogEntry,
  BookingRecord,
  DriveFileItem,
  EnvironmentMode,
  Facility,
  OverrideRecord,
  StorageTestResult,
  StorageTestStep,
  SystemSettings,
  TenantAccount,
} from '../types/booking';
import { formatTime12h } from '../utils/timeSlots';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Strictly held in memory (never persisted to localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedWorkspaceUser: User | null = null;

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

export function isValidGoogleId(id: string): boolean {
  return DRIVE_ID_REGEX.test(id.trim());
}

export function parseGoogleFolderId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (isValidGoogleId(trimmed)) return trimmed;

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{8,128})/);
  if (folderMatch) return folderMatch[1];

  const paramMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{8,128})/);
  if (paramMatch) return paramMatch[1];

  return '';
}

export function parseGoogleSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (isValidGoogleId(trimmed)) return trimmed;

  const sheetMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{8,128})/);
  if (sheetMatch) return sheetMatch[1];

  return '';
}

export function getSafeDriveFolderUrl(folderId: string): string {
  if (!isValidGoogleId(folderId)) return '';
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

export function getSafeSpreadsheetUrl(spreadsheetId: string): string {
  if (!isValidGoogleId(spreadsheetId)) return '';
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

export function getSafeDriveFileUrl(fileId: string): string {
  if (!isValidGoogleId(fileId)) return '';
  return `https://drive.google.com/open?id=${encodeURIComponent(fileId)}`;
}

export function initWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      cachedWorkspaceUser = user;
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedWorkspaceUser = null;
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function connectGoogleWorkspaceAccount(): Promise<{
  user: User;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google authorization succeeded, but no Workspace access token was issued.');
    }
    cachedWorkspaceUser = result.user;
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGoogleWorkspaceAccount(): Promise<void> {
  cachedAccessToken = null;
  cachedWorkspaceUser = null;
  try {
    await auth.signOut();
  } catch {
    // Ignore signOut errors when clearing session state
  }
}

export function getWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export function getWorkspaceUser(): User | null {
  return cachedWorkspaceUser;
}

function requireToken(): string {
  if (!cachedAccessToken) {
    throw new Error('Google account authorization is required. Sign in with Google first.');
  }
  return cachedAccessToken;
}

async function parseApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body?.error?.message) {
      if (res.status === 401) {
        cachedAccessToken = null;
        return 'Google session expired. Please reconnect your Google account.';
      }
      return body.error.message;
    }
  } catch {
    // fallback below
  }
  if (res.status === 401) {
    cachedAccessToken = null;
    return 'Google session expired. Please reconnect your Google account.';
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function verifyDriveFolder(folderId: string): Promise<{
  id: string;
  name: string;
  canAddChildren: boolean;
}> {
  const token = requireToken();
  if (!isValidGoogleId(folderId)) {
    throw new Error('Invalid Google Drive folder ID format.');
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      folderId
    )}?fields=id,name,mimeType,capabilities(canAddChildren)&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Unable to read Google Drive folder'));
  }

  const data = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    capabilities?: { canAddChildren?: boolean };
  };

  if (data.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error(`"${data.name}" is not a Google Drive folder.`);
  }

  return {
    id: data.id,
    name: data.name,
    canAddChildren: Boolean(data.capabilities?.canAddChildren ?? true),
  };
}

async function findOrCreateSubfolder(
  parentFolderId: string,
  folderName: string
): Promise<{ id: string; name: string; created: boolean }> {
  const token = requireToken();
  if (!isValidGoogleId(parentFolderId)) {
    throw new Error('Invalid parent folder ID.');
  }

  const escapedName = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `'${parentFolderId}' in parents and name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!listRes.ok) {
    throw new Error(await parseApiError(listRes, `Failed to search for folder "${folderName}"`));
  }

  const listJson = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (listJson.files && listJson.files.length > 0) {
    return { id: listJson.files[0].id, name: listJson.files[0].name, created: false };
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId],
      }),
    }
  );

  if (!createRes.ok) {
    throw new Error(await parseApiError(createRes, `Failed to create folder "${folderName}"`));
  }

  const created = (await createRes.json()) as { id: string; name: string };
  return { id: created.id, name: created.name, created: true };
}

export async function provisionEnvironmentFolders(
  rootFolderId: string,
  names: {
    testingFolderName: string;
    productionFolderName: string;
  }
): Promise<{
  testing: { folderId: string; ticketsFolderId: string; exportsFolderId: string };
  deployment: { folderId: string; ticketsFolderId: string; exportsFolderId: string };
}> {
  await verifyDriveFolder(rootFolderId);

  const testRoot = await findOrCreateSubfolder(rootFolderId, names.testingFolderName || 'TESTING');
  const testTickets = await findOrCreateSubfolder(testRoot.id, 'Testing_Booking_Tickets');
  const testExports = await findOrCreateSubfolder(testRoot.id, 'Testing_Exports');

  const prodRoot = await findOrCreateSubfolder(
    rootFolderId,
    names.productionFolderName || 'DEPLOYMENT'
  );
  const prodTickets = await findOrCreateSubfolder(prodRoot.id, 'Production_Booking_Tickets');
  const prodExports = await findOrCreateSubfolder(prodRoot.id, 'Production_Exports');

  return {
    testing: {
      folderId: testRoot.id,
      ticketsFolderId: testTickets.id,
      exportsFolderId: testExports.id,
    },
    deployment: {
      folderId: prodRoot.id,
      ticketsFolderId: prodTickets.id,
      exportsFolderId: prodExports.id,
    },
  };
}

export async function listDriveFolderFiles(folderId: string): Promise<DriveFileItem[]> {
  const token = requireToken();
  if (!isValidGoogleId(folderId)) {
    throw new Error('Invalid Google Drive folder ID.');
  }

  const q = `'${folderId}' in parents and trashed = false`;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&orderBy=folder,modifiedTime desc&pageSize=50&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Failed to list files in Google Drive folder'));
  }

  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files ?? [];
}

export async function uploadBlobToDriveFolder(
  folderId: string,
  filename: string,
  mimeType: string,
  blob: Blob
): Promise<DriveFileItem> {
  const token = requireToken();
  if (!isValidGoogleId(folderId)) {
    throw new Error('Invalid target Google Drive folder ID.');
  }

  const boundary = `aic_raise_boundary_${Date.now()}`;
  const metadata = JSON.stringify({
    name: filename,
    parents: [folderId],
    mimeType,
  });

  const bodyBlob = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: bodyBlob,
    }
  );

  if (!res.ok) {
    throw new Error(await parseApiError(res, `Failed to upload ${filename} to Google Drive`));
  }

  return (await res.json()) as DriveFileItem;
}

export async function downloadDriveFileBlob(
  file: DriveFileItem
): Promise<{ blob: Blob; downloadName: string }> {
  const token = requireToken();
  if (!isValidGoogleId(file.id)) {
    throw new Error('Invalid Google Drive file ID.');
  }

  let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    file.id
  )}?alt=media&supportsAllDrives=true`;
  let downloadName = file.name;

  if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
    const exportMime =
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=${encodeURIComponent(exportMime)}`;
    if (!downloadName.toLowerCase().endsWith('.xlsx')) {
      downloadName = `${downloadName}.xlsx`;
    }
  } else if (file.mimeType === 'application/vnd.google-apps.document') {
    const exportMime = 'application/pdf';
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=${encodeURIComponent(exportMime)}`;
    if (!downloadName.toLowerCase().endsWith('.pdf')) {
      downloadName = `${downloadName}.pdf`;
    }
  }

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    throw new Error(await parseApiError(res, `Failed to download "${file.name}"`));
  }

  const blob = await res.blob();
  return { blob, downloadName };
}

export async function runDriveReadWriteTest(
  folderId: string,
  spreadsheetId?: string
): Promise<StorageTestResult> {
  const token = requireToken();
  const steps: StorageTestStep[] = [];
  const testedAt = new Date().toISOString();
  let folderName = folderId;

  // 1. Read Folder
  try {
    const meta = await verifyDriveFolder(folderId);
    folderName = meta.name;
    steps.push({
      step: 'Folder Read Access',
      passed: true,
      detail: `Verified "${meta.name}" (${meta.id}).`,
    });
  } catch (err) {
    steps.push({
      step: 'Folder Read Access',
      passed: false,
      detail: err instanceof Error ? err.message : 'Unable to read target folder.',
    });
    return {
      passed: false,
      testedAt,
      folderId,
      folderName,
      spreadsheetChecked: false,
      steps,
    };
  }

  // 2. Write Test Probe File
  const probeName = `aic-raise-connection-test-${Date.now()}.txt`;
  const probeContent = `AIC RAISE Admin Storage Verification · ${testedAt}`;
  let createdProbeId = '';

  try {
    const uploaded = await uploadBlobToDriveFolder(
      folderId,
      probeName,
      'text/plain',
      new Blob([probeContent], { type: 'text/plain' })
    );
    createdProbeId = uploaded.id;
    steps.push({
      step: 'Drive Write Check',
      passed: true,
      detail: `Created verification file "${uploaded.name}".`,
    });
  } catch (err) {
    steps.push({
      step: 'Drive Write Check',
      passed: false,
      detail: err instanceof Error ? err.message : 'Drive folder write permission failed.',
    });
    return {
      passed: false,
      testedAt,
      folderId,
      folderName,
      spreadsheetChecked: false,
      steps,
    };
  }

  // 3. Read-Back Verification
  try {
    const readRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        createdProbeId
      )}?alt=media&supportsAllDrives=true`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const text = await readRes.text();
    const matched = readRes.ok && text === probeContent;
    steps.push({
      step: 'Read-Back Verification',
      passed: matched,
      detail: matched
        ? 'Downloaded probe content matched written payload byte-for-byte.'
        : 'Read-back payload mismatch.',
    });
  } catch (err) {
    steps.push({
      step: 'Read-Back Verification',
      passed: false,
      detail: err instanceof Error ? err.message : 'Failed reading verification file.',
    });
  }

  // 4. Cleanup Probe File
  try {
    const delRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        createdProbeId
      )}?supportsAllDrives=true`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    steps.push({
      step: 'Test Probe Cleanup',
      passed: delRes.ok,
      detail: delRes.ok
        ? 'Removed temporary test file cleanly.'
        : 'Temporary test file remains in Drive.',
    });
  } catch (err) {
    steps.push({
      step: 'Test Probe Cleanup',
      passed: false,
      detail: err instanceof Error ? err.message : 'Failed deleting probe file.',
    });
  }

  // 5. Optional Google Sheets Database Read Check
  let spreadsheetChecked = false;
  if (spreadsheetId && isValidGoogleId(spreadsheetId)) {
    spreadsheetChecked = true;
    try {
      const sheetRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=properties.title,sheets.properties.title`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!sheetRes.ok) {
        throw new Error(await parseApiError(sheetRes, 'Unable to read Google Sheets database'));
      }
      const meta = (await sheetRes.json()) as {
        properties?: { title?: string };
        sheets?: Array<{ properties?: { title?: string } }>;
      };
      const tabNames = (meta.sheets ?? []).map((s) => s.properties?.title).filter(Boolean);
      steps.push({
        step: 'Google Sheets DB Read',
        passed: true,
        detail: `Verified "${meta.properties?.title ?? 'Spreadsheet'}" (${tabNames.length} tabs).`,
      });
    } catch (err) {
      steps.push({
        step: 'Google Sheets DB Read',
        passed: false,
        detail: err instanceof Error ? err.message : 'Failed reading Google Sheets database.',
      });
    }
  }

  return {
    passed: steps.every((s) => s.passed),
    testedAt,
    folderId,
    folderName,
    spreadsheetChecked,
    steps,
  };
}

export interface DatabaseSnapshotPayload {
  environment: EnvironmentMode;
  settings: SystemSettings;
  facilities: Facility[];
  tenants: TenantAccount[];
  bookings: BookingRecord[];
  overrides: OverrideRecord[];
  auditLogs: AuditLogEntry[];
}

const SHEET_TABS = [
  'Bookings',
  'Tenants',
  'Facilities',
  'Cancelled_Bookings',
  'Overrides',
  'Audit_Logs',
  'Settings',
] as const;

function buildSheetValueRanges(snapshot: DatabaseSnapshotPayload): Array<{
  range: string;
  values: (string | number)[][];
}> {
  const tenantMap = new Map(snapshot.tenants.map((t) => [t.id, t]));

  const bookingsValues: (string | number)[][] = [
    [
      'Startup Name',
      'Startup ID',
      'Phone Number',
      'Gmail',
      'Booking Slot (Start - End)',
      'Date',
      'Start Time',
      'End Time',
      'Facility',
      'Booking ID',
      'Status',
      'Purpose',
      'Attendees',
      'Override Reason',
      'Cancellation Reason',
    ],
    ...snapshot.bookings.map((b) => {
      const t = tenantMap.get(b.tenantId);
      return [
        b.tenantName,
        b.tenantId,
        b.tenantPhone || t?.phoneNumber || '',
        b.tenantEmail || t?.email || '',
        `${formatTime12h(b.startTime)} - ${formatTime12h(b.endTime)}`,
        b.date,
        b.startTime,
        b.endTime,
        b.facilityName,
        b.id,
        b.status.toUpperCase(),
        b.purpose,
        b.attendeesCount ?? '',
        b.overrideReason ?? '',
        b.cancellationReason ?? '',
      ];
    }),
  ];

  const tenantsValues: (string | number)[][] = [
    ['Startup ID', 'Startup Name', 'Contact Person', 'Phone Number', 'Gmail', 'Username', 'Cabin', 'Cohort', 'Status'],
    ...snapshot.tenants.map((t) => [
      t.id,
      t.companyName,
      t.contactName,
      t.phoneNumber,
      t.email,
      t.username,
      t.cabinNumber,
      t.cohort,
      t.status.toUpperCase(),
    ]),
  ];

  const facilitiesValues: (string | number)[][] = [
    ['Facility ID', 'Name', 'Floor Zone', 'Capacity', 'Open (IST)', 'Close (IST)', 'Status', 'Amenities'],
    ...snapshot.facilities.map((f) => [
      f.id,
      f.name,
      f.floorZone,
      f.capacity,
      f.operatingStart,
      f.operatingEnd,
      f.status.toUpperCase(),
      f.amenities.join('; '),
    ]),
  ];

  const cancelledValues: (string | number)[][] = [
    ['Startup Name', 'Startup ID', 'Phone Number', 'Gmail', 'Booking Slot (Start - End)', 'Date', 'Facility', 'Booking ID', 'Cancellation Reason'],
    ...snapshot.bookings
      .filter((b) => b.status === 'cancelled')
      .map((b) => {
        const t = tenantMap.get(b.tenantId);
        return [
          b.tenantName,
          b.tenantId,
          b.tenantPhone || t?.phoneNumber || '',
          b.tenantEmail || t?.email || '',
          `${formatTime12h(b.startTime)} - ${formatTime12h(b.endTime)}`,
          b.date,
          b.facilityName,
          b.id,
          b.cancellationReason ?? '',
        ];
      }),
  ];

  const overridesValues: (string | number)[][] = [
    ['Override ID', 'Timestamp', 'Admin', 'Affected Booking', 'Priority Booking', 'Facility', 'Date', 'Reason', 'Before', 'After'],
    ...snapshot.overrides.map((o) => [
      o.id,
      o.timestamp,
      o.adminName,
      o.affectedBookingId,
      o.newOrPriorityBookingId,
      o.facilityName,
      o.date,
      o.reason,
      o.beforeSnapshot,
      o.afterSnapshot,
    ]),
  ];

  const auditValues: (string | number)[][] = [
    ['Audit ID', 'Timestamp', 'Actor', 'Role', 'Action', 'Target Type', 'Target ID', 'Summary', 'Before', 'After', 'Details'],
    ...snapshot.auditLogs.map((a) => [
      a.id,
      a.timestamp,
      a.actorName,
      a.actorRole.toUpperCase(),
      a.action,
      a.targetType,
      a.targetId,
      a.summary,
      a.beforeValue ?? '',
      a.afterValue ?? '',
      a.details ?? '',
    ]),
  ];

  const settingsValues: (string | number)[][] = [
    ['Key', 'Value'],
    ['Environment', snapshot.environment],
    ['Timezone', snapshot.settings.timezone],
    ['Default Operating Start', snapshot.settings.defaultOperatingStart],
    ['Default Operating End', snapshot.settings.defaultOperatingEnd],
    ['Booking Interval Minutes', snapshot.settings.bookingIntervalMinutes],
    ['Max Booking Hours', snapshot.settings.maxBookingHours],
    ['Updated At', snapshot.settings.updatedAt],
    ['Updated By', snapshot.settings.updatedBy],
  ];

  return [
    { range: 'Bookings!A1', values: bookingsValues },
    { range: 'Tenants!A1', values: tenantsValues },
    { range: 'Facilities!A1', values: facilitiesValues },
    { range: 'Cancelled_Bookings!A1', values: cancelledValues },
    { range: 'Overrides!A1', values: overridesValues },
    { range: 'Audit_Logs!A1', values: auditValues },
    { range: 'Settings!A1', values: settingsValues },
  ];
}

export async function createBookingDatabaseSpreadsheet(
  targetFolderId: string,
  spreadsheetTitle: string,
  snapshot: DatabaseSnapshotPayload
): Promise<{ spreadsheetId: string; spreadsheetName: string }> {
  const token = requireToken();
  if (!isValidGoogleId(targetFolderId)) {
    throw new Error('Select or verify a valid Google Drive folder first.');
  }

  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: spreadsheetTitle,
        timeZone: 'Asia/Kolkata',
      },
      sheets: SHEET_TABS.map((title) => ({ properties: { title } })),
    }),
  });

  if (!createRes.ok) {
    throw new Error(await parseApiError(createRes, 'Failed to create Google Sheets booking database'));
  }

  const created = (await createRes.json()) as {
    spreadsheetId: string;
    properties?: { title?: string };
  };
  const spreadsheetId = created.spreadsheetId;

  // Move newly created spreadsheet into the configured Testing/Production Google Drive folder
  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      spreadsheetId
    )}?fields=parents&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (metaRes.ok) {
    const metaJson = (await metaRes.json()) as { parents?: string[] };
    const removeParents = (metaJson.parents ?? []).join(',');
    const moveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      spreadsheetId
    )}?addParents=${encodeURIComponent(targetFolderId)}${
      removeParents ? `&removeParents=${encodeURIComponent(removeParents)}` : ''
    }&supportsAllDrives=true`;
    await fetch(moveUrl, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  await syncSnapshotToSpreadsheet(spreadsheetId, snapshot);

  return {
    spreadsheetId,
    spreadsheetName: created.properties?.title ?? spreadsheetTitle,
  };
}

export async function syncSnapshotToSpreadsheet(
  spreadsheetId: string,
  snapshot: DatabaseSnapshotPayload
): Promise<{ spreadsheetTitle: string; updatedTabs: number }> {
  const token = requireToken();
  if (!isValidGoogleId(spreadsheetId)) {
    throw new Error('Invalid Google Spreadsheet ID.');
  }

  // Always inspect actual existing tabs first rather than assuming tab names exist
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=properties.title,sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!metaRes.ok) {
    throw new Error(await parseApiError(metaRes, 'Failed to read spreadsheet metadata'));
  }
  const meta = (await metaRes.json()) as {
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  const existingTitles = new Set(
    (meta.sheets ?? []).map((s) => s.properties?.title).filter((t): t is string => Boolean(t))
  );

  // Add any missing structured tabs
  const missingTabs = SHEET_TABS.filter((tab) => !existingTitles.has(tab));
  if (missingTabs.length > 0) {
    const batchAddRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({ addSheet: { properties: { title } } })),
        }),
      }
    );
    if (!batchAddRes.ok) {
      throw new Error(await parseApiError(batchAddRes, 'Failed preparing database worksheets'));
    }
  }

  // Clear existing ranges cleanly before writing current snapshot
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchClear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ranges: SHEET_TABS.map((t) => `${t}!A1:Z5000`),
      }),
    }
  );

  const data = buildSheetValueRanges(snapshot);
  const writeRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data,
      }),
    }
  );

  if (!writeRes.ok) {
    throw new Error(await parseApiError(writeRes, 'Failed syncing booking records to Google Sheets'));
  }

  return {
    spreadsheetTitle: meta.properties?.title ?? 'AIC RAISE Database',
    updatedTabs: data.length,
  };
}
