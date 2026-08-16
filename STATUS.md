# HRMS — Status, Bugs and Remaining Work

**Updated:** 16 August 2026 · **Branch:** `fix/mobile-critical-bugs`
*(original audit: 10 August 2026, commit `1c0beb7`)*

---

## The one-paragraph version

The **backend is genuinely proven** — 171/171 API assertions pass against the live Supabase
database, covering 124 of 129 endpoints with real role-based tokens. On the **mobile side**, the
10 August audit found **7 critical and 10 high-severity issues**; **6 critical and 8 high are now
fixed** — every screen that rendered fabricated data as the user's own, every silent write
failure, and the crash on the manager dashboard. What remains is one large piece of work (the
Timesheet tab, §1.2) and polish. The fixes typecheck clean and each code path was read end to
end, but **no screen has ever been rendered** (no Android SDK / Java 17 on the dev machine) —
that remains the real gap, and running the app will find more.

| Area | State |
|---|---|
| Backend API | ✅ Verified live — 171/171 assertions, 124/129 endpoints |
| Database | ✅ 31 tables, 5 migrations applied, seeded |
| Security / RBAC | ✅ Verified live, including negative cases |
| Audit logging | ✅ Working |
| Onboard Notify | ✅ Full lifecycle + token security verified live |
| Mobile app | ⚠️ **Never rendered.** 6/7 critical and 8/10 high issues fixed |
| Production readiness | ❌ Credentials, refresh tokens, CI all outstanding |

---

## Fixed on 16 August — mobile bug sweep

Each item was fixed by reading the code path end to end; both workspaces typecheck clean and
the backend halves were verified against the live database.

| # | Was | Now |
|---|---|---|
| 1.1 | Payslip initialised to a fabricated ₹88,150 slip that survived a missing employee, a thrown request **and** an empty result | No sample slip exists at all. Explicit loading / empty / error states. The fixed 30/22/8 attendance block is hidden rather than invented |
| 1.3 | HR inbox seeded with 5 invented requests, restored on every sign-out and 401 | Starts empty; a failed fetch says so instead of presenting a confident empty inbox |
| 1.4 | Tapping anyone in AWAY TODAY crashed — `projects.map` of undefined | Guarded at the read, **and** the adapter now passes `projects: []` like its two siblings |
| 1.5 | Role change / deactivate / remove-user kept the optimistic change on failure — an admin could promote someone against a 403 and watch it "succeed" | Each reverts and surfaces the error |
| 1.6 | Withdrawing a ticket swallowed the error and navigated back; the ticket stayed open | Stays put and reports the failure |
| 1.7 | Tickets tab seeded with 4 invented tickets, retained on any failure | Starts empty; the status counts are real |
| 2.1 | `requestApi.issue(...).catch(() => {})` fired from **inside a reducer** — impure, and 401s discarded | Proper thunks with revert-on-failure, mirroring `approvalsSlice` |
| 2.2 | `Attendance: '94%'` and `My Assets: '03'` were string literals; THIS WEEK painted every past weekday green; "See All" was dead | All from the employee's own records; green now means actually attended; the control navigates |
| 2.3 | Hardcoded MacBook/mouse/chair register kept when the employee had **zero** assets; avatar hardcoded to `AD` | Real assets only, with an empty state; real initials |
| 2.5 | People-pickers filtered client-side over an unpaged call capped at 50 — the 51st colleague was unfindable | `fetchAllEmployees()` pages the directory; applied at 4 call sites |
| 2.6 | "Assigned to" was `disabled` but styled like the tappable Priority row beside it — work items could never be assigned from mobile | Tappable picker, paged, with unassign |
| 2.8 | `PRIORITIES.find(...)!` and `APPROVAL_STYLE[...]` dereferenced bare; also `STATE_META[...]` in two more places | Neutral fallbacks, matching the already-hardened status lookup |
| 2.9 | Work Mode and Notify-To collected, shown in the review step, then dropped from the POST | Stored end-to-end (DTO + entity + migration), **verified live**. The fake "add attachment" button, which appended a literal `Screenshot_N.png`, now says attachments aren't supported yet |

**Still open from the audit:** §1.2 (Timesheet is entirely mock — the largest remaining piece),
§2.4 (leave calendar mock colours), §2.7 partially, §2.10 (payslip export buttons are alerts).

---

## 1. CRITICAL — fix before anyone uses the app

