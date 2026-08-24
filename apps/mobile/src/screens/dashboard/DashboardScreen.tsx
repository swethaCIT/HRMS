import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  Dimensions,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useSelector, useDispatch } from 'react-redux';
import { RootState, AppDispatch } from '../../store';
import { fetchNotifications } from '../../store/slices/notificationsSlice';
import { attendanceApi, leaveApi, announcementApi, holidayApi, assetApi} from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import Icon from '../../components/Icon';
import ProgressRing from '../../components/home/ProgressRing';
import { T, initialsOf } from '../../data/managerData';
import GoalsSection from '../projects/GoalsSection';

const WORK_STATUS: Record<string, { label: string; dot: string; bg: string; fg: string }> = {
  notIn:   { label: 'Not checked in', dot: T.faint,       bg: T.line,      fg: T.sub },
  office:  { label: 'In office',      dot: T.green.solid, bg: T.green.bg,  fg: T.green.fg },
  remote:  { label: 'Remote',         dot: T.blue.solid,  bg: T.blue.bg,   fg: T.blue.fg },
  done:    { label: 'Day complete',   dot: T.faint,       bg: T.line,      fg: T.sub },
};
const fmtTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : null;

const { width } = Dimensions.get('window');

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const TODAY_INDEX = new Date().getDay() === 0 ? 6 : new Date().getDay() - 1;
/** Standard workday used only to size the progress ring — no shift-length field exists on the employee record yet. */
const STANDARD_WORKDAY_MS = 8 * 60 * 60 * 1000;

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good Morning';
  if (h < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function formatElapsed(ms: number) {
  const totalMin = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${m}m`;
}

export default function DashboardScreen({ navigation }: any) {
  const { user } = useSelector((state: RootState) => state.auth);
  const dispatch = useDispatch<AppDispatch>();
  const employee = useSelector((s: RootState) => s.auth.employee);
  const unread = useSelector((s: RootState) => s.notifications.items.filter((i) => !i.read).length);

  const [today, setToday] = useState<any>(null);
  const [punching, setPunching] = useState(false);
  const [leaveDays, setLeaveDays] = useState<number | null>(null);
  // Real figures for the overview grid. These were the string literals '94%'
  // and '03', shown identically to every user regardless of their record.
  const [attendancePct, setAttendancePct] = useState<number | null>(null);
  const [assetCount, setAssetCount] = useState<number | null>(null);
  /** Present-day map for the current week, keyed MON..SUN. */
  const [weekPresence, setWeekPresence] = useState<Record<string, boolean>>({});
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [nextHoliday, setNextHoliday] = useState<any>(null);
  /** Ticks once a minute so the elapsed-time ring keeps moving while punched in, without extra network calls. */
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await announcementApi.list();
        if (Array.isArray(data)) {
          const sorted = [...data].sort((a, b) => {
            if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          });
          setAnnouncements(sorted);
        }
      } catch { /* offline */ }
      try {
        const { data } = await holidayApi.list();
        if (Array.isArray(data)) {
          const t = new Date(); t.setHours(0, 0, 0, 0);
          const future = data
            .filter((h: any) => { const [y, m, d] = (h.date || '').split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1).getTime() >= t.getTime(); })
            .sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));
          setNextHoliday(future[0] || null);
        }
      } catch { /* offline */ }
    })();
  }, []);

  const loadToday = useCallback(async () => {
    if (!employee?.id) return;
    try { const { data } = await attendanceApi.today(employee.id); setToday(data || null); } catch { /* offline */ }
  }, [employee?.id]);

  const loadLeaveBalance = useCallback(async () => {
    if (!employee?.id) return;
    try { const { data } = await leaveApi.balance(employee.id); setLeaveDays(data?.totalRemaining ?? null); } catch { /* offline */ }
  }, [employee?.id]);

  /**
   * Attendance percentage, asset count and the THIS WEEK strip, all from this
   * employee's own records. The strip previously painted every past weekday
   * green whether or not the person had actually attended.
   */
  const loadOverview = useCallback(async () => {
    if (!employee?.id) return;
    try {
      const { data } = await attendanceApi.getByEmployee(employee.id);
      const rows: any[] = Array.isArray(data) ? data : [];

      const now = new Date();
      const isPresent = (r: any) => !!(r.checkIn || r.status === 'present' || r.status === 'wfh');

      // % of this month's recorded working days that were attended.
      const thisMonth = rows.filter((r) => {
        const d = new Date(r.date ?? r.workDate ?? r.createdAt);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      });
      setAttendancePct(thisMonth.length ? Math.round((thisMonth.filter(isPresent).length / thisMonth.length) * 100) : null);

      // Monday-anchored week, so the strip matches DAYS above.
      const monday = new Date(now);
      monday.setDate(now.getDate() - (now.getDay() === 0 ? 6 : now.getDay() - 1));
      monday.setHours(0, 0, 0, 0);
      const presence: Record<string, boolean> = {};
      rows.forEach((r) => {
        const d = new Date(r.date ?? r.workDate ?? r.createdAt);
        if (Number.isNaN(d.getTime()) || d < monday) return;
        const idx = Math.floor((d.getTime() - monday.getTime()) / 86400000);
        if (idx >= 0 && idx < 7 && isPresent(r)) presence[DAYS[idx]] = true;
      });
      setWeekPresence(presence);
    } catch { setAttendancePct(null); setWeekPresence({}); }

    try {
      const { data } = await assetApi.getByEmployee(employee.id);
      setAssetCount(Array.isArray(data) ? data.length : null);
    } catch { setAssetCount(null); }
  }, [employee?.id]);

  // Refetch on focus, then keep polling every 15s while this tab stays open -
  // so a leave approval/rejection from the manager shows up while the
  // employee is looking, not only after they navigate away and back.
  useLivePolling(
    useCallback(() => {
      dispatch(fetchNotifications());
      loadToday();
      loadLeaveBalance();
      loadOverview();
    }, [dispatch, loadToday, loadLeaveBalance, loadOverview]),
  );

  const checkedIn = !!today?.checkIn;
  const checkedOut = !!today?.checkOut;
  const isWfh = today?.status === 'wfh';

  const punchIn = async (mode: 'office' | 'wfh') => {
    if (!employee?.id) return;
    setPunching(true);
    try { await attendanceApi.checkIn(employee.id, mode); await loadToday(); }
    catch { Alert.alert('Punch failed', 'Could not reach the server.'); }
    finally { setPunching(false); }
  };
  const onPunchIn = () => {
    if (!employee?.id) { Alert.alert('Demo mode', 'Punch needs a real login with an employee profile.'); return; }
    Alert.alert('Punch In', 'Where are you working from today?', [
      { text: 'Office', onPress: () => punchIn('office') },
      { text: 'Work from home', onPress: () => punchIn('wfh') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const onPunchOut = async () => {
    if (!employee?.id) return;
    setPunching(true);
    try { await attendanceApi.checkOut(employee.id); await loadToday(); }
    catch { Alert.alert('Punch failed', 'Could not reach the server.'); }
    finally { setPunching(false); }
  };
  /** Single toggle: Punch In → Punch Out → Done, always reading state from `today`, never local-only state. */
  const onTogglePunch = () => {
    if (checkedOut) return;
    if (checkedIn) onPunchOut();
    else onPunchIn();
  };

  const fullName = employee ? `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() : '';
  const initials = fullName ? initialsOf(fullName) : (user?.email?.split('@')[0].substring(0, 2) ?? 'JD').toUpperCase();
  const subtitle = [employee?.designation, employee?.department].filter(Boolean).join(' - ');

  const workStatusKey = checkedOut ? 'done' : checkedIn ? (isWfh ? 'remote' : 'office') : 'notIn';
  const workStatus = WORK_STATUS[workStatusKey];

  const checkInMs = today?.checkIn ? new Date(today.checkIn).getTime() : null;
  const checkOutMs = today?.checkOut ? new Date(today.checkOut).getTime() : null;
  const elapsedMs = checkInMs ? Math.max(0, (checkOutMs ?? nowTick) - checkInMs) : 0;
  const ringProgress = elapsedMs / STANDARD_WORKDAY_MS;

  const punchBtnLabel = checkedOut ? 'Punched Out' : checkedIn ? 'Punch Out' : 'Punch In';
  const punchBtnDisabled = punching || checkedOut || !employee?.id;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={T.header} />

      {/* ── Header ── */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerGreeting}>{getGreeting()}{fullName ? `, ${fullName.split(' ')[0]}` : ''} 👋</Text>
            {!!subtitle && <Text style={styles.headerSubtitle} numberOfLines={1}>{subtitle}</Text>}
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity style={styles.bellWrap} onPress={() => navigation?.navigate('Notifications')}>
              <Icon name="bell" size={18} color="#FFFFFF" />
              {unread > 0 && <View style={styles.bellDot} />}
            </TouchableOpacity>
            <TouchableOpacity style={styles.avatar} onPress={() => navigation?.navigate('Profile')} activeOpacity={0.8}>
              <Text style={styles.avatarText}>{initials}</Text>
            </TouchableOpacity>
          </View>
        </View>
        {(!!employee?.reportingManager || checkedIn || checkedOut) && (
          <View style={styles.headerMetaRow}>
            {!!employee?.reportingManager && (
              <View style={styles.headerMetaLeft}>
                <View style={styles.reportsAvatar}>
                  <Text style={styles.reportsAvatarTx}>{initialsOf(employee.reportingManager)}</Text>
                </View>
                <Text style={styles.headerMetaText} numberOfLines={1}>
                  Reports to <Text style={styles.headerMetaStrong}>{employee.reportingManager}</Text>
                </Text>
              </View>
            )}
            <View style={styles.statusPill}>
              <View style={[styles.statusDot, { backgroundColor: workStatus.dot }]} />
              <Text style={styles.statusPillText}>{workStatus.label}</Text>
            </View>
          </View>
        )}
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Attendance Card ── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Today's Attendance</Text>
            <View style={[styles.badge, { backgroundColor: workStatus.bg }]}>
              <Text style={[styles.badgeText, { color: workStatus.fg }]}>{workStatus.label}</Text>
            </View>
          </View>

          <View style={styles.attendanceBody}>
            <ProgressRing
              progress={ringProgress}
              centerLabel={formatElapsed(elapsedMs)}
              centerSubLabel="of 8h"
              progressColor={T.primary}
            />

            <View style={styles.punchInfo}>
              <View style={styles.punchTimeRow}>
                <View style={styles.punchIconWrap}><Icon name="clock" size={16} color={T.primary} /></View>
                <View>
                  <Text style={styles.punchLabel}>PUNCH IN</Text>
                  <Text style={styles.punchTime}>{fmtTime(today?.checkIn) ?? '-- : --'}</Text>
                </View>
              </View>
              <View style={styles.punchTimeRow}>
                <View style={styles.punchIconWrap}><Icon name="log-out" size={16} color={T.red.solid} /></View>
                <View>
                  <Text style={styles.punchLabel}>PUNCH OUT</Text>
                  <Text style={styles.punchTime}>{fmtTime(today?.checkOut) ?? '-- : --'}</Text>
                </View>
              </View>

              <TouchableOpacity
                style={[
                  styles.punchBtn,
                  checkedOut && styles.punchBtnDone,
                  checkedIn && !checkedOut && styles.punchBtnOut,
                ]}
                onPress={onTogglePunch}
                disabled={punchBtnDisabled}
                activeOpacity={0.85}
              >
                {punching
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={styles.punchBtnTx}>{punchBtnLabel}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ── Announcements ── */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>ANNOUNCEMENTS</Text>
            <TouchableOpacity onPress={() => navigation?.navigate('Announcements')}>
              <Text style={styles.seeAll}>See all ›</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.card}>
            {announcements.length === 0 ? (
              <Text style={styles.annEmpty}>No announcements right now.</Text>
            ) : (
              announcements.slice(0, 2).map((a, i, arr) => (
                <TouchableOpacity
                  key={a.id}
                  activeOpacity={0.8}
                  onPress={() => navigation?.navigate('Announcements')}
                  style={[styles.annRow, i < arr.length - 1 && styles.annDivider]}
                >
                  <View style={[styles.annIconWrap, a.pinned && styles.annIconWrapPinned]}>
                    <Icon name={a.pinned ? 'tag' : 'megaphone'} size={15} color={a.pinned ? T.amber.fg : T.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.annTitle} numberOfLines={1}>{a.title}</Text>
                    <Text style={styles.annBody} numberOfLines={1}>{a.body}</Text>
                  </View>
                </TouchableOpacity>
              ))
            )}
          </View>
        </View>

        {/* ── Upcoming Holiday ── */}
        {nextHoliday && (() => {
          const [y, m, d] = String(nextHoliday.date).split('-').map(Number);
          const hd = new Date(y, (m || 1) - 1, d || 1);
          return (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => navigation?.navigate('Holidays')}
              style={styles.holidayCard}
            >
              <View style={styles.holidayChip}>
                <Text style={styles.holidayChipDay}>{hd.getDate()}</Text>
                <Text style={styles.holidayChipMon}>{hd.toLocaleDateString('en-US', { month: 'short' }).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.holidayLabel}>UPCOMING HOLIDAY</Text>
                <Text style={styles.holidayName} numberOfLines={1}>{nextHoliday.name}</Text>
              </View>
              <Icon name="chevron-right" size={20} color="#9CA3AF" />
            </TouchableOpacity>
          );
        })()}

        {/* ── Work Overview ── */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>WORK OVERVIEW</Text>
            <TouchableOpacity onPress={() => navigation?.navigate?.('Profile')}>
              <Text style={styles.seeAll}>See All</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.overviewGrid}>
            {[
              { icon: 'calendar' as const, label: 'Leave Balance', value: leaveDays != null ? `${leaveDays} Days` : '—', bg: '#EFF6FF', iconBg: '#DBEAFE', fg: T.blue.fg, go: 'ApplyLeave' },
              { icon: 'bar-chart' as const, label: 'Attendance',    value: attendancePct != null ? `${attendancePct}%` : '—', bg: '#EFF6FF', iconBg: '#DBEAFE', fg: T.blue.fg, go: 'Timesheet' },
              { icon: 'box' as const, label: 'My Assets',     value: assetCount != null ? String(assetCount).padStart(2, '0') : '—', bg: '#EFF6FF', iconBg: '#DBEAFE', fg: T.blue.fg, go: 'Assets' },
              { icon: 'headset' as const, label: 'Support',       value: 'Tickets',  bg: '#FFF7ED', iconBg: '#FED7AA', fg: T.amber.fg, go: 'MyTickets' },
            ].map((item) => (
              <TouchableOpacity
                key={item.label}
                style={[styles.overviewCard, { backgroundColor: item.bg }]}
                activeOpacity={0.8}
                onPress={() => navigation?.navigate(item.go)}
              >
                <View style={[styles.overviewIconCircle, { backgroundColor: item.iconBg }]}>
                  <Icon name={item.icon} size={18} color={item.fg} />
                </View>
                <Text style={styles.overviewLabel}>{item.label}</Text>
                <Text style={styles.overviewValue}>{item.value}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* ── Goals (project boards) ── */}
        <GoalsSection navigation={navigation} />

        {/* ── Quick Actions ── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>QUICK ACTIONS</Text>
          <View style={styles.quickRow}>
            {[
              { icon: 'credit-card' as const, label: 'Payslip',    go: 'Payroll' },
              { icon: 'hourglass' as const,   label: 'Timesheet',  go: 'Timesheet' },
              { icon: 'box' as const,         label: 'Assets',     go: 'Assets' },
              { icon: 'file-text' as const,   label: 'Request',    go: 'CreateRequest' },
              { icon: 'clock' as const,       label: 'Regularize', go: 'Regularization' },
            ].map((item) => (
              <TouchableOpacity
                key={item.label}
                style={styles.quickChip}
                activeOpacity={0.8}
                onPress={() => navigation?.navigate(item.go)}
              >
                <Icon name={item.icon} size={18} color={T.primary} />
                <Text style={styles.quickLabel}>{item.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* ── This Week ── */}
        <View style={[styles.section, styles.lastSection]}>
          <Text style={styles.sectionTitle}>THIS WEEK</Text>
          <View style={styles.weekRow}>
            {DAYS.map((day, i) => {
              // Green means "actually attended", from this employee's own
              // records — not merely "this day has passed".
              const attended = !!weekPresence[day];
              const isPast    = i < TODAY_INDEX && attended;
              const isAbsent  = i < TODAY_INDEX && !attended;
              const isToday   = i === TODAY_INDEX;
              const isFuture  = i > TODAY_INDEX;
              return (
                <View key={day} style={styles.dayCol}>
                  <Text style={[styles.dayLabel, isToday && styles.dayLabelActive]}>
                    {day}
                  </Text>
                  <View
                    style={[
                      styles.dayDot,
                      isPast   && styles.dotGreen,
                      isAbsent && styles.dotGray,
                      isToday  && styles.dotBlue,
                      isFuture && styles.dotGray,
                    ]}
                  >
                    {isPast && <Icon name="check" size={10} color="#FFFFFF" strokeWidth={3} />}
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: T.bg,
  },

  /* Header */
  header: {
    backgroundColor: T.header,
    paddingTop: 48,
    paddingBottom: 20,
    paddingHorizontal: 20,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  headerGreeting: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bellWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: T.red.solid,
    borderWidth: 1.5,
    borderColor: T.header,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: T.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  avatarText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 13,
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    gap: 10,
  },
  headerMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  reportsAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reportsAvatarTx: { color: '#FFF', fontWeight: '700', fontSize: 9 },
  headerMetaText: { fontSize: 12.5, color: 'rgba(255,255,255,0.8)', flexShrink: 1 },
  headerMetaStrong: { color: '#FFFFFF', fontWeight: '700' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusPillText: { fontSize: 11.5, color: '#FFFFFF', fontWeight: '600' },

  /* Body */
  body: { flex: 1 },
  bodyContent: { padding: 16, paddingBottom: 24 },

  /* Card */
  card: {
    backgroundColor: T.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOpacity: 0.07,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: T.ink },
  cardDate:  { fontSize: 12, color: T.sub },
  badge: { borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontWeight: '700' },

  /* Attendance */
  attendanceBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  punchInfo: {
    flex: 1,
    gap: 10,
  },
  punchTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  punchIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: T.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  punchLabel: { fontSize: 10.5, color: T.faint, fontWeight: '700', letterSpacing: 0.5 },
  punchTime:  { fontSize: 15, fontWeight: '700', color: T.ink, marginTop: 1 },
  punchBtn: {
    backgroundColor: T.primary,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    minHeight: 40,
  },
  punchBtnOut: { backgroundColor: T.red.solid },
  punchBtnDone: { backgroundColor: T.line },
  punchBtnTx: { color: '#FFF', fontSize: 13, fontWeight: '700' },

  /* Section */
  section: { marginBottom: 16 },
  lastSection: { marginBottom: 8 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  seeAll: { fontSize: 12, color: T.primary, fontWeight: '600' },

  /* Announcements + Holiday (dashboard cards) */
  annRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  annDivider: { borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  annIconWrap: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  annIconWrapPinned: { backgroundColor: T.amber.bg },
  annTitle: { fontSize: 14, fontWeight: '700', color: T.ink },
  annBody: { fontSize: 12, color: T.sub, marginTop: 1 },
  annEmpty: { fontSize: 13, color: T.faint, paddingVertical: 8, textAlign: 'center' },
  holidayCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: T.card,
    borderRadius: 16, padding: 14, marginBottom: 16,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  holidayChip: {
    width: 46, height: 50, borderRadius: 12, borderWidth: 1.5, borderColor: T.primary,
    backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center',
  },
  holidayChipDay: { fontSize: 18, fontWeight: '800', color: T.primary },
  holidayChipMon: { fontSize: 9.5, fontWeight: '700', color: T.primary, letterSpacing: 0.5 },
  holidayLabel: { fontSize: 10.5, fontWeight: '700', color: T.faint, letterSpacing: 0.8 },
  holidayName: { fontSize: 15, fontWeight: '700', color: T.ink, marginTop: 2 },

  /* Overview Grid */
  overviewGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  overviewCard: {
    width: (width - 44) / 2,
    borderRadius: 14,
    padding: 14,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  overviewIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  overviewLabel: { fontSize: 12, color: T.sub, marginBottom: 4 },
  overviewValue: { fontSize: 20, fontWeight: '800', color: T.ink },

  /* Quick Actions */
  quickRow: {
    flexDirection: 'row',
    gap: 10,
  },
  quickChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: T.card,
    borderRadius: 12,
    paddingVertical: 12,
    gap: 6,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  quickLabel: { fontSize: 13, fontWeight: '600', color: '#374151' },

  /* This Week */
  weekRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: T.card,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 8,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  dayCol: { alignItems: 'center', gap: 6 },
  dayLabel: { fontSize: 11, fontWeight: '600', color: T.faint },
  dayLabelActive: { color: T.primary, fontWeight: '700' },
  dayDot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  dotGreen:  { backgroundColor: T.green.solid },
  dotBlue:   { backgroundColor: T.primary },
  dotGray:   { backgroundColor: T.line },
});
