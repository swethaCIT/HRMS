import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Modal, StatusBar, Dimensions, Alert,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { leaveApi, fetchAttendanceHistory } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import { getErrorMessage } from '../../utils/errorMessage';
import Icon from '../../components/Icon';
import { L, blue, indigo, amber, green, zinc } from '../../data/luma';

const { width } = Dimensions.get('window');

/* Map the UI leave-type labels to the backend LeaveType enum values. */
const TYPE_MAP: Record<string, string> = {
  'Casual Leave': 'casual',
  'Sick Leave': 'sick',
  'Annual Leave': 'annual',
  'Emergency Leave': 'emergency',
  'Unpaid Leave': 'unpaid',
};
const TYPE_LABEL: Record<string, string> = {
  annual: 'Annual Leave', sick: 'Sick Leave', emergency: 'Emergency Leave',
  unpaid: 'Unpaid Leave', casual: 'Casual Leave',
};

type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

interface MyLeave {
  id: string; type: string; startDate: string; endDate: string;
  totalDays: number; status: LeaveStatus; reason?: string;
}
interface BalanceRow { type: string; allocated: number; used: number; pending: number; remaining: number }

const LEAVE_STATUS: Record<LeaveStatus, { bg: string; color: string; label: string }> = {
  pending:   { bg: L.warning.bg, color: L.warning.fg, label: 'Pending' },
  approved:  { bg: L.success.bg, color: L.success.fg, label: 'Approved' },
  rejected:  { bg: L.error.bg,   color: L.error.fg,   label: 'Rejected' },
  cancelled: { bg: zinc[100],    color: zinc[600],    label: 'Cancelled' },
};

const CELL = Math.floor((width - 64) / 7);
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_LABELS = ['S','M','T','W','T','F','S'];
const LEAVE_TYPES = ['Casual Leave','Sick Leave','Annual Leave','Emergency Leave','Unpaid Leave'];
/* The three types shown as compact legend chips — the others stay selectable in the form. */
const LEGEND_TYPES = ['casual', 'sick', 'annual'];

function dateKey(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function sameDay(a: Date | null, b: Date | null): boolean { if (!a || !b) return false; return a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate(); }
function isInRange(d: Date, from: Date | null, to: Date | null): boolean {
  if (!from || !to) return false;
  const t = d.getTime(); const lo = Math.min(from.getTime(), to.getTime()); const hi = Math.max(from.getTime(), to.getTime());
  return t > lo && t < hi;
}
function calendarGrid(year: number, month: number): { date: Date; cur: boolean }[] {
  const first = new Date(year, month, 1).getDay();
  const total = new Date(year, month + 1, 0).getDate();
  const prevTotal = new Date(year, month, 0).getDate();
  const days: { date: Date; cur: boolean }[] = [];
  for (let i = first - 1; i >= 0; i--) days.push({ date: new Date(year, month - 1, prevTotal - i), cur: false });
  for (let d = 1; d <= total; d++) days.push({ date: new Date(year, month, d), cur: true });
  let nx = 1;
  while (days.length < 42) days.push({ date: new Date(year, month + 1, nx++), cur: false });
  return days;
}
function countDays(from: Date, to: Date): number { return Math.floor(Math.abs(to.getTime() - from.getTime()) / 86400000) + 1; }
/* Format a Date for the editable From/To fields — matches what the user types. */
function fmtField(d: Date): string { return d.toLocaleDateString('en-GB'); }
/* Parse a DD/MM/YYYY string the employee typed. Returns null until it is a real, complete date. */
function parseDMY(s: string): Date | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const day = +m[1], mon = +m[2], yr = +m[3];
  const d = new Date(yr, mon - 1, day);
  if (d.getFullYear() !== yr || d.getMonth() !== mon - 1 || d.getDate() !== day) return null;
  return d;
}
function fmtDate(d: Date): string { return d.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }); }
function fmtISO(iso: string): string { const d = new Date(iso); if (isNaN(d.getTime())) return iso; return d.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }); }

