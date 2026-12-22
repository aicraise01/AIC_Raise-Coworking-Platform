import { useState } from 'react';
import { Download, FileImage, Printer } from 'lucide-react';
import { BookingRecord, Facility } from '../types/booking';
import { downloadBookingTicketJpg, downloadBookingTicketPdf } from '../utils/exports';
import {
  formatDuration,
  formatReadableDate,
  formatTime12h,
  formatTimestampIST,
} from '../utils/timeSlots';
import { QrCodeBox, buildTicketQrUrl } from './QrCodeBox';
import { BookingStatusLabel } from './StatusText';

interface ConfirmationTicketCardProps {
  booking: BookingRecord;
  facility?: Facility;
}

export function ConfirmationTicketCard({ booking, facility }: ConfirmationTicketCardProps) {
  const [downloading, setDownloading] = useState<'pdf' | 'jpg' | null>(null);

  const handleDownloadPdf = async () => {
    setDownloading('pdf');
    try {
      await downloadBookingTicketPdf(booking, facility);
    } finally {
      setDownloading(null);
    }
  };

  const handleDownloadJpg = async () => {
    setDownloading('jpg');
    try {
      await downloadBookingTicketJpg(booking, facility);
    } finally {
      setDownloading(null);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Ticket Header */}
        <div className="bg-slate-900 dark:bg-slate-950 text-white px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b dark:border-slate-800">
          <div className="flex items-center gap-3.5">
            <div className="bg-white rounded-lg px-2.5 py-1.5 shrink-0">
              <img
                src="/assets/aistudio/AIC_Rathinam__1__c167b52f.png"
                alt="AIC RAISE"
                className="h-8 sm:h-9 w-auto max-w-[220px] object-contain"
              />
            </div>
            <div>
              <p className="font-display text-lg font-bold tracking-tight">AIC RAISE</p>
              <p className="text-xs text-slate-300 mt-0.5">
                Official Facility Booking Pass · Asia/Kolkata (IST)
              </p>
            </div>
          </div>
          <div className="sm:text-right">
            <p className="text-[11px] text-slate-400">Booking Reference</p>
            <p className="font-mono text-base font-semibold text-blue-300 tabular-nums">
              {booking.id}
            </p>
          </div>
        </div>

        {/* Ticket Body */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
          <div className="md:col-span-2 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <BookingStatusLabel status={booking.status} overrideStatus={booking.overrideStatus} />
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                  {booking.facilityName}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {facility?.floorZone ?? 'AIC RAISE Campus'} · Capacity {facility?.capacity ?? '—'} seats
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Startup Name</p>
                <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {booking.tenantName}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Startup ID</p>
                <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {booking.tenantId}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Phone Number</p>
                <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {booking.tenantPhone || '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Gmail</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-all">
                  {booking.tenantEmail || '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Booking Date</p>
                <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {formatReadableDate(booking.date)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Booking Slot (IST)</p>
                <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                  {formatTime12h(booking.startTime)} – {formatTime12h(booking.endTime)} ·{' '}
                  {formatDuration(booking.startTime, booking.endTime)}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">Purpose</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {booking.purpose}
                </p>
              </div>
            </div>

            {booking.overrideReason && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                <span className="font-semibold">Administrator Override Note: </span>
                <span>{booking.overrideReason}</span>
                {booking.overriddenByBookingId && (
                  <span className="block mt-1 font-mono text-amber-800 dark:text-amber-300">
                    Superseded by: {booking.overriddenByBookingId}
                  </span>
                )}
              </div>
            )}

            {booking.cancellationReason && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200">
                <span className="font-semibold">Cancellation Reason: </span>
                <span>{booking.cancellationReason}</span>
              </div>
            )}
          </div>

          {/* QR Code Verification Column */}
          <div className="flex flex-col items-center justify-center p-4 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center">
            <QrCodeBox
              value={buildTicketQrUrl(booking.id, booking.verificationRef)}
              size={148}
            />
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mt-3">
              Verification QR
            </p>
            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-1 break-all">
              {booking.verificationRef}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              Contains verification token only. No confidential tenant data stored in QR payload.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="tabular-nums">Issued {formatTimestampIST(booking.createdAt)}</span>
          <span>AIC RAISE Shared Facility Operations</span>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-3 no-print">
        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={downloading !== null}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
        >
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{downloading === 'pdf' ? 'Generating PDF...' : 'Download PDF'}</span>
        </button>
        <button
          type="button"
          onClick={handleDownloadJpg}
          disabled={downloading !== null}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap"
        >
          <FileImage className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{downloading === 'jpg' ? 'Generating JPG...' : 'Download JPG'}</span>
        </button>
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
        >
          <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Print Ticket</span>
        </button>
      </div>
    </div>
  );
}
