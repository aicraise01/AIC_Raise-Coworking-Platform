import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Folder,
  FolderPlus,
  HardDrive,
  Link2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TestTube2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  connectGoogleWorkspaceAccount,
  createBookingDatabaseSpreadsheet,
  disconnectGoogleWorkspaceAccount,
  downloadDriveFileBlob,
  getSafeDriveFileUrl,
  getSafeDriveFolderUrl,
  getSafeSpreadsheetUrl,
  getWorkspaceAccessToken,
  getWorkspaceUser,
  initWorkspaceAuth,
  isValidGoogleId,
  listDriveFolderFiles,
  parseGoogleFolderId,
  parseGoogleSpreadsheetId,
  provisionEnvironmentFolders,
  runDriveReadWriteTest,
  syncSnapshotToSpreadsheet,
  uploadBlobToDriveFolder,
  verifyDriveFolder,
} from '../services/googleWorkspaceService';
import {
  getEnvironmentSnapshotForAdmin,
  getGoogleStorageConfigForAdmin,
  recordReportExportAudit,
  recordStorageAuditEvent,
  updateGoogleStorageConfig,
} from '../services/platformService';
import { DriveFileItem, GoogleStorageConfig, StorageTestResult } from '../types/booking';
import { buildMultiSheetExcelBlob, saveBlobToBrowser } from '../utils/exports';
import { formatTimestampIST } from '../utils/timeSlots';

interface PendingConfirmation {
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

const APPS_SCRIPT_GUARD_SNIPPET = `/**
 * AIC RAISE — Admin-Only Google Apps Script Backend Guard
 * Stores Folder IDs, Spreadsheet IDs, and OAuth config strictly in Script Properties.
 * Never expose Drive/Sheets IDs or admin actions to tenant sessions.
 */
function handleAdminStorageRequest_(e, session) {
  if (!session || session.role !== 'admin') {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: 'FORBIDDEN: Administrator authorization required for Google Drive storage operations.'
    })).setMimeType(ContentService.MimeType.JSON);
  }
  const props = PropertiesService.getScriptProperties();
  const rootFolderId = props.getProperty('AIC_RAISE_ROOT_FOLDER_ID');
  const envKey = session.environment === 'DEPLOYMENT' ? 'PROD_SHEET_ID' : 'TEST_SHEET_ID';
  const sheetId = props.getProperty(envKey);
  // Perform DriveApp / SpreadsheetApp work strictly inside verified admin context
  return { rootFolderId, sheetId };
}`;

function formatBytes(sizeStr?: string): string {
  if (!sizeStr) return '—';
  const n = Number(sizeStr);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileTypeLabel(mimeType: string): string {
  if (mimeType === 'application/vnd.google-apps.folder') return 'Folder';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheet';
  if (mimeType.includes('spreadsheetml')) return 'Excel (.xlsx)';
  if (mimeType === 'application/pdf') return 'PDF';
  return 'File';
}

export function GoogleDriveStoragePanel() {
  const { session, environment } = useAuth();

  const [config, setConfig] = useState<GoogleStorageConfig | null>(() => {
    if (!session || session.role !== 'admin') return null;
    return getGoogleStorageConfigForAdmin(session).data ?? null;
  });

  const [googleConnected, setGoogleConnected] = useState<boolean>(() =>
    Boolean(getWorkspaceAccessToken())
  );
  const [googleEmail, setGoogleEmail] = useState<string>(
    () => getWorkspaceUser()?.email ?? config?.connectedEmail ?? ''
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Editable form fields
  const [rootFolderInput, setRootFolderInput] = useState(config?.rootFolderUrl ?? '');
  const [rootFolderName, setRootFolderName] = useState(config?.rootFolderName ?? 'AIC_RAISE_BOOKING');
  const [testingFolderName, setTestingFolderName] = useState(config?.testing.folderName ?? 'TESTING');
  const [testingFolderInput, setTestingFolderInput] = useState(config?.testing.folderId ?? '');
  const [testingSheetInput, setTestingSheetInput] = useState(config?.testing.spreadsheetId ?? '');
  const [prodFolderName, setProdFolderName] = useState(config?.deployment.folderName ?? 'DEPLOYMENT');
  const [prodFolderInput, setProdFolderInput] = useState(config?.deployment.folderId ?? '');
  const [prodSheetInput, setProdSheetInput] = useState(config?.deployment.spreadsheetId ?? '');
  const [autoUploadExports, setAutoUploadExports] = useState(config?.autoUploadExports ?? true);

  // Live Drive Diagnostics & Browser
  const [testResult, setTestResult] = useState<StorageTestResult | null>(null);
  const [browseScope, setBrowseScope] = useState<'root' | 'env' | 'exports'>('root');
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const [showAppsScriptGuard, setShowAppsScriptGuard] = useState(false);
  const authSectionRef = useRef<HTMLElement>(null);

  const syncFormFromConfig = useCallback((cfg: GoogleStorageConfig) => {
    setConfig(cfg);
    setRootFolderInput(cfg.rootFolderUrl || getSafeDriveFolderUrl(cfg.rootFolderId));
    setRootFolderName(cfg.rootFolderName);
    setTestingFolderName(cfg.testing.folderName);
    setTestingFolderInput(cfg.testing.folderId);
    setTestingSheetInput(cfg.testing.spreadsheetId);
    setProdFolderName(cfg.deployment.folderName);
    setProdFolderInput(cfg.deployment.folderId);
    setProdSheetInput(cfg.deployment.spreadsheetId);
    setAutoUploadExports(cfg.autoUploadExports);
  }, []);

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      (user) => {
        setGoogleConnected(Boolean(getWorkspaceAccessToken()));
        if (user.email) setGoogleEmail(user.email);
      },
      () => {
        setGoogleConnected(false);
      }
    );
    return unsub;
  }, []);

