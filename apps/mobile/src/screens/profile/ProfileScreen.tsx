import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar, Alert, Linking,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector, useDispatch } from 'react-redux';
import { RootState, AppDispatch, clearUserData } from '../../store';
import { logout } from '../../store/slices/authSlice';
import { documentApi } from '../../services/api';
import { initialsOf } from '../../data/managerData';
import Icon from '../../components/Icon';
import { L, blue, zinc } from '../../data/luma';

const ROLE_LABEL: Record<string, string> = {
  admin: 'Administrator', hr: 'HR Manager', manager: 'Team Manager', employee: 'Employee', finance: 'Finance',
};

const titleCase = (s?: string) =>
  (s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || '—';

function fmtDate(d?: string) {
  if (!d) return '—';
  try { return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return '—'; }
}
/** Years/months since joining, plus how far out the next work-anniversary is — both derived from the one real `dateOfJoining` field. */
function tenureInfo(d?: string) {
  if (!d) return null;
  const start = new Date(d);
  if (Number.isNaN(start.getTime())) return null;
  const now = new Date();
  const months = Math.max(0, (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth()) - (now.getDate() < start.getDate() ? 1 : 0));
  const y = Math.floor(months / 12), m = months % 12;
  let next = new Date(now.getFullYear(), start.getMonth(), start.getDate());
  if (next.getTime() < now.setHours(0, 0, 0, 0)) next = new Date(now.getFullYear() + 1, start.getMonth(), start.getDate());
  const daysToNext = Math.round((next.getTime() - now.getTime()) / 86400000);
  const monthsToNext = Math.round(daysToNext / 30);
  return { label: `${y ? `${y}y ` : ''}${m}mo`, anniversaryIn: monthsToNext <= 0 ? 'this month' : monthsToNext === 1 ? '1 month' : `${monthsToNext} months` };
}

type TabKey = 'overview' | 'job' | 'personal' | 'docs';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' }, { key: 'job', label: 'Job' },
  { key: 'personal', label: 'Personal' }, { key: 'docs', label: 'Docs' },
];

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={st.detailRow}>
      <Text style={st.detailK}>{label}</Text>
      <Text style={st.detailV}>{value}</Text>
    </View>
  );
}

