import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { claimApi, claimCategoryApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import { claimStatusMeta } from '../../data/claimStatus';
import Icon from '../../components/Icon';
import { L, blue } from '../../data/luma';

interface MyClaim {
  id: string;
  categoryId: string;
  claimedAmount: string;
  approvedAmount: string | null;
  currency: string;
  expenseDate: string;
  businessPurpose: string | null;
  status: string;
}

interface Summary { totalClaimed: number; pending: number; approved: number; settled: number }

const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const fmtDate = (iso: string) => {
  try { return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return iso; }
};

export default function ClaimsScreen({ navigation }: any) {
  const employee = useSelector((s: RootState) => s.auth.employee);
  const [claims, setClaims] = useState<MyClaim[]>([]);
  const [categoryNames, setCategoryNames] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<Summary | null>(null);

  const load = useCallback(async () => {
    if (!employee?.id) return;
    try {
      const [claimsRes, summaryRes] = await Promise.all([
        claimApi.getByEmployee(employee.id),
        claimApi.summary(employee.id),
      ]);
      if (Array.isArray(claimsRes.data)) setClaims(claimsRes.data as MyClaim[]);
      setSummary(summaryRes.data as Summary);
    } catch { /* offline: keep whatever we already have */ }
  }, [employee?.id]);

  const loadCategories = useCallback(async () => {
    try {
      const { data } = await claimCategoryApi.list();
      const map: Record<string, string> = {};
      for (const c of data as { id: string; name: string }[]) map[c.id] = c.name;
      setCategoryNames(map);
    } catch { /* leave category ids as the fallback label */ }
  }, []);
  React.useEffect(() => { loadCategories(); }, [loadCategories]);

  useLivePolling(useCallback(() => { load(); }, [load]));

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
          <Text style={s.headerTitle}>Claims</Text>
          <View style={{ width: 36 }} />
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
        {summary && (
          <View style={s.summaryGrid}>
            <View style={s.summaryTile}>
              <Text style={s.summaryLabel}>Total Claimed</Text>
              <Text style={s.summaryValue}>{money(summary.totalClaimed)}</Text>
            </View>
            <View style={s.summaryTile}>
              <Text style={s.summaryLabel}>Pending</Text>
              <Text style={[s.summaryValue, { color: L.warning.fg }]}>{money(summary.pending)}</Text>
            </View>
            <View style={s.summaryTile}>
              <Text style={s.summaryLabel}>Approved</Text>
              <Text style={[s.summaryValue, { color: L.primary }]}>{money(summary.approved)}</Text>
            </View>
            <View style={s.summaryTile}>
              <Text style={s.summaryLabel}>Reimbursed</Text>
              <Text style={[s.summaryValue, { color: L.success.fg }]}>{money(summary.settled)}</Text>
            </View>
          </View>
        )}

        <TouchableOpacity style={s.newBtn} onPress={() => navigation?.navigate('CreateClaim')} activeOpacity={0.85}>
          <Icon name="plus" size={16} color="#FFF" />
          <Text style={s.newBtnText}>New Claim</Text>
        </TouchableOpacity>

        <View style={s.card}>
          <Text style={s.formTitle}>MY CLAIMS</Text>
          {claims.length === 0 ? (
            <Text style={s.empty}>No claims yet — tap "New Claim" to file an expense or benefit claim.</Text>
          ) : (
            claims.map((c) => {
              const meta = claimStatusMeta(c.status);
              const amount = Number(c.approvedAmount ?? c.claimedAmount);
              return (
                <TouchableOpacity key={c.id} style={s.row} onPress={() => navigation?.navigate('ClaimDetail', { id: c.id })} activeOpacity={0.8}>
                  <View style={s.rowIconWrap}><Icon name="credit-card" size={16} color={L.secondary} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowTitle}>{categoryNames[c.categoryId] ?? 'Claim'}</Text>
                    <Text style={s.rowSub}>{fmtDate(c.expenseDate)}{c.businessPurpose ? ` · ${c.businessPurpose}` : ''}</Text>
                  </View>
                  <View style={s.rowRight}>
                    <Text style={s.rowAmount}>{money(amount)}</Text>
                    <View style={[s.statusChip, { backgroundColor: meta.bg }]}>
                      <Text style={[s.statusChipText, { color: meta.color }]}>{meta.label}</Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: { paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  glassIconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder },
  headerTitle: { color: '#FFF', fontSize: 18, fontWeight: '700' },

  scroll: { flex: 1 },

  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingTop: 16, gap: 10 },
  summaryTile: { flexBasis: '47%', flexGrow: 1, backgroundColor: L.card, borderRadius: L.radius.md, padding: 14, ...L.shadowSubtle },
  summaryLabel: { fontSize: 11, color: L.sub, fontWeight: '600', marginBottom: 6 },
  summaryValue: { fontSize: 17, fontWeight: '800', color: L.ink },

  newBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginHorizontal: 16, marginTop: 14, backgroundColor: L.primary, borderRadius: L.radius.md, paddingVertical: 14,
  },
  newBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },

  card: { backgroundColor: L.card, marginHorizontal: 16, marginTop: 16, borderRadius: L.radius.lg, padding: 16, ...L.shadowMedium },
  formTitle: { fontSize: 12, fontWeight: '700', color: '#374151', letterSpacing: 0.8, marginBottom: 12 },
  empty: { fontSize: 13, color: L.faint, paddingVertical: 8 },

  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  rowIconWrap: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 14, fontWeight: '700', color: L.ink },
  rowSub: { fontSize: 12, color: L.sub, marginTop: 3 },
  rowRight: { alignItems: 'flex-end', gap: 6 },
  rowAmount: { fontSize: 14, fontWeight: '700', color: L.ink },
  statusChip: { borderRadius: 6, paddingHorizontal: 9, paddingVertical: 3 },
  statusChipText: { fontSize: 10.5, fontWeight: '700' },
});
