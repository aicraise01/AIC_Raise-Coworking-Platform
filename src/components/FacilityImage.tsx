import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';

interface FacilityImageProps {
  src: string;
  alt: string;
  title: string;
  className?: string;
}

export function FacilityImage({ src, alt, title, className = '' }: FacilityImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-blue-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-800 text-slate-500 dark:text-slate-400 p-4 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Building2 className="w-8 h-8 mb-2 text-slate-400 dark:text-slate-500" aria-hidden="true" />
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300 text-center">{title}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
