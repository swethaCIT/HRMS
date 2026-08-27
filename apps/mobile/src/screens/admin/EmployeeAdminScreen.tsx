import React, { useCallback, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
  TextInput, RefreshControl, ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { T, avatarColor, initialsOf } from '../../data/managerData';
import { fetchAllEmployees } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import { useLivePolling } from '../../utils/useLivePolling';
import Icon from '../../components/Icon';
import { L, blue } from '../../data/luma';

/**
 * Admin/HR view of the whole workforce, and the entry point for the things an
 * administrator is expected to be able to do to any employee: change their
 * position, department, grade, reporting line and employment status, and set
 * their pay.
 *
 * None of this was reachable from the app before. The backend has always
 * allowed it (PATCH /employees/:id and POST /payroll/generate are both
 * HR/Admin), but no screen called either — so promotions and salary changes
 * could only be done straight against the database.
 */

interface Row {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  designation?: string;
  department?: string;
  grade?: string;
  status?: string;
  workLocation?: string;
  user?: { id: string; email: string; role: string; isActive: boolean };
}

const STATUS_TINT: Record<string, { bg: string; fg: string }> = {
  active:     { bg: T.green.bg,  fg: T.green.fg },
  probation:  { bg: T.amber.bg,  fg: T.amber.fg },
  notice:     { bg: T.amber.bg,  fg: T.amber.fg },
  terminated: { bg: T.red.bg,    fg: T.red.fg },
  resigned:   { bg: T.red.bg,    fg: T.red.fg },
};
const tintFor = (s?: string) => STATUS_TINT[String(s ?? '').toLowerCase()] ?? { bg: '#F3F4F6', fg: T.sub };

export default function EmployeeAdminScreen({ navigation }: any) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [dept, setDept] = useState<string>('All');

  const load = useCallback(async () => {
    try {
      // Paged: an unpaged call stops at 50, which would quietly hide anyone
      // further down the list from administration entirely.
      const data = await fetchAllEmployees();
      setRows(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e: any) {
      setRows([]);
      setError(getErrorMessage(e, 'Could not load the employee list.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useLivePolling(useCallback(() => { load(); }, [load]));

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const departments = useMemo(() => {
    const set = new Set(rows.map((r) => r.department).filter(Boolean) as string[]);
    return ['All', ...Array.from(set).sort()];
  }, [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (dept !== 'All' && r.department !== dept) return false;
      if (!q) return true;
      return [r.firstName, r.lastName, r.employeeId, r.designation, r.department, r.user?.email]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [rows, query, dept]);

  return (
    <View style={st.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.header}>
        <View style={st.headerRow}>
          <TouchableOpacity style={st.back} onPress={() => navigation?.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Icon name="chevron-left" size={19} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={st.hTitle}>Employee Administration</Text>
            <Text style={st.hSub}>{rows.length} people · position, grade, reporting line and pay</Text>
          </View>
        </View>
        <TextInput
          style={st.search}
          placeholder="Search name, ID, designation or email…"
          placeholderTextColor="rgba(255,255,255,0.55)"
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
        />
      </LinearGradient>

      <View style={st.chipsWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chipsRow}>
          {departments.map((d) => (
            <TouchableOpacity key={d} style={[st.chip, dept === d && st.chipOn]} onPress={() => setDept(d)} activeOpacity={0.85}>
              <Text style={[st.chipTx, dept === d && st.chipTxOn]}>{d}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <ScrollView
        style={st.scroll}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.primary} />}
      >
        {loading && <ActivityIndicator style={{ marginTop: 40 }} color={T.primary} />}

        {!loading && error && (
          <View style={st.empty}>
            <Icon name="alert-triangle" size={26} color={T.faint} />
            <Text style={st.emptyTitle}>Could not load employees</Text>
            <Text style={st.emptyBody}>{error}</Text>
          </View>
        )}

        {!loading && !error && visible.length === 0 && (
          <View style={st.empty}>
            <Icon name="search" size={26} color={T.faint} />
            <Text style={st.emptyTitle}>No one matches</Text>
            <Text style={st.emptyBody}>Try a different search or department filter.</Text>
          </View>
        )}

        {visible.map((r) => {
          const name = `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim() || r.employeeId;
          const tint = tintFor(r.status);
          return (
            <TouchableOpacity
              key={r.id}
              style={st.card}
              activeOpacity={0.85}
              onPress={() => navigation?.navigate('EmployeeAdminDetail', { employeeId: r.id })}
            >
              <View style={[st.avatar, { backgroundColor: avatarColor(name) }]}>
                <Text style={st.avatarTx}>{initialsOf(name)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={st.name}>{name}</Text>
                <Text style={st.sub} numberOfLines={1}>
                  {r.designation || 'No designation'} · {r.department || 'No department'}
                </Text>
                <Text style={st.meta} numberOfLines={1}>
                  {r.employeeId}{r.grade ? ` · Grade ${r.grade}` : ''}{r.user?.role ? ` · ${r.user.role}` : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <View style={[st.badge, { backgroundColor: tint.bg }]}>
                  <Text style={[st.badgeTx, { color: tint.fg }]}>{(r.status ?? 'active').toUpperCase()}</Text>
                </View>
                {r.user && !r.user.isActive && (
                  <View style={[st.badge, { backgroundColor: T.red.bg }]}>
                    <Text style={[st.badgeTx, { color: T.red.fg }]}>NO ACCESS</Text>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },
  header: { paddingTop: 48, paddingBottom: 14, paddingHorizontal: 16, gap: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  back: { width: 34, height: 34, borderRadius: 17, backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder, alignItems: 'center', justifyContent: 'center' },
  hTitle: { color: '#FFF', fontSize: 18, fontWeight: '800' },
  hSub: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 2 },
  search: {
    backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 9, color: '#FFF', fontSize: 14,
  },

  chipsWrap: { backgroundColor: T.card, borderBottomWidth: 1, borderBottomColor: T.line },
  chipsRow: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: '#F3F4F6' },
  chipOn: { backgroundColor: T.primary },
  chipTx: { fontSize: 12, fontWeight: '600', color: T.sub },
  chipTxOn: { color: '#FFF' },

  scroll: { flex: 1 },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: T.card, marginHorizontal: 16, marginTop: 12,
    borderRadius: 14, padding: 14,
  },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  avatarTx: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  name: { fontSize: 15, fontWeight: '700', color: T.ink },
  sub: { fontSize: 12.5, color: T.sub, marginTop: 2 },
  meta: { fontSize: 11.5, color: T.faint, marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  badgeTx: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  empty: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 32, gap: 6 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: T.ink, textAlign: 'center' },
  emptyBody: { fontSize: 13, color: T.sub, textAlign: 'center', lineHeight: 19 },
});