export default function ProfileScreen({ navigation }: any) {
  const { user, employee } = useSelector((s: RootState) => s.auth);
  const dispatch = useDispatch<AppDispatch>();
  const [tab, setTab] = useState<TabKey>('overview');
  const [docCount, setDocCount] = useState<number | null>(null);

  useEffect(() => {
    if (!employee?.id) return;
    documentApi.byEmployee(employee.id)
      .then(({ data }) => setDocCount(Array.isArray(data) ? data.length : null))
      .catch(() => setDocCount(null));
  }, [employee?.id]);

  const fullName = employee
    ? `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim()
    : (user?.email?.split('@')[0] || 'User').replace(/\./g, ' ');
  const statusActive = (employee?.status ?? 'active') === 'active';
  const tenure = tenureInfo(employee?.dateOfJoining);

  const soon = (what: string) => Alert.alert(what, 'This section is coming soon.');
  const confirmLogout = () =>
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => { dispatch(logout()); clearUserData(); },
      },
    ]);

  return (
    <View style={st.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={st.headerTop}>
          {navigation?.canGoBack?.() ? (
            <TouchableOpacity style={st.glassIconBtn} onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Icon name="chevron-left" size={19} color="#FFFFFF" />
            </TouchableOpacity>
          ) : <View style={{ width: 36 }} />}
          <View style={{ width: 36 }} />
        </View>

        <View style={st.headerBody}>
          <View style={st.avatarWrap}>
            <View style={st.avatar}><Text style={st.avatarTx}>{initialsOf(fullName)}</Text></View>
            <View style={[st.statusDot, { backgroundColor: statusActive ? L.success.solid : zinc[400] }]} />
          </View>
          <Text style={st.name}>{fullName}</Text>
          {!!(employee?.designation || employee?.department) && (
            <Text style={st.subtitle}>
              {employee?.designation || 'Employee'}{employee?.department ? ` · ${employee.department}` : ''}
            </Text>
          )}
          <View style={st.badgeRow}>
            <View style={st.roleBadge}><Text style={st.roleTx}>{ROLE_LABEL[user?.role || 'employee'] ?? 'Employee'}</Text></View>
            {!!employee?.employeeId && (
              <View style={st.idBadge}><Icon name="tag" size={11} color="#FFF" /><Text style={st.idTx}>{employee.employeeId}</Text></View>
            )}
            <View style={st.statusBadge}>
              <Icon name={statusActive ? 'check' : 'x'} size={10} color="#FFF" strokeWidth={3} />
              <Text style={st.statusTx}>{statusActive ? 'Active' : titleCase(employee?.status)}</Text>
            </View>
          </View>
        </View>

        <View style={st.tabBar}>
          {TABS.map((t) => (
            <TouchableOpacity key={t.key} style={st.tabItem} onPress={() => setTab(t.key)}>
              <Text style={[st.tabText, tab === t.key && st.tabTextActive]}>{t.label}</Text>
              {tab === t.key && <View style={st.tabIndicator} />}
            </TouchableOpacity>
          ))}
        </View>
      </LinearGradient>

      <ScrollView style={st.body} contentContainerStyle={{ padding: 16, paddingBottom: 28 }} showsVerticalScrollIndicator={false}>

        {/* ── Overview ── */}
        {tab === 'overview' && (
          <>
            <View style={st.card}>
              {!!employee?.department && <Row label="Team" value={employee.department} />}
              {!!employee?.reportingManager && <Row label="Reports to" value={employee.reportingManager} />}
              {!!employee?.workMode && <Row label="Work mode" value={employee.workMode} />}
            </View>

            {tenure && (
              <View style={st.tenureCard}>
                <Text style={st.tenureBig}>{tenure.label} <Text style={st.tenureSmall}>at the company</Text></Text>
                <Text style={st.tenureSub}>
                  Joined {fmtDate(employee?.dateOfJoining)} · <Text style={st.tenureLink}>Next anniversary in {tenure.anniversaryIn}</Text>
                </Text>
              </View>
            )}

            <Text style={st.sectionTitle}>CONTACT</Text>
            <View style={st.contactRow}>
              <TouchableOpacity style={st.contactBtn} onPress={() => employee?.phone && Linking.openURL(`tel:${employee.phone.replace(/\s/g, '')}`)} disabled={!employee?.phone}>
                <View style={[st.contactIcon, !employee?.phone && st.contactIconOff]}><Icon name="user" size={18} color={employee?.phone ? L.primaryText : zinc[400]} /></View>
                <Text style={st.contactLabel}>Call</Text>
              </TouchableOpacity>
              <TouchableOpacity style={st.contactBtn} onPress={() => user?.email && Linking.openURL(`mailto:${user.email}`)}>
                <View style={st.contactIcon}><Icon name="inbox" size={18} color={L.primaryText} /></View>
                <Text style={st.contactLabel}>Email</Text>
              </TouchableOpacity>
              <TouchableOpacity style={st.contactBtn} onPress={() => soon('Messaging')}>
                <View style={st.contactIcon}><Icon name="megaphone" size={18} color={L.primaryText} /></View>
                <Text style={st.contactLabel}>Message</Text>
              </TouchableOpacity>
            </View>

            <Text style={st.sectionTitle}>ACCOUNT</Text>
            <View style={st.card}>
              <TouchableOpacity style={[st.row, st.rowDivider]} onPress={() => navigation?.navigate('Notifications')}>
                <View style={st.rowIcon}><Icon name="bell" size={16} color={L.primaryText} /></View>
                <Text style={st.rowLabel}>Notifications</Text>
                <Icon name="chevron-right" size={17} color={zinc[300]} />
              </TouchableOpacity>
              <TouchableOpacity style={[st.row, st.rowDivider]} onPress={() => soon('Privacy & Security')}>
                <View style={st.rowIcon}><Icon name="shield" size={16} color={L.primaryText} /></View>
                <Text style={st.rowLabel}>Privacy & Security</Text>
                <Icon name="chevron-right" size={17} color={zinc[300]} />
              </TouchableOpacity>
              <TouchableOpacity style={st.row} onPress={() => soon('Help & Support')}>
                <View style={st.rowIcon}><Icon name="help-circle" size={16} color={L.primaryText} /></View>
                <Text style={st.rowLabel}>Help & Support</Text>
                <Icon name="chevron-right" size={17} color={zinc[300]} />
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* ── Job ── */}
        {tab === 'job' && (
          <View style={st.card}>
            <Row label="Employee ID" value={employee?.employeeId || '—'} />
            <Row label="Status" value={titleCase(employee?.status)} />
            <Text style={st.groupLabel}>ROLE</Text>
            <Row label="Designation" value={employee?.designation || '—'} />
            <Row label="Department" value={employee?.department || '—'} />
            {!!employee?.grade && <Row label="Grade / Band" value={employee.grade} />}
            <Text style={st.groupLabel}>EMPLOYMENT TERMS</Text>
            <Row label="Employment type" value={titleCase(employee?.employmentType)} />
            <Text style={st.groupLabel}>REPORTING</Text>
            <Row label="Reporting to" value={employee?.reportingManager || '—'} />
            <Text style={st.groupLabel}>WORK ARRANGEMENT</Text>
            <Row label="Work mode" value={employee?.workMode || '—'} />
            <Row label="Work location" value={employee?.workLocation || '—'} />
            <Row label="Date of joining" value={`${fmtDate(employee?.dateOfJoining)}${tenure ? `  ·  ${tenure.label}` : ''}`} />
          </View>
        )}

        {/* ── Personal ── */}
        {tab === 'personal' && (
          <>
            <View style={st.card}>
              <Row label="Date of birth" value={fmtDate(employee?.dateOfBirth)} />
              <Row label="Gender" value={employee?.gender || '—'} />
              <Row label="Marital status" value={titleCase(employee?.maritalStatus)} />
              <Row label="Blood group" value={employee?.bloodGroup || '—'} />
              {!!employee?.nationality && <Row label="Nationality" value={employee.nationality} />}
            </View>

            {!!employee?.address && (
              <View style={st.card}>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Icon name="map-pin" size={16} color={L.primaryText} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.addressLabel}>Address</Text>
                    <Text style={st.addressValue}>{employee.address}</Text>
                  </View>
                </View>
              </View>
            )}

            <Text style={st.sectionTitle}>EMERGENCY CONTACT</Text>
            <View style={st.card}>
              <Row label="Name" value={employee?.emergencyContactName || '—'} />
              <View style={[st.detailRow, { borderBottomWidth: 0 }]}>
                <Text style={st.detailK}>Phone</Text>
                <Text style={st.detailV}>{employee?.emergencyContactPhone || '—'}</Text>
              </View>
            </View>

            <Text style={st.sectionTitle}>STATUTORY & BANK</Text>
            <View style={st.card}>
              <Row label="PAN" value={employee?.pan || '—'} />
              <Row label="UAN (PF)" value={employee?.uan || '—'} />
              <Row label="Bank" value={employee?.bankName || '—'} />
              <View style={[st.detailRow, { borderBottomWidth: 0 }]}>
                <Text style={st.detailK}>Account</Text>
                <Text style={st.detailV}>{employee?.bankLast4 ? `•••• ${employee.bankLast4}` : '—'}</Text>
              </View>
            </View>

            <TouchableOpacity style={st.requestBtn} onPress={() => soon('Request a change')} activeOpacity={0.8}>
              <Icon name="edit" size={14} color={L.primaryText} />
              <Text style={st.requestBtnText}>Request a change</Text>
            </TouchableOpacity>
          </>
        )}

        {/* ── Docs ── */}
        {tab === 'docs' && (
          <TouchableOpacity style={st.docsCard} onPress={() => navigation?.navigate('Documents')} activeOpacity={0.85}>
            <View style={st.docsIconWrap}><Icon name="file-text" size={22} color={L.primaryText} /></View>
            <View style={{ flex: 1 }}>
              <Text style={st.docsTitle}>My Documents</Text>
              <Text style={st.docsSub}>{docCount == null ? 'View your documents' : `${docCount} document${docCount === 1 ? '' : 's'} on file`}</Text>
            </View>
            <Icon name="chevron-right" size={18} color={zinc[300]} />
          </TouchableOpacity>
        )}

        <TouchableOpacity style={st.logoutBtn} onPress={confirmLogout}>
          <Icon name="log-out" size={16} color={L.error.fg} />
          <Text style={st.logoutTx}>Sign Out</Text>
        </TouchableOpacity>
        <Text style={st.version}>HRMS · v1.0.0</Text>
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  headerTop: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 48, paddingHorizontal: 20 },
  glassIconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder },

  headerBody: { alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 18 },
  avatarWrap: { width: 76, height: 76 },
  avatar: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 2.5, borderColor: 'rgba(255,255,255,0.3)' },
  avatarTx: { color: '#FFF', fontWeight: '800', fontSize: 26 },
  statusDot: { position: 'absolute', bottom: 3, right: 3, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: blue[600] },
  name: { fontSize: 19, fontWeight: '700', color: '#FFF', marginTop: 12, textTransform: 'capitalize' },
  subtitle: { fontSize: 13, color: 'rgba(255,255,255,0.75)', marginTop: 3 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, flexWrap: 'wrap', justifyContent: 'center' },
  roleBadge: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5 },
  roleTx: { color: '#FFF', fontWeight: '700', fontSize: 11.5 },
  idBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  idTx: { color: '#FFF', fontWeight: '700', fontSize: 11.5 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  statusTx: { color: '#FFF', fontSize: 11.5, fontWeight: '600' },

  tabBar: { flexDirection: 'row', paddingHorizontal: 8 },
  tabItem: { flex: 1, alignItems: 'center', paddingVertical: 12 },
  tabText: { fontSize: 13.5, fontWeight: '600', color: 'rgba(255,255,255,0.6)' },
  tabTextActive: { color: '#FFFFFF', fontWeight: '700' },
  tabIndicator: { marginTop: 8, height: 3, width: 28, borderRadius: 2, backgroundColor: '#FFFFFF' },

  body: { flex: 1 },

  card: { backgroundColor: L.card, borderRadius: L.radius.lg, paddingHorizontal: 16, marginBottom: 16, ...L.shadowMedium },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: L.faint, letterSpacing: 0.8, marginBottom: 10, marginTop: 4 },
  groupLabel: { fontSize: 10.5, fontWeight: '700', color: L.faint, letterSpacing: 0.6, marginTop: 12, marginBottom: 2 },

  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  detailK: { fontSize: 13, color: L.sub },
  detailV: { fontSize: 13.5, color: L.ink, fontWeight: '600', maxWidth: '62%', textAlign: 'right' },

  tenureCard: { backgroundColor: L.card, borderRadius: L.radius.lg, padding: 16, marginBottom: 16, ...L.shadowMedium },
  tenureBig: { fontSize: 18, fontWeight: '800', color: L.ink },
  tenureSmall: { fontSize: 14, fontWeight: '600', color: L.sub },
  tenureSub: { fontSize: 12.5, color: L.sub, marginTop: 6 },
  tenureLink: { color: L.primaryText, fontWeight: '700' },

  contactRow: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  contactBtn: { flex: 1, alignItems: 'center', gap: 6 },
  contactIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  contactIconOff: { backgroundColor: zinc[100] },
  contactLabel: { fontSize: 12, fontWeight: '600', color: L.sub },

  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  rowIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1, fontSize: 14, fontWeight: '600', color: L.ink },

  addressLabel: { fontSize: 11, fontWeight: '700', color: L.faint, letterSpacing: 0.6, marginBottom: 4 },
  addressValue: { fontSize: 13.5, color: L.ink, fontWeight: '600', lineHeight: 19 },

  requestBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: L.primary, borderRadius: L.radius.md, paddingVertical: 14, marginBottom: 16 },
  requestBtnText: { color: L.primaryText, fontWeight: '700', fontSize: 14 },

  docsCard: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: L.card, borderRadius: L.radius.lg, padding: 18, marginBottom: 16, ...L.shadowMedium },
  docsIconWrap: { width: 46, height: 46, borderRadius: 12, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  docsTitle: { fontSize: 15, fontWeight: '700', color: L.ink },
  docsSub: { fontSize: 12.5, color: L.sub, marginTop: 3 },

  logoutBtn: { flexDirection: 'row', gap: 8, backgroundColor: L.error.bg, borderRadius: L.radius.md, paddingVertical: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: L.error.border },
  logoutTx: { color: L.error.fg, fontWeight: '700', fontSize: 15 },
  version: { textAlign: 'center', color: L.faint, fontSize: 12, marginTop: 16 },
});
