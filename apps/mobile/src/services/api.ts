import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL, API_NOT_CONFIGURED_MESSAGE, isApiConfigured } from '../config/env';

// The host lives in one place — see src/config/env.ts. Debug builds point at a
// dev machine; release builds require PRODUCTION_API_BASE_URL to be set.
const api = axios.create({ baseURL: API_BASE_URL, timeout: 10000 });

api.interceptors.request.use(async (config) => {
  // Fail loudly rather than firing requests at an empty base URL, which axios
  // would resolve against nothing and report as an opaque network error.
  if (!isApiConfigured) return Promise.reject(new Error(API_NOT_CONFIGURED_MESSAGE));
  const token = await AsyncStorage.getItem('access_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/**
 * Called when the server rejects our token. Registered by the store at startup
 * so this module can trigger a sign-out without importing the store (which
 * would be a require cycle: store → api → store).
 */
type SessionExpiredHandler = () => void;
let onSessionExpired: SessionExpiredHandler | null = null;
export function setSessionExpiredHandler(handler: SessionExpiredHandler) {
  onSessionExpired = handler;
}

/**
 * Swap the expired access token for a fresh one.
 *
 * Access tokens are now ~15 minutes (they used to last 7 days, which is why a
 * leaked one could not be revoked). Without this the user would be signed out
 * every quarter of an hour; with it the refresh token in storage keeps the
 * session alive until it is revoked server-side.
 *
 * A single in-flight promise is shared, so a burst of requests all 401'ing at
 * once triggers ONE refresh rather than a stampede — and, more importantly, not
 * several rotations racing each other. The server treats a replayed refresh
 * token as theft and kills the whole session, so racing rotations would log the
 * user out for real.
 */
let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const refresh_token = await AsyncStorage.getItem('refresh_token');
      if (!refresh_token) return null;
      // A bare axios call: `api` would re-enter this interceptor on failure.
      const { data } = await axios.post(`${API_BASE_URL}/auth/refresh`, { refresh_token }, { timeout: 10000 });
      if (!data?.access_token) return null;
      await AsyncStorage.setItem('access_token', data.access_token);
      if (data.refresh_token) await AsyncStorage.setItem('refresh_token', data.refresh_token);
      return data.access_token as string;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config ?? {};
    const isAuthCall = typeof original.url === 'string' && original.url.includes('/auth/');

    if (error.response?.status === 401 && !original._retried && !isAuthCall) {
      original._retried = true;                 // only ever retry once
      const fresh = await refreshAccessToken();
      if (fresh) {
        original.headers = { ...(original.headers ?? {}), Authorization: `Bearer ${fresh}` };
        return api(original);
      }
    }

    if (error.response?.status === 401) {
      // Refresh failed, or this WAS the refresh call: the session is genuinely
      // over. Clearing storage alone left Redux still holding a token, so the
      // app kept rendering signed-in tabs while every request 401'd. Drive a
      // real sign-out instead.
      await Promise.all([
        AsyncStorage.removeItem('access_token'),
        AsyncStorage.removeItem('refresh_token'),
        AsyncStorage.removeItem('auth_cache'),
      ]);
      onSessionExpired?.();
    }
    return Promise.reject(error);
  },
);

export const authApi = {
  login: (email: string, password: string) =>
    api.post('/auth/login', { email, password }),
  register: (email: string, password: string) =>
    api.post('/auth/register', { email, password }),
  me: () => api.get('/auth/me'),
  /** Revoke a refresh token server-side. See authSlice.logout. */
  logout: (refresh_token: string) => api.post('/auth/logout', { refresh_token }),
  refresh: (refresh_token: string) => api.post('/auth/refresh', { refresh_token }),
  forgotPassword: (email: string) => api.post('/auth/forgot-password', { email }),
  resetPassword: (email: string, otp: string, password: string) =>
    api.post('/auth/reset-password', { email, otp, password }),
};

// The `/onboarding/*` self-registration API is gone. It let anyone holding a
// 6-digit code mint an active account with an access token and no HR approval,
// and its verify endpoint had no attempt limit. Onboarding now runs entirely
// through onboardNotifyApi below, and accounts are provisioned by an admin.

// HR Onboard Notify — pre-onboarding data collection (public form is served
// directly by the backend via emailed link; nothing here calls that side).
export const onboardNotifyApi = {
  create: (data: any) => api.post('/onboard-notify', data),
  list: (status?: string) => api.get('/onboard-notify', { params: status ? { status } : undefined }),
  getOne: (id: string) => api.get(`/onboard-notify/${id}`),
  fieldCatalog: () => api.get('/onboard-notify/field-catalog'),
  resend: (id: string) => api.post(`/onboard-notify/${id}/resend`),
  review: (id: string, decision: 'approved' | 'changes_requested', comments?: string) =>
    api.post(`/onboard-notify/${id}/review`, { decision, comments }),
  forward: (id: string, forwards: { department: string; recipientUserId: string; fieldsShared: string[] }[]) =>
    api.post(`/onboard-notify/${id}/forward`, { forwards }),
  complete: (id: string) => api.patch(`/onboard-notify/${id}/complete`),
};

export const ticketApi = {
  getMine: () => api.get('/tickets/mine'),
  getAll: () => api.get('/tickets'),
  create: (data: any) => api.post('/tickets', data),
  approve: (id: string) => api.patch(`/tickets/${id}/approve`),
  reject: (id: string) => api.patch(`/tickets/${id}/reject`),
  setStatus: (id: string, status: string) => api.patch(`/tickets/${id}/status`, { status }),
  cancel: (id: string) => api.patch(`/tickets/${id}/cancel`),
};

export const employeeApi = {
  getAll: (params?: { limit?: number; offset?: number }) => api.get('/employees', { params }),
  getOne: (id: string) => api.get(`/employees/${id}`),
  update: (id: string, data: any) => api.patch(`/employees/${id}`, data),
};

/** The server's MAX_LIMIT (common/utils/pagination.ts). Asking for more is clamped. */
const EMPLOYEE_PAGE_SIZE = 200;

/**
 * Every employee, following the pagination rather than taking the first page.
 *
 * `/employees` clamps an unpaged request to 50 rows. The people-pickers filter
 * client-side, so on an org with more than 50 people, searching for the 51st
 * colleague silently returned "No one matches" — the person was simply never
 * fetched. Pages until the server returns a short page, with a hard stop so a
 * misbehaving endpoint can't spin forever.
 */
export async function fetchAllEmployees(): Promise<any[]> {
  const all: any[] = [];
  for (let page = 0; page < 25; page++) {
    const { data } = await employeeApi.getAll({ limit: EMPLOYEE_PAGE_SIZE, offset: page * EMPLOYEE_PAGE_SIZE });
    const rows = Array.isArray(data) ? data : [];
    all.push(...rows);
    if (rows.length < EMPLOYEE_PAGE_SIZE) break;
  }
  return all;
}

export const attendanceApi = {
  checkIn: (employeeId: string, mode: 'office' | 'wfh' = 'office') =>
    api.post(`/attendance/${employeeId}/check-in`, { mode, source: 'manual' }),
  checkOut: (employeeId: string) => api.post(`/attendance/${employeeId}/check-out`),
  today: (employeeId: string) => api.get(`/attendance/today/${employeeId}`),
  getByEmployee: (employeeId: string) => api.get(`/attendance/${employeeId}`),
};

export const leaveApi = {
  create: (data: any) => api.post('/leaves', data),
  getByEmployee: (employeeId: string) => api.get(`/leaves/employee/${employeeId}`),
  getAll: () => api.get('/leaves'),
  balance: (employeeId: string) => api.get(`/leaves/balance/${employeeId}`),
  cancel: (id: string) => api.patch(`/leaves/${id}/cancel`),
};

// Company holiday calendar
export const holidayApi = {
  list: () => api.get('/holidays'),
  create: (data: any) => api.post('/holidays', data),
  remove: (id: string) => api.delete(`/holidays/${id}`),
};

// Company announcements feed
export const announcementApi = {
  list: () => api.get('/announcements'),
  create: (data: any) => api.post('/announcements', data),
  remove: (id: string) => api.delete(`/announcements/${id}`),
};

// Employee document center (Supabase-backed storage)
export const documentApi = {
  byEmployee: (employeeId: string) => api.get(`/documents/employee/${employeeId}`),
  create: (data: any) => api.post('/documents', data),
  remove: (id: string) => api.delete(`/documents/${id}`),
};

export const analyticsApi = {
  /** Headcount, presence today, trends, new joiners, celebrations, attrition. */
  summary: () => api.get('/analytics/summary'),
  /** Every employee with where they are TODAY, from real attendance + leave. */
  directory: () => api.get('/analytics/directory'),
};

export const payrollApi = {
  getByEmployee: (employeeId: string) => api.get(`/payroll/employee/${employeeId}`),
  getAll: () => api.get('/payroll'),
  /** Set someone's pay for a month. HR/Admin. Duplicate period returns 409. */
  generate: (data: { employeeId: string; month: number; year: number; basicSalary: number }) =>
    api.post('/payroll/generate', data),
  /** Mark a generated payslip as paid. HR/Admin. */
  markPaid: (id: string) => api.patch(`/payroll/${id}/pay`),
};

export const leaveApprovalApi = {
  approve: (id: string) => api.patch(`/leaves/${id}/approve`),
  reject: (id: string, reason?: string) => api.patch(`/leaves/${id}/reject`, { reason }),
};

export const notificationApi = {
  getMine: () => api.get('/notifications'),
  unreadCount: () => api.get('/notifications/unread-count'),
  markRead: (id: string) => api.patch(`/notifications/${id}/read`),
  markAllRead: () => api.patch('/notifications/read-all'),
};

export const assetApi = {
  getByEmployee: (employeeId: string) => api.get(`/assets/employee/${employeeId}`),
  getAll: () => api.get('/assets'),
  returnAsset: (id: string) => api.patch(`/assets/${id}/return`),
};

export const regularizationApi = {
  create: (data: any) => api.post('/regularizations', data),
  getByEmployee: (employeeId: string) => api.get(`/regularizations/employee/${employeeId}`),
  getAll: () => api.get('/regularizations'),
  approve: (id: string) => api.patch(`/regularizations/${id}/approve`),
  reject: (id: string, reason?: string) => api.patch(`/regularizations/${id}/reject`, { reason }),
};

/* ── Expense reimbursement ── */

/**
 * Claims are raised by anyone and reviewed by the finance team of the claim's
 * project. Amounts go OUT in rupees (`amount`) because that is what the
 * claimant types off the bill, and come BACK in `amountPaise` — the server
 * keeps money as integer paise so totals never accumulate float dust.
 */
export const expenseApi = {
  create: (data: {
    projectId: string;
    category: string;
    title: string;
    description?: string;
    amount: number;
    expenseDate: string;
    payoutMethod: 'bank_transfer' | 'upi';
    bankAccountHolder?: string;
    bankName?: string;
    bankAccountNumber?: string;
    bankIfsc?: string;
    bankBranch?: string;
    upiId?: string;
  }) => api.post('/expense-claims', data),

  getMine: () => api.get('/expense-claims/mine'),
  getOne: (id: string) => api.get(`/expense-claims/${id}`),
  history: (id: string) => api.get(`/expense-claims/${id}/history`),
  attachments: (id: string) => api.get(`/expense-claims/${id}/attachments`),

  /** Finance/admin queue, optionally narrowed to one status. */
  inbox: (status?: string) =>
    api.get('/expense-claims/inbox', { params: status ? { status } : undefined }),
  summary: () => api.get('/expense-claims/summary'),

  /**
   * Attach a bill or bank statement.
   *
   * The Content-Type header is set explicitly rather than left to axios: in
   * React Native the FormData boundary is not filled in automatically the way
   * it is in a browser, and without it the server parses no file at all.
   */
  upload: (
    id: string,
    file: { uri: string; name: string; type: string },
    kind: 'bill' | 'bank_statement' | 'other',
  ) => {
    const form = new FormData();
    form.append('file', file as any);
    form.append('kind', kind);
    return api.post(`/expense-claims/${id}/attachments`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      // A photographed bill is far larger than a JSON payload, and the default
      // 10s client timeout aborts the upload mid-flight on a phone network.
      timeout: 60000,
    });
  },

  /** Omit `approvedAmount` to sanction the full claim. A cut REQUIRES a note. */
  approve: (id: string, body?: { approvedAmount?: number; note?: string }) =>
    api.patch(`/expense-claims/${id}/approve`, body ?? {}),
  reject: (id: string, note: string) =>
    api.patch(`/expense-claims/${id}/reject`, { note }),
  requestInfo: (id: string, note: string) =>
    api.patch(`/expense-claims/${id}/request-info`, { note }),
  markPaid: (id: string, paymentReference: string, note?: string) =>
    api.patch(`/expense-claims/${id}/mark-paid`, { paymentReference, note }),
  cancel: (id: string, note?: string) =>
    api.patch(`/expense-claims/${id}/cancel`, { note }),

  /** Full bank details for an approved claim. Finance/admin; the read is audited. */
  payoutDetails: (id: string) => api.get(`/expense-claims/${id}/payout-details`),
};

