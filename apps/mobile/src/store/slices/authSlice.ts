import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authApi } from '../../services/api';
import { AuthState, User } from '../../types';
import { getErrorMessage } from '../../utils/errorMessage';
import { ALLOW_DEMO_FALLBACK, API_NOT_CONFIGURED_MESSAGE, isApiConfigured } from '../../config/env';

/** Infer a role from the email when the API doesn't supply one (demo / legacy tokens). */
export function roleFromEmail(email: string): User['role'] {
  // Only inspect the local part (before `@`) — checking the full string lets domains
  // like "hrms.com" false-match "hr" and misclassify e.g. employee@hrms.com as HR.
  const local = (email || '').toLowerCase().split('@')[0];
  if (local.includes('admin')) return 'admin';
  if (local.includes('finance')) return 'finance';
  if (local.includes('hr')) return 'hr';
  if (local.includes('manager') || local.includes('lead') || local.includes('head') || local.includes('mgr')) return 'manager';
  if (local.includes('finance')) return 'finance';
  return 'employee';
}

export const MANAGER_ROLES: User['role'][] = ['admin', 'hr', 'finance', 'manager'];
export const isManagerRole = (role?: User['role']) => !!role && MANAGER_ROLES.includes(role);

/**
 * Which management experience a role gets.
 *
 * Finance reuses the Manager shell rather than getting its own: the Approvals
 * tab there is the unified, kind-agnostic inbox (leave / ticket /
 * regularization / claim) that actually decides claims, and a separate finance
 * shell would have to reimplement it.
 *
 * That reuse used to over-grant, though. Four board screens read
 * `!!managementKind(role)` as their "can edit this board" test, so routing
 * finance through 'manager' silently handed a finance analyst the ability to
 * move work items and edit team rosters. `canManageBoards` below is now that
 * test, and it excludes finance — the tab shell and delivery authority are two
 * different questions, and one helper cannot answer both.
 */
export const managementKind = (role?: User['role']): 'admin' | 'hr' | 'manager' | null => {
  if (role === 'admin') return 'admin';
  if (role === 'hr') return 'hr';
  if (role === 'manager' || role === 'finance') return 'manager';
  return null;
};

/** Project finance — reviews and settles claims, and nothing else. */
export const isFinanceRole = (role?: User['role']) => role === 'finance';

/**
 * May this role edit a project board — work items, sprints, team rosters?
 *
 * Distinct from `managementKind` on purpose. Finance gets the Manager tab shell
 * (for the Approvals inbox) but carries no delivery authority, so it must not
 * pass this. Server-side, PR #15 already restricts work-item edits to team
 * members with `contribute` access; this keeps the UI from offering controls
 * that would then be refused.
 */
export const canManageBoards = (role?: User['role']) =>
  !!managementKind(role) && !isFinanceRole(role);

const defaultViewFor = (role?: User['role']): AuthState['viewMode'] =>
  isManagerRole(role) ? 'manager' : 'employee';

export const login = createAsyncThunk(
  'auth/login',
  async ({ email, password }: { email: string; password: string }, { rejectWithValue }) => {
    try {
      const { data } = await authApi.login(email, password);
      await AsyncStorage.setItem('access_token', data.access_token);
      // The session itself. The access token is short-lived now; this is what
      // keeps the user signed in, and what the server revokes to end a session.
      if (data.refresh_token) await AsyncStorage.setItem('refresh_token', data.refresh_token);
      // Backend currently returns { id, email } only — fill in a role if missing.
      let user: User = { ...data.user, role: data.user?.role || roleFromEmail(email) };
      // Pull the full profile (role + employee record) now that the token is stored.
      let employee = null;
      try {
        const me = await authApi.me();
        if (me.data?.user) user = { ...user, ...me.data.user };
        employee = me.data?.employee ?? null;
      } catch { /* /me optional — keep login data */ }
      // Cache profile so we can restore the session offline (see restoreSession).
      await AsyncStorage.setItem('auth_cache', JSON.stringify({ user, employee }));
      return { access_token: data.access_token, user, employee };
    } catch (err: any) {
      // Demo fallback: DEBUG BUILDS ONLY. It grants whatever role the email
      // implies, so in a shipped app it would be a complete authentication
      // bypass — `admin@anything.com` plus any password would open the admin
      // console. In release, a network failure must stay a failure.
      const isNetworkError = !err.response;
      if (isNetworkError && ALLOW_DEMO_FALLBACK) {
        const demo = {
          access_token: 'demo-token',
          user: {
            id: 'demo',
            email,
            role: roleFromEmail(email),
            isActive: true,
          } as User,
          employee: null,
        };
        await AsyncStorage.setItem('access_token', demo.access_token);
        return demo;
      }
      if (isNetworkError) {
        return rejectWithValue(
          isApiConfigured
            ? 'Cannot reach the server. Check your connection and try again.'
            : API_NOT_CONFIGURED_MESSAGE,
        );
      }
      return rejectWithValue(getErrorMessage(err, 'Login failed'));
    }
  },
);

