import { AlertTriangle, Ban, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import {
  BookingStatus,
  CancellationRequestStatus,
  FacilityStatus,
  OverrideStatus,
  RegistrationApprovalStatus,
  TenantStatus,
} from '../types/booking';

export function BookingStatusLabel({
  status,
  overrideStatus,
}: {
  status: BookingStatus;
  overrideStatus?: OverrideStatus;
}) {
  if (status === 'confirmed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>
          Confirmed{overrideStatus === 'priority_override' ? ' · Priority Override' : ''}
        </span>
      </span>
    );
  }
  if (status === 'overridden') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Overridden</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap">
      <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Cancelled</span>
    </span>
  );
}

export function CancellationRequestStatusLabel({
  status,
  showDescription = false,
}: {
  status: CancellationRequestStatus;
  showDescription?: boolean;
}) {
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>
          Pending Approval{showDescription ? ' – Waiting for admin decision.' : ''}
        </span>
      </span>
    );
  }
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>
          Approved{showDescription ? ' – Booking successfully cancelled.' : ''}
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        Rejected{showDescription ? ' – Cancellation request rejected.' : ''}
      </span>
    </span>
  );
}

export function RegistrationStatusLabel({ status }: { status: RegistrationApprovalStatus }) {
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Pending Approval</span>
      </span>
    );
  }
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Approved</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Rejected</span>
    </span>
  );
}

export function AccountStatusLabel({ status }: { status: TenantStatus | FacilityStatus }) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Active</span>
      </span>
    );
  }
  if (status === 'pending_approval') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Pending Approval</span>
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Rejected</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
      <span>Inactive</span>
    </span>
  );
}

export function AvailabilityBadgeText({ state }: { state: 'available' | 'booked' | 'closed' }) {
  if (state === 'available') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>AVAILABLE</span>
      </span>
    );
  }
  if (state === 'booked') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-slate-600 dark:text-slate-300 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>BOOKED</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-amber-700 dark:text-amber-400 whitespace-nowrap">
      <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>UNAVAILABLE</span>
    </span>
  );
}
