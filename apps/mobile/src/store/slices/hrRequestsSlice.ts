import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import { HRRequest } from '../../data/hrData';
import { requestApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';

interface HRRequestsState {
  items: HRRequest[];
  /** True when the last fetch failed, so the UI can say so instead of showing an empty inbox as if it were real. */
  loadFailed: boolean;
  /** Set when a write failed to reach the server, so the UI can surface it. */
  actionError: string | null;
}

/**
 * Empty, deliberately. This used to start as HR_REQUESTS_SEED — five invented
 * requests with live Issue/Reject buttons — and `resetHRRequests` put them
 * BACK on sign-out and on every 401, so HR opened the app to a badge of 5
 * fabricated requests belonging to nobody.
 */
const initialState: HRRequestsState = {
  items: [],
  loadFailed: false,
  actionError: null,
};

function mapRequest(r: any): HRRequest {
  return {
    id: r.id,
    kind: r.kind,
    employeeName: r.employeeName,
    employeeId: r.employeeId,
    department: r.department,
    title: r.title,
    subtitle: r.subtitle,
    meta: r.meta,
    submittedAt: 'recently',
    status: r.status,
    reason: r.reason,
    detail: Array.isArray(r.detail) ? r.detail : [],
  };
}

// Pull real HR requests from the backend.
export const fetchHRRequests = createAsyncThunk('hrRequests/fetch', async () => {
  const { data } = await requestApi.getAll();
  return (data as any[]).map(mapRequest);
});

const hrRequestsSlice = createSlice({
  name: 'hrRequests',
  initialState,
  reducers: {
    /** Wipe on sign-out so the next user never inherits these requests. */
    resetHRRequests: () => initialState,
    /**
     * Local status flips only. The server write lives in the thunks below.
     * These used to fire requestApi.issue(...).catch(() => {}) from inside the
     * reducer: an impure side effect in what must be a pure function, and it
     * discarded 403s and expired sessions — the row flipped and the badge
     * dropped while the server still had the request pending.
     */
    setStatusLocal: (state, action: PayloadAction<{ id: string; status: HRRequest['status'] }>) => {
      const it = state.items.find((i) => i.id === action.payload.id);
      if (it) it.status = action.payload.status;
    },
    clearActionError: (state) => { state.actionError = null; },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchHRRequests.pending, (state) => { state.actionError = null; })
      // Without this, a failed fetch left whatever was on screen in place with
      // no indication anything had gone wrong.
      .addCase(fetchHRRequests.rejected, (state) => { state.loadFailed = true; })
      .addCase(decideHRRequest.rejected, (state, action) => {
        state.actionError = (action.payload as string) ?? 'That change did not reach the server.';
      })
      .addCase(fetchHRRequests.fulfilled, (state, action) => {
      // Accept an empty array: "no pending requests" is a real, correct answer.
      // Guarding on `.length` meant a healthy backend with an empty queue left
      // the seed data in place, so HR saw fabricated requests with live
      // Issue/Reject buttons and a red badge counting them.
        state.loadFailed = false;
        if (Array.isArray(action.payload)) state.items = action.payload;
      });
  },
});

export const { setStatusLocal, clearActionError, resetHRRequests } = hrRequestsSlice.actions;

/**
 * Issue or reject a request, and make sure the server agrees before the UI
 * keeps the change. The flip is applied optimistically so the list stays
 * responsive, then reverted if the write fails — previously the write was
 * fired from inside the reducer with `.catch(() => {})`, so a 403 or an
 * expired session left HR looking at an "issued" row the server never saw.
 */
export const decideHRRequest = createAsyncThunk(
  'hrRequests/decide',
  async (
    { id, decision }: { id: string; decision: 'issue' | 'reject' },
    { getState, dispatch, rejectWithValue },
  ) => {
    const state = getState() as { hrRequests: HRRequestsState };
    const item = state.hrRequests.items.find((i) => i.id === id);
    if (!item) return rejectWithValue('That request is no longer in the inbox.');

    const previous = item.status;
    const target: HRRequest['status'] = decision === 'issue' ? 'issued' : 'rejected';
    dispatch(setStatusLocal({ id, status: target }));

    try {
      await (decision === 'issue' ? requestApi.issue(id) : requestApi.reject(id));
      return { id, status: target };
    } catch (err) {
      dispatch(setStatusLocal({ id, status: previous }));
      return rejectWithValue(getErrorMessage(err, `Could not ${decision} this request.`));
    }
  },
);

/** Issue every pending request, reporting how many actually succeeded. */
export const issueAllPendingHRRequests = createAsyncThunk(
  'hrRequests/issueAll',
  async (_: void, { getState, dispatch }) => {
    const state = getState() as { hrRequests: HRRequestsState };
    const pending = state.hrRequests.items.filter((i) => i.status === 'pending');
    const results = await Promise.allSettled(
      pending.map((i) => dispatch(decideHRRequest({ id: i.id, decision: 'issue' })).unwrap()),
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    return { attempted: pending.length, succeeded: ok };
  },
);

export default hrRequestsSlice.reducer;