### 1.1 The payslip screen shows a fabricated salary
`apps/mobile/src/screens/payroll/PayrollScreen.tsx:111,137,170,175`

`CURRENT` is a hardcoded payslip (₹50,000 basic, ₹25,000 HRA, PF/TDS lines) used as the
initial state. It survives **three** paths, none of which warn the user:

- `employee` is null → `:137` returns early, **no fetch happens and `offline` stays false**
- the API throws → `:175 catch { setOffline(true); /* keep mock */ }`
- the API returns `[]` → slip stays `CURRENT`, still no banner

`:170` also pins `attendance: CURRENT.attendance` **even on the success path**, so the
30/22/8 day figures are always fake.

**What the user sees:** "NET PAY ₹88,150 · PAID · Credited 30 Jun 2026" with a full
earnings/deductions breakdown that is not theirs.

**Fix:** render an explicit empty/error state; never fall back to `CURRENT`. The backend
already returns real payslips (verified live) — this is purely a client fallback problem.

---

### 1.2 The Timesheet tab is entirely mock and its submissions go nowhere
`apps/mobile/src/screens/attendance/AttendanceScreen.tsx`

The file makes **no API calls at all** (zero imports from `services/api`).

- `SESSION_MAP` (`:80-107`) is a literal keyed to `2026-06-15`…`2026-06-26`
- `INITIAL_REG` (`:131-150`) is three invented correction requests
- `submitReg()` (`:187-200`) only does `setRegList(prev => [newReq, ...prev])`

**What the user sees:** punch times they never made, `0h` for every other week, and a
regularization request that shows "Pending", reaches no approver, and vanishes on remount.

**Fix:** wire to `attendanceApi.getByEmployee` and `regularizationApi.create`. A correct
implementation already exists in `screens/attendance/RegularizationScreen.tsx` — reuse it.

---

### 1.3 HR's inbox is seeded with invented requests, and sign-out restores them
`apps/mobile/src/store/slices/hrRequestsSlice.ts:10,41`

```ts
const initialState = { items: HR_REQUESTS_SEED };   // 5 fabricated requests
resetHRRequests: () => initialState,                // sign-out puts them BACK
```

`clearUserData()` (`store/index.ts`) runs on sign-out and on 401 — and restores the fixtures.
There is also no `fetchHRRequests.rejected` case, so a failed fetch leaves them in place.

**What the user sees:** HR opens the app to a red badge of 5 and an inbox of invented
requests with live Issue/Reject buttons.

**Fix:** `initialState.items = []`, and add a `rejected` case that sets an offline flag.

---

### 1.4 Tapping anyone in "AWAY TODAY" crashes the app
`screens/manager/TeamMemberDetailScreen.tsx:110` ← `screens/manager/ManagerDashboardScreen.tsx:320`

`{m.projects.map(...)}` is unguarded, and the `toTeamMember()` adapter on the manager
dashboard builds its param object **without a `projects` key**.

**What the user sees:** red screen — `Cannot read property 'map' of undefined`.

**Fix:** `{(m.projects ?? []).map(...)}`, and add `projects: []` to the adapter.
(TeamScreen and PeopleScreen pass `projects: []`, so only this one path breaks.)

---

### 1.5 Admin privilege changes fail silently
`screens/admin/UserManagementScreen.tsx:71,79,94`

```ts
try { await userApi.setRole(u.id, next); await load(true); } catch { /* keep optimistic */ }
```

Same pattern on activate/deactivate and remove-user.

**What the user sees:** they promote someone to Admin, disable an account, or delete a user;
the UI shows it applied. On a 403 or expired session **nothing changed on the server** and no
error appears.

**Fix:** copy the pattern from `approvalsSlice.ts` — revert on failure and surface the error.

---

### 1.6 Withdrawing a ticket fails silently
`screens/tickets/TicketDetailScreen.tsx:32-34`

`try { await ticketApi.cancel(...) } catch {}` then `navigation.goBack()` unconditionally.

**What the user sees:** the ticket appears to disappear; it is still open on the server.

---

### 1.7 The employee Tickets tab is seeded with four invented tickets
`screens/tickets/TicketsScreen.tsx:41-92,97,107`

`TKT-1043 Laptop not powering on` and three others are the initial state and are **retained on
any fetch failure**. The header count and the Open/In-Progress/Resolved strip are computed
from them. This is the first thing an employee sees on that tab.

---

## 2. HIGH — wrong data or dead ends

