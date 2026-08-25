import { UserRole } from '../../users/entities/user.entity';

/**
 * Shared enums for the claims module. Kept in one file (unlike most modules,
 * which declare an enum per entity file) because ClaimPolicy, Claim,
 * ClaimApproval and the approval-routing/policy-resolution services all need
 * the same handful of enums, and duplicating them per-entity risks drift.
 */

export enum FinancialTreatment {
  BUSINESS_EXPENSE = 'BUSINESS_EXPENSE',
  COMPENSATION_BENEFIT = 'COMPENSATION_BENEFIT',
}

export enum CtcImpact {
  OUTSIDE_CTC = 'OUTSIDE_CTC',
  CONFIGURED_BY_PAYROLL = 'CONFIGURED_BY_PAYROLL',
}

export enum PayrollTreatment {
  REIMBURSEMENT = 'REIMBURSEMENT',
  PAYROLL_COMPONENT = 'PAYROLL_COMPONENT',
}

export enum SettlementType {
  REIMBURSEMENT = 'REIMBURSEMENT',
  PAYROLL_SETTLEMENT = 'PAYROLL_SETTLEMENT',
}

export enum LimitResetCycle {
  MONTHLY = 'MONTHLY',
  QUARTERLY = 'QUARTERLY',
  ANNUAL = 'ANNUAL',
}

export enum LimitResetBasis {
  CALENDAR_YEAR = 'CALENDAR_YEAR',
  FISCAL_YEAR = 'FISCAL_YEAR',
  JOIN_ANNIVERSARY = 'JOIN_ANNIVERSARY',
}

export enum EligibilityResult {
  ELIGIBLE = 'ELIGIBLE',
  FLAGGED = 'FLAGGED',
  INELIGIBLE = 'INELIGIBLE',
}

export enum ClaimStatus {
  DRAFT = 'DRAFT',
  SUBMITTED = 'SUBMITTED',
  MANAGER_REVIEW = 'MANAGER_REVIEW',
  MANAGER_APPROVED = 'MANAGER_APPROVED',
  FINANCE_REVIEW = 'FINANCE_REVIEW',
  HR_REVIEW = 'HR_REVIEW',
  PAYROLL_REVIEW = 'PAYROLL_REVIEW',
  REVISION_REQUIRED = 'REVISION_REQUIRED',
  RESUBMITTED = 'RESUBMITTED',
  APPROVED = 'APPROVED',
  PARTIALLY_APPROVED = 'PARTIALLY_APPROVED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  PAYMENT_PENDING = 'PAYMENT_PENDING',
  PAYMENT_PROCESSING = 'PAYMENT_PROCESSING',
  REIMBURSED = 'REIMBURSED',
  PAYROLL_PENDING = 'PAYROLL_PENDING',
  PAYROLL_PROCESSING = 'PAYROLL_PROCESSING',
  SETTLED = 'SETTLED',
}

/** Terminal statuses a claim can never leave. */
export const TERMINAL_STATUSES = new Set<ClaimStatus>([
  ClaimStatus.REJECTED,
  ClaimStatus.CANCELLED,
  ClaimStatus.REIMBURSED,
  ClaimStatus.SETTLED,
]);

/** Statuses in which no approver has yet acted, so the employee may still withdraw. */
export const WITHDRAWABLE_STATUSES = new Set<ClaimStatus>([
  ClaimStatus.SUBMITTED,
  ClaimStatus.MANAGER_REVIEW,
  ClaimStatus.FINANCE_REVIEW,
  ClaimStatus.HR_REVIEW,
  ClaimStatus.PAYROLL_REVIEW,
  ClaimStatus.RESUBMITTED,
]);

/** Statuses that mean "awaiting some approver's decision" — used to find an employee's live claim for duplicate/benefit checks. */
export const IN_FLIGHT_STATUSES = new Set<ClaimStatus>([
  ClaimStatus.SUBMITTED,
  ClaimStatus.MANAGER_REVIEW,
  ClaimStatus.MANAGER_APPROVED,
  ClaimStatus.FINANCE_REVIEW,
  ClaimStatus.HR_REVIEW,
  ClaimStatus.PAYROLL_REVIEW,
  ClaimStatus.REVISION_REQUIRED,
  ClaimStatus.RESUBMITTED,
]);

export enum ApproverType {
  REPORTING_MANAGER = 'REPORTING_MANAGER',
  DEPARTMENT_MANAGER = 'DEPARTMENT_MANAGER',
  HR = 'HR',
  FINANCE = 'FINANCE',
  PAYROLL = 'PAYROLL',
  PROJECT_MANAGER = 'PROJECT_MANAGER',
  /**
   * The finance owner of the project the claim is booked against — resolved
   * through `project_finance_members`, which is the per-project
   * approver-of-record this HRMS previously lacked. Unlike FINANCE (any holder
   * of the role, picked by creation order) this routes to the analyst who
   * actually carries that project's spend.
   */
  PROJECT_FINANCE_TEAM = 'PROJECT_FINANCE_TEAM',
  SPECIFIC_USER = 'SPECIFIC_USER',
  ROLE_BASED = 'ROLE_BASED',
  ADMIN = 'ADMIN',
}

export enum ApprovalAction {
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  REVISION_REQUESTED = 'REVISION_REQUESTED',
  PARTIALLY_APPROVED = 'PARTIALLY_APPROVED',
  WITHDRAWN = 'WITHDRAWN',
  CANCELLED = 'CANCELLED',
}

export enum SettlementStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
}

/**
 * One step of a ClaimApprovalWorkflow. `reviewStatus` is the ClaimStatus the
 * claim sits in while this step is pending; `approvedStatus` is what it moves
 * to once approved, when that isn't the workflow's final outcome (e.g. a
 * manager step hands off to finance rather than closing the claim).
 */
export interface ApprovalWorkflowStepConfig {
  order: number;
  approverType: ApproverType;
  /** Role whose holders can act, for HR/FINANCE/PAYROLL/ROLE_BASED/DEPARTMENT_MANAGER/PROJECT_MANAGER steps. */
  role?: UserRole;
  /** Specific user id, for SPECIFIC_USER steps. */
  specificUserId?: string;
  reviewStatus: ClaimStatus;
  approvedStatus?: ClaimStatus;
}

export interface DuplicateRuleConfig {
  matchOn: (
    | 'employee'
    | 'category'
    | 'expenseDate'
    | 'amount'
    | 'receiptHash'
    | 'vendor'
  )[];
  /** Treat expense dates within this many days of each other as a potential duplicate, instead of requiring an exact match. */
  dateWindowDays?: number;
}

export interface FrequencyLimitConfig {
  count: number;
  periodDays: number;
}
