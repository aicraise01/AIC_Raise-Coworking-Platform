import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, AlertCircle, Loader2, ArrowLeft } from 'lucide-react';
import { ConfirmationTicketCard } from '../components/ConfirmationTicketCard';
import { BookingRecord, Facility } from '../types/booking';
import { downloadBookingTicketJpg } from '../utils/exports';

export function TicketDownloadPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const refToken = searchParams.get('ref') ?? '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<BookingRecord | null>(null);
  const [facility, setFacility] = useState<Facility | undefined>(undefined);
  const [autoDownloaded, setAutoDownloaded] = useState(false);
  const downloadTriggeredRef = useRef(false);

  useEffect(() => {
    let active = true;
    const loadTicket = async () => {
      if (!id || !refToken) {
        setError('This ticket link is missing a booking ID or verification token.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ id, ref: refToken });
        const res = await fetch(`/api/bookings/ticket-verify?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          booking?: BookingRecord;
          facility?: Facility | null;
          error?: string;
        };
        if (!active) return;
        if (!res.ok || !data.ok || !data.booking) {
          setError(data.error ?? 'Unable to verify this booking ticket.');
          setLoading(false);
          return;
        }
        setBooking(data.booking);
        setFacility(data.facility ?? undefined);
      } catch {
        if (!active) return;
        setError('Network error while verifying this ticket. Please try again.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadTicket();
    return () => {
      active = false;
    };
  }, [id, refToken]);

  useEffect(() => {
    if (!booking || downloadTriggeredRef.current) return;
    downloadTriggeredRef.current = true;
    downloadBookingTicketJpg(booking, facility)
      .then(() => setAutoDownloaded(true))
      .catch(() => {
        // User can still use the manual download buttons on the card
      });
  }, [booking, facility]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-8 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              AIC RAISE Ticket Pass
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verified booking confirmation pass
            </p>
          </div>
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Portal Sign In</span>
          </Link>
        </div>

        {loading && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
            <Loader2 className="w-6 h-6 animate-spin text-blue-700" aria-hidden="true" />
            <p className="text-sm font-medium">Verifying booking ticket...</p>
          </div>
        )}

        {!loading && error && (
          <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 rounded-xl p-8 flex flex-col items-center text-center gap-3">
            <AlertCircle className="w-8 h-8 text-rose-600" aria-hidden="true" />
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Ticket Verification Failed
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md">{error}</p>
          </div>
        )}

        {!loading && !error && booking && (
          <>
            {autoDownloaded && (
              <div className="flex items-center gap-2.5 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span>
                  Ticket verified! Your JPG download started automatically. Use the buttons below if
                  you want to download it again or save as PDF.
                </span>
              </div>
            )}
            <ConfirmationTicketCard booking={booking} facility={facility} />
          </>
        )}
      </div>
    </div>
  );
}