/** Who reviews which project's claims. Admin assigns; finance can read. */
export const financeTeamApi = {
  financeUsers: () => api.get('/expense-finance-team/users'),
  forProject: (projectId: string) =>
    api.get(`/expense-finance-team/project/${projectId}`),
  mine: () => api.get('/expense-finance-team/mine'),
  add: (projectId: string, userId: string, isPrimary?: boolean) =>
    api.post(`/expense-finance-team/project/${projectId}`, { userId, isPrimary }),
  remove: (projectId: string, userId: string) =>
    api.delete(`/expense-finance-team/project/${projectId}/user/${userId}`),
};

export const requestApi = {
  getAll: () => api.get('/requests'),
  getMine: () => api.get('/requests/mine'),
  create: (data: any) => api.post('/requests', data),
  issue: (id: string) => api.patch(`/requests/${id}/issue`),
  reject: (id: string) => api.patch(`/requests/${id}/reject`),
};

/* ── Goals / project boards (Azure-Boards-style PMS) ── */

export const projectApi = {
  list: () => api.get('/projects'),
  getOne: (id: string) => api.get(`/projects/${id}`),
  create: (data: any) => api.post('/projects', data),
  update: (id: string, data: any) => api.patch(`/projects/${id}`, data),
  remove: (id: string) => api.delete(`/projects/${id}`),
  // Teams
  teams: (id: string) => api.get(`/projects/${id}/teams`),
  createTeam: (id: string, data: any) => api.post(`/projects/${id}/teams`, data),
  team: (teamId: string) => api.get(`/projects/teams/${teamId}`),
  removeTeam: (teamId: string) => api.delete(`/projects/teams/${teamId}`),
  addMember: (teamId: string, data: any) => api.post(`/projects/teams/${teamId}/members`, data),
  /** Batch add from the member picker — partial success is reported, not fatal. */
  addMembers: (teamId: string, members: any[]) => api.post(`/projects/teams/${teamId}/members/batch`, { members }),
  /** Manager grants/revokes access, or changes a member's role/capacity. */
  updateMember: (memberId: string, data: any) => api.patch(`/projects/teams/members/${memberId}`, data),
  removeMember: (memberId: string) => api.delete(`/projects/teams/members/${memberId}`),
  /** What the signed-in user may do on this team: read | contribute | manage. */
  myAccess: (teamId: string) => api.get(`/projects/teams/${teamId}/my-access`),
  // Sprints
  sprints: (id: string) => api.get(`/projects/${id}/sprints`),
  createSprint: (id: string, data: any) => api.post(`/projects/${id}/sprints`, data),
  // Audit feed
  activity: (id: string, limit?: number) => api.get(`/projects/${id}/activity`, { params: { limit } }),
  // Reports
  report: (id: string) => api.get(`/projects/${id}/report`),
  memberReports: (id: string) => api.get(`/projects/${id}/report/members`),
  memberDetail: (id: string, employeeId: string) => api.get(`/projects/${id}/report/members/${employeeId}`),
};

