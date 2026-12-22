import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function buildTicketQrUrl(bookingId: string, verificationRef: string): string {
  if (!bookingId || !verificationRef) return verificationRef || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (!origin) return verificationRef;
  const params = new URLSearchParams({ ref: verificationRef });
  return `${origin}/ticket/${encodeURIComponent(bookingId)}?${params.toString()}`;
}

export function buildQrCodeApiUrl(value: string, size = 148): string {
  const params = new URLSearchParams({
    size: `${size}x${size}`,
    data: value,
    color: '0f172a',
    bgcolor: 'ffffff',
    margin: '4',
  });
  return `https://api.qrserver.com/v1/create-qr-code/?${params.toString()}`;
}

export function QrCodeBox({ value, size = 148 }: { value: string; size?: number }) {
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFallbackSrc(null);
    setFailed(false);
  }, [value, size]);

  if (!value) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded border border-slate-200 bg-white px-2 text-center text-[11px] text-slate-400"
      >
        QR unavailable
      </div>
    );
  }

  const handleApiError = () => {
    if (fallbackSrc) {
      setFailed(true);
      return;
    }
    QRCode.toDataURL(value, {
      width: size,
      margin: 1,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((dataUrl) => setFallbackSrc(dataUrl))
      .catch(() => setFailed(true));
  };

  if (failed) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded border border-slate-200 bg-white px-2 text-center text-[11px] text-slate-500"
      >
        Unable to load QR code
      </div>
    );
  }

  return (
    <img
      src={fallbackSrc ?? buildQrCodeApiUrl(value, size)}
      width={size}
      height={size}
      alt={`Verification QR code for ${value}`}
      onError={handleApiError}
      className="block rounded border border-slate-200 bg-white"
    />
  );
}
