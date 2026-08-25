import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSelector, useDispatch } from 'react-redux';
import { RootState, AppDispatch } from '../store';
import { isFinanceRole, managementKind, restoreSession } from '../store/slices/authSlice';
import { registerPushToken, initPushListeners } from '../utils/pushNotifications';
import { fetchNotifications } from '../store/slices/notificationsSlice';

import LoginScreen      from '../screens/auth/LoginScreen';
import DashboardScreen  from '../screens/dashboard/DashboardScreen';
import AttendanceScreen from '../screens/attendance/AttendanceScreen';
import LeavesScreen     from '../screens/leaves/LeavesScreen';
import PayrollScreen    from '../screens/payroll/PayrollScreen';
import ProfileScreen    from '../screens/profile/ProfileScreen';
import AssetsScreen     from '../screens/assets/AssetsScreen';
import TicketsScreen    from '../screens/tickets/TicketsScreen';
import RaiseTicketScreen from '../screens/tickets/RaiseTicketScreen';
import TicketDetailScreen from '../screens/tickets/TicketDetailScreen';
import CreateRequestScreen from '../screens/requests/CreateRequestScreen';
import RegularizationScreen from '../screens/attendance/RegularizationScreen';
import ClaimsScreen from '../screens/claims/ClaimsScreen';
import CreateClaimScreen from '../screens/claims/CreateClaimScreen';
import ClaimDetailScreen from '../screens/claims/ClaimDetailScreen';

import ManagerDashboardScreen from '../screens/manager/ManagerDashboardScreen';
import ApprovalsScreen        from '../screens/manager/ApprovalsScreen';
import TeamScreen             from '../screens/manager/TeamScreen';
import TeamMemberDetailScreen from '../screens/manager/TeamMemberDetailScreen';
import InsightsScreen         from '../screens/manager/InsightsScreen';

import HRDashboardScreen from '../screens/hr/HRDashboardScreen';
import PeopleScreen      from '../screens/hr/PeopleScreen';
import RequestsScreen    from '../screens/hr/RequestsScreen';
import HRInsightsScreen  from '../screens/hr/HRInsightsScreen';
import OnboardNotifyListScreen   from '../screens/hr/OnboardNotifyListScreen';
import OnboardNotifyCreateScreen from '../screens/hr/OnboardNotifyCreateScreen';
import OnboardNotifyDetailScreen from '../screens/hr/OnboardNotifyDetailScreen';

import MyExpensesScreen    from '../screens/expenses/MyExpensesScreen';
import RaiseExpenseScreen  from '../screens/expenses/RaiseExpenseScreen';
import ExpenseDetailScreen from '../screens/expenses/ExpenseDetailScreen';
import FinanceDashboardScreen   from '../screens/finance/FinanceDashboardScreen';
import FinanceClaimReviewScreen from '../screens/finance/FinanceClaimReviewScreen';
import FinanceTeamScreen        from '../screens/admin/FinanceTeamScreen';

import AdminDashboardScreen  from '../screens/admin/AdminDashboardScreen';
import UserManagementScreen  from '../screens/admin/UserManagementScreen';
import EmployeeAdminScreen       from '../screens/admin/EmployeeAdminScreen';
import EmployeeAdminDetailScreen from '../screens/admin/EmployeeAdminDetailScreen';
import NotificationsScreen   from '../screens/common/NotificationsScreen';
import HolidaysScreen        from '../screens/common/HolidaysScreen';
import AnnouncementsScreen   from '../screens/common/AnnouncementsScreen';
import DocumentsScreen       from '../screens/common/DocumentsScreen';
import Icon, { IconName }    from '../components/Icon';
import ForgotPasswordScreen     from '../screens/auth/ForgotPasswordScreen';

/* Goals — Azure-Boards-style project management (projects → teams → sprints → work items) */
import ProjectsScreen         from '../screens/projects/ProjectsScreen';
import ProjectDetailScreen    from '../screens/projects/ProjectDetailScreen';
import ProjectBacklogScreen   from '../screens/projects/ProjectBacklogScreen';
import ProjectBoardScreen     from '../screens/projects/ProjectBoardScreen';
import ProjectSprintsScreen   from '../screens/projects/ProjectSprintsScreen';
import SprintDetailScreen     from '../screens/projects/SprintDetailScreen';
import ProjectReportsScreen   from '../screens/projects/ProjectReportsScreen';
import MemberReportScreen     from '../screens/projects/MemberReportScreen';
import TeamDetailScreen       from '../screens/projects/TeamDetailScreen';
import WorkItemDetailScreen   from '../screens/projects/WorkItemDetailScreen';
import CreateWorkItemScreen   from '../screens/projects/CreateWorkItemScreen';
import CreateProjectScreen    from '../screens/projects/CreateProjectScreen';
import CreateTeamScreen       from '../screens/projects/CreateTeamScreen';
import AddTeamMembersScreen   from '../screens/projects/AddTeamMembersScreen';
import MyWorkItemsScreen      from '../screens/projects/MyWorkItemsScreen';

