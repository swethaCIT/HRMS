/* ════════════════════════════════════════════════════════════════════════
   What to send to each endpoint, as which role, and what to expect back.

   Keyed by `METHOD /path` exactly as the OpenAPI spec reports it, so the
   runner can diff this against the live spec and tell you which endpoints
   are NOT yet covered. That diff is the point: coverage is measured against
   the running app, not against this file.

   Placeholders resolved by the runner from real seeded data:
     {employeeId} {managerEmployeeId} {userId}
     {projectId} {teamId} {sprintId} {workItemId} {memberId}
     {leaveId} {ticketId} {payrollId} {assetId} {requestId} {documentId}
     {eventId} {notificationId} {expenseClaimId} {financeUserId}

   `expect` may be a number or an array of acceptable codes.
   `negative` cases assert that the WRONG role is refused — the rules that
   matter most are the ones that say no.
   ════════════════════════════════════════════════════════════════════════ */

/** Resources the runner creates first, reuses, then deletes at the end. */
export const LIFECYCLE = {
  leave: {
    create: { method: 'POST', path: '/leaves', as: 'employee', body: (c) => ({
      employeeId: c.employeeId, type: 'casual',
      startDate: '2026-11-03', endDate: '2026-11-04', reason: 'api-test harness',
    }) },
    idFrom: (b) => b?.id,
  },
  ticket: {
    create: { method: 'POST', path: '/tickets', as: 'employee', body: () => ({
      subject: 'api-test harness ticket', dept: 'IT', category: 'Hardware',
      subCategory: 'Laptop Issue', priority: 'Low', description: 'created by the api-test harness',
    }) },
    idFrom: (b) => b?.id,
  },
  payroll: {
    create: { method: 'POST', path: '/payroll/generate', as: 'hr', body: (c) => ({
      employeeId: c.employeeId, month: 11, year: 2026, basicSalary: 42000,
    }) },
    idFrom: (b) => b?.id,
    // Payroll is unique per (employee, month, year) and has no delete endpoint,
    // so the second run against a given database always 409s. Pick up the row
    // the first run left behind — preferring an unpaid one, since the case that
    // needs this id is PATCH /payroll/{id}/pay.
    reuse: {
      method: 'GET', path: '/payroll', as: 'hr',
      idFrom: (b) => {
        const rows = b?.items ?? b ?? [];
        if (!Array.isArray(rows)) return undefined;
        return (rows.find((p) => p?.status !== 'paid') ?? rows[0])?.id;
      },
    },
  },
  asset: {
    create: { method: 'POST', path: '/assets', as: 'hr', body: (c) => ({
      assetTag: `APITEST-${Date.now()}`, name: 'Harness Laptop', category: 'Laptop',
      serialNumber: 'HARNESS-1', employeeId: c.employeeId, assignedDate: '2026-08-01',
    }) },
    idFrom: (b) => b?.id,
  },
  request: {
    create: { method: 'POST', path: '/requests', as: 'employee', body: () => ({
      kind: 'document', title: 'api-test harness request', reason: 'harness',
      detail: [{ k: 'Purpose', v: 'testing' }],
    }) },
    idFrom: (b) => b?.id,
  },
  // An expense claim is raised by the employee against the seeded project, so
  // the Atlas finance analyst is the one who may decide it. Cancelled rather
  // than deleted at the end: there is no delete endpoint, because a claim is a
  // financial record and withdrawal is how one goes away in the real world.
  expenseClaim: {
    create: { method: 'POST', path: '/expense-claims', as: 'employee', body: (c) => ({
      projectId: c.projectId, category: 'travel', title: 'api-test harness claim',
      description: 'created by the api-test harness', amount: 1234.56,
      expenseDate: '2026-08-10', payoutMethod: 'bank_transfer',
      bankAccountHolder: 'Harness Tester', bankName: 'HDFC Bank',
      bankAccountNumber: '502010012345678', bankIfsc: 'HDFC0001234',
    }) },
    idFrom: (b) => b?.id,
  },
  workItem: {
    create: { method: 'POST', path: '/work-items', as: 'manager', body: (c) => ({
      projectId: c.projectId, type: 'task', title: 'api-test harness task',
      originalEstimate: 3, priority: 3, assigneeId: c.employeeId, assigneeName: 'Rahul Verma',
    }) },
    idFrom: (b) => b?.id,
  },
  event: {
    create: { method: 'POST', path: '/calendar/events', as: 'manager', body: (c) => ({
      title: 'api-test harness meeting',
      startDateTime: '2026-11-05T10:00:00.000Z', endDateTime: '2026-11-05T11:00:00.000Z',
      meetingMode: 'Online', meetingLink: 'https://meet.hrms.com/harness',
      participantIds: [c.employeeId],
    }) },
    idFrom: (b) => b?.eventId,
  },
};

