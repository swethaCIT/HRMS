import React, { useState, useMemo, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar, ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { fetchAttendanceHistory, leaveApi, regularizationApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import Icon from '../../components/Icon';
import ProgressRing from '../../components/home/ProgressRing';
import { L, blue, indigo, amber, red, zinc } from '../../data/luma';

/* ── Category a calendar day falls into, derived entirely from real records ──
 * The Attendance API's status enum (present/absent/half_day/late/wfh) has no
 * "leave" or "week off" value — those are inferred client-side from the
 * (already real) Leaves API and the calendar itself, same as the rest of the
 * app already does (see DashboardScreen's week-presence strip). */
type DayCategory = 'office' | 'wfh' | 'leave' | 'absent' | 'weekoff' | 'future' | 'pending';

const CATEGORY_META: Record<DayCategory, { label: string; color: string; bg: string }> = {
  office:  { label: 'Office',     color: blue[500],  bg: blue[50] },
  wfh:     { label: 'WFH',        color: indigo[500], bg: indigo[50] },
  leave:   { label: 'Leave',      color: amber[600],  bg: amber[50] },
  absent:  { label: 'Absent',     color: red[600],    bg: red[50] },
  weekoff: { label: 'Week off',   color: zinc[400],   bg: zinc[100] },
  future:  { label: '',           color: zinc[300],   bg: zinc[50] },
  pending: { label: 'Not marked', color: zinc[400],   bg: zinc[100] },
};

interface DayInfo {
  date: Date;
  category: DayCategory;
  checkIn?: string | null;
  checkOut?: string | null;
  late?: boolean;
}

/* ── Date helpers ── */
function dk(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function sameDay(a: Date, b: Date) { return dk(a) === dk(b); }
function getWeekStart(d: Date): Date {
  const date = new Date(d);
  const day = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  date.setHours(0, 0, 0, 0);
  return date;
}
function addDays(d: Date, n: number) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function addWeeks(d: Date, n: number) { return addDays(d, n * 7); }
function fmtTime(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}
function minsToHM(mins: number): string {
  const h = Math.floor(mins / 60), m = Math.round(mins % 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
function hoursBetween(inIso?: string | null, outIso?: string | null): number | null {
  if (!inIso || !outIso) return null;
  const a = new Date(inIso).getTime(), b = new Date(outIso).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return (b - a) / 60000;
}
const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MONTHS_FULL  = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_LABELS   = ['S','M','T','W','T','F','S'];
function dayLabel(d: Date) { return `${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`; }
function rangeLabel(s: Date, e: Date) { return `${s.getDate()} ${MONTHS_SHORT[s.getMonth()]} – ${e.getDate()} ${MONTHS_SHORT[e.getMonth()]}`; }
function calendarGrid(year: number, month: number): { date: Date; cur: boolean }[] {
  const first = new Date(year, month, 1).getDay();
  const total = new Date(year, month + 1, 0).getDate();
  const prevTotal = new Date(year, month, 0).getDate();
  const days: { date: Date; cur: boolean }[] = [];
  for (let i = first - 1; i >= 0; i--) days.push({ date: new Date(year, month - 1, prevTotal - i), cur: false });
  for (let d = 1; d <= total; d++) days.push({ date: new Date(year, month, d), cur: true });
  let nx = 1;
  while (days.length % 7 !== 0) days.push({ date: new Date(year, month + 1, nx++), cur: false });
  return days;
}

export default function AttendanceScreen({ navigation }: any) {
  const employee = useSelector((s: RootState) => s.auth.employee);
  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);

  const [activeTab, setActiveTab] = useState<'attendance' | 'regularization'>('attendance');
  const [view, setView] = useState<'weekly' | 'monthly' | 'yearly'>('weekly');

  const [weekStart, setWeekStart] = useState(() => getWeekStart(today));
  const [monthCursor, setMonthCursor] = useState(() => ({ year: today.getFullYear(), month: today.getMonth() }));
  const [yearCursor, setYearCursor] = useState(() => today.getFullYear());

  const [records, setRecords] = useState<any[]>([]);
  const [recordsState, setRecordsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [leaveDates, setLeaveDates] = useState<Set<string>>(new Set());

  const [regList, setRegList] = useState<any[]>([]);
  const [regState, setRegState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [regFilter, setRegFilter] = useState<'all' | 'pending' | 'approved'>('all');

  /* Real attendance history — no sample sessions. A day with no record and no
   * approved leave is either a week-off (calendar fact) or, for a past
   * weekday, genuinely absent; today with no record yet is "not marked" rather
   * than assumed absent before the day is over. */
  const loadAttendance = useCallback(async () => {
    if (!employee?.id) { setRecords([]); setRecordsState('ready'); return; }
    try {
      const rows = await fetchAttendanceHistory(employee.id);
      setRecords(rows);
      setRecordsState('ready');
    } catch {
      setRecords([]);
      setRecordsState('error');
    }
  }, [employee?.id]);

  const loadLeaves = useCallback(async () => {
    if (!employee?.id) return;
    try {
      const { data } = await leaveApi.getByEmployee(employee.id);
      const set = new Set<string>();
      (Array.isArray(data) ? data : [])
        .filter((l: any) => l.status === 'approved')
        .forEach((l: any) => {
          let d = new Date(l.startDate);
          const end = new Date(l.endDate);
          for (let guard = 0; d <= end && guard < 366; guard++) { set.add(dk(d)); d = addDays(d, 1); }
        });
      setLeaveDates(set);
    } catch { /* keep whatever we already have */ }
  }, [employee?.id]);

  const loadRegularizations = useCallback(async () => {
    if (!employee?.id) { setRegList([]); setRegState('ready'); return; }
    try {
      const { data } = await regularizationApi.getByEmployee(employee.id);
      setRegList(Array.isArray(data) ? data : []);
      setRegState('ready');
    } catch {
      setRegList([]);
      setRegState('error');
    }
  }, [employee?.id]);

  useLivePolling(useCallback(() => {
    loadAttendance(); loadLeaves(); loadRegularizations();
  }, [loadAttendance, loadLeaves, loadRegularizations]));

  const recordsByDate = useMemo(() => {
    const map: Record<string, any> = {};
    for (const r of records) {
      const d = new Date(r.date);
      if (!Number.isNaN(d.getTime())) map[dk(d)] = r;
    }
    return map;
  }, [records]);

  const categorize = useCallback((date: Date): DayInfo => {
    const key = dk(date);
    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
    const isFuture = date > today;
    const rec = recordsByDate[key];
    if (rec) {
      if (rec.status === 'wfh') return { date, category: 'wfh', checkIn: rec.checkIn, checkOut: rec.checkOut };
      if (rec.status === 'absent') return { date, category: 'absent' };
      return { date, category: 'office', checkIn: rec.checkIn, checkOut: rec.checkOut, late: rec.status === 'late' };
    }
    if (leaveDates.has(key)) return { date, category: 'leave' };
    if (isWeekend) return { date, category: 'weekoff' };
    if (isFuture) return { date, category: 'future' };
    if (sameDay(date, today)) return { date, category: 'pending' };
    return { date, category: 'absent' };
  }, [recordsByDate, leaveDates, today]);

  /* ═══════ Weekly ═══════ */
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekInfo  = useMemo(() => weekDays.map(categorize), [weekDays, categorize]);
  const weekEnd    = weekDays[6];
  const weekCounts = useMemo(() => ({
    office: weekInfo.filter(d => d.category === 'office').length,
    wfh:    weekInfo.filter(d => d.category === 'wfh').length,
    leave:  weekInfo.filter(d => d.category === 'leave').length,
  }), [weekInfo]);
  const weekTotalMins = useMemo(() => weekInfo.reduce((sum, d) => sum + (hoursBetween(d.checkIn, d.checkOut) ?? 0), 0), [weekInfo]);

  /* ═══════ Monthly ═══════ */
  const monthGrid = useMemo(() => calendarGrid(monthCursor.year, monthCursor.month), [monthCursor]);
  const monthDayInfos = useMemo(
    () => monthGrid.filter(c => c.cur).map(c => categorize(c.date)),
    [monthGrid, categorize],
  );
  const monthCounts = useMemo(() => ({
    office:  monthDayInfos.filter(d => d.category === 'office').length,
    wfh:     monthDayInfos.filter(d => d.category === 'wfh').length,
    leave:   monthDayInfos.filter(d => d.category === 'leave').length,
    absent:  monthDayInfos.filter(d => d.category === 'absent').length,
  }), [monthDayInfos]);
  const monthConsidered = monthCounts.office + monthCounts.wfh + monthCounts.leave + monthCounts.absent;
  const monthPresentPct = monthConsidered > 0 ? Math.round(((monthCounts.office + monthCounts.wfh) / monthConsidered) * 100) : 0;

  /* ═══════ Yearly ═══════ */
  const yearMonths = useMemo(() => {
    return Array.from({ length: 12 }, (_, m) => {
      const infos = calendarGrid(yearCursor, m).filter(c => c.cur).map(c => categorize(c.date));
      const considered = infos.filter(d => ['office', 'wfh', 'leave', 'absent'].includes(d.category)).length;
      const present = infos.filter(d => d.category === 'office' || d.category === 'wfh').length;
      return { month: m, considered, pct: considered > 0 ? Math.round((present / considered) * 100) : null };
    });
  }, [yearCursor, categorize]);
  const yearTotals = useMemo(() => {
    const all = Array.from({ length: 12 }, (_, m) => calendarGrid(yearCursor, m).filter(c => c.cur).map(c => categorize(c.date))).flat();
    const office = all.filter(d => d.category === 'office').length;
    const wfh = all.filter(d => d.category === 'wfh').length;
    const leave = all.filter(d => d.category === 'leave').length;
    const considered = all.filter(d => ['office', 'wfh', 'leave', 'absent'].includes(d.category)).length;
    const present = office + wfh;
    return { office, wfh, leave, pct: considered > 0 ? Math.round((present / considered) * 100) : 0 };
  }, [yearCursor, categorize]);

  const filteredRegs = useMemo(
    () => (regFilter === 'all' ? regList : regList.filter(r => r.status === regFilter)),
    [regList, regFilter],
  );

  const noEmployee = !employee?.id;

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            {navigation?.canGoBack?.() && (
              <TouchableOpacity style={s.glassIconBtn} onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Icon name="chevron-left" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            )}
            <Text style={s.headerTitle}>Timesheet</Text>
          </View>
          <TouchableOpacity style={s.glassIconBtn} onPress={() => navigation?.navigate('Notifications')}>
            <Icon name="bell" size={17} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        <View style={s.tabBar}>
          {(['attendance', 'regularization'] as const).map(tab => (
            <TouchableOpacity key={tab} style={[s.tabItem, activeTab === tab && s.tabItemActive]} onPress={() => setActiveTab(tab)}>
              <Text style={[s.tabText, activeTab === tab && s.tabTextActive]}>{tab === 'attendance' ? 'Attendance' : 'Regularization'}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </LinearGradient>

      {noEmployee ? (
        <View style={[s.blankCard, { marginTop: 16 }]}>
          <Text style={s.blankTitle}>No employee profile</Text>
          <Text style={s.blankBody}>Attendance needs a signed-in employee profile to load your records.</Text>
        </View>
      ) : activeTab === 'attendance' ? (
        <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>

          {/* View mode segmented control */}
          <View style={s.pillsWrap}>
            {(['weekly', 'monthly', 'yearly'] as const).map(mode => (
              <TouchableOpacity key={mode} style={[s.pill, view === mode && s.pillActive]} onPress={() => setView(mode)}>
                <Text style={[s.pillText, view === mode && s.pillTextActive]}>{mode[0].toUpperCase() + mode.slice(1)}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {recordsState === 'loading' && (
            <View style={s.card}><ActivityIndicator color={L.primary} /></View>
          )}
          {recordsState === 'error' && (
            <View style={[s.card, s.statusCardWarning]}>
              <Icon name="alert-triangle" size={20} color={L.warning.fg} />
              <Text style={[s.blankTitle, { color: L.warning.fg, marginTop: 6 }]}>Could not load your attendance</Text>
              <Text style={s.blankBody}>Pull down or come back shortly — nothing below is real until it loads.</Text>
            </View>
          )}

          {recordsState === 'ready' && view === 'weekly' && (
            <>
              <View style={s.weekNav}>
                <TouchableOpacity onPress={() => setWeekStart(d => addWeeks(d, -1))} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Icon name="chevron-left" size={20} color={zinc[700]} />
                </TouchableOpacity>
                <View style={s.navCenter}>
                  <Icon name="calendar" size={14} color={zinc[500]} />
                  <Text style={s.navLabel}>{rangeLabel(weekStart, weekEnd)}</Text>
                </View>
                <TouchableOpacity onPress={() => setWeekStart(d => addWeeks(d, 1))} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Icon name="chevron-right" size={20} color={zinc[700]} />
                </TouchableOpacity>
              </View>

              <View style={s.summaryRow}>
                <View style={s.summaryChip}><View style={[s.dot, { backgroundColor: CATEGORY_META.office.color }]} /><Text style={s.chipText}>Office: {weekCounts.office}</Text></View>
                <View style={s.summaryChip}><View style={[s.dot, { backgroundColor: CATEGORY_META.wfh.color }]} /><Text style={s.chipText}>WFH: {weekCounts.wfh}</Text></View>
                <View style={s.summaryChip}><View style={[s.dot, { backgroundColor: CATEGORY_META.leave.color }]} /><Text style={s.chipText}>Leave: {weekCounts.leave}</Text></View>
              </View>

              <View style={s.totalCard}>
                <View style={s.totalLeft}>
                  <View style={s.totalIconWrap}><Icon name="hourglass" size={20} color="#FFF" /></View>
                  <View>
                    <Text style={s.totalLabel}>Total hours this week</Text>
                    <Text style={s.totalValue}>{weekTotalMins > 0 ? minsToHM(weekTotalMins) : '—'}</Text>
                  </View>
                </View>
                <View style={s.totalRight}>
                  <Text style={s.totalTarget}>Target 40h</Text>
                  <View style={s.pctBadge}><Text style={s.pctText}>{weekTotalMins > 0 ? `${Math.min(100, Math.round(weekTotalMins / 2400 * 100))}%` : '0%'}</Text></View>
                </View>
              </View>

              {employee?.workMode && (
                <View style={s.policyBanner}>
                  <Icon name="check-square" size={14} color={L.success.fg} />
                  <Text style={s.policyText}>Your work arrangement is <Text style={{ fontWeight: '700' }}>{employee.workMode}</Text>.</Text>
                </View>
              )}

              {weekInfo.map((info, idx) => {
                if (info.category === 'weekoff' && info.date.getDay() === 6) {
                  const sun = weekInfo[idx + 1];
                  return (
                    <View key={dk(info.date)} style={s.weekendRow}>
                      <View style={s.weekendLine} />
                      <View style={s.weekendChip}>
                        <Icon name="calendar" size={11} color={zinc[500]} />
                        <Text style={s.weekendText}>Weekend ({info.date.getDate()} – {sun?.date.getDate()} {MONTHS_SHORT[info.date.getMonth()]})</Text>
                      </View>
                      <View style={s.weekendLine} />
                    </View>
                  );
                }
                if (info.category === 'weekoff') return null;

                const meta = CATEGORY_META[info.category];
                const mins = hoursBetween(info.checkIn, info.checkOut);
                return (
                  <View key={dk(info.date)} style={s.dayCard}>
                    <View style={s.dayHeader}>
                      <Text style={s.dayDate}>{dayLabel(info.date)}</Text>
                      <View style={[s.statusBadge, { backgroundColor: meta.bg }]}>
                        <Text style={[s.statusText, { color: meta.color }]}>{info.late ? 'LATE' : meta.label.toUpperCase()}</Text>
                      </View>
                    </View>
                    {(info.category === 'office' || info.category === 'wfh') ? (
                      <View style={s.timeRow}>
                        <Text style={s.timeIn}>{fmtTime(info.checkIn) ?? '—'}</Text>
                        <View style={s.arrow}><View style={s.arrowLine} /><Icon name="chevron-right" size={12} color={zinc[400]} /></View>
                        <Text style={s.timeOut}>{fmtTime(info.checkOut) ?? 'Still in'}</Text>
                        {mins != null && <View style={s.totalBadge}><Text style={s.totalBadgeText}>{minsToHM(mins)}</Text></View>}
                      </View>
                    ) : (
                      <Text style={s.dayNote}>
                        {info.category === 'leave' ? 'On approved leave.'
                          : info.category === 'pending' ? 'Not punched in yet today.'
                          : info.category === 'future' ? 'Upcoming.'
                          : 'No attendance recorded for this day.'}
                      </Text>
                    )}
                  </View>
                );
              })}
            </>
          )}

          {recordsState === 'ready' && view === 'monthly' && (
            <>
              <View style={s.weekNav}>
                <TouchableOpacity onPress={() => setMonthCursor(({ year, month }) => month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 })} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Icon name="chevron-left" size={20} color={zinc[700]} />
                </TouchableOpacity>
                <Text style={s.monthLabel}>{MONTHS_FULL[monthCursor.month]} {monthCursor.year}</Text>
                <TouchableOpacity onPress={() => setMonthCursor(({ year, month }) => month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 })} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Icon name="chevron-right" size={20} color={zinc[700]} />
                </TouchableOpacity>
              </View>

              <View style={s.card}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
                  <ProgressRing progress={monthPresentPct / 100} size={104} strokeWidth={9} progressColor={L.primary} centerLabel={`${monthPresentPct}%`} centerSubLabel="PRESENT" />
                  <View style={{ flex: 1, gap: 10 }}>
                    {[
                      { key: 'office', label: 'Office' }, { key: 'wfh', label: 'Work from home' },
                      { key: 'leave', label: 'Leave' }, { key: 'absent', label: 'Absent' },
                    ].map(row => (
                      <View key={row.key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <View style={[s.dot, { backgroundColor: CATEGORY_META[row.key as DayCategory].color }]} />
                          <Text style={s.legendRowLabel}>{row.label}</Text>
                        </View>
                        <Text style={s.legendRowVal}>{monthCounts[row.key as keyof typeof monthCounts]} days</Text>
                      </View>
                    ))}
                  </View>
                </View>
              </View>

              <View style={s.card}>
                <View style={s.dayLabelRow}>
                  {DAY_LABELS.map((d, i) => <View key={i} style={s.dayLabelCell}><Text style={s.dayLabelText}>{d}</Text></View>)}
                </View>
                {Array.from({ length: monthGrid.length / 7 }, (_, ri) => (
                  <View key={ri} style={s.gridRow}>
                    {monthGrid.slice(ri * 7, ri * 7 + 7).map((cell, ci) => {
                      const info = categorize(cell.date);
                      const meta = CATEGORY_META[info.category];
                      const isToday = sameDay(cell.date, today);
                      return (
                        <View key={ci} style={s.gridCell}>
                          <View style={[s.gridCircle, isToday && s.gridCircleToday]}>
                            <Text style={[s.gridDayNum, !cell.cur && { color: zinc[300] }, isToday && { color: L.primaryText, fontWeight: '800' }]}>{cell.date.getDate()}</Text>
                          </View>
                          {cell.cur && !!meta.label && <View style={[s.gridDot, { backgroundColor: meta.color }]} />}
                        </View>
                      );
                    })}
                  </View>
                ))}
                <View style={s.legend}>
                  {(['office', 'wfh', 'leave', 'absent', 'weekoff'] as DayCategory[]).map(cat => (
                    <View key={cat} style={s.chip}><View style={[s.dot, { backgroundColor: CATEGORY_META[cat].color }]} /><Text style={s.chipText}>{CATEGORY_META[cat].label}</Text></View>
                  ))}
                </View>
              </View>
            </>
          )}

          {recordsState === 'ready' && view === 'yearly' && (
            <>
              <View style={s.weekNav}>
                <TouchableOpacity onPress={() => setYearCursor(y => y - 1)} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Icon name="chevron-left" size={20} color={zinc[700]} />
                </TouchableOpacity>
                <Text style={s.monthLabel}>{yearCursor}</Text>
                <TouchableOpacity onPress={() => setYearCursor(y => y + 1)} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                  <Icon name="chevron-right" size={20} color={zinc[700]} />
                </TouchableOpacity>
              </View>

              <View style={s.yearStatsRow}>
                {[
                  { label: 'Office days', value: yearTotals.office, color: CATEGORY_META.office.color },
                  { label: 'WFH days', value: yearTotals.wfh, color: CATEGORY_META.wfh.color },
                  { label: 'Leave days', value: yearTotals.leave, color: CATEGORY_META.leave.color },
                  { label: 'Attendance', value: `${yearTotals.pct}%`, color: L.primary },
                ].map(stat => (
                  <View key={stat.label} style={s.yearStatCard}>
                    <Text style={[s.yearStatValue, { color: stat.color }]}>{stat.value}</Text>
                    <Text style={s.yearStatLabel}>{stat.label}</Text>
                  </View>
                ))}
              </View>

              <View style={s.card}>
                <Text style={s.cardTitle}>MONTH BY MONTH</Text>
                {yearMonths.map(m => (
                  <View key={m.month} style={s.monthRow}>
                    <Text style={s.monthRowLabel}>{MONTHS_SHORT[m.month]}</Text>
                    <View style={s.monthBarTrack}>
                      {m.pct != null && <View style={[s.monthBarFill, { width: `${m.pct}%` }]} />}
                    </View>
                    <Text style={s.monthRowPct}>{m.pct != null ? `${m.pct}%` : '—'}</Text>
                  </View>
                ))}
              </View>
            </>
          )}
        </ScrollView>
      ) : (
        /* ── Regularization tab ── */
        <View style={{ flex: 1 }}>
          <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 100 }}>
            <View style={[s.pillsWrap, { marginBottom: 4 }]}>
              {(['all', 'pending', 'approved'] as const).map(f => (
                <TouchableOpacity key={f} style={[s.pill, regFilter === f && s.pillActive]} onPress={() => setRegFilter(f)}>
                  <Text style={[s.pillText, regFilter === f && s.pillTextActive]}>{f[0].toUpperCase() + f.slice(1)}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {regState === 'loading' && <View style={s.card}><ActivityIndicator color={L.primary} /></View>}
            {regState === 'error' && (
              <View style={[s.card, s.statusCardWarning]}>
                <Icon name="alert-triangle" size={20} color={L.warning.fg} />
                <Text style={[s.blankTitle, { color: L.warning.fg, marginTop: 6 }]}>Could not load your requests</Text>
              </View>
            )}
            {regState === 'ready' && filteredRegs.length === 0 && (
              <View style={s.emptyWrap}>
                <Icon name="hourglass" size={30} color={zinc[300]} />
                <Text style={s.emptyText}>No {regFilter !== 'all' ? regFilter + ' ' : ''}regularization requests</Text>
              </View>
            )}
            {regState === 'ready' && filteredRegs.map(req => {
              const statusMeta = req.status === 'approved' ? L.success : req.status === 'rejected' ? L.error : L.warning;
              const statusIcon = req.status === 'approved' ? 'check' : req.status === 'rejected' ? 'x' : 'clock';
              const inT = fmtTime(req.requestedCheckIn);
              const outT = fmtTime(req.requestedCheckOut);
              return (
                <View key={req.id} style={s.regCard}>
                  <View style={s.regHeader}>
                    <View>
                      <Text style={s.regDate}>{new Date(req.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</Text>
                      {(inT || outT) && (
                        <View style={s.regTimes}>
                          <Text style={s.regTime}>{inT ?? '—'}</Text>
                          <Text style={s.regSep}> → </Text>
                          <Text style={s.regTime}>{outT ?? '—'}</Text>
                        </View>
                      )}
                    </View>
                    <View style={[s.regBadge, { backgroundColor: statusMeta.bg }]}>
                      <Icon name={statusIcon as any} size={11} color={statusMeta.fg} strokeWidth={3} />
                      <Text style={[s.regBadgeText, { color: statusMeta.fg }]}>{req.status[0].toUpperCase() + req.status.slice(1)}</Text>
                    </View>
                  </View>
                  <Text style={s.regReason} numberOfLines={2}>{req.reason}</Text>
                </View>
              );
            })}
          </ScrollView>

          <View style={s.fabWrap}>
            <TouchableOpacity style={s.fab} onPress={() => navigation?.navigate('Regularization')} activeOpacity={0.85}>
              <Icon name="plus" size={16} color="#FFF" />
              <Text style={s.fabText}>New Regularization Request</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: {
    paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#FFF' },
  glassIconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
  },

  tabBar: { flexDirection: 'row', paddingHorizontal: 4 },
  tabItem: { flex: 1, alignItems: 'center', paddingVertical: 12, borderBottomWidth: 2.5, borderBottomColor: 'transparent' },
  tabItemActive: { borderBottomColor: '#FFFFFF' },
  tabText: { fontSize: 14, fontWeight: '600', color: 'rgba(255,255,255,0.6)' },
  tabTextActive: { color: '#FFFFFF', fontWeight: '700' },

  scroll: { flex: 1 },

  blankCard: { backgroundColor: L.card, borderRadius: L.radius.lg, padding: 20, marginHorizontal: 16, alignItems: 'center', gap: 6 },
  blankTitle: { fontSize: 15, fontWeight: '700', color: L.ink, textAlign: 'center' },
  blankBody: { fontSize: 13, color: L.sub, textAlign: 'center', lineHeight: 19 },
  statusCardWarning: { backgroundColor: L.warning.bg, borderWidth: 1, borderColor: L.warning.border, alignItems: 'center' },

  /* segmented pills */
  pillsWrap: {
    flexDirection: 'row', marginHorizontal: 16, marginTop: 16, marginBottom: 10,
    backgroundColor: L.card, borderRadius: L.radius.sm, padding: 4, ...L.shadowSubtle,
  },
  pill: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: L.radius.sm - 2 },
  pillActive: { backgroundColor: L.primary },
  pillText: { fontSize: 13, color: L.sub, fontWeight: '600' },
  pillTextActive: { color: '#FFF', fontWeight: '700' },

  /* nav */
  weekNav: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginHorizontal: 16, marginBottom: 10, backgroundColor: L.card, borderRadius: L.radius.md,
    paddingVertical: 10, paddingHorizontal: 12, ...L.shadowSubtle,
  },
  navCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  navLabel: { fontSize: 15, fontWeight: '600', color: L.ink },
  monthLabel: { fontSize: 16, fontWeight: '700', color: L.ink },

  /* summary chips */
  summaryRow: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 10, gap: 8 },
  summaryChip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: L.card, borderRadius: L.radius.sm, padding: 10, ...L.shadowSubtle },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { fontSize: 12, color: '#374151', fontWeight: '600' },

  /* total hours */
  totalCard: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginHorizontal: 16, marginBottom: 10, backgroundColor: indigo[900], borderRadius: L.radius.lg, padding: 16, ...L.shadowMedium,
  },
  totalLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  totalIconWrap: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  totalLabel: { fontSize: 12, color: 'rgba(255,255,255,0.65)', marginBottom: 2 },
  totalValue: { fontSize: 24, fontWeight: '800', color: '#FFF' },
  totalRight: { alignItems: 'flex-end', gap: 6 },
  totalTarget: { fontSize: 12, color: 'rgba(255,255,255,0.65)' },
  pctBadge: { backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  pctText: { fontSize: 16, fontWeight: '800', color: '#FFF' },

  /* policy banner */
  policyBanner: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 16, marginBottom: 12,
    backgroundColor: L.success.bg, borderRadius: L.radius.md, padding: 12, borderLeftWidth: 3, borderLeftColor: L.success.solid,
  },
  policyText: { flex: 1, fontSize: 12, color: L.success.fg, lineHeight: 18, fontWeight: '500' },

  /* weekend divider */
  weekendRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginVertical: 8 },
  weekendLine: { flex: 1, height: 1, backgroundColor: L.border },
  weekendChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: L.card, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: L.border, marginHorizontal: 8 },
  weekendText: { fontSize: 12, color: L.sub, fontWeight: '500' },

  /* day card */
  dayCard: { backgroundColor: L.card, marginHorizontal: 16, marginBottom: 10, borderRadius: L.radius.md, padding: 14, ...L.shadowSubtle },
  dayHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  dayDate: { fontSize: 14, fontWeight: '700', color: L.ink },
  statusBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  statusText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  dayNote: { fontSize: 13, color: L.sub },

  timeRow: { flexDirection: 'row', alignItems: 'center' },
  timeIn: { fontSize: 15, fontWeight: '700', color: L.ink },
  arrow: { flex: 1, flexDirection: 'row', alignItems: 'center', marginHorizontal: 8 },
  arrowLine: { flex: 1, height: 1, backgroundColor: L.border },
  timeOut: { fontSize: 15, fontWeight: '700', color: L.ink, marginRight: 10, marginLeft: 4 },
  totalBadge: { backgroundColor: indigo[50], borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  totalBadgeText: { fontSize: 12, fontWeight: '700', color: indigo[500] },

  /* monthly summary card */
  card: { backgroundColor: L.card, marginHorizontal: 16, marginBottom: 12, borderRadius: L.radius.lg, padding: 16, ...L.shadowMedium },
  cardTitle: { fontSize: 12, fontWeight: '700', color: '#374151', letterSpacing: 0.8, marginBottom: 10 },
  legendRowLabel: { fontSize: 13, color: L.sub, fontWeight: '500' },
  legendRowVal: { fontSize: 13, color: L.ink, fontWeight: '700' },

  /* monthly calendar grid */
  dayLabelRow: { flexDirection: 'row', marginBottom: 6 },
  dayLabelCell: { flex: 1, alignItems: 'center' },
  dayLabelText: { fontSize: 11, color: L.faint, fontWeight: '700' },
  gridRow: { flexDirection: 'row' },
  gridCell: { flex: 1, alignItems: 'center', paddingVertical: 5, gap: 3 },
  gridCircle: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  gridCircleToday: { backgroundColor: blue[50], borderWidth: 1.5, borderColor: L.primary },
  gridDayNum: { fontSize: 12, fontWeight: '500', color: L.ink },
  gridDot: { width: 4, height: 4, borderRadius: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4 },

  /* yearly */
  yearStatsRow: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, gap: 10, marginBottom: 4 },
  yearStatCard: { flexBasis: '47%', flexGrow: 1, backgroundColor: L.card, borderRadius: L.radius.md, padding: 14, ...L.shadowSubtle },
  yearStatValue: { fontSize: 20, fontWeight: '800' },
  yearStatLabel: { fontSize: 11, color: L.sub, marginTop: 4, fontWeight: '600' },

  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  monthRowLabel: { width: 32, fontSize: 12, color: L.sub, fontWeight: '600' },
  monthBarTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: L.borderSubtle, overflow: 'hidden' },
  monthBarFill: { height: 8, borderRadius: 4, backgroundColor: L.primary },
  monthRowPct: { width: 38, fontSize: 12, color: L.ink, fontWeight: '700', textAlign: 'right' },

  /* regularization list */
  emptyWrap: { alignItems: 'center', paddingTop: 60, gap: 10 },
  emptyText: { fontSize: 14, color: L.faint, fontWeight: '500' },
  regCard: { backgroundColor: L.card, marginHorizontal: 16, marginBottom: 10, marginTop: 6, borderRadius: L.radius.md, padding: 14, ...L.shadowSubtle },
  regHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 },
  regDate: { fontSize: 14, fontWeight: '700', color: L.ink, marginBottom: 4 },
  regTimes: { flexDirection: 'row', alignItems: 'center' },
  regTime: { fontSize: 13, fontWeight: '600', color: '#374151' },
  regSep: { color: L.faint, fontSize: 13 },
  regBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  regBadgeText: { fontSize: 11, fontWeight: '700' },
  regReason: { fontSize: 13, color: L.sub, lineHeight: 18 },

  /* FAB */
  fabWrap: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 16, backgroundColor: L.page, borderTopWidth: 1, borderTopColor: L.border },
  fab: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: L.primary, borderRadius: L.radius.md, padding: 16, ...L.shadowMedium },
  fabText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