/* Team Calendar — org-wide meeting scheduling */
import TeamCalendarScreen      from '../screens/calendar/TeamCalendarScreen';
import AgendaScreen            from '../screens/calendar/AgendaScreen';
import MeetingDetailScreen     from '../screens/calendar/MeetingDetailScreen';
import MeetingFormScreen       from '../screens/calendar/MeetingFormScreen';
import ParticipantPickerScreen from '../screens/calendar/ParticipantPickerScreen';

const RootStack = createNativeStackNavigator();
const Tab       = createBottomTabNavigator();
const Inner     = createNativeStackNavigator();

/* ── Tab route → line-icon map ── */
const TAB_ICON: Record<string, IconName> = {
  Home: 'home',
  Tickets: 'tag',
  Leave: 'calendar',
  Approvals: 'check-square',
  Team: 'users',
  Insights: 'bar-chart',
  Requests: 'inbox',
  People: 'users',
  Users: 'user',
  Profile: 'user',
  Claims: 'credit-card',
  Expenses: 'credit-card',
  Teams: 'users',
};

function TabIcon({ name, focused, badge }: { name: string; focused: boolean; badge?: number }) {
  return (
    <View style={tabStyles.wrap}>
      <Icon name={TAB_ICON[name] ?? 'home'} size={22} color={focused ? '#4F46E5' : '#9CA3AF'} strokeWidth={focused ? 2.4 : 2} />
      {!!badge && badge > 0 && (
        <View style={tabStyles.badge}>
          <Text style={tabStyles.badgeTx}>{badge > 9 ? '9+' : badge}</Text>
        </View>
      )}
    </View>
  );
}

/* ── Leaf (pushed) screens shared by every tab so the bottom bar stays visible ──
 * These are reachable from ANY role's tabs, so managers/HR/admin can self-serve
 * (apply leave, raise a ticket, view payslip) without switching to a separate
 * "employee view" — the dashboards are unified. */
const LEAF_SCREENS: [string, React.ComponentType<any>][] = [
  ['Assets', AssetsScreen],
  ['Payroll', PayrollScreen],
  ['Timesheet', AttendanceScreen],
  ['ApplyLeave', LeavesScreen],
  ['MyTickets', TicketsScreen],
  ['RaiseTicket', RaiseTicketScreen],
  ['TicketDetail', TicketDetailScreen],
  ['CreateRequest', CreateRequestScreen],
  ['Regularization', RegularizationScreen],
  ['Claims', ClaimsScreen],
  ['CreateClaim', CreateClaimScreen],
  ['ClaimDetail', ClaimDetailScreen],
  ['TeamMember', TeamMemberDetailScreen],
  ['Notifications', NotificationsScreen],
  ['Holidays', HolidaysScreen],
  ['Announcements', AnnouncementsScreen],
  ['Documents', DocumentsScreen],
  /* Employee administration — position, grade, reporting line, role and pay.
     HR/Admin only, same gating convention as every other leaf screen here. */
  ['EmployeeAdmin', EmployeeAdminScreen],
  ['EmployeeAdminDetail', EmployeeAdminDetailScreen],
  /* HR Onboard Notify — HR/Admin only; entry point is a quick-action card on
     their dashboard, same gating convention as every other leaf screen here. */
  ['OnboardNotifyList', OnboardNotifyListScreen],
  ['OnboardNotifyCreate', OnboardNotifyCreateScreen],
  ['OnboardNotifyDetail', OnboardNotifyDetailScreen],
  /* Goals / project management board */
  ['Projects', ProjectsScreen],
  ['ProjectDetail', ProjectDetailScreen],
  ['ProjectBacklog', ProjectBacklogScreen],
  ['ProjectBoard', ProjectBoardScreen],
  ['ProjectSprints', ProjectSprintsScreen],
  ['SprintDetail', SprintDetailScreen],
  ['ProjectReports', ProjectReportsScreen],
  ['MemberReport', MemberReportScreen],
  ['TeamDetail', TeamDetailScreen],
  ['WorkItemDetail', WorkItemDetailScreen],
  ['CreateWorkItem', CreateWorkItemScreen],
  ['CreateProject', CreateProjectScreen],
  ['CreateTeam', CreateTeamScreen],
  ['AddTeamMembers', AddTeamMembersScreen],
  ['MyWorkItems', MyWorkItemsScreen],
  /* Team Calendar */
  ['TeamCalendar', TeamCalendarScreen],
  ['CalendarAgenda', AgendaScreen],
  ['MeetingDetail', MeetingDetailScreen],
  ['CreateMeeting', MeetingFormScreen],
  ['EditMeeting', MeetingFormScreen],
  ['ParticipantPicker', ParticipantPickerScreen],
  /* Expense reimbursement. The claimant-side screens are leaves on EVERY role's
     tabs because anyone — employee, manager, HR, admin, finance — can be out of
     pocket for a project trip. The finance review screen is a leaf too, so
     tapping a claim from the queue keeps the bottom bar visible. */
  ['MyExpenses', MyExpensesScreen],
  ['RaiseExpense', RaiseExpenseScreen],
  ['ExpenseDetail', ExpenseDetailScreen],
  ['FinanceClaimReview', FinanceClaimReviewScreen],
  /* Admin: who reviews and pays each project's claims. */
  ['FinanceTeams', FinanceTeamScreen],
];