/** Everything the harness asserts, grouped by module for a readable report. */
export const CASES = {
  auth: [
    { op: 'POST /auth/login', as: null, body: () => ({ email: 'employee@hrms.com', password: 'Admin@123' }), expect: 200, note: 'valid credentials' },
    { op: 'POST /auth/login', as: null, body: () => ({ email: 'employee@hrms.com', password: 'WrongPassword1' }), expect: 401, note: 'wrong password refused' },
    { op: 'GET /auth/me', as: 'employee', expect: 200 },
    { op: 'GET /auth/me', as: null, expect: 401, note: 'no token refused' },
    // Self-service registration is disabled unless ALLOW_PUBLIC_REGISTRATION is
    // set. It only ever created a User with no Employee, and it was an
    // unauthenticated way into a company's HR system.
    { op: 'POST /auth/register', as: null, body: () => ({ email: `harness.${Date.now()}@hrms.com`, password: 'Password123', role: 'admin' }), expect: 403,
      note: 'public registration is closed by default' },
    { op: 'POST /auth/forgot-password', as: null, body: () => ({ email: 'employee@hrms.com' }), expect: 200 },
    { op: 'POST /auth/reset-password', as: null, body: () => ({ email: 'employee@hrms.com', otp: '000000', password: 'Whatever123' }), expect: 400, note: 'bad OTP refused' },
    // These two are reachable without any token, and used to take raw
    // @Body('field') primitives — so an empty body 500'd, and the new password
    // was never validated at all. Registration enforces MinLength(8); this
    // path did not, so the policy could be sidestepped via a reset.
    { op: 'POST /auth/forgot-password', as: null, body: () => ({}), expect: 400, note: 'empty body -> 400, not 500' },
    { op: 'POST /auth/reset-password', as: null, body: () => ({}), expect: 400, note: 'empty body -> 400, not 500' },
    { op: 'POST /auth/reset-password', as: null, body: () => ({ email: 'employee@hrms.com', otp: '123456', password: 'x' }), expect: 400, note: 'password policy holds on the reset path' },
    // Sessions. A refresh token is what makes a login revocable — the access
    // token is now ~15 minutes and cannot be taken back on its own.
    { op: 'POST /auth/refresh', as: null, body: () => ({ refresh_token: 'not-a-real-token' }), expect: 401, note: 'a forged refresh token is refused' },
    { op: 'POST /auth/refresh', as: null, body: () => ({}), expect: 400, note: 'missing token -> 400' },
    { op: 'POST /auth/logout', as: null, body: () => ({ refresh_token: 'not-a-real-token' }), expect: 200, note: 'sign-out is idempotent and never fails' },
  ],

  users: [
    { op: 'GET /users', as: 'admin', expect: 200 },
    { op: 'GET /users', as: 'employee', expect: 403, note: 'admin-only' },
    { op: 'GET /users/{id}', as: 'admin', params: { id: '{userId}' }, expect: 200 },
    { op: 'POST /users', as: 'admin', body: () => ({ email: `harness.user.${Date.now()}@hrms.com`, password: 'Password123', role: 'employee' }), expect: 201, capture: 'tempUserId' },
    { op: 'PATCH /users/{id}', as: 'admin', params: { id: '{tempUserId}' }, body: () => ({ role: 'manager' }), expect: 200 },
    { op: 'PATCH /users/{id}', as: 'admin', params: { id: '{tempUserId}' }, body: () => ({ isActive: false }), expect: 200,
      assert: async (_b, ctx) => {
        const r = await ctx.get(`/users/${ctx.vars.tempUserId}`, 'admin');
        return r.body?.role === 'manager' || `deactivating changed role to ${r.body?.role} (should stay manager)`;
      },
      note: 'deactivate must NOT silently demote' },
    { op: 'DELETE /users/{id}', as: 'admin', params: { id: '{tempUserId}' }, expect: 200 },
    { op: 'DELETE /users/{id}', as: 'employee', params: { id: '{userId}' }, expect: 403 },
  ],

  employees: [
    { op: 'GET /employees', as: 'employee', expect: 200, note: 'directory readable by all',
      // The directory used to return the whole row to every signed-in user, so
      // any employee could read every colleague's PAN, UAN, bank details, date
      // of birth, home address, personal email and emergency contact.
      assert: (b, ctx) => {
        const rows = Array.isArray(b) ? b : [];
        const mine = ctx.vars.employeeId;
        const sensitive = ['pan', 'uan', 'bankName', 'bankLast4', 'dateOfBirth', 'address', 'personalEmail', 'emergencyContactName', 'emergencyContactPhone'];
        const leaked = new Set();
        for (const e of rows) {
          if (e.id === mine) continue;            // your own record is fine
          for (const f of sensitive) if (e[f] !== undefined && e[f] !== null && e[f] !== '') leaked.add(f);
        }
        if (leaked.size) return `colleague PII exposed to a plain employee: ${[...leaked].join(', ')}`;
        return rows.length > 0 && rows.every((e) => e.firstName) ? true : 'directory came back unusable';
      } },
    { op: 'GET /employees', as: 'hr', expect: 200, note: 'HR still gets the full record',
      assert: (b) => (Array.isArray(b) && b.some((e) => e.pan || e.bankLast4 || e.address)) || 'HR lost access to full employee records' },
    { op: 'GET /employees/{id}', as: 'employee', params: { id: '{employeeId}' }, expect: 200 },
    { op: 'PATCH /employees/{id}', as: 'employee', params: { id: '{employeeId}' }, body: () => ({ phone: '+91 90000 00000' }), expect: 403, note: 'writes are HR/Admin' },
    { op: 'PATCH /employees/{id}', as: 'hr', params: { id: '{employeeId}' }, body: () => ({ workMode: 'Hybrid' }), expect: 200 },
    { op: 'DELETE /employees/{id}', as: 'hr', params: { id: '{employeeId}' }, expect: 403, note: 'delete is Admin-only' },
  ],

  attendance: [
    { op: 'GET /attendance', as: 'manager', expect: 200 },
    { op: 'GET /attendance', as: 'employee', expect: 403 },
    { op: 'GET /attendance/today/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'GET /attendance/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'GET /attendance/{employeeId}', as: 'employee', params: { employeeId: '{managerEmployeeId}' }, expect: 403, note: "can't read a colleague's attendance" },
    { op: 'POST /attendance/{employeeId}/check-in', as: 'employee', params: { employeeId: '{employeeId}' }, body: () => ({ mode: 'office' }), expect: [201, 200] },
    { op: 'POST /attendance/{employeeId}/check-in', as: 'employee', params: { employeeId: '{managerEmployeeId}' }, body: () => ({ mode: 'office' }), expect: 403, note: 'no buddy-punching' },
    { op: 'POST /attendance/{employeeId}/check-out', as: 'employee', params: { employeeId: '{employeeId}' }, expect: [200, 201, 404] },
  ],

  leaves: [
    // Date sanity. A request whose end preceded its start used to be accepted
    // and stored with a NEGATIVE totalDays, which fed straight into the
    // balance sums and handed back days that were never taken.
    { op: 'POST /leaves', as: 'employee', body: (c) => ({ employeeId: c.employeeId, type: 'casual', startDate: '2026-12-20', endDate: '2026-12-10', reason: 'harness: reversed dates' }), expect: 400, note: 'endDate before startDate rejected' },
    { op: 'POST /leaves', as: 'employee', body: (c) => ({ employeeId: c.employeeId, type: 'casual', startDate: '2020-01-01', endDate: '2020-01-02', reason: 'harness: ancient' }), expect: 400, note: 'cannot backdate years' },
    { op: 'POST /leaves', as: 'employee', body: (c) => ({ employeeId: c.employeeId, type: 'casual', startDate: '2027-01-01', endDate: '2029-09-27', reason: 'harness: absurd length' }), expect: 400, note: '1000-day request rejected' },
    { op: 'GET /leaves', as: 'manager', expect: 200 },
    { op: 'GET /leaves', as: 'employee', expect: 403 },
    { op: 'GET /leaves/employee/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'GET /leaves/employee/{employeeId}', as: 'employee', params: { employeeId: '{managerEmployeeId}' }, expect: 403 },
    { op: 'GET /leaves/balance/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'POST /leaves', as: 'employee', body: (c) => ({ employeeId: c.managerEmployeeId, type: 'casual', startDate: '2026-11-10', endDate: '2026-11-10', reason: 'x' }), expect: 403, note: "can't file in someone else's name" },
    { op: 'PATCH /leaves/{id}/approve', as: 'manager', params: { id: '{leaveId}' }, expect: 200 },
    { op: 'PATCH /leaves/{id}/approve', as: 'employee', params: { id: '{leaveId}' }, expect: 403 },
    { op: 'PATCH /leaves/{id}/reject', as: 'manager', params: { id: '{leaveId}' }, body: () => ({ reason: 'harness' }), expect: 200 },
    { op: 'PATCH /leaves/{id}/cancel', as: 'employee', params: { id: '{leaveId}' }, expect: [200, 400], note: 'only pending leaves cancel' },
  ],

  regularizations: [
    { op: 'GET /regularizations', as: 'manager', expect: 200 },
    { op: 'GET /regularizations', as: 'employee', expect: 403 },
    { op: 'GET /regularizations/employee/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'POST /regularizations', as: 'employee', body: (c) => ({ employeeId: c.managerEmployeeId, date: '2026-11-02', reason: 'x' }), expect: 403 },
    { op: 'POST /regularizations', as: 'employee', body: (c) => ({ employeeId: c.employeeId, date: '2026-11-02', requestedCheckIn: '2026-11-02T09:00:00.000Z', requestedCheckOut: '2026-11-02T18:00:00.000Z', reason: 'harness correction' }), expect: 201, capture: 'regId' },
    { op: 'PATCH /regularizations/{id}/approve', as: 'manager', params: { id: '{regId}' }, expect: 200 },
    { op: 'PATCH /regularizations/{id}/reject', as: 'manager', params: { id: '{regId}' }, body: () => ({ reason: 'harness' }), expect: 200 },
  ],

  payroll: [
    { op: 'GET /payroll', as: 'hr', expect: 200 },
    { op: 'GET /payroll', as: 'employee', expect: 403, note: 'salary data is HR/Admin' },
    { op: 'GET /payroll', as: 'manager', expect: 403, note: 'managers deliberately excluded' },
    { op: 'GET /payroll/employee/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'GET /payroll/employee/{employeeId}', as: 'employee', params: { employeeId: '{managerEmployeeId}' }, expect: 403 },
    { op: 'POST /payroll/generate', as: 'employee', body: (c) => ({ employeeId: c.employeeId, month: 12, year: 2026, basicSalary: 99999 }), expect: 403 },
    { op: 'POST /payroll/generate', as: 'hr', body: (c) => ({ employeeId: c.employeeId, month: 11, year: 2026, basicSalary: 42000 }), expect: 409, note: 'duplicate period rejected cleanly, not as a 500' },
    { op: 'POST /payroll/generate', as: 'hr', body: (c) => ({ employeeId: c.employeeId, month: 12, year: 2026, basicSalary: 'abc' }), expect: 400, note: 'non-numeric salary rejected' },
    { op: 'PATCH /payroll/{id}/pay', as: 'hr', params: { id: '{payrollId}' }, expect: 200 },
  ],

  /* Expense reimbursement. The rules worth asserting are the refusals: HR and
     the delivery manager must not see a claim (it carries the claimant bank
     account), a claimant must not decide their own, and payout details must not
     open before approval. */
  expenses: [
    { op: 'POST /expense-claims', as: 'employee', body: (c) => ({
        projectId: c.projectId, category: 'meals', title: 'harness direct claim',
        amount: 250.5, expenseDate: '2026-08-11', payoutMethod: 'upi', upiId: 'tester@hdfc',
      }), expect: 201 },
    // A bank transfer with no account number must be refused rather than stored
    // as a claim nobody can actually pay.
    { op: 'POST /expense-claims', as: 'employee', body: (c) => ({
        projectId: c.projectId, category: 'travel', title: 'harness invalid claim',
        amount: 100, expenseDate: '2026-08-11', payoutMethod: 'bank_transfer',
      }), expect: 400, note: 'bank transfer needs account details' },
    { op: 'POST /expense-claims', as: 'employee', body: (c) => ({
        projectId: c.projectId, category: 'travel', title: 'harness negative amount',
        amount: -50, expenseDate: '2026-08-11', payoutMethod: 'upi', upiId: 'tester@hdfc',
      }), expect: 400, note: 'a negative amount is not a claim' },

    { op: 'GET /expense-claims/mine', as: 'employee', expect: 200 },
    { op: 'GET /expense-claims/inbox', as: 'finance', expect: 200 },
    { op: 'GET /expense-claims/inbox', as: 'employee', expect: 403, note: 'not a finance queue' },
    { op: 'GET /expense-claims/inbox', as: 'hr', expect: 403, note: 'HR is not in the money chain' },
    { op: 'GET /expense-claims/summary', as: 'finance', expect: 200 },
    { op: 'GET /expense-claims/summary', as: 'manager', expect: 403 },

    { op: 'GET /expense-claims/{id}', as: 'employee', params: { id: '{expenseClaimId}' }, expect: 200, note: 'own claim' },
    { op: 'GET /expense-claims/{id}', as: 'finance', params: { id: '{expenseClaimId}' }, expect: 200, note: 'project finance team' },
    { op: 'GET /expense-claims/{id}', as: 'hr', params: { id: '{expenseClaimId}' }, expect: 403, note: 'carries bank details' },
    { op: 'GET /expense-claims/{id}', as: 'manager', params: { id: '{expenseClaimId}' }, expect: 403, note: 'delivery manager has no claim access' },
    { op: 'GET /expense-claims/{id}/history', as: 'employee', params: { id: '{expenseClaimId}' }, expect: 200 },
    { op: 'GET /expense-claims/{id}/attachments', as: 'finance', params: { id: '{expenseClaimId}' }, expect: 200 },

    // Payout details are gated twice: by role, and by the claim being approved.
    { op: 'GET /expense-claims/{id}/payout-details', as: 'employee', params: { id: '{expenseClaimId}' }, expect: 403 },
    { op: 'GET /expense-claims/{id}/payout-details', as: 'finance', params: { id: '{expenseClaimId}' }, expect: 400,
      note: 'not approved yet, so there is no reason to read an account number' },

    // Wrong-role decisions, before the real one goes through.
    { op: 'PATCH /expense-claims/{id}/approve', as: 'employee', params: { id: '{expenseClaimId}' }, body: () => ({}), expect: 403 },
    { op: 'PATCH /expense-claims/{id}/approve', as: 'hr', params: { id: '{expenseClaimId}' }, body: () => ({}), expect: 403 },
    { op: 'PATCH /expense-claims/{id}/reject', as: 'manager', params: { id: '{expenseClaimId}' }, body: () => ({ note: 'nope' }), expect: 403 },
    // A rejection with no reason is refused: the claimant could not act on it.
    { op: 'PATCH /expense-claims/{id}/reject', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({}), expect: 400 },
    { op: 'PATCH /expense-claims/{id}/request-info', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ note: 'harness: attach a clearer bill' }), expect: 200 },

    // Paying before approving must fail: money leaving against no decision.
    { op: 'PATCH /expense-claims/{id}/mark-paid', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ paymentReference: 'HARNESS-UTR-1' }), expect: 400 },

    // Approving more than was claimed is always an error, never generosity.
    { op: 'PATCH /expense-claims/{id}/approve', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ approvedAmount: 999999 }), expect: 400 },
    // A cut with no explanation is refused.
    { op: 'PATCH /expense-claims/{id}/approve', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ approvedAmount: 100 }), expect: 400 },
    { op: 'PATCH /expense-claims/{id}/approve', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ approvedAmount: 1000, note: 'harness: per-diem capped' }), expect: 200 },
    // Now approved, the payout details open, and the read is audited.
    { op: 'GET /expense-claims/{id}/payout-details', as: 'finance', params: { id: '{expenseClaimId}' }, expect: 200 },
    { op: 'PATCH /expense-claims/{id}/mark-paid', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ paymentReference: 'HARNESS-UTR-2' }), expect: 200 },
    // Paying twice must be refused, or a double transfer looks like success.
    { op: 'PATCH /expense-claims/{id}/mark-paid', as: 'finance', params: { id: '{expenseClaimId}' }, body: () => ({ paymentReference: 'HARNESS-UTR-3' }), expect: 400 },
    // And a paid claim can no longer be withdrawn.
    { op: 'PATCH /expense-claims/{id}/cancel', as: 'employee', params: { id: '{expenseClaimId}' }, body: () => ({}), expect: 400 },
  ],

  expenseFinanceTeam: [
    { op: 'GET /expense-finance-team/users', as: 'admin', expect: 200 },
    { op: 'GET /expense-finance-team/users', as: 'finance', expect: 403, note: 'finance cannot enumerate the roster to join it' },
    { op: 'GET /expense-finance-team/project/{projectId}', as: 'admin', params: { projectId: '{projectId}' }, expect: 200 },
    { op: 'GET /expense-finance-team/project/{projectId}', as: 'finance', params: { projectId: '{projectId}' }, expect: 200 },
    { op: 'GET /expense-finance-team/project/{projectId}', as: 'employee', params: { projectId: '{projectId}' }, expect: 403 },
    { op: 'GET /expense-finance-team/mine', as: 'finance', expect: 200 },
    // Self-assignment is the hole the admin-only guard exists to close.
    { op: 'POST /expense-finance-team/project/{projectId}', as: 'finance', params: { projectId: '{projectId}' },
      body: (c) => ({ userId: c.financeUserId }), expect: 403, note: 'finance cannot assign itself to a project' },
    // A non-finance user must not be addable: it would grant them payout details.
    { op: 'POST /expense-finance-team/project/{projectId}', as: 'admin', params: { projectId: '{projectId}' },
      body: (c) => ({ userId: c.userId }), expect: 400, note: 'only a finance-role user can join a finance team' },
    { op: 'POST /expense-finance-team/project/{projectId}', as: 'admin', params: { projectId: '{projectId}' },
      body: (c) => ({ userId: c.financeUserId }), expect: [200, 201], note: 'idempotent on the seeded assignment' },
  ],

  tickets: [
    { op: 'POST /tickets', as: 'employee', body: () => ({ subject: 'harness direct ticket', dept: 'IT', category: 'Hardware', subCategory: 'Laptop Issue', priority: 'Low', description: 'x' }), expect: 201 },
    { op: 'GET /tickets', as: 'manager', expect: 200 },
    { op: 'GET /tickets', as: 'employee', expect: 403 },
    { op: 'GET /tickets/mine', as: 'employee', expect: 200 },
    { op: 'PATCH /tickets/{id}/approve', as: 'manager', params: { id: '{ticketId}' }, expect: 200 },
    { op: 'PATCH /tickets/{id}/reject', as: 'manager', params: { id: '{ticketId}' }, expect: 200 },
    { op: 'PATCH /tickets/{id}/status', as: 'employee', params: { id: '{ticketId}' }, body: () => ({ status: 'Closed' }), expect: 403 },
    { op: 'PATCH /tickets/{id}/status', as: 'manager', params: { id: '{ticketId}' }, body: () => ({ status: 'Resolved' }), expect: 200 },
    { op: 'PATCH /tickets/{id}/status', as: 'manager', params: { id: '{ticketId}' }, body: () => ({ status: 'NotAStatus' }), expect: 400 },
    { op: 'PATCH /tickets/{id}/cancel', as: 'employee', params: { id: '{ticketId}' }, expect: 200, note: 'raiser may cancel' },
  ],

  assets: [
    { op: 'GET /assets', as: 'hr', expect: 200 },
    { op: 'GET /assets', as: 'employee', expect: 403 },
    { op: 'GET /assets/employee/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'POST /assets', as: 'employee', body: (c) => ({ assetTag: 'X', name: 'Y', category: 'Laptop', employeeId: c.employeeId }), expect: 403 },
    { op: 'POST /assets', as: 'hr', body: (c) => ({ assetTag: `BAD-${Date.now()}`, name: 'Z', category: 'Spaceship', employeeId: c.employeeId }), expect: 400, note: 'bad category rejected' },
    { op: 'PATCH /assets/{id}/return', as: 'hr', params: { id: '{assetId}' }, expect: 200 },
  ],

  documents: [
    { op: 'GET /documents/employee/{employeeId}', as: 'employee', params: { employeeId: '{employeeId}' }, expect: 200 },
    { op: 'GET /documents/employee/{employeeId}', as: 'employee', params: { employeeId: '{managerEmployeeId}' }, expect: 403 },
    { op: 'POST /documents', as: 'employee', body: (c) => ({ employeeId: c.employeeId, name: 'x', url: 'http://x/y' }), expect: 403 },
  ],

  requests: [
    { op: 'GET /requests', as: 'hr', expect: 200 },
    { op: 'GET /requests', as: 'employee', expect: 403 },
    { op: 'GET /requests/mine', as: 'employee', expect: 200 },
    { op: 'POST /requests', as: 'employee', body: () => ({ kind: 'document', title: 'harness', status: 'issued' }), expect: 400, note: 'caller cannot preset status' },
    { op: 'PATCH /requests/{id}/issue', as: 'hr', params: { id: '{requestId}' }, expect: 200 },
    { op: 'PATCH /requests/{id}/reject', as: 'hr', params: { id: '{requestId}' }, expect: 200 },
  ],

  onboarding: [
    // The `/onboarding/*` self-registration module is deleted. These now assert
    // it stays gone: it let anyone with a 6-digit code — guessable without
    // limit, since its verify endpoint had no attempt counter — provision an
    // active account and receive an access token, with no HR approval in the
    // path. A 404 here is the point of the test.
    { op: 'GET /onboarding', as: 'hr', expect: 404, note: 'legacy self-registration is removed' },
    { op: 'POST /onboarding/invite', as: 'hr', body: () => ({ personalEmail: 'cand@example.com' }), expect: 404 },
    { op: 'POST /onboarding/verify', as: null, body: () => ({ personalEmail: 'nobody@example.com', code: '000000' }), expect: 404 },
    { op: 'POST /onboarding/complete', as: null, body: () => ({ personalEmail: 'nobody@example.com', code: '000000', password: 'Password123', firstName: 'A', lastName: 'B' }), expect: 404 },
  ],

  /* HR Onboard Notify — pre-onboarding data collection. Every endpoint here
     handles candidate PII (bank details, PAN) before the person has any HRMS
     account, so the negative cases carry most of the weight: managers and
     employees must be refused outright, and the forward whitelist must reject
     any field name outside the catalog. The public candidate-facing endpoints
     are deliberately absent — they are @ApiExcludeController and are covered
     by their own token-security checks, not by role. */
  onboard_notify: [
    { op: 'GET /onboard-notify', as: 'hr', expect: 200 },
    { op: 'GET /onboard-notify', as: 'admin', expect: 200 },
    { op: 'GET /onboard-notify', as: 'manager', expect: 403, note: 'candidate PII is HR/Admin only' },
    { op: 'GET /onboard-notify', as: 'employee', expect: 403 },
    { op: 'GET /onboard-notify', as: null, expect: 401 },
    // ── Candidate portal (public, credential-gated) ──
    // The page itself must always render so an expired login shows a friendly
    // in-page message rather than a raw error.
    { op: 'GET /onboard-portal', as: null, expect: 200, note: 'sign-in page is public' },
    { op: 'POST /onboard-portal/login', as: null, body: () => ({}), expect: 400, note: 'empty body -> 400, not 500' },
    { op: 'POST /onboard-portal/login', as: null, body: () => ({ loginId: 'OBN-19700101-000000', password: 'wrong-password' }), expect: 401, note: 'unknown reference refused' },
    { op: 'POST /onboard-portal/login', as: null, body: () => ({ loginId: '', password: '' }), expect: 400, note: 'blank credentials rejected by DTO' },
    // A wrong password and a non-existent reference must be indistinguishable,
    // or the portal becomes a directory of everyone the company is hiring.
    { op: 'POST /onboard-portal/login', as: null, body: () => ({ loginId: 'OBN-19700101-FFFFFF', password: 'another-wrong' }), expect: 401,
      assert: (b) => /Incorrect Login ID or password/i.test(b?.message ?? '') || 'portal login leaks whether the reference exists' },
    { op: 'GET /onboard-notify/field-catalog', as: 'hr', expect: 200 },
    { op: 'GET /onboard-notify/field-catalog', as: 'employee', expect: 403 },
    { op: 'POST /onboard-notify', as: 'employee', body: () => ({ firstName: 'No', lastName: 'Pe', mobile: '9000000000', email: 'nope@example.com', employeeType: 'fresher' }), expect: 403 },
    { op: 'POST /onboard-notify', as: 'hr', body: () => ({
        firstName: 'Harness', lastName: 'Candidate', mobile: '9000000001',
        email: `harness.cand.${Date.now()}@example.com`, employeeType: 'fresher',
        department: 'Engineering', designation: 'Engineer',
      }), expect: 201, capture: 'onboardId',
      // A failed invite must NOT fail the request — the record is already
      // committed, and a 5xx here makes HR retry into duplicate candidates.
      // The portal password is generated per-send and must never leave the
      // server: only its bcrypt hash is persisted, so no response may carry it.
      assert: (b) =>
        b?.id === undefined ? 'create did not return a record'
        : (b.passwordHash !== undefined || b.password !== undefined) ? 'create leaked portal credentials'
        : true },
    { op: 'POST /onboard-notify', as: 'hr', body: () => ({ firstName: 'Bad', lastName: 'Email', mobile: '1', email: 'not-an-email', employeeType: 'fresher' }), expect: 400, note: 'malformed email rejected' },
    { op: 'POST /onboard-notify', as: 'hr', body: () => ({ lastName: 'OnlyLast', mobile: '9000000002', email: 'first.missing@example.com', employeeType: 'fresher' }), expect: 400, note: 'firstName is required' },
    { op: 'GET /onboard-notify/{id}', as: 'hr', params: { id: '{onboardId}' }, expect: 200 },
    { op: 'GET /onboard-notify/{id}', as: 'employee', params: { id: '{onboardId}' }, expect: 403 },
    { op: 'POST /onboard-notify/{id}/resend', as: 'hr', params: { id: '{onboardId}' }, expect: [200, 201] },
    { op: 'POST /onboard-notify/{id}/resend', as: 'employee', params: { id: '{onboardId}' }, expect: 403 },
    // Still at invitation_sent — reviewing before the candidate has submitted
    // must be refused by the state machine, not silently accepted.
    { op: 'POST /onboard-notify/{id}/review', as: 'hr', params: { id: '{onboardId}' }, body: () => ({ decision: 'approved' }), expect: 400, note: 'cannot approve before submission' },
    { op: 'POST /onboard-notify/{id}/review', as: 'employee', params: { id: '{onboardId}' }, body: () => ({ decision: 'approved' }), expect: 403 },
    { op: 'POST /onboard-notify/{id}/forward', as: 'hr', params: { id: '{onboardId}' }, body: (c) => ({ forwards: [{ department: 'payroll', recipientUserId: c.userId, fieldsShared: ['name', 'notAField'] }] }), expect: 400, note: 'field outside the catalog is rejected' },
    { op: 'POST /onboard-notify/{id}/forward', as: 'employee', params: { id: '{onboardId}' }, body: (c) => ({ forwards: [{ department: 'payroll', recipientUserId: c.userId, fieldsShared: ['name'] }] }), expect: 403 },
    { op: 'PATCH /onboard-notify/{id}/complete', as: 'employee', params: { id: '{onboardId}' }, expect: 403 },
    { op: 'PATCH /onboard-notify/{id}/complete', as: 'hr', params: { id: '{onboardId}' }, expect: 400, note: 'cannot complete an unforwarded record' },
    // The submission sheet must not exist before the candidate has submitted:
    // a 200 here would mean HR can pull a PDF of an empty form and mistake it
    // for a real submission. It is also HR-only — the sheet carries the
    // candidate's bank account and home address.
    { op: 'GET /onboard-notify/{id}/submission-pdf', as: 'hr', params: { id: '{onboardId}' }, expect: 404, note: 'no sheet before submission' },
    { op: 'GET /onboard-notify/{id}/submission-pdf', as: 'employee', params: { id: '{onboardId}' }, expect: 403 },
  ],

  holidays_announcements: [
    { op: 'GET /holidays', as: 'employee', expect: 200 },
    { op: 'POST /holidays', as: 'employee', body: () => ({ date: '2026-12-31', name: 'Nope' }), expect: 403 },
    { op: 'POST /holidays', as: 'hr', body: () => ({ date: '2026-12-30', name: 'Harness Holiday', type: 'company' }), expect: 201, capture: 'holidayId' },
    { op: 'DELETE /holidays/{id}', as: 'hr', params: { id: '{holidayId}' }, expect: 200 },
    { op: 'GET /announcements', as: 'employee', expect: 200 },
    { op: 'POST /announcements', as: 'employee', body: () => ({ title: 'Nope', body: 'Nope' }), expect: 403 },
    { op: 'POST /announcements', as: 'hr', body: () => ({ title: 'Harness announcement', body: 'from the api-test harness', category: 'general' }), expect: 201, capture: 'announcementId' },
    { op: 'DELETE /announcements/{id}', as: 'hr', params: { id: '{announcementId}' }, expect: 200 },
  ],

  notifications: [
    { op: 'GET /notifications', as: 'employee', expect: 200, capture: 'notificationId', captureFrom: (b) => b?.[0]?.id },
    { op: 'GET /notifications/unread-count', as: 'employee', expect: 200 },
    { op: 'PATCH /notifications/read-all', as: 'employee', expect: 200 },
    { op: 'POST /notifications/send', as: 'employee', body: () => ({ token: 'x', title: 'x', body: 'x' }), expect: 403, note: 'raw push is Admin-only' },
    { op: 'PATCH /notifications/fcm-token', as: 'employee', body: () => ({ token: 'harness-fcm-token' }), expect: [200, 201] },
    { op: 'PATCH /notifications/{id}/read', as: 'employee', params: { id: '{notificationId}' }, expect: 200 },
  ],

  analytics_audit: [
    { op: 'GET /analytics/summary', as: 'manager', expect: 200 },
    { op: 'GET /analytics/summary', as: 'employee', expect: 403 },
    { op: 'GET /analytics/directory', as: 'hr', expect: 200 },
    { op: 'GET /analytics/directory', as: 'employee', expect: 403 },
    { op: 'GET /audit', as: 'admin', expect: 200 },
    { op: 'GET /audit', as: 'hr', expect: 403, note: 'activity log is Admin-only' },
    { op: 'GET /audit/stats', as: 'admin', expect: 200 },
    { op: 'GET /audit/{entityType}/{entityId}', as: 'admin', params: { entityType: 'user', entityId: '{userId}' }, expect: 200 },
  ],

  projects: [
    { op: 'GET /projects', as: 'employee', expect: 200 },
    { op: 'GET /projects/{id}', as: 'employee', params: { id: '{projectId}' }, expect: 200 },
    { op: 'POST /projects', as: 'employee', body: () => ({ name: 'Nope' }), expect: 403 },
    { op: 'POST /projects', as: 'manager', body: () => ({ name: `Harness Project ${Date.now()}` }), expect: 201, capture: 'tempProjectId' },
    { op: 'PATCH /projects/{id}', as: 'manager', params: { id: '{tempProjectId}' }, body: () => ({ description: 'updated by harness' }), expect: 200 },
    { op: 'GET /projects/{id}/activity', as: 'manager', params: { id: '{projectId}' }, expect: 200 },
    { op: 'GET /projects/{id}/report', as: 'manager', params: { id: '{projectId}' }, expect: 200 },
    { op: 'GET /projects/{id}/report/members', as: 'manager', params: { id: '{projectId}' }, expect: 200 },
    { op: 'GET /projects/{id}/report/members/{employeeId}', as: 'manager', params: { id: '{projectId}', employeeId: '{employeeId}' }, expect: 200 },
    { op: 'GET /projects/{id}/teams', as: 'employee', params: { id: '{projectId}' }, expect: 200 },
    { op: 'POST /projects/{id}/teams', as: 'manager', params: { id: '{tempProjectId}' }, body: () => ({ name: 'Harness Squad', managerName: 'Arjun Menon' }), expect: 201, capture: 'tempTeamId' },
    { op: 'GET /projects/teams/{teamId}', as: 'employee', params: { teamId: '{teamId}' }, expect: 200 },
    { op: 'GET /projects/teams/{teamId}/my-access', as: 'employee', params: { teamId: '{teamId}' }, expect: 200 },
    { op: 'POST /projects/teams/{teamId}/members', as: 'manager', params: { teamId: '{tempTeamId}' }, body: (c) => ({ employeeId: c.employeeId, name: 'Rahul Verma', role: 'Developer', accessLevel: 'contribute' }), expect: 201, capture: 'tempMemberId' },
    { op: 'POST /projects/teams/{teamId}/members/batch', as: 'manager', params: { teamId: '{tempTeamId}' }, body: (c) => ({ members: [{ employeeId: c.managerEmployeeId, name: 'Arjun Menon', role: 'Tech Lead' }] }), expect: 201 },
    { op: 'PATCH /projects/teams/members/{memberId}', as: 'manager', params: { memberId: '{tempMemberId}' }, body: () => ({ accessLevel: 'read' }), expect: 200 },
    { op: 'DELETE /projects/teams/members/{memberId}', as: 'manager', params: { memberId: '{tempMemberId}' }, expect: 200 },
    { op: 'DELETE /projects/teams/{teamId}', as: 'manager', params: { teamId: '{tempTeamId}' }, expect: 200 },
    { op: 'GET /projects/{id}/sprints', as: 'employee', params: { id: '{projectId}' }, expect: 200 },
    { op: 'POST /projects/{id}/sprints', as: 'manager', params: { id: '{tempProjectId}' }, body: () => ({ name: 'Harness Sprint', startDate: '2026-11-01', endDate: '2026-11-14' }), expect: 201, capture: 'tempSprintId' },
    { op: 'DELETE /projects/{id}', as: 'manager', params: { id: '{tempProjectId}' }, expect: 200, note: 'cleans up the harness project' },
  ],

  sprints: [
    { op: 'GET /sprints/{id}/burndown', as: 'employee', params: { id: '{sprintId}' }, expect: 200 },
    { op: 'GET /sprints/{id}/burndown/teams', as: 'manager', params: { id: '{sprintId}' }, expect: 200 },
    { op: 'PATCH /sprints/{id}', as: 'employee', params: { id: '{sprintId}' }, body: () => ({ goal: 'nope' }), expect: 403 },
  ],

  workItems: [
    { op: 'POST /work-items', as: 'employee', body: (c) => ({ projectId: c.projectId, type: 'bug', title: 'harness bug raised by employee', priority: 3 }), expect: 201, capture: 'empWorkItemId',
      note: 'employees MAY create their own work items' },
    { op: 'GET /work-items', as: 'employee', expect: 200 },
    { op: 'GET /work-items/tree', as: 'employee', query: { projectId: '{projectId}' }, expect: 200 },
    { op: 'GET /work-items/mine', as: 'employee', expect: 200 },
    { op: 'GET /work-items/{id}', as: 'employee', params: { id: '{workItemId}' }, expect: 200 },
    { op: 'GET /work-items/{id}/history', as: 'employee', params: { id: '{workItemId}' }, expect: 200 },
    { op: 'GET /work-items/{id}/logs', as: 'employee', params: { id: '{workItemId}' }, expect: 200 },
    { op: 'PATCH /work-items/{id}', as: 'employee', params: { id: '{workItemId}' }, body: () => ({ description: 'updated by harness' }), expect: 200, note: 'employees may edit' },
    { op: 'PATCH /work-items/{id}/state', as: 'employee', params: { id: '{workItemId}' }, body: () => ({ state: 'active' }), expect: 200 },
    { op: 'POST /work-items/{id}/logs', as: 'employee', params: { id: '{workItemId}' }, body: () => ({ hours: 1.5, note: 'harness' }), expect: 201 },
    { op: 'DELETE /work-items/{id}', as: 'employee', params: { id: '{workItemId}' }, expect: 403, note: 'employees may never delete' },
  ],

  calendar: [
    { op: 'GET /calendar/events', as: 'employee', query: { start: '2026-11-01', end: '2026-11-30' }, expect: 200 },
    { op: 'GET /calendar/upcoming', as: 'employee', expect: 200 },
    { op: 'GET /calendar/employees/search', as: 'manager', query: { q: 'Rahul' }, expect: 200 },
    { op: 'GET /calendar/events/{id}', as: 'employee', params: { id: '{eventId}' }, expect: 200 },
    { op: 'PUT /calendar/events/{id}', as: 'manager', params: { id: '{eventId}' }, body: () => ({ title: 'api-test harness meeting (edited)' }), expect: 200 },
    { op: 'PUT /calendar/events/{id}/rsvp', as: 'employee', params: { id: '{eventId}' }, body: () => ({ status: 'Accepted' }), expect: 200 },
    { op: 'POST /calendar/events', as: 'manager', body: (c) => ({ title: 'Missing link', startDateTime: '2026-11-06T10:00:00.000Z', endDateTime: '2026-11-06T11:00:00.000Z', meetingMode: 'Online', participantIds: [c.employeeId] }), expect: 400, note: 'online meeting needs a link' },
  ],

  health: [
    { op: 'GET /health', as: null, expect: 200 },
    { op: 'GET /', as: null, expect: [200, 404] },
  ],
};

/**
 * Endpoints intentionally NOT exercised, with the reason. Listed so the
 * coverage report can distinguish "deliberately skipped" from "forgotten".
 */
export const SKIP = {
  'POST /documents/upload': 'multipart upload — needs a real file and Supabase Storage reachable',
  'DELETE /documents/{id}': 'would delete a real seeded HR document',
  'DELETE /calendar/events/{id}': 'covered by harness cleanup instead',
  'DELETE /sprints/{id}': 'would remove a seeded sprint the reports rely on',
  'POST /employees': 'creating employees without a user account leaves orphan rows',
  'PATCH /notifications/{id}/read': 'depends on a notification existing for this user',
  'POST /expense-claims/{id}/attachments': 'multipart upload - needs a real bill file and Supabase Storage reachable',
  'DELETE /expense-finance-team/project/{projectId}/user/{userId}':
    'would unassign the seeded finance owner, breaking the routing every other expense case depends on',
};