export default function LeavesScreen({ navigation }: any) {
  const employee = useSelector((st: RootState) => st.auth.employee);
  const today = new Date();
  const [year, setYear]           = useState(today.getFullYear());
  const [month, setMonth]         = useState(today.getMonth());
  const [fromDate, setFromDate]   = useState<Date | null>(null);
  const [toDate, setToDate]       = useState<Date | null>(null);
  /* Raw text of the editable date fields — kept in sync with fromDate/toDate below. */
  const [fromText, setFromText]   = useState('');
  const [toText, setToText]       = useState('');
  const [selecting, setSelecting] = useState<'from'|'to'|null>(null);
  const [leaveType, setLeaveType] = useState('Casual Leave');
  const [reason, setReason]       = useState('');
  const [showPicker, setShowPicker]   = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [myLeaves, setMyLeaves]       = useState<MyLeave[]>([]);
  const [submitting, setSubmitting]   = useState(false);
  const [balance, setBalance]         = useState<BalanceRow[] | null>(null);
  /* Real presence map for the calendar's Present/WFH dots — this used to be a
   * hardcoded `ATTENDANCE` mock for a handful of June 2026 dates. */
  const [presence, setPresence] = useState<Record<string, 'present' | 'wfh'>>({});

  const loadLeaves = React.useCallback(async () => {
    if (!employee?.id) return;
    try {
      const { data } = await leaveApi.getByEmployee(employee.id);
      if (Array.isArray(data)) setMyLeaves(data as MyLeave[]);
    } catch { /* offline: keep whatever we already have */ }
  }, [employee?.id]);

  const loadBalance = React.useCallback(async () => {
    if (!employee?.id) return;
    try {
      const { data } = await leaveApi.balance(employee.id);
      setBalance(Array.isArray(data?.byType) ? data.byType : null);
    } catch { /* keep whatever we already have */ }
  }, [employee?.id]);

  useEffect(() => {
    if (!employee?.id) return;
    (async () => {
      try {
        const rows = await fetchAttendanceHistory(employee.id);
        const map: Record<string, 'present' | 'wfh'> = {};
        for (const r of rows) {
          const d = new Date(r.date);
          if (Number.isNaN(d.getTime())) continue;
          if (r.status === 'wfh') map[dateKey(d)] = 'wfh';
          else if (r.checkIn) map[dateKey(d)] = 'present';
        }
        setPresence(map);
      } catch { /* the calendar's present/WFH dots are a secondary aid — fail quietly */ }
    })();
  }, [employee?.id]);

  useLivePolling(useCallback(() => { loadLeaves(); loadBalance(); }, [loadLeaves, loadBalance]));

  /* Keep the text fields mirroring the selected dates — whether the change came
   * from a calendar tap or from a swap while typing. Typing an incomplete date
   * leaves fromDate/toDate untouched, so this never clobbers a half-typed value. */
  useEffect(() => { setFromText(fromDate ? fmtField(fromDate) : ''); }, [fromDate]);
  useEffect(() => { setToText(toDate ? fmtField(toDate) : ''); }, [toDate]);

  function jumpTo(d: Date) { setYear(d.getFullYear()); setMonth(d.getMonth()); }

  function onFromTextChange(t: string) {
    setFromText(t);
    const d = parseDMY(t);
    if (!d) return;
    setSelecting(null);
    setFromDate(d);
    if (toDate && toDate < d) setToDate(null); // typed start is past the old end — drop it
    jumpTo(d);
  }

  function onToTextChange(t: string) {
    setToText(t);
    const d = parseDMY(t);
    if (!d) return;
    setSelecting(null);
    setToDate(d);
    if (fromDate && fromDate > d) setFromDate(null); // typed end is before the old start — drop it
    jumpTo(d);
  }

  const grid = calendarGrid(year, month);
  const rows: typeof grid[] = Array.from({ length: 6 }, (_, i) => grid.slice(i * 7, i * 7 + 7));
  const approvedLeaveDates = React.useMemo(() => {
    const set = new Set<string>();
    myLeaves.filter(l => l.status === 'approved').forEach(l => {
      let d = new Date(l.startDate); const end = new Date(l.endDate);
      for (let guard = 0; d <= end && guard < 366; guard++) { set.add(dateKey(d)); d = new Date(d.getTime() + 86400000); }
    });
    return set;
  }, [myLeaves]);

  function prevMonth() { if (month===0){setMonth(11);setYear(y=>y-1);}else setMonth(m=>m-1); }
  function nextMonth() { if (month===11){setMonth(0);setYear(y=>y+1);}else setMonth(m=>m+1); }

  function handleDayPress(date: Date) {
    // Tapping a day while completing the range sets the To date; any other tap
    // (no field active, or the From field active) starts a fresh range.
    if (selecting === 'to' && fromDate) {
      if (date < fromDate) { setToDate(fromDate); setFromDate(date); }
      else setToDate(date);
      setSelecting(null);
    } else {
      setFromDate(date); setToDate(null); setSelecting('to');
    }
  }

  async function handleSubmit() {
    if (!fromDate || !toDate || !reason.trim()) return;
    if (!employee?.id) {
      Alert.alert('Cannot submit', 'Your employee profile has not loaded, so this request cannot be filed. Please sign in again and retry.');
      return;
    }
    setSubmitting(true);
    try {
      await leaveApi.create({ employeeId: employee.id, type: TYPE_MAP[leaveType] ?? 'annual', startDate: dateKey(fromDate), endDate: dateKey(toDate), reason });
      await loadLeaves();
      loadBalance();
      setShowSummary(true);
    } catch (err) {
      Alert.alert('Could not submit leave', getErrorMessage(err, 'Please check your connection and try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  function handleWithdraw(id: string) {
    Alert.alert('Withdraw Leave', 'Withdraw this leave request?', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Withdraw', style: 'destructive',
        onPress: async () => {
          const previous = myLeaves;
          setMyLeaves(prev => prev.map(l => (l.id === id ? { ...l, status: 'cancelled' } : l)));
          try { await leaveApi.cancel(id); loadLeaves(); loadBalance(); }
          catch (e: any) { setMyLeaves(previous); Alert.alert('Could not withdraw', getErrorMessage(e, 'This leave request is still active.')); }
        },
      },
    ]);
  }

  function resetForm() {
    setFromDate(null); setToDate(null); setReason(''); setLeaveType('Casual Leave'); setSelecting(null); setShowSummary(false);
  }

  const legendBalances = LEGEND_TYPES.map(t => balance?.find(b => b.type === t)).filter(Boolean) as BalanceRow[];

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          {navigation?.canGoBack?.() ? (
            <TouchableOpacity style={s.glassIconBtn} onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Icon name="chevron-left" size={19} color="#FFFFFF" />
            </TouchableOpacity>
          ) : <View style={{ width: 36 }} />}
          <Text style={s.headerTitle}>Leave</Text>
          <View style={{ width: 36 }} />
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>

        {/* ── Calendar Card ── */}
        <View style={s.card}>
          <View style={s.monthNav}>
            <TouchableOpacity onPress={prevMonth} hitSlop={{ top:10,bottom:10,left:10,right:10 }}><Icon name="chevron-left" size={22} color={zinc[700]} /></TouchableOpacity>
            <Text style={s.monthLabel}>{MONTHS[month]} {year}</Text>
            <TouchableOpacity onPress={nextMonth} hitSlop={{ top:10,bottom:10,left:10,right:10 }}><Icon name="chevron-right" size={22} color={zinc[700]} /></TouchableOpacity>
          </View>

          <View style={s.dayLabelRow}>
            {DAY_LABELS.map((d, i) => <View key={i} style={s.dayLabelCell}><Text style={s.dayLabelText}>{d}</Text></View>)}
          </View>

          {rows.map((row, ri) => (
            <View key={ri} style={s.row}>
              {row.map((cell, ci) => {
                const key       = dateKey(cell.date);
                const isToday   = sameDay(cell.date, today);
                const isFrom    = sameDay(cell.date, fromDate);
                const isTo      = sameDay(cell.date, toDate);
                const inRange   = isInRange(cell.date, fromDate, toDate);
                const onLeave   = approvedLeaveDates.has(key);
                const pres      = presence[key];
                const isEnd     = isFrom || isTo;
                const isWeekend = cell.date.getDay()===0 || cell.date.getDay()===6;
                const isRangeStart = isFrom && toDate;
                const isRangeEnd   = isTo && fromDate;

                return (
                  <TouchableOpacity key={ci} style={s.cell} onPress={() => cell.cur && handleDayPress(cell.date)} activeOpacity={cell.cur ? 0.7 : 1}>
                    {(inRange || isRangeStart || isRangeEnd) && (
                      <View style={[s.rangeBar, isRangeStart && { left: '50%' }, isRangeEnd && { right: '50%' }]} />
                    )}
                    <View style={[
                      s.circle,
                      isEnd  && s.circleSelected,
                      !isEnd && isToday && s.circleToday,
                      !isEnd && !isToday && onLeave && s.circleLeave,
                      !isEnd && !isToday && !onLeave && pres === 'wfh' && s.circleWfh,
                    ]}>
                      <Text style={[
                        s.dayNum,
                        !cell.cur && s.dayNumFaded,
                        (isEnd || isToday || onLeave || pres === 'wfh') && cell.cur && s.dayNumWhite,
                        isWeekend && cell.cur && !isEnd && !isToday && s.dayNumWeekend,
                      ]}>
                        {cell.date.getDate()}
                      </Text>
                    </View>
                    {!isEnd && !isToday && !onLeave && pres === 'present' && cell.cur && <View style={s.presentDot} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}

          {/* Real per-type remaining balance, not a hardcoded "8"/"5". */}
          <View style={s.legend}>
            {legendBalances.length === 0 ? (
              <Text style={s.legendEmpty}>Loading balance…</Text>
            ) : legendBalances.map(b => (
              <View key={b.type} style={s.chip}>
                <View style={[s.dot, { backgroundColor: amber[600] }]} />
                <Text style={s.chipText}>{TYPE_LABEL[b.type] ?? b.type}: {b.remaining}</Text>
              </View>
            ))}
          </View>
          <View style={[s.legend, { marginTop: 6 }]}>
            <View style={s.chip}><View style={[s.dot, { backgroundColor: green[600] }]} /><Text style={s.chipText}>Present</Text></View>
            <View style={s.chip}><View style={[s.dot, { backgroundColor: amber[600] }]} /><Text style={s.chipText}>Leave</Text></View>
            <View style={s.chip}><View style={[s.dot, { backgroundColor: indigo[500] }]} /><Text style={s.chipText}>WFH</Text></View>
            <View style={s.chip}><View style={[s.dot, { backgroundColor: blue[500] }]} /><Text style={s.chipText}>Selecting</Text></View>
          </View>
        </View>

        {/* ── Apply Leave Form ── */}
        <View style={[s.card, { marginTop: 8 }]}>
          <Text style={s.formTitle}>APPLY LEAVE</Text>

          <Text style={s.label}>Leave Type</Text>
          <TouchableOpacity style={s.dropdown} onPress={() => setShowPicker(true)}>
            <Text style={s.dropdownText}>{leaveType}</Text>
            <Icon name="chevron-down" size={16} color={zinc[500]} />
          </TouchableOpacity>

          <View style={s.dateRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>From Date</Text>
              <View style={[s.dateBox, selecting==='from' && s.dateBoxActive]}>
                <TextInput
                  style={s.dateInput}
                  value={fromText}
                  onChangeText={onFromTextChange}
                  onFocus={() => setSelecting('from')}
                  placeholder="DD/MM/YYYY"
                  placeholderTextColor={L.faint}
                  keyboardType="numbers-and-punctuation"
                  maxLength={10}
                />
                <TouchableOpacity onPress={() => setSelecting(selecting==='from' ? null : 'from')} hitSlop={{ top:8,bottom:8,left:8,right:8 }}>
                  <Icon name="calendar" size={14} color={zinc[500]} />
                </TouchableOpacity>
              </View>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>To Date</Text>
              <View style={[s.dateBox, selecting==='to' && s.dateBoxActive]}>
                <TextInput
                  style={s.dateInput}
                  value={toText}
                  onChangeText={onToTextChange}
                  onFocus={() => setSelecting('to')}
                  placeholder="DD/MM/YYYY"
                  placeholderTextColor={L.faint}
                  keyboardType="numbers-and-punctuation"
                  maxLength={10}
                />
                <TouchableOpacity onPress={() => setSelecting(selecting==='to' ? null : 'to')} hitSlop={{ top:8,bottom:8,left:8,right:8 }}>
                  <Icon name="calendar" size={14} color={zinc[500]} />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {selecting && (
            <View style={s.hint}>
              <Text style={s.hintText}>Type a date as DD/MM/YYYY, or tap a day on the calendar above to set the {selecting==='from' ? 'From Date' : 'To Date'}.</Text>
            </View>
          )}

          <Text style={s.label}>Reason</Text>
          <TextInput style={s.reason} placeholder="Explain the reason for leave..." placeholderTextColor={zinc[400]} value={reason} onChangeText={setReason} multiline numberOfLines={4} textAlignVertical="top" />

          <TouchableOpacity
            style={[s.submitBtn, (!fromDate || !toDate || !reason.trim() || submitting) && s.submitBtnDisabled]}
            onPress={handleSubmit}
            disabled={submitting || !fromDate || !toDate || !reason.trim()}
            activeOpacity={0.85}
          >
            <Text style={s.submitText}>{submitting ? 'Submitting…' : 'Submit Leave Request'}</Text>
          </TouchableOpacity>
        </View>

        {/* ── My Leave Requests ── */}
        <View style={[s.card, { marginTop: 8 }]}>
          <Text style={s.formTitle}>MY LEAVE REQUESTS</Text>

          {myLeaves.length === 0 ? (
            <Text style={s.emptyLeaves}>No leave requests yet.</Text>
          ) : (
            myLeaves.map((lv) => {
              const cfg = LEAVE_STATUS[lv.status] ?? LEAVE_STATUS.pending;
              const icon = lv.status === 'approved' ? 'check' : lv.status === 'rejected' ? 'x' : lv.status === 'cancelled' ? 'x' : 'clock';
              return (
                <View key={lv.id} style={s.leaveItem}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.leaveType}>{TYPE_LABEL[lv.type] ?? lv.type}</Text>
                    <Text style={s.leaveDates}>{fmtISO(lv.startDate)} – {fmtISO(lv.endDate)} · {lv.totalDays} {lv.totalDays === 1 ? 'day' : 'days'}</Text>
                  </View>
                  <View style={s.leaveRight}>
                    <View style={[s.statusChip, { backgroundColor: cfg.bg }]}>
                      <Icon name={icon as any} size={10} color={cfg.color} strokeWidth={3} />
                      <Text style={[s.statusChipText, { color: cfg.color }]}>{cfg.label}</Text>
                    </View>
                    {lv.status === 'pending' && (
                      <TouchableOpacity style={s.withdrawBtn} onPress={() => handleWithdraw(lv.id)} activeOpacity={0.8}>
                        <Text style={s.withdrawText}>Withdraw</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* ── Leave Type Picker ── */}
      <Modal visible={showPicker} transparent animationType="slide">
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setShowPicker(false)}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <Text style={s.sheetTitle}>Select Leave Type</Text>
            {LEAVE_TYPES.map((t) => (
              <TouchableOpacity key={t} style={s.sheetOption} onPress={() => { setLeaveType(t); setShowPicker(false); }}>
                <Text style={[s.sheetOptionText, t===leaveType && s.sheetOptionTextActive]}>{t}</Text>
                {t===leaveType && <Icon name="check" size={16} color={L.primaryText} strokeWidth={3} />}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Summary Modal ── */}
      <Modal visible={showSummary} transparent animationType="fade">
        <View style={s.summaryOverlay}>
          <View style={s.summaryCard}>
            <View style={s.successCircle}><Icon name="check" size={30} color={L.success.fg} strokeWidth={3} /></View>
            <Text style={s.summaryTitle}>Leave Request Submitted</Text>
            <Text style={s.summarySubtitle}>Your request has been sent for approval</Text>

            <View style={s.summaryBox}>
              <View style={s.summaryRow}><Text style={s.summaryLabel}>Leave Type</Text><View style={s.typeBadge}><Text style={s.typeBadgeText}>{leaveType}</Text></View></View>
              <View style={s.divider} />
              <View style={s.summaryRow}><Text style={s.summaryLabel}>From</Text><Text style={s.summaryValue}>{fromDate ? fmtDate(fromDate) : '--'}</Text></View>
              <View style={s.divider} />
              <View style={s.summaryRow}><Text style={s.summaryLabel}>To</Text><Text style={s.summaryValue}>{toDate ? fmtDate(toDate) : '--'}</Text></View>
              <View style={s.divider} />
              <View style={s.summaryRow}>
                <Text style={s.summaryLabel}>Total Days</Text>
                <View style={s.daysBadge}><Text style={s.daysText}>{fromDate && toDate ? countDays(fromDate, toDate) : 0} Days</Text></View>
              </View>
              {reason.trim() ? (
                <>
                  <View style={s.divider} />
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Reason</Text>
                    <Text style={[s.summaryValue, { flex:1, textAlign:'right', marginLeft:12 }]} numberOfLines={2}>{reason}</Text>
                  </View>
                </>
              ) : null}
            </View>

            <TouchableOpacity style={s.doneBtn} onPress={resetForm}><Text style={s.doneBtnText}>Done</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: { paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  glassIconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder },
  headerTitle: { color: '#FFF', fontSize: 18, fontWeight: '700' },

  scroll: { flex: 1 },

  card: { backgroundColor: L.card, marginHorizontal: 16, marginTop: 16, borderRadius: L.radius.lg, padding: 16, ...L.shadowMedium },

  monthNav: { flexDirection:'row', justifyContent:'space-between', alignItems:'center', marginBottom:12 },
  monthLabel: { fontSize:16, fontWeight:'700', color: L.ink },

  dayLabelRow: { flexDirection:'row', marginBottom:4 },
  dayLabelCell: { width:CELL, alignItems:'center', paddingVertical:4 },
  dayLabelText: { fontSize:12, color: L.faint, fontWeight:'600' },

  row: { flexDirection:'row' },
  cell: { width: CELL, height: CELL, alignItems: 'center', justifyContent: 'center' },

  rangeBar: { position: 'absolute', left: 0, right: 0, height: 32, backgroundColor: blue[100], top: (CELL - 32) / 2 },

  circle: { width:32, height:32, borderRadius:16, alignItems:'center', justifyContent:'center' },
  circleToday:    { backgroundColor: indigo[900] },
  circleSelected: { backgroundColor: L.primary },
  circleLeave:    { backgroundColor: amber[600] },
  circleWfh:      { backgroundColor: indigo[500] },

  dayNum:        { fontSize:13, fontWeight:'500', color: L.ink },
  dayNumFaded:   { color: zinc[300] },
  dayNumWhite:   { color:'#FFF', fontWeight:'700' },
  dayNumWeekend: { color: L.faint },

  presentDot: { position:'absolute', bottom:4, width:4, height:4, borderRadius:2, backgroundColor: green[600] },

  legend: { flexDirection:'row', flexWrap:'wrap', gap:10, marginTop:12 },
  legendEmpty: { fontSize: 12, color: L.faint, fontStyle: 'italic' },
  chip:   { flexDirection:'row', alignItems:'center', gap:4 },
  dot:    { width:8, height:8, borderRadius:4 },
  chipText: { fontSize:11, color: L.sub, fontWeight:'500' },

  formTitle: { fontSize:12, fontWeight:'700', color:'#374151', letterSpacing:0.8, marginBottom:16 },
  label:     { fontSize:13, color:'#374151', fontWeight:'600', marginBottom:8 },

  dropdown: {
    flexDirection:'row', justifyContent:'space-between', alignItems:'center',
    borderWidth:1, borderColor: L.border, borderRadius: L.radius.sm,
    padding:14, marginBottom:16, backgroundColor: zinc[50],
  },
  dropdownText:  { fontSize:15, color: L.ink, fontWeight:'500' },

  dateRow:      { flexDirection:'row', gap:12, marginBottom:12 },
  dateBox:      { flexDirection:'row', justifyContent:'space-between', alignItems:'center', borderWidth:1, borderColor: L.border, borderRadius: L.radius.sm, padding:12, backgroundColor: zinc[50] },
  dateBoxActive: { borderColor: L.primary, backgroundColor: blue[50] },
  datePlaceholder: { fontSize:13, color: L.faint },
  dateVal:         { fontSize:13, color: L.ink, fontWeight:'600' },
  dateInput:       { flex:1, fontSize:13, color: L.ink, fontWeight:'600', padding:0, marginRight:8 },

  hint: { backgroundColor: blue[50], borderRadius:8, padding:10, marginBottom:14, borderLeftWidth:3, borderLeftColor: L.primary },
  hintText: { fontSize:12, color: L.primaryText, fontWeight:'500', lineHeight:18 },

  reason: { borderWidth:1, borderColor: L.border, borderRadius: L.radius.sm, padding:12, fontSize:14, color: L.ink, backgroundColor: zinc[50], minHeight:100, marginBottom:20 },

  submitBtn:         { backgroundColor: L.primary, borderRadius: L.radius.md, padding:16, alignItems:'center' },
  submitBtnDisabled: { backgroundColor: L.primaryDisabled },
  submitText:        { color:'#FFF', fontSize:16, fontWeight:'700' },

  emptyLeaves: { fontSize:13, color: L.faint, paddingVertical:8 },
  leaveItem: { flexDirection:'row', alignItems:'center', gap:12, paddingVertical:12, borderBottomWidth:1, borderBottomColor: L.borderSubtle },
  leaveType:  { fontSize:14, fontWeight:'700', color: L.ink },
  leaveDates: { fontSize:12, color: L.sub, marginTop:3 },
  leaveRight: { alignItems:'flex-end', gap:6 },
  statusChip:     { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius:6, paddingHorizontal:10, paddingVertical:3 },
  statusChipText: { fontSize:11, fontWeight:'700' },
  withdrawBtn: { borderWidth:1, borderColor: L.error.border, borderRadius:8, paddingHorizontal:10, paddingVertical:4, backgroundColor: L.error.bg },
  withdrawText: { fontSize:11, fontWeight:'700', color: L.error.fg },

  overlay: { flex:1, backgroundColor:'rgba(0,0,0,0.5)', justifyContent:'flex-end' },
  sheet: { backgroundColor: L.card, borderTopLeftRadius:24, borderTopRightRadius:24, padding:24, paddingTop:16 },
  sheetHandle:          { width:40, height:4, borderRadius:2, backgroundColor: L.border, alignSelf:'center', marginBottom:16 },
  sheetTitle:           { fontSize:16, fontWeight:'700', color: L.ink, marginBottom:12 },
  sheetOption:          { flexDirection:'row', justifyContent:'space-between', alignItems:'center', paddingVertical:14, borderBottomWidth:1, borderBottomColor: L.borderSubtle },
  sheetOptionText:      { fontSize:15, color:'#374151' },
  sheetOptionTextActive:{ color: L.primaryText, fontWeight:'700' },

  summaryOverlay: { flex:1, backgroundColor:'rgba(0,0,0,0.55)', justifyContent:'center', padding:24 },
  summaryCard:    { backgroundColor: L.card, borderRadius: L.radius.xl, padding:24, alignItems:'center' },
  successCircle:  { width:72, height:72, borderRadius:36, backgroundColor: L.success.bg, alignItems:'center', justifyContent:'center', marginBottom:12 },
  summaryTitle:    { fontSize:18, fontWeight:'800', color: L.ink, marginBottom:4 },
  summarySubtitle: { fontSize:13, color: L.sub, marginBottom:20 },

  summaryBox: { width:'100%', borderRadius: L.radius.md, borderWidth:1, borderColor: L.borderSubtle, marginBottom:20, overflow:'hidden' },
  summaryRow: { flexDirection:'row', justifyContent:'space-between', alignItems:'center', paddingVertical:12, paddingHorizontal:14 },
  divider:    { height:1, backgroundColor: L.borderSubtle },
  summaryLabel: { fontSize:13, color: L.sub, fontWeight:'500' },
  summaryValue: { fontSize:14, color: L.ink, fontWeight:'600' },

  typeBadge:     { backgroundColor: '#EEF2FF', borderRadius:8, paddingHorizontal:10, paddingVertical:4 },
  typeBadgeText: { color: L.secondary, fontWeight:'700', fontSize:12 },

  daysBadge: { backgroundColor: L.success.bg, borderRadius:8, paddingHorizontal:12, paddingVertical:4 },
  daysText:  { color: L.success.fg, fontWeight:'700', fontSize:14 },

  doneBtn:     { backgroundColor: L.primary, borderRadius: L.radius.md, paddingVertical:14, paddingHorizontal:48 },
  doneBtnText: { color:'#FFF', fontSize:16, fontWeight:'700' },
});
