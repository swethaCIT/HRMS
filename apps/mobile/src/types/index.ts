export interface User {
  id: string;
  email: string;
  role: 'admin' | 'hr' | 'finance' | 'manager' | 'employee';
  isActive: boolean;
}

export interface Employee {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  phone?: string;
  department?: string;
  designation?: string;
  dateOfJoining?: string;
  dateOfBirth?: string;
  employmentType: string;
  status: string;
  avatarUrl?: string;
  user: User;
  // enterprise HR fields
  grade?: string;
  workLocation?: string;
  workMode?: string;
  reportingManager?: string;
  gender?: string;
  bloodGroup?: string;
  maritalStatus?: string;
  nationality?: string;
  personalEmail?: string;
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  pan?: string;
  uan?: string;
  bankName?: string;
  bankLast4?: string;
}

export interface Attendance {
  id: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  status: string;
  notes?: string;
}

export interface Leave {
  id: string;
  type: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
}

export interface Payroll {
  id: string;
  month: number;
  year: number;
  basicSalary: number;
  allowances: number;
  deductions: number;
  tax: number;
  netSalary: number;
  status: string;
  paymentDate?: string;
}

export interface AuthState {
  user: User | null;
  /** The signed-in user's employee record (from /auth/me); null for demo/no profile. */
  employee: Employee | null;
  token: string | null;
  isLoading: boolean;
  error: string | null;
  /** Which experience the signed-in user is currently viewing. */
  viewMode: 'manager' | 'employee';
  /** True while restoring a saved session on app launch. */
  booting: boolean;
}

/** An expense reimbursement claim, as the API returns it. */
export interface ExpenseClaim {
  id: string;
  claimNo: string;
  raisedById: string;
  raisedByName?: string | null;
  employeeId?: string | null;
  projectId: string;
  projectName?: string | null;
  category: string;
  title: string;
  description?: string | null;
  /** Whole paise — divide by 100 for rupees. Never sum the rupee value. */
  amountPaise: number;
  approvedAmountPaise?: number | null;
  currency: string;
  expenseDate: string;
  payoutMethod: 'bank_transfer' | 'upi';
  bankAccountHolder?: string | null;
  bankName?: string | null;
  /** Only ever the last four digits here; the full number needs the payout endpoint. */
  bankAccountLast4?: string | null;
  bankIfsc?: string | null;
  status:
    | 'submitted'
    | 'info_requested'
    | 'approved'
    | 'paid'
    | 'rejected'
    | 'cancelled';
  decidedByName?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  paidAt?: string | null;
  paymentReference?: string | null;
  createdAt: string;
}

export interface ExpenseAttachment {
  id: string;
  claimId: string;
  kind: 'bill' | 'bank_statement' | 'other';
  filename: string;
  mimeType?: string | null;
  sizeBytes: number;
  /** Short-lived signed link; null when storage is not configured. */
  downloadUrl: string | null;
  createdAt: string;
}

export interface ExpenseClaimEvent {
  id: string;
  claimId: string;
  action: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  note?: string | null;
  createdAt: string;
}
