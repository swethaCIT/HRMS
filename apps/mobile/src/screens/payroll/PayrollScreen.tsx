import React, { useMemo, useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  StatusBar, Modal, Alert,
} from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { payrollApi } from '../../services/api';
import Icon from '../../components/Icon';
import { L, blue, indigo, violet, zinc, chartPalette } from '../../data/luma';

/* ════════ Currency helper (Indian formatting) ════════ */
const inr = (n: number) => '₹' + n.toLocaleString('en-IN');

/* ════════ Donut chart (react-native-svg) ════════ */
interface Segment { label: string; value: number; color: string; }

function Donut({ segments, size = 168, stroke = 26 }: { segments: Segment[]; size?: number; stroke?: number }) {
  const radius = (size - stroke) / 2;
  const circ   = 2 * Math.PI * radius;
  const total  = segments.reduce((sum, s) => sum + s.value, 0);

  let offset = 0;
  return (
    <Svg width={size} height={size}>
      <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
        {/* track */}
        <Circle
          cx={size / 2} cy={size / 2} r={radius}
          stroke={zinc[100]} strokeWidth={stroke} fill="none"
        />
        {segments.map((seg, i) => {
          const frac = seg.value / total;
          const dash = frac * circ;
          const el = (
            <Circle
              key={i}
              cx={size / 2} cy={size / 2} r={radius}
              stroke={seg.color} strokeWidth={stroke} fill="none"
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
            />
          );
          offset += dash;
          return el;
        })}
      </G>
    </Svg>
  );
}

/* ════════ Data model ════════ */
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const YEARS  = [2026, 2025, 2024];

interface LineItem { label: string; amount: number; note?: string; }

interface PaySlip {
  month: number;        // 0-indexed
  year: number;
  status: 'Paid' | 'Processing';
  paidOn: string;
  earnings: LineItem[];
  deductions: LineItem[];
  employerContrib: LineItem[];
  /**
   * Optional on purpose: the payroll API carries no day-count breakdown, so
   * there is nothing real to show here. Absent means the section is hidden
   * rather than invented.
   */
  attendance?: PaySlipAttendance | null;
}

interface PaySlipAttendance {
  totalDays: number; paidDays: number; present: number; paidLeaves: number; lop: number; weekOffs: number;
}

/**
 * What the screen is currently able to show. There is deliberately no sample
 * payslip to fall back on: showing one on a failed/empty load would display a
 * complete, official-looking payslip that isn't the signed-in user's.
 */
type LoadState = 'loading' | 'ready' | 'empty' | 'error';

/** Salary history row (net pay per month), built from the employee's own payslips. */
interface HistoryRow { month: number; year: number; net: number; status: 'Paid' | 'Processing' }

const NOT_ON_FILE = 'Not on file';

/** Show only the last 4 of an account number, never the whole thing. */
const maskAccount = (last4?: string | null) => (last4 ? `•••••• ${last4}` : NOT_ON_FILE);

const fmtJoinDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : NOT_ON_FILE;

/* Chart palette in the reference sheet's role order: Primary, Secondary, Analytical, Positive, Warning… */
const DONUT_COLORS = chartPalette;