export const sprintApi = {
  // `teamId` narrows the burndown to a single squad's slice of the sprint.
  burndown: (id: string, teamId?: string) => api.get(`/sprints/${id}/burndown`, { params: { teamId } }),
  /** Every team's curve plus the combined project curve, on shared day labels. */
  burndownByTeam: (id: string) => api.get(`/sprints/${id}/burndown/teams`),
  update: (id: string, data: any) => api.patch(`/sprints/${id}`, data),
  remove: (id: string) => api.delete(`/sprints/${id}`),
};

export const workItemApi = {
  list: (params: Record<string, string | undefined>) => api.get('/work-items', { params }),
  tree: (projectId: string, sprintId?: string) => api.get('/work-items/tree', { params: { projectId, sprintId } }),
  mine: () => api.get('/work-items/mine'),
  getOne: (id: string) => api.get(`/work-items/${id}`),
  create: (data: any) => api.post('/work-items', data),
  update: (id: string, data: any) => api.patch(`/work-items/${id}`, data),
  setState: (id: string, state: string, reason?: string) => api.patch(`/work-items/${id}/state`, { state, reason }),
  remove: (id: string) => api.delete(`/work-items/${id}`),
  logs: (id: string) => api.get(`/work-items/${id}/logs`),
  logWork: (id: string, data: any) => api.post(`/work-items/${id}/logs`, data),
  /** Audit trail for one item: who changed what, when. */
  history: (id: string) => api.get(`/work-items/${id}/history`),
};