| # | Where | Problem |
|---|---|---|
| 2.1 | `store/slices/hrRequestsSlice.ts:44,48,52` | `requestApi.issue(...).catch(() => {})` on all three write reducers — row flips, badge drops, 401 discarded. **This is the same bug already fixed in `approvalsSlice` and never applied here.** Also an impure side effect inside an RTK reducer. |
| 2.2 | `screens/dashboard/DashboardScreen.tsx:286,287,343-362` | `Attendance: '94%'` and `My Assets: '03'` are string literals. "THIS WEEK" paints every past weekday green regardless of real attendance. `:278` "See All" has no `onPress`. |
| 2.3 | `screens/assets/AssetsScreen.tsx:45-61,80` | Hardcoded MacBook/mouse/chair register, replaced only when `data.length` is truthy — an employee with **zero** assets keeps the fixtures. No error or empty state. `:103` hardcodes avatar initials `AD`. |
| 2.4 | `screens/leaves/LeavesScreen.tsx:101-110,324` | `ATTENDANCE` mock colours the calendar cells; the legend hardcodes "Casual Leave: 8 · Sick Leave: 5". |
| 2.5 | `screens/projects/*` — `AddTeamMembersScreen.tsx:46`, `CreateTeamScreen.tsx:28`, `CreateWorkItemScreen.tsx:76` | All call `employeeApi.getAll()` and filter client-side, but the backend caps at **50** (`common/utils/pagination.ts:6`) and no paging is passed. Searching for the 51st+ colleague silently returns "No one matches". |
| 2.6 | `screens/projects/WorkItemDetailScreen.tsx:338` | The "Assigned to" row is `disabled` but styled identically to the working "Priority · tap to change" row. **Work items can never be assigned or reassigned from mobile.** |
| 2.7 | `screens/projects/GoalsSection.tsx:19-29` | `catch {}` then unconditional `setLoaded(true)` → renders "No project boards yet" on every role's dashboard during an outage. |
| 2.8 | `screens/tickets/TicketsScreen.tsx:192`, `TicketDetailScreen.tsx:49` | `PRIORITIES.find(...)!` and `APPROVAL_STYLE[t.approval]` dereferenced with no fallback. Any ticket with an unknown priority/approval crashes the list. The neighbouring status lookup *was* hardened — these were missed. |
| 2.9 | `screens/tickets/RaiseTicketScreen.tsx:25,59,237` | Work Mode, Notify-To and Attachments are collected, shown in the review step, then **omitted from the POST**. "Add attachment" appends the literal string `Screenshot_N.png` — no picker, no upload. |
| 2.10 | `screens/payroll/PayrollScreen.tsx:189,212,430` | Four "Download PDF / Export Excel" buttons whose only action is an Alert saying it "will be exported". Nothing is generated. |

---

## 3. MEDIUM — polish and honesty

- **`AdminDashboardScreen.tsx:35-40`, `UserManagementScreen.tsx:27-33`** — `MOCK_USERS`
  fallback renders fabricated accounts; the KPI tiles still count them.
- **`store/slices/notificationsSlice.ts:44,48`** — mark-read is fire-and-forget; the badge
  clears then everything returns unread on the next poll. `:15-17` returns a fabricated
  "Welcome to HRMS" card on error.
- **`HRDashboardScreen.tsx:130-151`** — org-pulse numbers not gated on `orgLive`; offline
  shows "0% present · Headcount 0" instead of a message (the manager dashboard does this right).
- **`HRInsightsScreen.tsx:183`, `InsightsScreen.tsx:183`** — the offline banner still says
  "showing demo data", but the fixtures were removed. The copy now lies in the other direction.
- **`components.tsx:44,55`, `WorkItemDetailScreen.tsx:171`, `ProjectReportsScreen.tsx:62`** —
  `TYPE_META[...]`/`STATE_META[...]` dereferenced without fallback (`PriorityChip` guards
  correctly — inconsistent).
- **`SprintDetailScreen.tsx:168`** — navigates to `TeamDetail` without `projectId`, making
  member rows a no-op on that path.
- **No error state (only empty state)**: `AnnouncementsScreen`, `HolidaysScreen`,
  `DocumentsScreen`, `ProjectBoardScreen`, `ParticipantPickerScreen` — a 500 is
  indistinguishable from "nothing here".
- **`MemberReportScreen.tsx:111`** — on API failure renders a complete-looking report of zeros.
- **`TeamMemberDetailScreen.tsx:6,16`** — still imports and searches the `TEAM` fixture.