/**
 * Wrap a tab's main screen in a stack that also registers the leaf screens.
 * Navigating to a leaf pushes WITHIN the tab → the bottom tab bar stays visible.
 * Navigating to another tab's name bubbles up to the Tab navigator (also keeps the bar).
 */
function makeTabStack(Main: React.ComponentType<any>) {
  return function TabStack() {
    return (
      <Inner.Navigator screenOptions={{ headerShown: false }}>
        <Inner.Screen name="index" component={Main} />
        {LEAF_SCREENS.map(([name, comp]) => (
          <Inner.Screen key={name} name={name} component={comp} />
        ))}
      </Inner.Navigator>
    );
  };
}

/* Stable per-tab stack components (defined once at module scope) */
const EmpHome   = makeTabStack(DashboardScreen);
const EmpTickets = makeTabStack(TicketsScreen);
const EmpLeave  = makeTabStack(LeavesScreen);
const CommonProfile = makeTabStack(ProfileScreen);

const MgrHome      = makeTabStack(ManagerDashboardScreen);
const MgrApprovals = makeTabStack(ApprovalsScreen);
const MgrTeam      = makeTabStack(TeamScreen);
const MgrInsights  = makeTabStack(InsightsScreen);

const HrHome     = makeTabStack(HRDashboardScreen);
const HrRequests = makeTabStack(RequestsScreen);
const HrPeople   = makeTabStack(PeopleScreen);
const HrInsights = makeTabStack(HRInsightsScreen);

const FinHome   = makeTabStack(FinanceDashboardScreen);
const FinClaims = makeTabStack(MyExpensesScreen);

const AdmHome      = makeTabStack(AdminDashboardScreen);
const AdmUsers     = makeTabStack(UserManagementScreen);
const AdmApprovals = makeTabStack(ApprovalsScreen);

const tabBarStyle = {
  backgroundColor: '#FFFFFF',
  borderTopWidth: 1,
  borderTopColor: '#F3F4F6',
  height: 64,
  paddingTop: 4,
  paddingBottom: 8,
  elevation: 12,
  shadowColor: '#000',
  shadowOpacity: 0.08,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: -4 },
};
const commonScreenOptions = {
  headerShown: false,
  tabBarShowLabel: true,
  tabBarLabelStyle: { fontSize: 11, fontWeight: '600' as const, marginBottom: 4 },
  tabBarActiveTintColor: '#4F46E5',
  tabBarInactiveTintColor: '#9CA3AF',
  tabBarStyle,
};

/* ── Employee tabs ── */
function EmployeeTabs() {
  return (
    <Tab.Navigator screenOptions={({ route }) => ({ ...commonScreenOptions, tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} /> })}>
      <Tab.Screen name="Home"    component={EmpHome} />
      <Tab.Screen name="Tickets" component={EmpTickets} />
      <Tab.Screen name="Leave"   component={EmpLeave} />
      <Tab.Screen name="Profile" component={CommonProfile} />
    </Tab.Navigator>
  );
}

/* ── Manager tabs ── */
function ManagerTabs() {
  const pending = useSelector((s: RootState) => s.approvals.items.filter((i) => i.status === 'pending').length);
  return (
    <Tab.Navigator screenOptions={({ route }) => ({ ...commonScreenOptions, tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} badge={route.name === 'Approvals' ? pending : undefined} /> })}>
      <Tab.Screen name="Home"      component={MgrHome} />
      <Tab.Screen name="Approvals" component={MgrApprovals} />
      <Tab.Screen name="Team"      component={MgrTeam} />
      <Tab.Screen name="Insights"  component={MgrInsights} />
      <Tab.Screen name="Profile"   component={CommonProfile} />
    </Tab.Navigator>
  );
}