/* ════════════════════════════════════════════════════════ */
export default function PayrollScreen({ navigation }: any) {
  const employee = useSelector((st: RootState) => st.auth.employee);
  const [month, setMonth]       = useState(new Date().getMonth());
  const [year, setYear]         = useState(new Date().getFullYear());
  const [picker, setPicker]     = useState<null | 'month' | 'year'>(null);
  const [slip, setSlip]         = useState<PaySlip | null>(null);
  const [state, setState]       = useState<LoadState>('loading');
  const [history, setHistory]   = useState<HistoryRow[]>([]);
  const offline = state === 'error';

  /**
   * Identity and bank rows come from the signed-in user's own employee record.
   */
  const employeeDetails: [string, string][] = useMemo(() => [
    ['Name', `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim() || NOT_ON_FILE],
    ['Employee ID', employee?.employeeId ?? NOT_ON_FILE],
    ['Designation', employee?.designation ?? NOT_ON_FILE],
    ['Department', employee?.department ?? NOT_ON_FILE],
    ['Date of Joining', fmtJoinDate(employee?.dateOfJoining)],
    ['PAN', employee?.pan ?? NOT_ON_FILE],
    ['UAN', employee?.uan ?? NOT_ON_FILE],
  ], [employee]);

  const bankDetails: [string, string][] = useMemo(() => [
    ['Bank Name', employee?.bankName ?? NOT_ON_FILE],
    ['Account No.', maskAccount(employee?.bankLast4)],
  ], [employee]);

  // Pull the latest real payslip; rebuild the slip from the DB figures.
  useEffect(() => {
    if (!employee?.id) { setSlip(null); setHistory([]); setState('empty'); return; }
    (async () => {
      try {
        const { data } = await payrollApi.getByEmployee(employee.id);
        const rows: any[] = Array.isArray(data) ? data : data ? [data] : [];
        const p = rows[0];
        setHistory(
          rows.map((r: any) => ({
            month: (Number(r.month) || 1) - 1,
            year: Number(r.year) || new Date().getFullYear(),
            net: Number(r.netSalary) || 0,
            status: r.status === 'paid' ? ('Paid' as const) : ('Processing' as const),
          })),
        );
        if (p) {
          const n = (v: any) => Number(v) || 0;
          setSlip({
            month: (n(p.month) || 6) - 1,
            year: n(p.year) || 2026,
            status: p.status === 'paid' ? 'Paid' : 'Processing',
            paidOn: p.paymentDate ? new Date(p.paymentDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—',
            earnings: [
              { label: 'Basic Salary', amount: n(p.basicSalary) },
              { label: 'Allowances', amount: n(p.allowances) },
            ],
            deductions: [
              { label: 'Statutory Deductions', amount: n(p.deductions) },
              { label: 'Income Tax (TDS)', amount: n(p.tax) },
            ],
            employerContrib: [],
            attendance: null,
          });
          setMonth((n(p.month) || 6) - 1);
          setYear(n(p.year) || 2026);
          setState('ready');
        } else {
          setSlip(null);
          setState('empty');
        }
      } catch {
        setSlip(null);
        setHistory([]);
        setState('error');
      }
    })();
  }, [employee?.id]);

  const grossEarnings = useMemo(() => (slip?.earnings ?? []).reduce((s, e) => s + e.amount, 0), [slip]);
  const totalDeduct   = useMemo(() => (slip?.deductions ?? []).reduce((s, d) => s + d.amount, 0), [slip]);
  const netPay        = grossEarnings - totalDeduct;

  const donutSegments: Segment[] = (slip?.earnings ?? [])
    .filter(e => e.amount > 0)
    .map((e, i) => ({ label: e.label, value: e.amount, color: DONUT_COLORS[i % DONUT_COLORS.length] }));

  function download(fmt: 'PDF' | 'Excel') {
    Alert.alert(
      `Download ${fmt}`,
      `Payslip for ${MONTHS[month]} ${year} will be exported as ${fmt}.`,
      [{ text: 'OK' }],
    );
  }

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        {/* ── Header ── */}
        <View style={s.header}>
          <TouchableOpacity
            style={s.glassIconBtn}
            onPress={() => navigation?.canGoBack?.() && navigation.goBack()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Icon name="chevron-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={s.headerTitle}>Payslip</Text>
          <View style={s.headerActions}>
            <TouchableOpacity style={s.glassPillBtn} onPress={() => download('PDF')}>
              <Icon name="file-text" size={14} color="#FFFFFF" />
              <Text style={s.dlText}>PDF</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.glassPillBtn} onPress={() => download('Excel')}>
              <Icon name="download" size={14} color="#FFFFFF" />
              <Text style={s.dlText}>Export</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Month / Year filter ── */}
        <View style={s.filterRow}>
          <TouchableOpacity style={s.filterBox} onPress={() => setPicker('month')}>
            <Text style={s.filterLabel}>MONTH</Text>
            <View style={s.filterValRow}>
              <Text style={s.filterVal}>{MONTHS[month]}</Text>
              <Icon name="chevron-down" size={14} color="rgba(255,255,255,0.7)" />
            </View>
          </TouchableOpacity>
          <TouchableOpacity style={s.filterBox} onPress={() => setPicker('year')}>
            <Text style={s.filterLabel}>YEAR</Text>
            <View style={s.filterValRow}>
              <Text style={s.filterVal}>{year}</Text>
              <Icon name="chevron-down" size={14} color="rgba(255,255,255,0.7)" />
            </View>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>

        {!slip ? (
          /* Error is a real Warning-state status card (tint + icon + label), per the
             reference sheet's Status Components panel; loading/empty are transient
             and neutral, so they stay on the plain card surface. */
          state === 'error' ? (
            <View style={[s.blankCard, s.statusCardWarning]}>
              <Icon name="alert-triangle" size={22} color={L.warning.fg} />
              <Text style={[s.blankTitle, { color: L.warning.fg }]}>Could not load your payslip</Text>
              <Text style={s.blankBody}>We could not reach the server. Pull down or try again shortly — nothing below is your data until it loads.</Text>
            </View>
          ) : (
            <View style={s.blankCard}>
              <Text style={s.blankTitle}>{state === 'loading' ? 'Loading your payslip…' : 'No payslip yet'}</Text>
              <Text style={s.blankBody}>
                {state === 'loading' ? ' ' : 'Once payroll has been processed for you, your payslip will appear here.'}
              </Text>
            </View>
          )
        ) : (
        <>
        {/* ── Net Pay hero ── */}
        <View style={s.netCard}>
          <View style={s.netTop}>
            <View>
              <Text style={s.netLabel}>NET PAY · {MONTHS[slip.month].toUpperCase()} {slip.year}</Text>
              <Text style={s.netValue}>{inr(netPay)}</Text>
              <Text style={s.netSub}>Credited to {employee?.bankName ?? 'bank'} {maskAccount(employee?.bankLast4)} on {slip.paidOn}</Text>
            </View>
            {/* Was previously always styled green regardless of `slip.status` — a
                "Processing" payslip read as paid. The reference sheet's
                colorblind-safe status pattern (icon + color + label, never
                color alone) is applied here, keyed off the real status. */}
            <View style={[s.paidBadge, { backgroundColor: slip.status === 'Paid' ? L.success.bg : L.warning.bg }]}>
              <Icon name={slip.status === 'Paid' ? 'check' : 'clock'} size={11} color={slip.status === 'Paid' ? L.success.fg : L.warning.fg} strokeWidth={3} />
              <Text style={[s.paidText, { color: slip.status === 'Paid' ? L.success.fg : L.warning.fg }]}>{slip.status}</Text>
            </View>
          </View>
          <View style={s.netSplit}>
            <View style={s.netSplitItem}>
              <View style={s.netSplitHead}>
                <Icon name="chevron-up" size={12} color={L.success.solid} />
                <Text style={s.netSplitLabel}>Gross Earnings</Text>
              </View>
              <Text style={[s.netSplitVal, { color: L.success.fg }]}>{inr(grossEarnings)}</Text>
            </View>
            <View style={s.netSplitDivider} />
            <View style={s.netSplitItem}>
              <View style={s.netSplitHead}>
                <Icon name="chevron-down" size={12} color={L.error.solid} />
                <Text style={s.netSplitLabel}>Total Deductions</Text>
              </View>
              <Text style={[s.netSplitVal, { color: L.error.fg }]}>− {inr(totalDeduct)}</Text>
            </View>
          </View>
        </View>

        {/* ── Salary composition donut ── */}
        <View style={s.card}>
          <Text style={s.cardTitle}>SALARY COMPOSITION</Text>
          <View style={s.donutWrap}>
            <View style={s.donutChart}>
              <Donut segments={donutSegments} />
              <View style={s.donutCenter}>
                <Text style={s.donutCenterLabel}>Gross</Text>
                <Text style={s.donutCenterVal}>{inr(grossEarnings)}</Text>
              </View>
            </View>
            <View style={s.legend}>
              {donutSegments.map(seg => {
                const pct = Math.round((seg.value / grossEarnings) * 100);
                return (
                  <View key={seg.label} style={s.legendRow}>
                    <View style={[s.legendDot, { backgroundColor: seg.color }]} />
                    <Text style={s.legendLabel} numberOfLines={1}>{seg.label}</Text>
                    <Text style={s.legendPct}>{pct}%</Text>
                  </View>
                );
              })}
            </View>
          </View>
        </View>

        {/* ── Earnings ── */}
        <View style={s.card}>
          <View style={s.sectionHead}>
            <Text style={s.cardTitle}>EARNINGS</Text>
            <Text style={[s.sectionTotal, { color: L.success.fg }]}>{inr(grossEarnings)}</Text>
          </View>
          {slip.earnings.map(item => (
            <View key={item.label} style={s.lineRow}>
              <View style={s.lineLeft}>
                <Text style={s.lineLabel}>{item.label}</Text>
                {item.note && <Text style={s.lineNote}>{item.note}</Text>}
              </View>
              <Text style={s.lineAmount}>{inr(item.amount)}</Text>
            </View>
          ))}
        </View>

        {/* ── Deductions ── */}
        <View style={s.card}>
          <View style={s.sectionHead}>
            <Text style={s.cardTitle}>DEDUCTIONS</Text>
            <Text style={[s.sectionTotal, { color: L.error.fg }]}>− {inr(totalDeduct)}</Text>
          </View>
          {slip.deductions.map(item => (
            <View key={item.label} style={s.lineRow}>
              <View style={s.lineLeft}>
                <Text style={s.lineLabel}>{item.label}</Text>
                {item.note && <Text style={s.lineNote}>{item.note}</Text>}
              </View>
              <Text style={[s.lineAmount, { color: L.error.fg }]}>− {inr(item.amount)}</Text>
            </View>
          ))}
        </View>

        {/* ── Net pay summary strip ── */}
        <View style={s.netStrip}>
          <Text style={s.netStripLabel}>Net Pay (Gross − Deductions)</Text>
          <Text style={s.netStripVal}>{inr(netPay)}</Text>
        </View>

        {/* ── Employer contributions ── only when the API actually returns line
             items; it never has for a real payslip today, so this stays hidden
             rather than showing a fabricated PF/gratuity figure. */}
        {slip.employerContrib.length > 0 && (
          <View style={[s.card, { backgroundColor: L.success.bg, borderColor: L.success.border, borderWidth: 1 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="briefcase" size={15} color={L.success.fg} />
              <Text style={[s.cardTitle, { color: L.success.fg }]}>EMPLOYER CONTRIBUTIONS</Text>
            </View>
            <Text style={s.cardSubtitle}>Not deducted from your salary — added to your benefits on top of net pay</Text>
            {slip.employerContrib.map(item => (
              <View key={item.label} style={s.lineRow}>
                <Text style={s.lineLabel}>{item.label}</Text>
                <Text style={s.lineAmount}>{inr(item.amount)}</Text>
              </View>
            ))}
          </View>
        )}

        {/* ── Attendance ── only when payroll actually carries the day counts.
             The API has no such fields today, so this stays hidden rather than
             showing a fixed figure as if it were this person's attendance. */}
        {slip.attendance && (
          <View style={s.card}>
            <Text style={s.cardTitle}>ATTENDANCE (THIS CYCLE)</Text>
            <View style={s.attGrid}>
              {[
                { label: 'Paid Days',   value: slip.attendance.paidDays,  color: blue[500] },
                { label: 'Present',     value: slip.attendance.present,   color: L.success.solid },
                { label: 'Paid Leaves', value: slip.attendance.paidLeaves, color: violet[500] },
                { label: 'LOP Days',    value: slip.attendance.lop,       color: L.error.solid },
                { label: 'Week-offs',   value: slip.attendance.weekOffs,  color: L.warning.solid },
                { label: 'Total Days',  value: slip.attendance.totalDays, color: zinc[500] },
              ].map(a => (
                <View key={a.label} style={s.attCell}>
                  <Text style={[s.attValue, { color: a.color }]}>{a.value}</Text>
                  <Text style={s.attLabel}>{a.label}</Text>
                </View>
              ))}
            </View>
          </View>
        )}
        </>
        )}

        {/* ── Employee details ── (from the signed-in user's own record). */}
        <View style={s.card}>
          <Text style={s.cardTitle}>EMPLOYEE DETAILS</Text>
          {employeeDetails.map(([k, v]) => (
            <View key={k} style={s.kvRow}>
              <Text style={s.kvKey}>{k}</Text>
              <Text style={s.kvVal}>{v}</Text>
            </View>
          ))}
        </View>

        {/* ── Bank details ── */}
        <View style={s.card}>
          <Text style={s.cardTitle}>BANK DETAILS</Text>
          {bankDetails.map(([k, v]) => (
            <View key={k} style={s.kvRow}>
              <Text style={s.kvKey}>{k}</Text>
              <Text style={s.kvVal}>{v}</Text>
            </View>
          ))}
          {!employee?.bankName && (
            <Text style={s.kvNote}>
              Bank details are not on file. Ask HR to add them to your profile.
            </Text>
          )}
        </View>

        {/* ── Salary history ── */}
        <View style={s.card}>
          <Text style={s.cardTitle}>SALARY HISTORY</Text>
          {history.length === 0 && (
            <Text style={s.kvNote}>
              {offline ? 'Could not load your payslip history.' : 'No earlier payslips on record yet.'}
            </Text>
          )}
          {history.map(h => (
            <TouchableOpacity
              key={`${h.month}-${h.year}`}
              style={s.histRow}
              activeOpacity={0.7}
              onPress={() => { setMonth(h.month); setYear(h.year); }}
            >
              <View>
                <Text style={s.histMonth}>{MONTHS[h.month]} {h.year}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 }}>
                  <View style={[s.histDot, { backgroundColor: h.status === 'Paid' ? L.success.solid : L.warning.solid }]} />
                  <Text style={[s.histStatus, { color: h.status === 'Paid' ? L.success.fg : L.warning.fg }]}>{h.status}</Text>
                </View>
              </View>
              <View style={s.histRight}>
                <Text style={s.histNet}>{inr(h.net)}</Text>
                <Icon name="chevron-right" size={16} color={zinc[300]} />
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {/* ── Download buttons ── */}
        <View style={s.downloadRow}>
          <TouchableOpacity style={[s.downloadBtn, s.pdfBtn]} onPress={() => download('PDF')}>
            <Icon name="download" size={16} color="#FFFFFF" />
            <Text style={s.downloadText}>Download PDF</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.downloadBtn, s.excelBtn]} onPress={() => download('Excel')}>
            <Icon name="file-text" size={16} color={L.success.fg} />
            <Text style={[s.downloadText, { color: L.success.fg }]}>Export Excel</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* ── Month / Year picker ── */}
      <Modal visible={picker !== null} transparent animationType="slide">
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setPicker(null)}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <Text style={s.sheetTitle}>Select {picker === 'month' ? 'Month' : 'Year'}</Text>
            <ScrollView style={{ maxHeight: 320 }}>
              {(picker === 'month' ? MONTHS.map((m, i) => ({ label: m, val: i })) : YEARS.map(y => ({ label: String(y), val: y }))).map(opt => {
                const active = picker === 'month' ? opt.val === month : opt.val === year;
                return (
                  <TouchableOpacity
                    key={opt.label}
                    style={s.sheetOption}
                    onPress={() => {
                      picker === 'month' ? setMonth(opt.val) : setYear(opt.val);
                      setPicker(null);
                    }}
                  >
                    <Text style={[s.sheetOptionText, active && s.sheetOptionActive]}>{opt.label}</Text>
                    {active && <Icon name="check" size={16} color={L.primaryText} strokeWidth={3} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  /* header */
  header: {
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  glassIconBtn: {
    width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
  },
  headerTitle:   { flex: 1, fontSize: 20, fontWeight: '700', color: '#FFF', marginLeft: 8 },
  headerActions: { flexDirection: 'row', gap: 8 },
  glassPillBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
    borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
  },
  dlText: { fontSize: 12, color: '#FFF', fontWeight: '600' },

  /* filter */
  filterRow: {
    flexDirection: 'row', gap: 12,
    paddingHorizontal: 16, paddingBottom: 18,
  },
  filterBox: {
    flex: 1, backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
    borderRadius: L.radius.sm, padding: 12,
  },
  filterLabel:  { fontSize: 10, color: 'rgba(255,255,255,0.65)', fontWeight: '700', letterSpacing: 0.6, marginBottom: 4 },
  filterValRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  filterVal:    { fontSize: 15, color: '#FFF', fontWeight: '700' },

  scroll: { flex: 1 },

  /* empty / error state */
  blankCard: { backgroundColor: L.card, borderRadius: L.radius.lg, padding: 20, marginHorizontal: 16, marginTop: 16, alignItems: 'center', gap: 6 },
  blankTitle: { fontSize: 15, fontWeight: '700', color: L.ink, textAlign: 'center' },
  blankBody: { fontSize: 13, color: L.sub, textAlign: 'center', lineHeight: 19 },
  /* Status-component tint (Warning role) for the error state, per the reference sheet. */
  statusCardWarning: { backgroundColor: L.warning.bg, borderWidth: 1, borderColor: L.warning.border },

  /* net hero */
  netCard: {
    backgroundColor: L.card, margin: 16, marginBottom: 12,
    borderRadius: L.radius.lg, padding: 18,
    ...L.shadowMedium,
  },
  netTop:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  netLabel: { fontSize: 11, color: L.faint, fontWeight: '700', letterSpacing: 0.6 },
  netValue: { fontSize: 32, fontWeight: '800', color: L.ink, marginTop: 4 },
  netSub:   { fontSize: 12.5, color: L.sub, marginTop: 4 },
  paidBadge:{ flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  paidText: { fontSize: 11, fontWeight: '800' },
  netSplit: {
    flexDirection: 'row', alignItems: 'center',
    marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: L.borderSubtle,
  },
  netSplitItem:    { flex: 1 },
  netSplitHead:    { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  netSplitDivider: { width: 1, height: 36, backgroundColor: L.borderSubtle },
  netSplitLabel:   { fontSize: 12, color: L.sub },
  netSplitVal:     { fontSize: 17, fontWeight: '700' },

  /* generic card */
  card: {
    backgroundColor: L.card, marginHorizontal: 16, marginBottom: 12,
    borderRadius: L.radius.lg, padding: 16,
    ...L.shadowMedium,
  },
  cardTitle:    { fontSize: 12, fontWeight: '700', color: '#374151', letterSpacing: 0.8 },
  cardSubtitle: { fontSize: 11, color: L.faint, marginTop: 4, marginBottom: 4 },

  sectionHead:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  sectionTotal: { fontSize: 14, fontWeight: '800' },

  /* donut */
  donutWrap:  { flexDirection: 'row', alignItems: 'center', marginTop: 14 },
  donutChart: { width: 168, height: 168, alignItems: 'center', justifyContent: 'center' },
  donutCenter:{ position: 'absolute', alignItems: 'center' },
  donutCenterLabel: { fontSize: 11, color: L.faint, fontWeight: '600' },
  donutCenterVal:   { fontSize: 16, fontWeight: '800', color: L.ink },
  legend:     { flex: 1, paddingLeft: 16, gap: 10 },
  legendRow:  { flexDirection: 'row', alignItems: 'center' },
  legendDot:  { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  legendLabel:{ flex: 1, fontSize: 12, color: '#374151', fontWeight: '500' },
  legendPct:  { fontSize: 12, color: L.ink, fontWeight: '700' },

  /* line items */
  lineRow:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  lineLeft:   { flex: 1 },
  lineLabel:  { fontSize: 14, color: L.ink, fontWeight: '500' },
  lineNote:   { fontSize: 11, color: L.faint, marginTop: 2 },
  lineAmount: { fontSize: 14, fontWeight: '700', color: L.ink },

  /* net strip */
  netStrip: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: indigo[900], marginHorizontal: 16, marginBottom: 12,
    borderRadius: L.radius.md, paddingVertical: 14, paddingHorizontal: 16,
  },
  netStripLabel: { fontSize: 13, color: 'rgba(255,255,255,0.8)', fontWeight: '500' },
  netStripVal:   { fontSize: 20, fontWeight: '800', color: '#FFF' },

  /* attendance */
  attGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 },
  attCell: { width: '33.33%', alignItems: 'center', paddingVertical: 12 },
  attValue: { fontSize: 22, fontWeight: '800' },
  attLabel: { fontSize: 11, color: L.sub, marginTop: 4 },

  /* key-value */
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  kvKey: { fontSize: 13, color: L.sub },
  kvVal: { fontSize: 13, color: L.ink, fontWeight: '600' },
  kvNote: { fontSize: 11.5, color: L.faint, marginTop: 8, lineHeight: 16 },

  /* history */
  histRow:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F9FAFB' },
  histMonth:  { fontSize: 14, fontWeight: '600', color: L.ink },
  histDot:    { width: 6, height: 6, borderRadius: 3 },
  histStatus: { fontSize: 11, fontWeight: '600' },
  histRight:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
  histNet:    { fontSize: 15, fontWeight: '700', color: L.ink },

  /* download buttons */
  downloadRow: { flexDirection: 'row', gap: 12, marginHorizontal: 16, marginTop: 4 },
  downloadBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: L.radius.md, paddingVertical: 15 },
  pdfBtn:      { backgroundColor: L.primary },
  excelBtn:    { backgroundColor: L.success.bg, borderWidth: 1, borderColor: L.success.border },
  downloadText:{ fontSize: 14, fontWeight: '700', color: '#FFF' },

  /* picker sheet */
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet:   { backgroundColor: L.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingTop: 16 },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: L.border, alignSelf: 'center', marginBottom: 16 },
  sheetTitle:  { fontSize: 16, fontWeight: '700', color: L.ink, marginBottom: 8 },
  sheetOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  sheetOptionText:   { fontSize: 15, color: '#374151' },
  sheetOptionActive: { color: L.primaryText, fontWeight: '700' },
});