  if (!session || session.role !== 'admin' || !config) {
    return null;
  }

  const activeEnvKey = environment === 'DEPLOYMENT' ? 'deployment' : 'testing';
  const activeTarget = config[activeEnvKey];

  const getSelectedBrowseFolderId = (): string => {
    if (browseScope === 'exports' && activeTarget.exportsFolderId) {
      return activeTarget.exportsFolderId;
    }
    if (browseScope === 'env' && activeTarget.folderId) {
      return activeTarget.folderId;
    }
    return config.rootFolderId;
  };

  const ensureGoogleConnected = (): boolean => {
    if (googleConnected && getWorkspaceAccessToken()) {
      return true;
    }
    setNotice(null);
    setError(
      'Google authorization required. Click "Sign in with Google" at the top of this page to authorize Drive & Sheets.'
    );
    authSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return false;
  };

  const refreshFiles = async (overrideFolderId?: string) => {
    if (!ensureGoogleConnected()) return;
    const targetId = overrideFolderId || getSelectedBrowseFolderId();
    if (!isValidGoogleId(targetId)) {
      setError('Enter a valid Google Drive folder URL or ID first.');
      return;
    }
    setBusyAction('list-files');
    setError(null);
    try {
      const files = await listDriveFolderFiles(targetId);
      setDriveFiles(files);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch Google Drive files.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setBusyAction('auth');
    setError(null);
    setNotice(null);
    try {
      const { user } = await connectGoogleWorkspaceAccount();
      setGoogleConnected(true);
      const email = user.email ?? 'Authorized Google Admin';
      setGoogleEmail(email);

      const updated = updateGoogleStorageConfig(
        session,
        { ...config, connectedEmail: email },
        `Connected Google Workspace storage account (${email})`
      );
      if (updated.ok && updated.data) {
        syncFormFromConfig(updated.data);
      }
      recordStorageAuditEvent(
        session,
        'STORAGE_AUTH_CONNECTED',
        config.rootFolderId || 'google-auth',
        `Authorized Google Drive & Sheets access for ${email}`
      );
      setNotice(`Authorized Google account: ${email}`);

      if (isValidGoogleId(config.rootFolderId)) {
        try {
          const files = await listDriveFolderFiles(config.rootFolderId);
          setDriveFiles(files);
        } catch {
          // User may still update folder ID below
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGoogleDisconnect = async () => {
    setBusyAction('disconnect');
    await disconnectGoogleWorkspaceAccount();
    setGoogleConnected(false);
    setDriveFiles([]);
    recordStorageAuditEvent(
      session,
      'STORAGE_CONFIG_UPDATED',
      config.rootFolderId || 'google-auth',
      `Disconnected Google Workspace storage token (${googleEmail || session.displayName})`
    );
    setNotice('Disconnected Google Workspace session token from memory.');
    setBusyAction(null);
  };

  const buildPendingConfigFromInputs = (): GoogleStorageConfig | null => {
    const parsedRootId = parseGoogleFolderId(rootFolderInput);
    if (!parsedRootId) {
      setError('Enter a valid Google Drive Root Folder link or Folder ID.');
      return null;
    }
    const parsedTestFolderId = testingFolderInput.trim()
      ? parseGoogleFolderId(testingFolderInput)
      : '';
    if (testingFolderInput.trim() && !parsedTestFolderId) {
      setError('Testing folder link or ID is not a valid Google Drive folder reference.');
      return null;
    }
    const parsedProdFolderId = prodFolderInput.trim()
      ? parseGoogleFolderId(prodFolderInput)
      : '';
    if (prodFolderInput.trim() && !parsedProdFolderId) {
      setError('Production folder link or ID is not a valid Google Drive folder reference.');
      return null;
    }
    const parsedTestSheetId = testingSheetInput.trim()
      ? parseGoogleSpreadsheetId(testingSheetInput)
      : '';
    if (testingSheetInput.trim() && !parsedTestSheetId) {
      setError('Testing spreadsheet link or ID is not valid.');
      return null;
    }
    const parsedProdSheetId = prodSheetInput.trim()
      ? parseGoogleSpreadsheetId(prodSheetInput)
      : '';
    if (prodSheetInput.trim() && !parsedProdSheetId) {
      setError('Production spreadsheet link or ID is not valid.');
      return null;
    }

    return {
      ...config,
      rootFolderId: parsedRootId,
      rootFolderUrl: getSafeDriveFolderUrl(parsedRootId),
      rootFolderName: rootFolderName.trim() || 'AIC_RAISE_BOOKING',
      autoUploadExports,
      testing: {
        ...config.testing,
        folderName: testingFolderName.trim() || 'TESTING',
        folderId: parsedTestFolderId,
        spreadsheetId: parsedTestSheetId,
      },
      deployment: {
        ...config.deployment,
        folderName: prodFolderName.trim() || 'DEPLOYMENT',
        folderId: parsedProdFolderId,
        spreadsheetId: parsedProdSheetId,
      },
    };
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const next = buildPendingConfigFromInputs();
    if (!next) return;

    const res = updateGoogleStorageConfig(session, next);
    if (!res.ok || !res.data) {
      setError(res.error ?? 'Unable to save storage configuration.');
      return;
    }
    syncFormFromConfig(res.data);
    setNotice('Saved Google Drive & Sheets storage configuration.');
  };

  const handleVerifyRootFolder = async () => {
    if (!ensureGoogleConnected()) return;
    setError(null);
    setNotice(null);
    const parsedId = parseGoogleFolderId(rootFolderInput);
    if (!parsedId) {
      setError('Enter a valid Google Drive folder link or ID first.');
      return;
    }
    setBusyAction('verify-folder');
    try {
      const meta = await verifyDriveFolder(parsedId);
      setRootFolderName(meta.name);
      const next: GoogleStorageConfig = {
        ...config,
        rootFolderId: meta.id,
        rootFolderUrl: getSafeDriveFolderUrl(meta.id),
        rootFolderName: meta.name,
      };
      const saved = updateGoogleStorageConfig(
        session,
        next,
        `Verified Drive root folder "${meta.name}" (${meta.id})`
      );
      if (saved.ok && saved.data) {
        syncFormFromConfig(saved.data);
      }
      setNotice(`Verified Google Drive folder: "${meta.name}"`);
      await refreshFiles(meta.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Folder verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const promptProvisionFolders = () => {
    if (!ensureGoogleConnected()) return;
    const pending = buildPendingConfigFromInputs();
    if (!pending) return;

    setConfirmation({
      title: 'Create Testing & Production Folders in Google Drive?',
      description: `This will verify root folder "${pending.rootFolderName}" and create (if missing) isolated environment subfolders inside your Google Drive.`,
      details: [
        `${pending.testing.folderName}/ → Testing_Booking_Tickets, Testing_Exports`,
        `${pending.deployment.folderName}/ → Production_Booking_Tickets, Production_Exports`,
      ],
      confirmLabel: 'Create Folders',
      onConfirm: async () => {
        setBusyAction('provision-folders');
        setError(null);
        setNotice(null);
        try {
          const folders = await provisionEnvironmentFolders(pending.rootFolderId, {
            testingFolderName: pending.testing.folderName,
            productionFolderName: pending.deployment.folderName,
          });
          const next: GoogleStorageConfig = {
            ...pending,
            testing: { ...pending.testing, ...folders.testing },
            deployment: { ...pending.deployment, ...folders.deployment },
          };
          const saved = updateGoogleStorageConfig(
            session,
            next,
            `Provisioned Testing & Production Drive subfolders under ${pending.rootFolderId}`
          );
          if (saved.ok && saved.data) {
            syncFormFromConfig(saved.data);
          }
          setNotice('Provisioned isolated TESTING and DEPLOYMENT folders in Google Drive.');
          await refreshFiles(pending.rootFolderId);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed provisioning Drive folders.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const promptCreateDatabaseSheet = () => {
    if (!ensureGoogleConnected()) return;
    const pending = buildPendingConfigFromInputs();
    if (!pending) return;
    const envTarget = pending[activeEnvKey];
    const targetFolderId = envTarget.folderId || pending.rootFolderId;

    setConfirmation({
      title: `Create ${environment} Google Sheets Database?`,
      description: `A new 7-tab Google Sheets booking database ("${envTarget.spreadsheetName}") will be created inside your configured Google Drive folder and populated with current ${environment} records.`,
      details: [
        `Target Drive Folder ID: ${targetFolderId}`,
        'Worksheets: Bookings, Tenants, Facilities, Cancelled_Bookings, Overrides, Audit_Logs, Settings',
      ],
      confirmLabel: 'Create Google Sheet',
      onConfirm: async () => {
        setBusyAction('create-sheet');
        setError(null);
        setNotice(null);
        try {
          const snapRes = getEnvironmentSnapshotForAdmin(session);
          if (!snapRes.ok || !snapRes.data) {
            throw new Error(snapRes.error ?? 'Failed reading snapshot.');
          }
          const created = await createBookingDatabaseSpreadsheet(
            targetFolderId,
            envTarget.spreadsheetName,
            snapRes.data
          );
          const next: GoogleStorageConfig = {
            ...pending,
            [activeEnvKey]: {
              ...envTarget,
              spreadsheetId: created.spreadsheetId,
              spreadsheetName: created.spreadsheetName,
              lastSyncedAt: new Date().toISOString(),
            },
          };
          const saved = updateGoogleStorageConfig(
            session,
            next,
            `Created ${environment} Google Sheets booking database (${created.spreadsheetId})`
          );
          if (saved.ok && saved.data) {
            syncFormFromConfig(saved.data);
          }
          recordStorageAuditEvent(
            session,
            'DATABASE_SHEET_PROVISIONED',
            created.spreadsheetId,
            `Created ${environment} Google Sheets database "${created.spreadsheetName}"`,
            { details: `Folder ID: ${targetFolderId}` }
          );
          setNotice(`Created and populated Google Sheet "${created.spreadsheetName}".`);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed creating Google Sheet.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const promptSyncDatabaseSheet = () => {
    if (!ensureGoogleConnected()) return;
    const pending = buildPendingConfigFromInputs();
    if (!pending) return;
    const envTarget = pending[activeEnvKey];
    if (!isValidGoogleId(envTarget.spreadsheetId)) {
      setError(`Link or create a ${environment} Google Sheets database first.`);
      return;
    }

    setConfirmation({
      title: `Update ${environment} Google Sheets Database?`,
      description:
        'This will overwrite the existing rows in all 7 tabs of the linked Google Sheet with the latest records from this environment.',
      details: [
        `Spreadsheet ID: ${envTarget.spreadsheetId}`,
        'Existing rows in Bookings, Tenants, Facilities, Cancelled_Bookings, Overrides, Audit_Logs, and Settings will be refreshed.',
      ],
      confirmLabel: 'Sync to Google Sheet',
      onConfirm: async () => {
        setBusyAction('sync-sheet');
        setError(null);
        setNotice(null);
        try {
          const snapRes = getEnvironmentSnapshotForAdmin(session);
          if (!snapRes.ok || !snapRes.data) {
            throw new Error(snapRes.error ?? 'Failed reading environment snapshot.');
          }
          const result = await syncSnapshotToSpreadsheet(envTarget.spreadsheetId, snapRes.data);
          const next: GoogleStorageConfig = {
            ...pending,
            [activeEnvKey]: {
              ...envTarget,
              spreadsheetName: result.spreadsheetTitle,
              lastSyncedAt: new Date().toISOString(),
            },
          };
          const saved = updateGoogleStorageConfig(
            session,
            next,
            `Synced ${environment} database to Google Sheet "${result.spreadsheetTitle}"`
          );
          if (saved.ok && saved.data) {
            syncFormFromConfig(saved.data);
          }
          setNotice(
            `Synced ${result.updatedTabs} worksheets to Google Sheet "${result.spreadsheetTitle}".`
          );
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed syncing Google Sheet.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const promptRunReadWriteTest = () => {
    if (!ensureGoogleConnected()) return;
    const pending = buildPendingConfigFromInputs();
    if (!pending) return;
    const envTarget = pending[activeEnvKey];
    const targetFolderId = envTarget.folderId || pending.rootFolderId;

    setConfirmation({
      title: 'Run Google Drive Read/Write Connection Test?',
      description:
        'This test verifies folder permissions by creating a temporary text file in Google Drive, reading it back, deleting it, and checking linked Spreadsheet access.',
      details: [
        `Target Folder ID: ${targetFolderId}`,
        envTarget.spreadsheetId
          ? `Linked Sheet ID: ${envTarget.spreadsheetId}`
          : 'No Google Sheet linked for this environment (Drive check only)',
      ],
      confirmLabel: 'Run Test',
      onConfirm: async () => {
        setBusyAction('test');
        setError(null);
        setNotice(null);
        try {
          const res = await runDriveReadWriteTest(
            targetFolderId,
            envTarget.spreadsheetId || undefined
          );
          setTestResult(res);

          const next: GoogleStorageConfig = {
            ...pending,
            lastTestedAt: res.testedAt,
            lastTestStatus: res.passed ? 'passed' : 'failed',
            lastTestMessage: res.passed
              ? `Read/Write verified on ${res.folderName}`
              : 'One or more storage checks failed',
          };
          const saved = updateGoogleStorageConfig(session, next);
          if (saved.ok && saved.data) {
            syncFormFromConfig(saved.data);
          }
          recordStorageAuditEvent(
            session,
            'STORAGE_TEST_RUN',
            targetFolderId,
            `Google Drive read/write test ${res.passed ? 'PASSED' : 'FAILED'} on ${res.folderName}`,
            {
              details: res.steps.map((s) => `${s.step}: ${s.passed ? 'OK' : 'FAIL'}`).join(' · '),
            }
          );
          if (res.passed) {
            setNotice(`Read/Write connection test passed for "${res.folderName}".`);
          } else {
            setError('Connection test reported one or more errors. See step details below.');
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Connection test failed.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const promptUploadExcelExport = () => {
    if (!ensureGoogleConnected()) return;
    const pending = buildPendingConfigFromInputs();
    if (!pending) return;
    const envTarget = pending[activeEnvKey];
    const targetFolderId =
      envTarget.exportsFolderId || envTarget.folderId || pending.rootFolderId;

    const snapRes = getEnvironmentSnapshotForAdmin(session);
    if (!snapRes.ok || !snapRes.data) {
      setError(snapRes.error ?? 'Failed reading booking records.');
      return;
    }
    const { blob, filename } = buildMultiSheetExcelBlob(snapRes.data);

    setConfirmation({
      title: 'Upload Multi-Sheet Excel (.xlsx) Export to Google Drive?',
      description: `This will upload "${filename}" (containing Bookings, Tenants, Facilities, Cancelled Bookings, Overrides, and Audit Logs) into your configured Google Drive folder.`,
      details: [
        `Environment: ${environment}`,
        `Destination Folder ID: ${targetFolderId}`,
        `Records included: ${snapRes.data.bookings.length} bookings`,
      ],
      confirmLabel: 'Upload .xlsx to Drive',
      onConfirm: async () => {
        setBusyAction('upload-xlsx');
        setError(null);
        setNotice(null);
        try {
          const uploaded = await uploadBlobToDriveFolder(
            targetFolderId,
            filename,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            blob
          );
          recordReportExportAudit(
            session,
            'XLSX',
            `Uploaded to Google Drive folder ${targetFolderId} (${uploaded.id})`,
            snapRes.data!.bookings.length
          );
          recordStorageAuditEvent(
            session,
            'DRIVE_EXPORT_UPLOADED',
            uploaded.id,
            `Uploaded ${uploaded.name} to Google Drive (${environment})`,
            { details: `Folder ID: ${targetFolderId}` }
          );
          setNotice(`Uploaded "${uploaded.name}" to Google Drive.`);
          await refreshFiles(targetFolderId);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed uploading Excel export to Drive.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const handleLocalExcelDownload = () => {
    const snapRes = getEnvironmentSnapshotForAdmin(session);
    if (!snapRes.ok || !snapRes.data) return;
    const { blob, filename } = buildMultiSheetExcelBlob(snapRes.data);
    saveBlobToBrowser(blob, filename);
    recordReportExportAudit(
      session,
      'XLSX',
      `Admin Settings Storage download (${environment})`,
      snapRes.data.bookings.length
    );
    setNotice(`Downloaded ${filename} to your device.`);
  };

  const handleDownloadDriveFile = async (file: DriveFileItem) => {
    setBusyAction(`dl-${file.id}`);
    setError(null);
    try {
      const { blob, downloadName } = await downloadDriveFileBlob(file);
      saveBlobToBrowser(blob, downloadName);
      recordStorageAuditEvent(
        session,
        'DRIVE_FILE_DOWNLOADED',
        file.id,
        `Downloaded Drive file "${downloadName}"`,
        { details: `MIME: ${file.mimeType}` }
      );
      setNotice(`Downloaded "${downloadName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed downloading file from Drive.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_GUARD_SNIPPET);
      setNotice('Copied Apps Script admin guard snippet.');
    } catch {
      setError('Clipboard copy unavailable in this browser context.');
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Authorization & Connection Status Banner */}
      <section ref={authSectionRef} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Google Drive Storage
              </h2>
              <span className="text-[11px] font-mono font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 px-2 py-0.5 rounded">
                ADMIN ONLY
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Admin-only Google Drive folders, Sheets database, and exports.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {googleConnected ? (
              <>
                <div className="text-right hidden sm:block">
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center justify-end gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Google Authorized</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{googleEmail}</p>
                </div>
                <button
                  type="button"
                  onClick={handleGoogleDisconnect}
                  disabled={busyAction !== null}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Disconnect Google
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={busyAction !== null}
                className="gsi-material-button"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">Sign in with Google</span>
                </div>
              </button>
            )}
          </div>
        </div>

        {/* Status Matrix */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Google Connection</p>
            <p
              className={`text-sm font-bold mt-1 ${
                googleConnected ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {googleConnected ? 'Connected (Active)' : 'Not Authorized'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {googleConnected ? googleEmail : 'In-memory session token required'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Root Drive Folder</p>
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1 truncate">{config.rootFolderName}</p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {config.rootFolderId || 'Unset'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {environment} Database Sheet
            </p>
            <p
              className={`text-sm font-bold mt-1 ${
                activeTarget.spreadsheetId ? 'text-slate-900 dark:text-slate-100' : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {activeTarget.spreadsheetId ? activeTarget.spreadsheetName : 'Not Provisioned'}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {activeTarget.spreadsheetId || 'Create or link sheet below'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Last Read/Write Check</p>
            <p
              className={`text-sm font-bold mt-1 ${
                config.lastTestStatus === 'passed'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : config.lastTestStatus === 'failed'
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {config.lastTestStatus === 'passed'
                ? 'Passed'
                : config.lastTestStatus === 'failed'
                ? 'Failed'
                : 'Not Tested'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {config.lastTestedAt ? formatTimestampIST(config.lastTestedAt) : 'Run test below'}
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}
      </section>

      {/* 2. Storage Configuration & Testing / Production Folders */}
      <form
        onSubmit={handleSaveConfig}
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        {/* Left: Root Folder & Environment Folders */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Drive Folders
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Updated {formatTimestampIST(config.updatedAt)}
              </p>
            </div>

            {isValidGoogleId(config.rootFolderId) && (
              <a
                href={getSafeDriveFolderUrl(config.rootFolderId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300 whitespace-nowrap"
              >
                <span>Open Root Folder</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
            <div className="sm:col-span-8">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Google Drive Root Folder Link or ID
              </label>
              <input
                type="text"
                value={rootFolderInput}
                onChange={(e) => setRootFolderInput(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Root Folder Name
              </label>
              <input
                type="text"
                value={rootFolderName}
                onChange={(e) => setRootFolderName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/30 space-y-3">
              <p className="text-xs font-bold text-amber-900 dark:text-amber-300">TESTING Storage Folder</p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Folder Name
                </label>
                <input
                  type="text"
                  value={testingFolderName}
                  onChange={(e) => setTestingFolderName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Testing Folder Link / ID (optional)
                </label>
                <input
                  type="text"
                  value={testingFolderInput}
                  onChange={(e) => setTestingFolderInput(e.target.value)}
                  placeholder="Auto-created when provisioned"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/30 space-y-3">
              <p className="text-xs font-bold text-emerald-900 dark:text-emerald-300">PRODUCTION (DEPLOYMENT) Folder</p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Folder Name
                </label>
                <input
                  type="text"
                  value={prodFolderName}
                  onChange={(e) => setProdFolderName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Production Folder Link / ID (optional)
                </label>
                <input
                  type="text"
                  value={prodFolderInput}
                  onChange={(e) => setProdFolderInput(e.target.value)}
                  placeholder="Auto-created when provisioned"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoUploadExports}
              onChange={(e) => setAutoUploadExports(e.target.checked)}
            />
            <span>Auto-archive Excel (.xlsx) exports in {environment}</span>
          </label>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
            >
              Save Config
            </button>

            <button
              type="button"
              onClick={handleVerifyRootFolder}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Verify Folder</span>
            </button>

            <button
              type="button"
              onClick={promptProvisionFolders}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50 whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create Env Folders</span>
            </button>
          </div>
        </div>

        {/* Right: Google Sheets Database & Connection Diagnostics */}
        <div className="lg:col-span-5 space-y-6">
          {/* Google Sheets DB Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <span>Google Sheets Database</span>
              </h3>
              <span className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                {environment}
              </span>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Testing Spreadsheet URL or ID
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={testingSheetInput}
                    onChange={(e) => setTestingSheetInput(e.target.value)}
                    placeholder="Paste Sheet ID/URL or create below"
                    className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                  {isValidGoogleId(config.testing.spreadsheetId) && (
                    <a
                      href={getSafeSpreadsheetUrl(config.testing.spreadsheetId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-blue-700 dark:text-blue-400 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                      aria-label="Open Testing Google Sheet"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Production (Deployment) Spreadsheet URL or ID
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={prodSheetInput}
                    onChange={(e) => setProdSheetInput(e.target.value)}
                    placeholder="Paste Sheet ID/URL or create below"
                    className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                  {isValidGoogleId(config.deployment.spreadsheetId) && (
                    <a
                      href={getSafeSpreadsheetUrl(config.deployment.spreadsheetId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-blue-700 dark:text-blue-400 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                      aria-label="Open Production Google Sheet"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={promptCreateDatabaseSheet}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Database className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Create {environment} DB Sheet</span>
              </button>

              <button
                type="button"
                onClick={promptSyncDatabaseSheet}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sync Data to Sheet</span>
              </button>
            </div>
          </div>

          {/* Read/Write Diagnostics Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <TestTube2 className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                <span>Read/Write Connection Test</span>
              </h3>
              <button
                type="button"
                onClick={promptRunReadWriteTest}
                disabled={busyAction !== null}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'test' ? 'Testing...' : 'Run Test'}
              </button>
            </div>

            {testResult ? (
              <div className="space-y-2 pt-1">
                {testResult.steps.map((s) => (
                  <div
                    key={s.step}
                    className="flex items-start justify-between gap-3 text-xs py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0"
                  >
                    <div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200">{s.step}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{s.detail}</p>
                    </div>
                    <span
                      className={`font-mono font-semibold shrink-0 ${
                        s.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {s.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verifies folder read access, creates &amp; deletes a temporary probe file, and checks
                linked Google Sheets metadata.
              </p>
            )}
          </div>
        </div>
      </form>

      {/* 3. Stored Booking Reports & Drive Files Browser */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Stored Booking Reports &amp; Drive Files
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Browsing Folder ID:{' '}
              <span className="font-mono text-slate-700 dark:text-slate-200">
                {getSelectedBrowseFolderId() || 'Not configured'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setBrowseScope('root');
                  if (googleConnected && isValidGoogleId(config.rootFolderId)) {
                    void refreshFiles(config.rootFolderId);
                  }
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                  browseScope === 'root'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Root
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!activeTarget.folderId) {
                    setError(
                      `Click "Create Env Folders" above first to create the ${environment} subfolder.`
                    );
                    return;
                  }
                  setError(null);
                  setBrowseScope('env');
                  if (googleConnected) {
                    void refreshFiles(activeTarget.folderId);
                  }
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                  browseScope === 'env'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {environment}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!activeTarget.exportsFolderId) {
                    setError(
                      `Click "Create Env Folders" above first to create the ${environment} Exports subfolder.`
                    );
                    return;
                  }
                  setError(null);
                  setBrowseScope('exports');
                  if (googleConnected) {
                    void refreshFiles(activeTarget.exportsFolderId);
                  }
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                  browseScope === 'exports'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Exports
              </button>
            </div>

            <button
              type="button"
              onClick={() => refreshFiles()}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load Files</span>
            </button>

            <button
              type="button"
              onClick={handleLocalExcelDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download .xlsx</span>
            </button>

            <button
              type="button"
              onClick={promptUploadExcelExport}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export &amp; Upload .xlsx to Drive</span>
            </button>
          </div>
        </div>

        {!googleConnected ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Click &ldquo;Sign in with Google&rdquo; above to browse Drive files.
          </div>
        ) : driveFiles.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Click &ldquo;Load Files&rdquo; to inspect this Drive folder.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">File / Folder Name</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Modified (IST)</th>
                  <th className="py-3 px-4 text-right">Size</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {driveFiles.map((file) => {
                  const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                  return (
                    <tr key={file.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        {isFolder ? (
                          <Folder className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                        ) : (
                          <FileSpreadsheet
                            className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate max-w-md">{file.name}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {getFileTypeLabel(file.mimeType)}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {file.modifiedTime ? formatTimestampIST(file.modifiedTime) : '—'}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-600 dark:text-slate-300 text-right tabular-nums whitespace-nowrap">
                        {formatBytes(file.size)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-3">
                        {!isFolder && (
                          <button
                            type="button"
                            onClick={() => handleDownloadDriveFile(file)}
                            disabled={busyAction !== null}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Download</span>
                          </button>
                        )}
                        {isValidGoogleId(file.id) && (
                          <a
                            href={getSafeDriveFileUrl(file.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                          >
                            <span>Open</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4. Apps Script Role Guard */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAppsScriptGuard((v) => !v)}
          className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true" />
            <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Apps Script Role Guard
            </span>
          </div>
          {showAppsScriptGuard ? (
            <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          )}
        </button>

        {showAppsScriptGuard && (
          <div className="px-6 pb-6 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Admin-only ScriptProperties guard snippet.
              </p>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg shrink-0"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copy</span>
              </button>
            </div>
            <pre className="text-xs font-mono bg-slate-950 text-slate-100 rounded-lg p-4 overflow-x-auto leading-relaxed border border-slate-800">
              {APPS_SCRIPT_GUARD_SNIPPET}
            </pre>
          </div>
        )}
      </section>

      {/* Mandatory Explicit Confirmation Modal for Drive / Sheets Write Operations */}
      {confirmation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 id="drive-confirm-title" className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              {confirmation.title}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmation.description}
            </p>
            <ul className="space-y-1.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-700 dark:text-slate-200">
              {confirmation.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmation(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const action = confirmation.onConfirm;
                  setConfirmation(null);
                  await action();
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
              >
                {confirmation.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