/* ── HR tabs ── */
function HRTabs() {
  const pending = useSelector((s: RootState) => s.hrRequests.items.filter((i) => i.status === 'pending').length);
  return (
    <Tab.Navigator screenOptions={({ route }) => ({ ...commonScreenOptions, tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} badge={route.name === 'Requests' ? pending : undefined} /> })}>
      <Tab.Screen name="Home"     component={HrHome} />
      <Tab.Screen name="Requests" component={HrRequests} />
      <Tab.Screen name="People"   component={HrPeople} />
      <Tab.Screen name="Insights" component={HrInsights} />
      <Tab.Screen name="Profile"  component={CommonProfile} />
    </Tab.Navigator>
  );
}

/* ── Admin tabs ── */
function AdminTabs() {
  // Admin decides leave/regularization requests filed by managers or HR
  // (an ordinary employee's request is decided by their own manager instead)
  // — this is the nav entry point for that, mirroring ManagerTabs' Approvals.
  const pending = useSelector((s: RootState) => s.approvals.items.filter((i) => i.status === 'pending').length);
  return (
    <Tab.Navigator screenOptions={({ route }) => ({ ...commonScreenOptions, tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} badge={route.name === 'Approvals' ? pending : undefined} /> })}>
      <Tab.Screen name="Home"      component={AdmHome} />
      <Tab.Screen name="Approvals" component={AdmApprovals} />
      <Tab.Screen name="Users"     component={AdmUsers} />
      <Tab.Screen name="People"   component={HrPeople} />
      <Tab.Screen name="Insights" component={HrInsights} />
      <Tab.Screen name="Profile"  component={CommonProfile} />
    </Tab.Navigator>
  );
}

/* ── Finance tabs ──
 * Deliberately narrow: an expense queue, the analyst's own claims, and their
 * profile. Finance has no Team, People or Insights tab because the role holds no
 * people-ops access — it sees the money of the projects it owns and nothing
 * else. Project boards stay reachable as leaf screens, read-only, since
 * `managementKind('finance')` is null. */
function FinanceTabs() {
  return (
    <Tab.Navigator screenOptions={({ route }) => ({ ...commonScreenOptions, tabBarIcon: ({ focused }) => <TabIcon name={route.name} focused={focused} /> })}>
      <Tab.Screen name="Home"    component={FinHome} />
      <Tab.Screen name="Claims"  component={FinClaims} />
      <Tab.Screen name="Profile" component={CommonProfile} />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const dispatch = useDispatch<AppDispatch>();
  const { token, user, booting } = useSelector((state: RootState) => state.auth);

  // Restore a saved session on launch (persistent login).
  useEffect(() => { dispatch(restoreSession()); }, [dispatch]);

  // Foreground push listener — set up once, independent of login state so a
  // token refresh mid-session is still caught. No-ops if no Firebase project
  // is configured (see pushNotifications.ts).
  useEffect(() => {
    const unsubscribe = initPushListeners(() => { dispatch(fetchNotifications()); });
    return unsubscribe;
  }, [dispatch]);

  // Register this device's push token with the backend once signed in, so
  // leave/ticket/request/regularization events can reach it.
  useEffect(() => { if (token) registerPushToken(); }, [token]);

  if (booting && !token) {
    return (
      <View style={splash.root}>
        <Text style={splash.logo}>HRMS</Text>
        <ActivityIndicator color="#FFFFFF" style={{ marginTop: 16 }} />
      </View>
    );
  }

  // Each role gets ONE unified dashboard chosen purely by role — no employee/
  // manager view switching. Managers/HR/admin self-serve via leaf screens.
  const kind = managementKind(user?.role); // 'admin' | 'hr' | 'manager' | null
  // Finance is tested first: `managementKind` returns null for it on purpose
  // (that value gates board editing), so falling through would land a finance
  // analyst in the employee app with no queue.
  const MainTabs = isFinanceRole(user?.role)
    ? FinanceTabs
    : kind === 'admin'
      ? AdminTabs
      : kind === 'hr'
        ? HRTabs
        : kind === 'manager'
          ? ManagerTabs
          : EmployeeTabs;

  return (
    <NavigationContainer>
      <RootStack.Navigator screenOptions={{ headerShown: false }}>
        {token ? (
          <RootStack.Screen name="Main" component={MainTabs} />
        ) : (
          <>
            <RootStack.Screen name="Login" component={LoginScreen} />
            <RootStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          </>
        )}
      </RootStack.Navigator>
    </NavigationContainer>
  );
}

const splash = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1E1B4B', alignItems: 'center', justifyContent: 'center' },
  logo: { color: '#FFFFFF', fontSize: 34, fontWeight: '800', letterSpacing: 2 },
});

const tabStyles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', width: 36, height: 28 },
  emoji: { fontSize: 20 },
  activeDot: { position: 'absolute', bottom: -4, width: 4, height: 4, borderRadius: 2, backgroundColor: '#4F46E5' },
  badge: { position: 'absolute', top: -4, right: -2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#FFF' },
  badgeTx: { color: '#FFF', fontSize: 9, fontWeight: '800' },
});
