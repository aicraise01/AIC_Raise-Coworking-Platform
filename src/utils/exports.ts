import QRCode from 'qrcode';
import { buildTicketQrUrl } from '../components/QrCodeBox';
import * as XLSX from 'xlsx';
import {
  AuditLogEntry,
  BookingRecord,
  Facility,
  OverrideRecord,
  TenantAccount,
} from '../types/booking';
import {
  formatDuration,
  formatReadableDate,
  formatTime12h,
  formatTimestampIST,
} from './timeSlots';

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: string | number | undefined): string {
  const str = value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadBookingsCsv(bookings: BookingRecord[], filenamePrefix = 'aic-raise-bookings'): void {
  const headers = [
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
    'Duration',
    'Purpose',
    'Cancellation Reason',
    'Override Reason',
  ];

  const rows = bookings.map((b) => [
    b.tenantName,
    b.tenantId,
    b.tenantPhone ?? '',
    b.tenantEmail ?? '',
    `${formatTime12h(b.startTime)} - ${formatTime12h(b.endTime)}`,
    b.date,
    b.startTime,
    b.endTime,
    b.facilityName,
    b.id,
    b.status.toUpperCase(),
    formatDuration(b.startTime, b.endTime),
    b.purpose,
    b.cancellationReason ?? '',
    b.overrideReason ?? '',
  ]);

  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`);
}

export function saveBlobToBrowser(blob: Blob, filename: string): void {
  triggerBlobDownload(blob, filename);
}

export function buildMultiSheetExcelBlob(payload: {
  bookings: BookingRecord[];
  tenants: TenantAccount[];
  facilities: Facility[];
  overrides: OverrideRecord[];
  auditLogs: AuditLogEntry[];
  environment: string;
}): { blob: Blob; filename: string } {
  const wb = XLSX.utils.book_new();
  const tenantMap = new Map(payload.tenants.map((t) => [t.id, t]));

  const bookingsRows = payload.bookings.map((b) => {
    const t = tenantMap.get(b.tenantId);
    return {
      'Startup Name': b.tenantName,
      'Startup ID': b.tenantId,
      'Phone Number': b.tenantPhone || t?.phoneNumber || '',
      'Gmail': b.tenantEmail || t?.email || '',
      'Booking Slot (Start - End)': `${formatTime12h(b.startTime)} - ${formatTime12h(b.endTime)}`,
      'Date': b.date,
      'Start Time': b.startTime,
      'End Time': b.endTime,
      'Facility': b.facilityName,
      'Booking ID': b.id,
      'Status': b.status.toUpperCase(),
      'Purpose': b.purpose,
      'Attendees': b.attendeesCount ?? '',
      'Created By': b.createdBy,
      'Cancellation Reason': b.cancellationReason ?? '',
      'Override Reason': b.overrideReason ?? '',
    };
  });

  const tenantRows = payload.tenants.map((t) => ({
    'Startup ID': t.id,
    'Startup Name': t.companyName,
    'Contact Person': t.contactName,
    'Phone Number': t.phoneNumber,
    'Gmail': t.email,
    'Username': t.username,
    'Cabin': t.cabinNumber,
    'Cohort': t.cohort,
    'Status': t.status.toUpperCase(),
    'Created At': t.createdAt,
  }));

  const facilityRows = payload.facilities.map((f) => ({
    'Facility ID': f.id,
    'Facility Name': f.name,
    'Floor Zone': f.floorZone,
    'Capacity': f.capacity,
    'Operating Start': f.operatingStart,
    'Operating End': f.operatingEnd,
    'Status': f.status.toUpperCase(),
    'Amenities': f.amenities.join('; '),
  }));

  const cancelledRows = payload.bookings
    .filter((b) => b.status === 'cancelled')
    .map((b) => {
      const t = tenantMap.get(b.tenantId);
      return {
        'Startup Name': b.tenantName,
        'Startup ID': b.tenantId,
        'Phone Number': b.tenantPhone || t?.phoneNumber || '',
        'Gmail': b.tenantEmail || t?.email || '',
        'Booking Slot (Start - End)': `${formatTime12h(b.startTime)} - ${formatTime12h(b.endTime)}`,
        'Date': b.date,
        'Facility': b.facilityName,
        'Booking ID': b.id,
        'Cancellation Reason': b.cancellationReason ?? '',
      };
    });

  const overrideRows = payload.overrides.map((o) => ({
    'Override ID': o.id,
    'Timestamp': o.timestamp,
    'Admin Name': o.adminName,
    'Affected Booking ID': o.affectedBookingId,
    'Priority Booking ID': o.newOrPriorityBookingId,
    'Facility': o.facilityName,
    'Date': o.date,
    'Reason': o.reason,
    'Before': o.beforeSnapshot,
    'After': o.afterSnapshot,
  }));

  const auditRows = payload.auditLogs.map((a) => ({
    'Audit ID': a.id,
    'Timestamp': a.timestamp,
    'Actor': a.actorName,
    'Role': a.actorRole.toUpperCase(),
    'Action': a.action,
    'Target Type': a.targetType,
    'Target ID': a.targetId,
    'Summary': a.summary,
    'Before': a.beforeValue ?? '',
    'After': a.afterValue ?? '',
    'Details': a.details ?? '',
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bookingsRows.length ? bookingsRows : [{ Info: 'No records' }]), 'Bookings');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tenantRows.length ? tenantRows : [{ Info: 'No records' }]), 'Tenants');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(facilityRows.length ? facilityRows : [{ Info: 'No records' }]), 'Facilities');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cancelledRows.length ? cancelledRows : [{ Info: 'No cancelled bookings' }]), 'Cancelled Bookings');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(overrideRows.length ? overrideRows : [{ Info: 'No overrides' }]), 'Overrides');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRows.length ? auditRows : [{ Info: 'No audit logs' }]), 'Audit Logs');

  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `AIC-RAISE-${payload.environment}-Report-${dateStr}.xlsx`;
  const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([arrayBuf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, filename };
}

export function exportMultiSheetExcel(payload: {
  bookings: BookingRecord[];
  tenants: TenantAccount[];
  facilities: Facility[];
  overrides: OverrideRecord[];
  auditLogs: AuditLogEntry[];
  environment: string;
}): void {
  const { blob, filename } = buildMultiSheetExcelBlob(payload);
  triggerBlobDownload(blob, filename);
}

async function loadLogoImage(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = '/assets/aistudio/AIC_Rathinam__1__c167b52f.png';
  });
}

async function renderTicketCanvas(booking: BookingRecord, facility?: Facility): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  const width = 1200;
  const height = 740;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Top Header Bar
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, 132);

  const logoImg = await loadLogoImage();
  let textStartX = 56;
  if (logoImg) {
    const naturalW = logoImg.naturalWidth || 320;
    const naturalH = logoImg.naturalHeight || 60;
    const targetH = 60;
    const targetW = Math.min(340, Math.round((naturalW / naturalH) * targetH));
    const boxPadX = 14;
    const boxPadY = 10;
    const boxY = Math.round((132 - (targetH + boxPadY * 2)) / 2);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(56, boxY, targetW + boxPadX * 2, targetH + boxPadY * 2);
    ctx.drawImage(logoImg, 56 + boxPadX, boxY + boxPadY, targetW, targetH);
    textStartX = 56 + targetW + boxPadX * 2 + 24;
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 32px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('AIC RAISE', textStartX, 62);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 18px "DM Sans", sans-serif';
  ctx.fillText('Facility Booking Confirmation Ticket · Asia/Kolkata (IST)', textStartX, 94);

  ctx.fillStyle = '#93c5fd';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(booking.id, width - 56, 76);
  ctx.textAlign = 'left';

  // Status Line
  const statusColor =
    booking.status === 'confirmed' ? '#15803d' : booking.status === 'overridden' ? '#b45309' : '#b91c1c';
  ctx.fillStyle = statusColor;
  ctx.font = '700 17px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`STATUS: ${booking.status.toUpperCase()}`, 56, 186);

  // Facility Name
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(booking.facilityName, 56, 236);

  ctx.fillStyle = '#475569';
  ctx.font = '400 20px "DM Sans", sans-serif';
  ctx.fillText(
    `${facility?.floorZone ?? 'AIC RAISE Campus'} · Capacity ${facility?.capacity ?? '-'} seats`,
    56,
    270
  );

  // Hairline divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, 304);
  ctx.lineTo(840, 304);
  ctx.stroke();

  // Detail grid (left side)
  const drawField = (label: string, val: string, x: number, y: number, maxWidth = 380) => {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 14px "DM Sans", sans-serif';
    ctx.fillText(label.toUpperCase(), x, y, maxWidth);
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 22px "DM Sans", sans-serif';
    ctx.fillText(val, x, y + 32, maxWidth);
  };

  drawField('Startup Name', booking.tenantName, 56, 354, 384);
  drawField('Startup ID', booking.tenantId, 460, 354, 380);
  drawField('Phone Number', booking.tenantPhone || '—', 56, 446, 384);
  drawField('Gmail', booking.tenantEmail || '—', 460, 446, 380);
  drawField('Booking Date', formatReadableDate(booking.date), 56, 538, 384);
  drawField(
    'Booking Slot (IST)',
    `${formatTime12h(booking.startTime)} – ${formatTime12h(booking.endTime)} (${formatDuration(
      booking.startTime,
      booking.endTime
    )})`,
    460,
    538,
    380
  );

  // QR Verification Box (right column)
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.fillRect(880, 178, 264, 380);
  ctx.strokeRect(880, 178, 264, 380);

  const qrCanvas = document.createElement('canvas');
  const qrPayload = buildTicketQrUrl(booking.id, booking.verificationRef);
  await QRCode.toCanvas(qrCanvas, qrPayload, {
    width: 204,
    margin: 1,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  ctx.drawImage(qrCanvas, 910, 208);

  ctx.fillStyle = '#475569';
  ctx.font = '600 13px "DM Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCAN TO VERIFY TICKET', 1012, 446);
  ctx.fillStyle = '#0f172a';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.fillText(booking.verificationRef, 1012, 474);
  ctx.textAlign = 'left';

  // Footer
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 650, width, 90);
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(0, 650);
  ctx.lineTo(width, 650);
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '400 16px "DM Sans", sans-serif';
  ctx.fillText(`Issued ${formatTimestampIST(booking.createdAt)} · Non-transferable facility pass`, 56, 700);
  ctx.textAlign = 'right';
  ctx.fillText('AIC RAISE Incubation Operations', width - 56, 700);
  ctx.textAlign = 'left';

  return canvas;
}

export async function downloadBookingTicketJpg(booking: BookingRecord, facility?: Facility): Promise<void> {
  const canvas = await renderTicketCanvas(booking, facility);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `AIC-RAISE-Ticket-${booking.id}.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Generates a valid PDF 1.4 binary embedding the high-resolution JPEG ticket canvas
 * so "Download PDF" works cleanly in-browser without popups or window.open.
 */
export async function downloadBookingTicketPdf(booking: BookingRecord, facility?: Facility): Promise<void> {
  const canvas = await renderTicketCanvas(booking, facility);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const base64 = dataUrl.split(',')[1];
  const raw = atob(base64);
  const imgBytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    imgBytes[i] = raw.charCodeAt(i);
  }

  // Landscape A5/Letter-proportioned PDF page matching 1200x740 canvas (600x370 pt)
  const pageW = 600;
  const pageH = 370;
  const contentStream = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    byteLength += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    byteLength += b.length;
  };

  pushStr('%PDF-1.4\n');

  offsets.push(byteLength);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets.push(byteLength);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets.push(byteLength);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(byteLength);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`
  );
  pushBytes(imgBytes);
  pushStr('\nendstream\nendobj\n');

  offsets.push(byteLength);
  pushStr(`5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  const xrefOffset = byteLength;
  pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const pdfBlob = new Blob(chunks as unknown as BlobPart[], { type: 'application/pdf' });
  triggerBlobDownload(pdfBlob, `AIC-RAISE-Ticket-${booking.id}.pdf`);
}
