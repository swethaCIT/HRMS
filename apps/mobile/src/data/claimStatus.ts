import { blue, green, amber, red, zinc } from './luma';

/** Display metadata for every backend ClaimStatus value — one shared source so the list, detail and dashboard screens agree on labels/colors. */
export const CLAIM_STATUS_META: Record<string, { label: string; bg: string; color: string }> = {
  DRAFT:               { label: 'Draft',              bg: zinc[100],  color: zinc[600] },
  SUBMITTED:           { label: 'Submitted',          bg: amber[100], color: amber[800] },
  MANAGER_REVIEW:      { label: 'Manager Review',     bg: amber[100], color: amber[800] },
  MANAGER_APPROVED:    { label: 'Manager Approved',   bg: blue[100],  color: blue[500] },
  FINANCE_REVIEW:      { label: 'Finance Review',     bg: amber[100], color: amber[800] },
  HR_REVIEW:           { label: 'HR Review',          bg: amber[100], color: amber[800] },
  PAYROLL_REVIEW:      { label: 'Payroll Review',     bg: amber[100], color: amber[800] },
  REVISION_REQUIRED:   { label: 'Revision Required',  bg: red[100],   color: red[700] },
  RESUBMITTED:         { label: 'Resubmitted',        bg: amber[100], color: amber[800] },
  APPROVED:            { label: 'Approved',           bg: green[100], color: green[700] },
  PARTIALLY_APPROVED:  { label: 'Partially Approved', bg: green[100], color: green[700] },
  REJECTED:            { label: 'Rejected',           bg: red[100],   color: red[700] },
  CANCELLED:           { label: 'Cancelled',          bg: zinc[100],  color: zinc[600] },
  PAYMENT_PENDING:     { label: 'Payment Pending',    bg: blue[100],  color: blue[500] },
  PAYMENT_PROCESSING:  { label: 'Payment Processing', bg: blue[100],  color: blue[500] },
  REIMBURSED:          { label: 'Reimbursed',         bg: green[100], color: green[700] },
  PAYROLL_PENDING:     { label: 'Payroll Pending',    bg: blue[100],  color: blue[500] },
  PAYROLL_PROCESSING:  { label: 'Payroll Processing', bg: blue[100],  color: blue[500] },
  SETTLED:             { label: 'Settled',            bg: green[100], color: green[700] },
};

export function claimStatusMeta(status: string) {
  return CLAIM_STATUS_META[status] ?? { label: status, bg: zinc[100], color: zinc[600] };
}

/** Statuses where an approver decision is currently outstanding (mirrors the backend's IN_FLIGHT_STATUSES minus DRAFT). */
export const REVIEW_STATUSES = new Set([
  'SUBMITTED', 'MANAGER_REVIEW', 'FINANCE_REVIEW', 'HR_REVIEW', 'PAYROLL_REVIEW', 'RESUBMITTED',
]);

/** Statuses the employee may still withdraw from (no approver has acted yet). */
export const WITHDRAWABLE_STATUSES = new Set([
  'DRAFT', 'SUBMITTED', 'MANAGER_REVIEW', 'FINANCE_REVIEW', 'HR_REVIEW', 'PAYROLL_REVIEW', 'RESUBMITTED',
]);