/* ── Team Calendar ── */

export const calendarApi = {
  listRange: (start: string, end: string) => api.get('/calendar/events', { params: { start, end } }),
  upcoming: () => api.get('/calendar/upcoming'),
  searchEmployees: (params: { q?: string; page?: number; limit?: number; start?: string; end?: string; excludeEventId?: string }) =>
    api.get('/calendar/employees/search', { params }),
  getOne: (id: string) => api.get(`/calendar/events/${id}`),
  create: (data: any) => api.post('/calendar/events', data),
  // Note: the backend uses PUT (not PATCH) for both edit and RSVP.
  update: (id: string, data: any) => api.put(`/calendar/events/${id}`, data),
  cancel: (id: string) => api.delete(`/calendar/events/${id}`),
  rsvp: (id: string, status: 'Accepted' | 'Declined' | 'Tentative') => api.put(`/calendar/events/${id}/rsvp`, { status }),
};

// Claims & Expense Reimbursement
export const claimCategoryApi = {
  list: () => api.get('/claim-categories'),
};

export const claimApi = {
  create: (data: any) => api.post('/claims', data),
  update: (id: string, data: any) => api.patch(`/claims/${id}`, data),
  submit: (id: string) => api.post(`/claims/${id}/submit`),
  getByEmployee: (employeeId: string) => api.get(`/claims/employee/${employeeId}`),
  summary: (employeeId: string) => api.get(`/claims/employee/${employeeId}/summary`),
  getAll: (params?: Record<string, string | undefined>) => api.get('/claims', { params }),
  pendingForMe: () => api.get('/claims/pending-for-me'),
  previewPolicy: (categoryId: string, expenseDate: string) =>
    api.get('/claims/policy-preview', { params: { categoryId, expenseDate } }),
  getOne: (id: string) => api.get(`/claims/${id}`),
  timeline: (id: string) => api.get(`/claims/${id}/timeline`),
  settlement: (id: string) => api.get(`/claims/${id}/settlement`),
  resubmit: (id: string, data: any) => api.patch(`/claims/${id}/resubmit`, data),
  withdraw: (id: string) => api.patch(`/claims/${id}/withdraw`),
  cancel: (id: string, reason?: string) => api.patch(`/claims/${id}/cancel`, { reason }),
  decide: (
    id: string,
    data: { action: 'APPROVE' | 'PARTIALLY_APPROVE' | 'REJECT' | 'REQUEST_REVISION'; approvedAmount?: number; reason?: string },
  ) => api.patch(`/claims/${id}/decide`, data),
  processSettlement: (id: string, data: { stage: 'PROCESSING' | 'COMPLETE'; paymentReference?: string; paymentMethod?: string }) =>
    api.patch(`/claims/${id}/settlement`, data),
  listReceipts: (id: string) => api.get(`/claims/${id}/receipts`),
  /** `file` is a React Native picker asset: { uri, name, type }. */
  uploadReceipt: (id: string, file: { uri: string; name: string; type: string }) => {
    const form = new FormData();
    form.append('file', file as any);
    return api.post(`/claims/${id}/receipts`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
};

// Admin user management
export const userApi = {
  getAll: () => api.get('/users'),
  setRole: (id: string, role: string) => api.patch(`/users/${id}`, { role }),
  setActive: (id: string, isActive: boolean) => api.patch(`/users/${id}`, { isActive }),
  remove: (id: string) => api.delete(`/users/${id}`),
};

export default api;
