import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
  Alert, ActivityIndicator, Modal,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { claimFinanceTeamApi, projectApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import Icon from '../../components/Icon';
import { L, blue } from '../../data/luma';

interface FinanceUser {
  id: string;
  email: string;
}

interface Member {
  id: string;
  userId: string;
  email: string | null;
  name: string | null;
  isPrimary: boolean;
}

/**
 * Admin: which finance analyst owns each project's claims.
 *
 * This is the roster that PROJECT_FINANCE_TEAM approval steps resolve against,
 * so it is not cosmetic: a project with nobody assigned falls back to the whole
 * finance role pool, which means nobody owns its claims and nobody is chased
 * when they sit. Unassigned projects are therefore listed first and flagged
 * rather than sorted alphabetically with everything else.
 */
export default function FinanceTeamScreen({ navigation }: any) {
  const [projects, setProjects] = useState<{ id: string; name: string; key?: string }[]>([]);
  const [rosters, setRosters] = useState<Record<string, Member[]>>({});
  const [financeUsers, setFinanceUsers] = useState<FinanceUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, u] = await Promise.all([
        projectApi.list(),
        claimFinanceTeamApi.financeUsers().catch(() => ({ data: [] })),
      ]);
      const rows = Array.isArray(p.data) ? p.data : [];
      setProjects(rows);
      setFinanceUsers(Array.isArray(u.data) ? u.data : []);

      // One roster call per project. Fine at this scale, and each is independent
      // — a project whose roster fails to load shows as empty rather than
      // taking the whole screen down with it.
      const entries = await Promise.all(
        rows.map(async (proj: any) => {
          try {
            const { data } = await claimFinanceTeamApi.forProject(proj.id);
            return [proj.id, Array.isArray(data) ? data : []] as const;
          } catch {
            return [proj.id, []] as const;
          }
        }),
      );
      setRosters(Object.fromEntries(entries));
    } catch (err) {
      Alert.alert('Could not load projects', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const assign = async (projectId: string, userId: string, isPrimary: boolean) => {
    try {
      setBusy(true);
      await claimFinanceTeamApi.add(projectId, userId, isPrimary);
      setPicking(null);
      await load();
    } catch (err) {
      Alert.alert('Could not assign', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const unassign = (projectId: string, m: Member) => {
    Alert.alert(
      `Remove ${m.name ?? m.email}?`,
      'They will stop owning this project’s claims. If nobody is left, its claims fall back to the whole finance pool.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              setBusy(true);
              await claimFinanceTeamApi.remove(projectId, m.userId);
              await load();
            } catch (err) {
              Alert.alert('Could not remove', getErrorMessage(err));
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={[s.root, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator color={L.primary} size="large" />
      </View>
    );
  }

  // Unassigned first — those are the ones that need attention.
  const sorted = [...projects].sort((a, b) => {
    const ax = (rosters[a.id]?.length ?? 0) === 0 ? 0 : 1;
    const bx = (rosters[b.id]?.length ?? 0) === 0 ? 0 : 1;
    return ax - bx || a.name.localeCompare(b.name);
  });
  const unassignedCount = projects.filter((p) => (rosters[p.id]?.length ?? 0) === 0).length;

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.header}>
        {navigation?.canGoBack?.() && (
          <TouchableOpacity style={s.headerBackBtn} onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Icon name="chevron-left" size={19} color="#FFFFFF" />
          </TouchableOpacity>
        )}
        <View style={{ marginLeft: navigation?.canGoBack?.() ? 10 : 0 }}>
          <Text style={s.headerTitle}>Project finance teams</Text>
          <Text style={s.headerSub}>
            {projects.length} project(s)
            {unassignedCount ? ` · ${unassignedCount} unassigned` : ' · all assigned'}
          </Text>
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {financeUsers.length === 0 && (
          <View style={s.warnBox}>
            <Icon name="alert-triangle" size={14} color={L.warning.fg} />
            <Text style={s.warnText}>
              No active finance users exist yet. Create a user with the finance role first —
              until then, every expense claim lands in a queue with no reader.
            </Text>
          </View>
        )}

        {sorted.map((p) => {
          const roster = rosters[p.id] ?? [];
          return (
            <View key={p.id} style={s.card}>
              <View style={s.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={s.projName}>{p.name}</Text>
                  {!!p.key && <Text style={s.projKey}>{p.key}</Text>}
                </View>
                {roster.length === 0 && (
                  <View style={s.flag}>
                    <Text style={s.flagText}>No owner</Text>
                  </View>
                )}
              </View>

              {roster.length === 0 ? (
                <Text style={s.noneText}>
                  Claims on this project go to every finance user until someone owns it.
                </Text>
              ) : (
                roster.map((m) => (
                  <View key={m.id} style={s.memberRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.memberName}>{m.name ?? m.email}</Text>
                      <Text style={s.memberEmail}>{m.email}</Text>
                    </View>
                    {m.isPrimary && (
                      <View style={s.primaryTag}>
                        <Text style={s.primaryTagText}>Owner</Text>
                      </View>
                    )}
                    <TouchableOpacity onPress={() => unassign(p.id, m)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Text style={s.removeX}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}

              <TouchableOpacity
                style={s.addBtn}
                disabled={busy || financeUsers.length === 0}
                onPress={() => setPicking(p.id)}
              >
                <Icon name="plus" size={13} color={L.primaryText} />
                <Text style={s.addBtnText}>Assign finance user</Text>
              </TouchableOpacity>
            </View>
          );
        })}
      </ScrollView>

      {/* ── Picker ── */}
      <Modal visible={picking !== null} transparent animationType="slide" onRequestClose={() => setPicking(null)}>
        <View style={s.modalBg}>
          <View style={s.sheet}>
            <View style={s.sheetGrip} />
            <Text style={s.sheetTitle}>Assign a finance user</Text>
            <Text style={s.sheetHint}>
              The first person assigned becomes the named owner. Tap “Make owner” to hand that
              over — a queue with no name on it is a queue nobody owns.
            </Text>

            <ScrollView style={{ maxHeight: 360, marginTop: 6 }}>
              {financeUsers.map((u) => {
                const already = (rosters[picking ?? ''] ?? []).some((m) => m.userId === u.id);
                return (
                  <View key={u.id} style={s.pickRow}>
                    <Text style={s.pickEmail} numberOfLines={1}>{u.email}</Text>
                    {already ? (
                      <TouchableOpacity
                        style={s.pickSecondary}
                        disabled={busy}
                        onPress={() => picking && assign(picking, u.id, true)}
                      >
                        <Text style={s.pickSecondaryText}>Make owner</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        style={s.pickAdd}
                        disabled={busy}
                        onPress={() => picking && assign(picking, u.id, false)}
                      >
                        <Text style={s.pickAddText}>Assign</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </ScrollView>

            <TouchableOpacity style={s.sheetClose} onPress={() => setPicking(null)}>
              <Text style={s.sheetCloseText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: {
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center',
  },
  headerBackBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#FFF' },
  headerSub: { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2 },

  scroll: { flex: 1 },

  warnBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: L.warning.bg, borderRadius: 10, padding: 12, marginBottom: 14 },
  warnText: { flex: 1, fontSize: 12, color: L.warning.fg, lineHeight: 18 },

  card: { backgroundColor: '#FFF', borderRadius: 14, padding: 14, marginBottom: 12, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start' },
  projName: { fontSize: 15, fontWeight: '700', color: '#111827' },
  projKey: { fontSize: 11, color: '#9CA3AF', fontWeight: '600', marginTop: 2 },
  flag: { backgroundColor: '#FEF3C7', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  flagText: { fontSize: 10, fontWeight: '800', color: '#B45309' },

  noneText: { fontSize: 12, color: '#9CA3AF', lineHeight: 18 },

  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#F9FAFB', borderRadius: 10, padding: 11 },
  memberName: { fontSize: 13, fontWeight: '700', color: '#1F2937' },
  memberEmail: { fontSize: 11, color: '#6B7280', marginTop: 1 },
  primaryTag: { backgroundColor: '#EEF2FF', borderRadius: 5, paddingHorizontal: 7, paddingVertical: 3 },
  primaryTagText: { fontSize: 10, fontWeight: '800', color: '#4F46E5' },
  removeX: { fontSize: 15, color: '#9CA3AF', fontWeight: '700' },

  addBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 10, paddingVertical: 11,
    borderWidth: 1, borderColor: '#C7D2FE', borderStyle: 'dashed',
  },
  addBtnText: { fontSize: 13, fontWeight: '700', color: '#4F46E5' },

  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 30 },
  sheetGrip: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#E5E7EB', alignSelf: 'center', marginBottom: 12 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: '#111827' },
  sheetHint: { fontSize: 12, color: '#6B7280', lineHeight: 18, marginTop: 6 },

  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  pickEmail: { flex: 1, fontSize: 13, color: '#1F2937', fontWeight: '600' },
  pickAdd: { backgroundColor: '#4F46E5', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  pickAddText: { fontSize: 12, fontWeight: '700', color: '#FFF' },
  pickSecondary: { backgroundColor: '#EEF2FF', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  pickSecondaryText: { fontSize: 12, fontWeight: '700', color: '#4F46E5' },

  sheetClose: { marginTop: 16, backgroundColor: '#F3F4F6', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  sheetCloseText: { fontSize: 14, fontWeight: '700', color: '#4B5563' },
});
