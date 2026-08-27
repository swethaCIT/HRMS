import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
  TextInput, Alert, ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { T, avatarColor, initialsOf } from '../../data/managerData';
import { employeeApi, payrollApi, userApi, fetchAllEmployees } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import Icon from '../../components/Icon';
import { L, blue } from '../../data/luma';

/**
 * Everything an administrator can do to one person, in one place: promote or
 * retitle them, move them between departments, change their grade, work
 * location and mode, reassign their reporting line, change their employment
 * status, change their system role and access, and set their pay for a month.
 *
 * Each section saves on its own. A promotion that also changes department and
 * grade is one save; setting salary is a separate, explicit action because it
 * creates a payroll record rather than editing a field.
 */

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
// These must match the backend enums exactly (EmploymentType /
// EmploymentStatus in employees/entities/employee.entity.ts) — the global
// ValidationPipe rejects anything else with a 400, and 'full-time' with a
// hyphen is NOT a valid value.
const EMPLOYMENT_TYPES: { value: string; label: string }[] = [
  { value: 'full_time', label: 'Full time' },
  { value: 'part_time', label: 'Part time' },
  { value: 'contract',  label: 'Contract' },
  { value: 'intern',    label: 'Intern' },
];
const STATUSES: { value: string; label: string }[] = [
  { value: 'active',     label: 'Active' },
  { value: 'on_leave',   label: 'On leave' },
  { value: 'resigned',   label: 'Resigned' },
  { value: 'terminated', label: 'Terminated' },
];
const WORK_MODES = ['Office', 'Hybrid', 'Remote'];
const ROLES = ['employee', 'manager', 'hr', 'admin'];

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export default function EmployeeAdminDetailScreen({ navigation, route }: any) {
  const employeeId: string = route?.params?.employeeId;

  const [emp, setEmp] = useState<any>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [payslips, setPayslips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Position / org placement
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [grade, setGrade] = useState('');
  const [workLocation, setWorkLocation] = useState('');
  const [workMode, setWorkMode] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [status, setStatus] = useState('');
  const [reportingManager, setReportingManager] = useState('');
  const [managerId, setManagerId] = useState<string | undefined>(undefined);

  // Pay
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [basicSalary, setBasicSalary] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await employeeApi.getOne(employeeId);
      setEmp(data);
      setDesignation(data.designation ?? '');
      setDepartment(data.department ?? '');
      setGrade(data.grade ?? '');
      setWorkLocation(data.workLocation ?? '');
      setWorkMode(data.workMode ?? '');
      setEmploymentType(data.employmentType ?? '');
      setStatus(data.status ?? '');
      setReportingManager(data.reportingManager ?? '');
      setManagerId(data.managerId ?? undefined);
      setError(null);
      try {
        const p = await payrollApi.getByEmployee(employeeId);
        setPayslips(Array.isArray(p.data) ? p.data : []);
      } catch { setPayslips([]); }
    } catch (e: any) {
      setError(getErrorMessage(e, 'Could not load this employee.'));
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    fetchAllEmployees()
      .then((rows) => setPeople(rows.map((e: any) => ({
        id: e.id,
        name: `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || e.employeeId,
      }))))
      .catch(() => setPeople([]));
  }, []);

  const name = useMemo(
    () => `${emp?.firstName ?? ''} ${emp?.lastName ?? ''}`.trim() || emp?.employeeId || 'Employee',
    [emp],
  );

  /** One PATCH for the whole position block — a promotion is rarely one field. */
  const savePosition = async () => {
    setBusy(true);
    try {
      await employeeApi.update(employeeId, {
        designation: designation.trim() || undefined,
        department: department.trim() || undefined,
        grade: grade.trim() || undefined,
        workLocation: workLocation.trim() || undefined,
        workMode: workMode.trim() || undefined,
        employmentType: employmentType || undefined,
        status: status || undefined,
        reportingManager: reportingManager.trim() || undefined,
        managerId: managerId || undefined,
      });
      await load();
      Alert.alert('Saved', `${name}'s record has been updated.`);
    } catch (e: any) {
      Alert.alert('Not saved', getErrorMessage(e, 'Nothing was changed on the server.'));
    } finally {
      setBusy(false);
    }
  };

  const changeRole = (next: string) => {
    if (!emp?.user?.id) return Alert.alert('No account', 'This employee has no linked user account, so they have no role to change.');
    Alert.alert('Change role', `Make ${name} a ${next}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Change', onPress: async () => {
          setBusy(true);
          try {
            await userApi.setRole(emp.user.id, next);
            await load();
            Alert.alert('Role changed', `${name} is now ${next}.`);
          } catch (e: any) {
            Alert.alert('Role not changed', getErrorMessage(e, `${name} is still ${emp.user.role}.`));
          } finally { setBusy(false); }
        },
      },
    ]);
  };

  const toggleAccess = () => {
    if (!emp?.user?.id) return Alert.alert('No account', 'This employee has no linked user account.');
    const next = !emp.user.isActive;
    Alert.alert(next ? 'Enable access' : 'Disable access', `${next ? 'Restore' : 'Revoke'} sign-in for ${name}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: next ? 'Enable' : 'Disable', style: next ? 'default' : 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await userApi.setActive(emp.user.id, next);
            await load();
          } catch (e: any) {
            Alert.alert('Not changed', getErrorMessage(e, 'Their access is unchanged.'));
          } finally { setBusy(false); }
        },
      },
    ]);
  };

  const setPay = async () => {
    const amount = Number(basicSalary);
    if (!Number.isFinite(amount) || amount <= 0) {
      return Alert.alert('Enter a salary', 'Basic salary must be a number greater than zero.');
    }
    setBusy(true);
    try {
      await payrollApi.generate({ employeeId, month, year, basicSalary: amount });
      setBasicSalary('');
      await load();
      Alert.alert('Salary set', `${MONTHS[month - 1]} ${year} payroll created for ${name} at ${inr(amount)} basic.`);
    } catch (e: any) {
      // 409 is the specific, likely case: this month already has a payslip.
      const msg = e?.response?.status === 409
        ? `${MONTHS[month - 1]} ${year} already has a payslip for ${name}. Pick another month.`
        : getErrorMessage(e, 'The payroll record was not created.');
      Alert.alert('Not created', msg);
    } finally {
      setBusy(false);
    }
  };

  const markPaid = (p: any) => {
    Alert.alert('Mark as paid', `Mark ${MONTHS[(p.month ?? 1) - 1]} ${p.year} as paid?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark paid', onPress: async () => {
          setBusy(true);
          try { await payrollApi.markPaid(p.id); await load(); }
          catch (e: any) { Alert.alert('Not updated', getErrorMessage(e, 'The payslip is unchanged.')); }
          finally { setBusy(false); }
        },
      },
    ]);
  };

  const pickManager = () => {
    const options = people.filter((p) => p.id !== employeeId);
    if (!options.length) return Alert.alert('No one to pick', 'The employee list could not be loaded.');
    const PAGE = 8;
    const show = (start: number) => {
      const slice = options.slice(start, start + PAGE);
      const more = start + PAGE < options.length;
      Alert.alert('Reports to', more ? `Showing ${start + 1}-${start + slice.length} of ${options.length}` : undefined, [
        ...slice.map((p) => ({ text: p.name, onPress: () => { setManagerId(p.id); setReportingManager(p.name); } })),
        ...(more ? [{ text: `More (${options.length - start - PAGE} left)…`, onPress: () => show(start + PAGE) }] : []),
        { text: 'Clear', style: 'destructive' as const, onPress: () => { setManagerId(undefined); setReportingManager(''); } },
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    };
    show(0);
  };

  if (loading) {
    return <View style={[st.root, st.center]}><ActivityIndicator color={T.primary} /></View>;
  }
  if (error || !emp) {
    return (
      <View style={[st.root, st.center, { paddingHorizontal: 32 }]}>
        <Text style={st.emptyTitle}>Could not load this employee</Text>
        <Text style={st.emptyBody}>{error}</Text>
        <TouchableOpacity style={st.primaryBtn} onPress={() => navigation?.goBack()}>
          <Text style={st.primaryBtnTx}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={st.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />
      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.header}>
        <View style={st.headerRow}>
          <TouchableOpacity style={st.back} onPress={() => navigation?.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Icon name="chevron-left" size={19} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={[st.avatar, { backgroundColor: avatarColor(name) }]}>
            <Text style={st.avatarTx}>{initialsOf(name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={st.hTitle}>{name}</Text>
            <Text style={st.hSub}>{emp.employeeId}{emp.user?.email ? ` · ${emp.user.email}` : ''}</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView style={st.scroll} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">

        {/* ── Position ── */}
        <View style={st.card}>
          <Text style={st.cardTitle}>POSITION</Text>
          <Text style={st.cardHint}>Promotions, retitles and transfers. Saved together.</Text>

          <Field label="Designation" value={designation} onChange={setDesignation} placeholder="e.g. Senior Engineer" />
          <Field label="Department" value={department} onChange={setDepartment} placeholder="e.g. Engineering" />
          <Field label="Grade" value={grade} onChange={setGrade} placeholder="e.g. L4" />

          <Text style={st.label}>Reports to</Text>
          <TouchableOpacity style={st.picker} onPress={pickManager} activeOpacity={0.8}>
            <Text style={[st.pickerTx, !reportingManager && { color: T.faint }]}>
              {reportingManager || 'Not set · tap to choose'}
            </Text>
          </TouchableOpacity>

          <Chips label="Work mode" options={WORK_MODES} value={workMode} onPick={setWorkMode} />
          <Field label="Work location" value={workLocation} onChange={setWorkLocation} placeholder="e.g. Bengaluru" />
          <Chips label="Employment type" options={EMPLOYMENT_TYPES} value={employmentType} onPick={setEmploymentType} />
          <Chips label="Employment status" options={STATUSES} value={status} onPick={setStatus} />

          <TouchableOpacity style={[st.primaryBtn, busy && st.btnDisabled]} onPress={savePosition} disabled={busy} activeOpacity={0.85}>
            {busy ? <ActivityIndicator color="#FFF" /> : <Text style={st.primaryBtnTx}>Save position</Text>}
          </TouchableOpacity>
        </View>

        {/* ── Access ── */}
        <View style={st.card}>
          <Text style={st.cardTitle}>SYSTEM ACCESS</Text>
          {emp.user ? (
            <>
              <Text style={st.cardHint}>
                Currently <Text style={st.strong}>{emp.user.role}</Text> · sign-in {emp.user.isActive ? 'enabled' : 'disabled'}
              </Text>
              <Text style={st.label}>Role</Text>
              <View style={st.chipRow}>
                {ROLES.map((r) => (
                  <TouchableOpacity
                    key={r}
                    style={[st.chip, emp.user.role === r && st.chipOn]}
                    onPress={() => emp.user.role !== r && changeRole(r)}
                    disabled={busy}
                    activeOpacity={0.85}
                  >
                    <Text style={[st.chipTx, emp.user.role === r && st.chipTxOn]}>{r}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                style={[st.secondaryBtn, emp.user.isActive && st.dangerBtn, busy && st.btnDisabled]}
                onPress={toggleAccess}
                disabled={busy}
                activeOpacity={0.85}
              >
                <Text style={[st.secondaryBtnTx, emp.user.isActive && st.dangerBtnTx]}>
                  {emp.user.isActive ? 'Disable sign-in' : 'Enable sign-in'}
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <Text style={st.cardHint}>
              No linked user account, so this person cannot sign in and has no role.
            </Text>
          )}
        </View>

        {/* ── Salary ── */}
        <View style={st.card}>
          <Text style={st.cardTitle}>SALARY</Text>
          <Text style={st.cardHint}>
            Creates the payroll record for one month. One payslip per month — re-run for a different month.
          </Text>

          <Text style={st.label}>Month</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chipRowScroll}>
            {MONTHS.map((m, i) => (
              <TouchableOpacity key={m} style={[st.chip, month === i + 1 && st.chipOn]} onPress={() => setMonth(i + 1)} activeOpacity={0.85}>
                <Text style={[st.chipTx, month === i + 1 && st.chipTxOn]}>{m.slice(0, 3)}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={st.row2}>
            <View style={{ flex: 1 }}>
              <Text style={st.label}>Year</Text>
              <TextInput style={st.input} value={String(year)} onChangeText={(v) => setYear(Number(v.replace(/[^0-9]/g, '')) || 0)} keyboardType="number-pad" maxLength={4} />
            </View>
            <View style={{ flex: 2 }}>
              <Text style={st.label}>Basic salary (monthly)</Text>
              <TextInput style={st.input} value={basicSalary} onChangeText={(v) => setBasicSalary(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="e.g. 50000" placeholderTextColor={T.faint} />
            </View>
          </View>

          <TouchableOpacity style={[st.primaryBtn, busy && st.btnDisabled]} onPress={setPay} disabled={busy} activeOpacity={0.85}>
            {busy ? <ActivityIndicator color="#FFF" /> : <Text style={st.primaryBtnTx}>Set salary for {MONTHS[month - 1]} {year}</Text>}
          </TouchableOpacity>

          {payslips.length > 0 && (
            <>
              <Text style={[st.label, { marginTop: 18 }]}>Existing payslips</Text>
              {payslips.slice(0, 8).map((p) => (
                <View key={p.id} style={st.payRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={st.payMonth}>{MONTHS[(p.month ?? 1) - 1]} {p.year}</Text>
                    <Text style={st.payMeta}>Basic {inr(p.basicSalary)} · Net {inr(p.netSalary)}</Text>
                  </View>
                  {p.status === 'paid' ? (
                    <View style={[st.badge, { backgroundColor: T.green.bg }]}>
                      <Text style={[st.badgeTx, { color: T.green.fg }]}>PAID</Text>
                    </View>
                  ) : (
                    <TouchableOpacity style={st.payBtn} onPress={() => markPaid(p)} disabled={busy} activeOpacity={0.85}>
                      <Text style={st.payBtnTx}>Mark paid</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <>
      <Text style={st.label}>{label}</Text>
      <TextInput style={st.input} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={T.faint} />
    </>
  );
}

type ChipOption = string | { value: string; label: string };
function Chips({ label, options, value, onPick }: { label: string; options: ChipOption[]; value: string; onPick: (v: string) => void }) {
  const norm = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  return (
    <>
      <Text style={st.label}>{label}</Text>
      <View style={st.chipRow}>
        {norm.map((o) => (
          <TouchableOpacity key={o.value} style={[st.chip, value === o.value && st.chipOn]} onPress={() => onPick(o.value)} activeOpacity={0.85}>
            <Text style={[st.chipTx, value === o.value && st.chipTxOn]}>{o.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },
  center: { alignItems: 'center', justifyContent: 'center', gap: 8 },
  header: { paddingTop: 48, paddingBottom: 16, paddingHorizontal: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  back: { width: 34, height: 34, borderRadius: 17, backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  avatarTx: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  hTitle: { color: '#FFF', fontSize: 17, fontWeight: '800' },
  hSub: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 2 },

  scroll: { flex: 1 },
  card: { backgroundColor: T.card, marginHorizontal: 16, marginTop: 14, borderRadius: 14, padding: 16 },
  cardTitle: { fontSize: 12, fontWeight: '800', color: T.faint, letterSpacing: 0.8 },
  cardHint: { fontSize: 12.5, color: T.sub, marginTop: 4, lineHeight: 18 },
  strong: { fontWeight: '700', color: T.ink },

  label: { fontSize: 12, fontWeight: '700', color: T.sub, marginTop: 14, marginBottom: 6 },
  input: {
    backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: T.line, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: T.ink,
  },
  picker: {
    backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: T.line, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 12,
  },
  pickerTx: { fontSize: 14, color: T.ink },
  row2: { flexDirection: 'row', gap: 12 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipRowScroll: { gap: 8, paddingVertical: 2 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#F3F4F6' },
  chipOn: { backgroundColor: T.primary },
  chipTx: { fontSize: 12.5, fontWeight: '600', color: T.sub },
  chipTxOn: { color: '#FFF' },

  primaryBtn: { backgroundColor: T.primary, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 18 },
  primaryBtnTx: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  secondaryBtn: { backgroundColor: '#F3F4F6', borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 16 },
  secondaryBtnTx: { color: T.ink, fontSize: 13.5, fontWeight: '700' },
  dangerBtn: { backgroundColor: T.red.bg },
  dangerBtnTx: { color: T.red.fg },
  btnDisabled: { opacity: 0.6 },

  payRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: T.line },
  payMonth: { fontSize: 14, fontWeight: '700', color: T.ink },
  payMeta: { fontSize: 12, color: T.sub, marginTop: 2 },
  payBtn: { backgroundColor: T.primary, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  payBtnTx: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeTx: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  emptyTitle: { fontSize: 15, fontWeight: '700', color: T.ink, textAlign: 'center' },
  emptyBody: { fontSize: 13, color: T.sub, textAlign: 'center', lineHeight: 19 },
});