---

## 4. Incomplete features

| Feature | State | What's missing |
|---|---|---|
| **Timesheet** | Shell only | No API wiring at all (see 1.2) |
| **Work-item assignment (mobile)** | Blocked | The picker is disabled (2.6). Backend works |
| **Ticket attachments** | Fake | No file picker, no upload; storage exists and works |
| **Payslip export** | Fake | Buttons alert only; no PDF/Excel generation |
| **Admin activity-log screen** | Backend only | `/audit` works and has 285 entries — no UI |
| **Push notifications** | Non-functional | No `google-services.json`; all calls no-op by design |
| **Email delivery** | Untested | Content verified in dev mode; needs `SMTP_USER`/`SMTP_PASS` |
| **Profile: Privacy / Help** | Stubs | "This section is coming soon" |
| **Refresh tokens** | Missing | One 7-day JWT, no rotation or revocation |

---

## 5. Production blockers (not bugs — setup)

1. **Rotate two credentials** — the DB password and the `sb_secret_…` key were pasted into a
   chat transcript. Fine for dev; must be rotated before production.
2. **Set `PRODUCTION_API_BASE_URL`** in `apps/mobile/src/config/env.ts`. Release builds fail
   loudly until you do (by design).
3. **CI has never run.** The broken lockfile paths are fixed, but no workflow has executed.
4. **No refresh tokens.** A leaked 7-day token cannot be revoked.
5. **Attrition uses `updatedAt` as a proxy** for the separation date — there is no separation
   date column. Flagged in the API response as `dateBasis: 'updatedAt (approximate)'`.

---

## 6. What is verified and working

Do not re-test these; they were exercised against the live database.

- **Auth & RBAC** — 4 roles, JWT fails closed, register cannot self-promote to admin
- **Access control** — employees blocked from colleagues' payslips, attendance, leave and
  documents; no buddy-punching; managers excluded from payroll; audit log admin-only
- **Leave** — apply → approve/reject → cancel, balance, approver from token
- **Payroll** — generate (HR only), duplicate period → 409, mark paid
- **Tickets / Assets / Requests / Documents** — full CRUD with correct role gating
- **Goals board** — projects, teams, access levels, sprints, burndown (ideal vs actual, real
  close timestamps), multi-team comparison, project + individual reports, audit trail
- **Team calendar** — recurrence (incl. month-end clamping), RSVP, conflict detection with
  correct half-open interval semantics, reminders
- **Documents** — expiring signed URLs; the unsigned URL is correctly refused (400)
- **Audit log** — every mutation recorded, including refused attempts
- **Analytics** — presence, joiners, celebrations, attrition, directory — all from real records

---

## 7. Suggested order of work

**Sprint 1 — stop misleading users (≈2 days)**
1. Payslip fabricated salary (1.1)
2. HR inbox fixtures + sign-out restore (1.3)
3. Tickets tab fixtures (1.7)
4. Assets fixtures (2.3)
5. Dashboard hardcoded 94% / 03 (2.2)

**Sprint 2 — stop silent failures (≈1 day)**
6. Admin user management (1.5), ticket withdraw (1.6), HR request writes (2.1),
   notifications mark-read (3) — all the same fix: copy `approvalsSlice`'s revert-and-surface
   pattern.

**Sprint 3 — crashes and dead ends (≈1 day)**
7. `projects.map` crash (1.4), unguarded enum lookups (2.8, 3)
8. Enable work-item assignment (2.6)
9. Employee-picker 50-record cap (2.5)

**Sprint 4 — complete the shells (≈3 days)**
10. Timesheet wiring (1.2)
11. Ticket attachments, payslip export, admin activity-log screen

**Then:** get the app running on a machine with Android Studio + Java 17. Everything above is
from a static read — **running it will find more.**

---

## 8. How to verify your fixes

```bash
# backend regression (needs the API running)
npm run backend
node tools/api-test/run.mjs          # expect 151/151, exit 0

# unit tests + typecheck
npm run test --workspace=apps/backend        # 29 tests
npx tsc --noEmit -p apps/mobile              # mobile typecheck
```

Demo logins (password `Admin@123`): `admin@` / `hr@` / `manager@` / `employee@hrms.com`.

> **Note on this report:** every finding cites `file:line` and was verified by reading the
> code. It is a *static* audit — the mobile app has still never been run, so this is a floor
> on the number of defects, not a ceiling.
