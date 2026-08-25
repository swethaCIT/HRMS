/** Display metadata for every backend ClaimStatus value — one shared source so the list, detail and dashboard screens agree on labels/colors. */
export const CLAIM_STATUS_META: Record<string, { label: string; bg: string; color: string }> = {
  DRAFT:               { label: 'Draft',              bg: '#F3F4F6', color: '#6B7280' },
  SUBMITTED:           { label: 'Submitted',          bg: '#FEF3C7', color: '#B45309' },
  MANAGER_REVIEW:      { label: 'Manager Review',     bg: '#FEF3C7', color: '#B45309' },
  MANAGER_APPROVED:    { label: 'Manager Approved',   bg: '#DBEAFE', color: '#2563EB' },
  FINANCE_REVIEW:      { label: 'Finance Review',     bg: '#FEF3C7', color: '#B45309' },
  HR_REVIEW:           { label: 'HR Review',          bg: '#FEF3C7', color: '#B45309' },
  PAYROLL_REVIEW:      { label: 'Payroll Review',     bg: '#FEF3C7', color: '#B45309' },
  REVISION_REQUIRED:   { label: 'Revision Required',  bg: '#FEE2E2', color: '#991B1B' },
  RESUBMITTED:         { label: 'Resubmitted',        bg: '#FEF3C7', color: '#B45309' },
  APPROVED:            { label: 'Approved',           bg: '#D1FAE5', color: '#065F46' },
  PARTIALLY_APPROVED:  { label: 'Partially Approved', bg: '#D1FAE5', color: '#065F46' },
  REJECTED:            { label: 'Rejected',           bg: '#FEE2E2', color: '#991B1B' },
  CANCELLED:           { label: 'Cancelled',          bg: '#F3F4F6', color: '#6B7280' },
  PAYMENT_PENDING:     { label: 'Payment Pending',    bg: '#DBEAFE', color: '#2563EB' },
  PAYMENT_PROCESSING:  { label: 'Payment Processing', bg: '#DBEAFE', color: '#2563EB' },
  REIMBURSED:          { label: 'Reimbursed',         bg: '#D1FAE5', color: '#065F46' },
  PAYROLL_PENDING:     { label: 'Payroll Pending',    bg: '#DBEAFE', color: '#2563EB' },
  PAYROLL_PROCESSING:  { label: 'Payroll Processing', bg: '#DBEAFE', color: '#2563EB' },
  SETTLED:             { label: 'Settled',            bg: '#D1FAE5', color: '#065F46' },
};

export function claimStatusMeta(status: string) {
  return CLAIM_STATUS_META[status] ?? { label: status, bg: '#F3F4F6', color: '#6B7280' };
}

/** Statuses where an approver decision is currently outstanding (mirrors the backend's IN_FLIGHT_STATUSES minus DRAFT). */
export const REVIEW_STATUSES = new Set([
  'SUBMITTED', 'MANAGER_REVIEW', 'FINANCE_REVIEW', 'HR_REVIEW', 'PAYROLL_REVIEW', 'RESUBMITTED',
]);

/** Statuses the employee may still withdraw from (no approver has acted yet). */
export const WITHDRAWABLE_STATUSES = new Set([
  'DRAFT', 'SUBMITTED', 'MANAGER_REVIEW', 'FINANCE_REVIEW', 'HR_REVIEW', 'PAYROLL_REVIEW', 'RESUBMITTED',
]);
