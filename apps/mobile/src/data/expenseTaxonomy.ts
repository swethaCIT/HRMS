/**
 * Shared vocabulary for expense reimbursement — statuses, categories, chip
 * colours and money formatting.
 *
 * One module rather than per-screen constants so the claimant's list, the
 * finance queue and the review screen cannot drift into describing the same
 * claim differently.
 */

export type ExpenseStatus =
  | 'submitted'
  | 'info_requested'
  | 'approved'
  | 'paid'
  | 'rejected'
  | 'cancelled';

export interface ChipStyle {
  color: string;
  bg: string;
  label: string;
}

/**
 * Status chips. `paid` is the only green one on purpose: approval is a promise,
 * payment is the outcome, and a claimant scanning the list should be able to
 * tell at a glance which of their claims still owes them money.
 */
export const STATUS_STYLE: Record<ExpenseStatus, ChipStyle> = {
  submitted: { color: '#2563EB', bg: '#DBEAFE', label: 'Awaiting finance' },
  info_requested: { color: '#B45309', bg: '#FEF3C7', label: 'Needs your input' },
  approved: { color: '#7C3AED', bg: '#EDE9FE', label: 'Approved · payout due' },
  paid: { color: '#047857', bg: '#D1FAE5', label: 'Reimbursed' },
  rejected: { color: '#B91C1C', bg: '#FEE2E2', label: 'Rejected' },
  cancelled: { color: '#6B7280', bg: '#F3F4F6', label: 'Withdrawn' },
};

const NEUTRAL: ChipStyle = { color: '#6B7280', bg: '#F3F4F6', label: '—' };

/** Never dereference the map bare: an unknown status must render, not crash. */
export function statusStyleOf(status?: string): ChipStyle {
  if (!status) return NEUTRAL;
  return STATUS_STYLE[status as ExpenseStatus] ?? { ...NEUTRAL, label: status };
}

export const EXPENSE_CATEGORIES: { key: string; label: string; icon: string }[] = [
  { key: 'travel', label: 'Travel', icon: '✈️' },
  { key: 'accommodation', label: 'Accommodation', icon: '🏨' },
  { key: 'meals', label: 'Meals', icon: '🍽️' },
  { key: 'client_entertainment', label: 'Client entertainment', icon: '🤝' },
  { key: 'equipment', label: 'Equipment', icon: '🖥️' },
  { key: 'training', label: 'Training', icon: '🎓' },
  { key: 'internet_phone', label: 'Internet / phone', icon: '📶' },
  { key: 'relocation', label: 'Relocation', icon: '📦' },
  { key: 'other', label: 'Other', icon: '🧾' },
];

export function categoryOf(key?: string) {
  return (
    EXPENSE_CATEGORIES.find((c) => c.key === key) ?? {
      key: key ?? 'other',
      label: key ?? 'Other',
      icon: '🧾',
    }
  );
}

export const ATTACHMENT_KIND_LABEL: Record<string, string> = {
  bill: 'Bill / receipt',
  bank_statement: 'Bank statement',
  other: 'Supporting document',
};

/**
 * Paise → a display string like "₹12,450.50".
 *
 * Takes PAISE, not rupees, because that is what the API returns and what the
 * server does its arithmetic in. Converting here, at the very edge, is the only
 * place a float is involved — and only to be printed, never summed.
 */
export function formatMoney(paise?: number | null, currency = 'INR'): string {
  const value = (paise ?? 0) / 100;
  const text = value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === 'INR' ? `₹${text}` : `${currency} ${text}`;
}

/** Sum a list of claims in paise, so totals stay integer until they are shown. */
export function totalPaise(
  claims: { amountPaise?: number; approvedAmountPaise?: number | null }[],
  prefer: 'claimed' | 'approved' = 'claimed',
): number {
  return claims.reduce((sum, c) => {
    const value =
      prefer === 'approved'
        ? (c.approvedAmountPaise ?? c.amountPaise ?? 0)
        : (c.amountPaise ?? 0);
    return sum + value;
  }, 0);
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

/** One-line description of what each history entry means, for the timeline. */
export const EVENT_LABEL: Record<string, string> = {
  raised: 'Claim raised',
  attachment_added: 'Document attached',
  info_requested: 'Finance asked for more',
  resubmitted: 'Resubmitted to finance',
  approved: 'Approved',
  rejected: 'Rejected',
  paid: 'Money transferred',
  cancelled: 'Withdrawn',
  payout_details_viewed: 'Bank details accessed',
};