export const logout = createAsyncThunk('auth/logout', async () => {
  // Tell the server first, so the refresh token is actually revoked rather than
  // just forgotten by this device — otherwise a copied token stays usable for
  // its full lifetime. Best-effort: signing out must succeed even offline.
  try {
    const refresh_token = await AsyncStorage.getItem('refresh_token');
    if (refresh_token) await authApi.logout(refresh_token);
  } catch { /* offline or already revoked — clear locally regardless */ }
  await Promise.all([
        AsyncStorage.removeItem('access_token'),
        AsyncStorage.removeItem('refresh_token'),
        AsyncStorage.removeItem('auth_cache'),
      ]);
});

/**
 * Restore a saved session on launch. Resilient: only signs the user out on a real
 * 401 (invalid/expired token). On a transient network error it keeps the cached
 * session so a flaky connection at startup doesn't kick the user to the login screen.
 */
export const restoreSession = createAsyncThunk('auth/restore', async (_, { rejectWithValue }) => {
  const token = await AsyncStorage.getItem('access_token');
  if (!token || token === 'demo-token') return rejectWithValue('no-session');
  const cachedRaw = await AsyncStorage.getItem('auth_cache');
  const cached = cachedRaw ? JSON.parse(cachedRaw) : null;
  try {
    const me = await authApi.me();
    const user: User = { ...me.data.user, role: me.data.user?.role };
    const employee = me.data.employee ?? null;
    await AsyncStorage.setItem('auth_cache', JSON.stringify({ user, employee }));
    return { access_token: token, user, employee };
  } catch (err: any) {
    if (err?.response?.status === 401) {
      await AsyncStorage.removeItem('access_token'); await AsyncStorage.removeItem('auth_cache');
      return rejectWithValue('invalid-session');
    }
    // Network/other error — keep the session using the cached profile if we have it.
    if (cached?.user) return { access_token: token, user: cached.user, employee: cached.employee ?? null };
    return rejectWithValue('offline-no-cache');
  }
});

const initialState: AuthState = {
  user: null,
  employee: null,
  token: null,
  isLoading: false,
  error: null,
  viewMode: 'employee',
  booting: true,
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    clearError: (state) => { state.error = null; },
    setViewMode: (state, action: { payload: AuthState['viewMode'] }) => {
      state.viewMode = action.payload;
    },
    toggleViewMode: (state) => {
      state.viewMode = state.viewMode === 'manager' ? 'employee' : 'manager';
    },
    /**
     * The server rejected our token (401). Drop the session so the navigator
     * returns to Login instead of rendering signed-in tabs over failing requests.
     */
    sessionExpired: (state) => {
      state.token = null;
      state.user = null;
      state.employee = null;
      state.booting = false;
      state.isLoading = false;
      state.error = 'Your session expired. Please sign in again.';
    },
    /** Establish a session directly (used after onboarding self-registration auto-login). */
    setSession: (state, action: { payload: { access_token: string; user: User; employee?: any } }) => {
      state.token = action.payload.access_token;
      state.user = { ...action.payload.user, role: action.payload.user?.role || roleFromEmail(action.payload.user?.email || '') };
      state.employee = action.payload.employee ?? null;
      state.viewMode = defaultViewFor(state.user?.role);
      state.booting = false;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(login.pending, (state) => { state.isLoading = true; state.error = null; })
      .addCase(login.fulfilled, (state, action) => {
        state.isLoading = false;
        state.token = action.payload.access_token;
        state.user = action.payload.user as User;
        state.employee = (action.payload as any).employee ?? null;
        state.viewMode = defaultViewFor(action.payload.user?.role);
      })
      .addCase(login.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      })
      .addCase(logout.fulfilled, (state) => {
        state.user = null;
        state.employee = null;
        state.token = null;
        state.viewMode = 'employee';
      })
      .addCase(restoreSession.fulfilled, (state, action) => {
        state.booting = false;
        state.token = action.payload.access_token;
        state.user = action.payload.user as User;
        state.employee = (action.payload as any).employee ?? null;
        state.viewMode = defaultViewFor(action.payload.user?.role);
      })
      .addCase(restoreSession.rejected, (state) => {
        state.booting = false;
      });
  },
});

export const { clearError, setViewMode, toggleViewMode, setSession, sessionExpired } = authSlice.actions;
export default authSlice.reducer;
