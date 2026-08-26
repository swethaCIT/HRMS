import React, { useMemo, useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { assetApi } from '../../services/api';
import Icon from '../../components/Icon';
import { L, blue, zinc } from '../../data/luma';

/* ── Types ── */
type AssetStatus = 'Active' | 'Returned';
type Condition   = 'Good' | 'Fair' | 'Poor' | 'New';

function mapAsset(a: any): Asset {
  return {
    id: a.id,
    name: a.name,
    category: a.category,
    brand: a.brand || '—',
    serial: a.serialNumber || '—',
    assetId: a.assetTag,
    assignedOn: a.assignedDate ? new Date(a.assignedDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—',
    condition: (a.condition as Condition) || 'Good',
    status: a.status === 'returned' ? 'Returned' : 'Active',
  };
}

interface Asset {
  id: string;
  name: string;
  category: string;
  brand: string;
  serial: string;
  assetId: string;
  assignedOn: string;
  condition: Condition;
  status: AssetStatus;
}

/**
 * No sample register. This screen used to start with a MacBook, a mouse and a
 * chair, and only replaced them when `data.length` was truthy — so an employee
 * with zero assets, or any failed request, was shown three items they had
 * never been issued, complete with serial numbers.
 */
type LoadState = 'loading' | 'ready' | 'error';

/* Condition → semantic Luma color. New=Indigo(secondary/informational), rest=status roles. */
const CONDITION_META: Record<Condition, { color: string; bg: string }> = {
  New:  { color: L.secondary,    bg: '#EEF2FF' },
  Good: { color: L.success.fg,   bg: L.success.bg },
  Fair: { color: L.warning.fg,   bg: L.warning.bg },
  Poor: { color: L.error.fg,     bg: L.error.bg },
};

type Filter = 'all' | 'active' | 'returned';

export default function AssetsScreen({ navigation }: any) {
  const employee = useSelector((st: RootState) => st.auth.employee);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    if (!employee?.id) { setAssets([]); setState('ready'); return; }
    (async () => {
      try {
        const { data } = await assetApi.getByEmployee(employee.id);
        // An empty array is a real answer — "you have no assets" — not a
        // reason to fall back to fixtures.
        setAssets(Array.isArray(data) ? data.map(mapAsset) : []);
        setState('ready');
      } catch {
        setAssets([]);
        setState('error');
      }
    })();
  }, [employee?.id]);

  const total    = assets.length;
  const active   = useMemo(() => assets.filter(a => a.status === 'Active').length, [assets]);
  const returned = useMemo(() => assets.filter(a => a.status === 'Returned').length, [assets]);
  const visible  = useMemo(
    () => (filter === 'all' ? assets : assets.filter(a => a.status === (filter === 'active' ? 'Active' : 'Returned'))),
    [assets, filter],
  );

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          <TouchableOpacity
            style={s.glassIconBtn}
            onPress={() => navigation?.canGoBack?.() && navigation.goBack()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Icon name="chevron-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={s.headerTitle}>My Assets</Text>
          <View style={{ width: 36 }} />
        </View>

        <View style={s.summaryRow}>
          <Text style={s.summaryTitle}>{total} asset{total === 1 ? '' : 's'} assigned</Text>
          <View style={s.summaryDivider} />
          <View style={s.summaryStat}><View style={[s.summaryDot, { backgroundColor: L.success.solid }]} /><Text style={s.summaryStatText}>{active} Active</Text></View>
          <View style={s.summaryStat}><View style={[s.summaryDot, { backgroundColor: 'rgba(255,255,255,0.5)' }]} /><Text style={s.summaryStatText}>{returned} Returned</Text></View>
        </View>
      </LinearGradient>

      <View style={s.pillsWrap}>
        {([['all', 'All'], ['active', 'Active'], ['returned', 'Returned']] as [Filter, string][]).map(([key, label]) => (
          <TouchableOpacity key={key} style={[s.pill, filter === key && s.pillActive]} onPress={() => setFilter(key)}>
            <Text style={[s.pillText, filter === key && s.pillTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
        <Text style={s.sectionLabel}>ASSIGNED TO ME</Text>

        {state === 'error' && (
          <View style={[s.emptyCard, s.statusCardWarning]}>
            <Icon name="alert-triangle" size={22} color={L.warning.fg} />
            <Text style={[s.emptyTitle, { color: L.warning.fg }]}>Could not load your assets</Text>
            <Text style={s.emptyBody}>We could not reach the server. Nothing is shown rather than items that may not be yours.</Text>
          </View>
        )}

        {state !== 'error' && visible.length === 0 && (
          <View style={s.emptyCard}>
            <Icon name="box" size={26} color={zinc[300]} />
            <Text style={s.emptyTitle}>
              {state === 'loading' ? 'Loading your assets…'
                : assets.length === 0 ? 'No assets assigned to you'
                : `No ${filter} assets`}
            </Text>
            {state !== 'loading' && assets.length === 0 && (
              <Text style={s.emptyBody}>Anything IT or Admin issues to you will appear here.</Text>
            )}
          </View>
        )}

        {visible.map(asset => {
          const cond = CONDITION_META[asset.condition];
          return (
            <View key={asset.id} style={s.card}>
              <View style={s.cardTop}>
                <View style={s.iconCircle}><Icon name="box" size={20} color={L.primary} /></View>
                <View style={s.cardTitleWrap}>
                  <Text style={s.assetName}>{asset.name}</Text>
                  <Text style={s.assetCategory}>{asset.category} · {asset.brand}</Text>
                </View>
                <View style={[s.statusBadge, { backgroundColor: asset.status === 'Active' ? L.success.bg : zinc[100] }]}>
                  <Icon name={asset.status === 'Active' ? 'check' : 'download'} size={10} color={asset.status === 'Active' ? L.success.fg : zinc[600]} strokeWidth={3} />
                  <Text style={[s.statusText, { color: asset.status === 'Active' ? L.success.fg : zinc[600] }]}>{asset.status.toUpperCase()}</Text>
                </View>
              </View>

              <View style={s.divider} />

              <View style={s.detailGrid}>
                <View style={s.detailCol}>
                  <Text style={s.detailLabel}>SERIAL NUMBER</Text>
                  <Text style={s.detailValue}>{asset.serial}</Text>
                </View>
                <View style={s.detailCol}>
                  <Text style={s.detailLabel}>CONDITION</Text>
                  <View style={[s.condChip, { backgroundColor: cond.bg }]}>
                    <Text style={[s.condChipText, { color: cond.color }]}>{asset.condition}</Text>
                  </View>
                </View>
              </View>

              <View style={s.detailGrid}>
                <View style={s.detailCol}>
                  <Text style={s.detailLabel}>ASSIGNED ON</Text>
                  <Text style={s.detailValue}>{asset.assignedOn}</Text>
                </View>
                <View style={s.detailCol}>
                  <Text style={s.detailLabel}>ASSET ID</Text>
                  <Text style={s.detailValue}>{asset.assetId}</Text>
                </View>
              </View>

              {asset.status === 'Active' && (
                <TouchableOpacity
                  style={s.reportRow}
                  activeOpacity={0.7}
                  onPress={() => navigation?.navigate('RaiseTicket')}
                >
                  <Icon name="alert-triangle" size={13} color={L.faint} />
                  <Text style={s.reportText}>Report an issue</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: {
    paddingTop: 48, paddingBottom: 14, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  glassIconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
  },
  headerTitle: { color: '#FFF', fontSize: 18, fontWeight: '700' },

  summaryRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 18, gap: 12, flexWrap: 'wrap' },
  summaryTitle: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  summaryDivider: { width: 1, height: 14, backgroundColor: 'rgba(255,255,255,0.3)' },
  summaryStat: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  summaryDot: { width: 7, height: 7, borderRadius: 3.5 },
  summaryStatText: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, fontWeight: '600' },

  /* segmented pills */
  pillsWrap: {
    flexDirection: 'row', marginHorizontal: 16, marginTop: 16, marginBottom: 6,
    backgroundColor: L.card, borderRadius: L.radius.sm, padding: 4, ...L.shadowSubtle,
  },
  pill: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: L.radius.sm - 2 },
  pillActive: { backgroundColor: L.primary },
  pillText: { fontSize: 13, color: L.sub, fontWeight: '600' },
  pillTextActive: { color: '#FFF', fontWeight: '700' },

  scroll: { flex: 1 },
  sectionLabel: { fontSize: 12, fontWeight: '700', color: L.faint, letterSpacing: 0.8, marginHorizontal: 16, marginTop: 10, marginBottom: 12 },

  /* empty / error state */
  emptyCard: { backgroundColor: L.card, marginHorizontal: 16, borderRadius: L.radius.lg, padding: 20, alignItems: 'center', gap: 6, ...L.shadowSubtle },
  statusCardWarning: { backgroundColor: L.warning.bg, borderWidth: 1, borderColor: L.warning.border },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: L.ink, textAlign: 'center' },
  emptyBody: { fontSize: 13, color: L.sub, textAlign: 'center', lineHeight: 19 },

  /* card */
  card: { backgroundColor: L.card, marginHorizontal: 16, marginBottom: 12, borderRadius: L.radius.lg, padding: 16, ...L.shadowMedium },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  iconCircle: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  cardTitleWrap: { flex: 1 },
  assetName: { fontSize: 15, fontWeight: '700', color: L.ink },
  assetCategory: { fontSize: 12, color: L.sub, marginTop: 2 },

  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  statusText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },

  divider: { height: 1, backgroundColor: L.borderSubtle, marginVertical: 14 },

  detailGrid: { flexDirection: 'row', marginBottom: 12 },
  detailCol: { flex: 1 },
  detailLabel: { fontSize: 10, fontWeight: '700', color: L.faint, letterSpacing: 0.6, marginBottom: 4 },
  detailValue: { fontSize: 13, fontWeight: '600', color: L.ink },
  condChip: { alignSelf: 'flex-start', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  condChipText: { fontSize: 12, fontWeight: '700' },

  reportRow: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'flex-end', marginTop: 2 },
  reportText: { fontSize: 12, color: L.faint, fontWeight: '600' },
});
