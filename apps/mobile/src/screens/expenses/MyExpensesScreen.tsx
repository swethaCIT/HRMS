import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
} from 'react-native';
import { expenseApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import {
  statusStyleOf, categoryOf, formatMoney, totalPaise, fmtDate, ExpenseStatus,
} from '../../data/expenseTaxonomy';
import { ExpenseClaim } from '../../types';

const FILTERS: ('All' | ExpenseStatus)[] = [
  'All', 'submitted', 'info_requested', 'approved', 'paid', 'rejected',
];

const FILTER_LABEL: Record<string, string> = {
  All: 'All',
  submitted: 'Awaiting',
  info_requested: 'Needs input',
  approved: 'Payout due',
  paid: 'Reimbursed',
  rejected: 'Rejected',
};

/**
 * The claimant's own reimbursement claims.
 *
 * Shows nothing rather than fixtures when the fetch fails, and says so — the
 * tickets list learned that lesson the hard way, where invented rows made every
 * count on screen fabricated.
 */
export default function MyExpensesScreen({ navigation }: any) {
  const [claims, setClaims] = useState<ExpenseClaim[]>([]);
  const [filter, setFilter] = useState<'All' | ExpenseStatus>('All');
  const [offline, setOffline] = useState(false);

  const load = React.useCallback(async () => {
    try {
      const { data } = await expenseApi.getMine();
      setClaims(Array.isArray(data) ? data : []);
      setOffline(false);
    } catch {
      setClaims([]);
      setOffline(true);
    }
  }, []);

  // Poll while focused: finance approving or paying a claim should appear while
  // the claimant is looking at the screen, not only after they navigate away.
  useLivePolling(load);

  const visible = filter === 'All' ? claims : claims.filter((c) => c.status === filter);

  // Totals are summed in paise and converted once, at print time.
  const awaiting = claims.filter((c) => c.status === 'submitted' || c.status === 'info_requested');
  const duePaise = totalPaise(claims.filter((c) => c.status === 'approved'), 'approved');
  const paidPaise = totalPaise(claims.filter((c) => c.status === 'paid'), 'approved');

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />

      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          {navigation?.canGoBack?.() && (
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={s.headerBack}>←</Text>
            </TouchableOpacity>
          )}
          <View>
            <Text style={s.headerTitle}>Reimbursements</Text>
            <Text style={s.headerSub}>{claims.length} claim(s) · {awaiting.length} with finance</Text>
          </View>
        </View>
      </View>

      <View style={s.statStrip}>
        <View style={s.statItem}>
          <Text style={[s.statNum, { color: '#A78BFA' }]}>{formatMoney(duePaise)}</Text>
          <Text style={s.statLabel}>Approved · due</Text>
        </View>
        <View style={s.statDivider} />
        <View style={s.statItem}>
          <Text style={[s.statNum, { color: '#34D399' }]}>{formatMoney(paidPaise)}</Text>
          <Text style={s.statLabel}>Reimbursed</Text>
        </View>
      </View>

      <View style={s.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {FILTERS.map((f) => (
            <TouchableOpacity
              key={f}
              style={[s.filterChip, filter === f && s.filterChipActive]}
              onPress={() => setFilter(f)}
            >
              <Text style={[s.filterText, filter === f && s.filterTextActive]}>
                {FILTER_LABEL[f] ?? f}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 96, paddingTop: 8 }}>
        {offline && (
          <View style={s.offline}>
            <View style={s.offlineDot} />
            <Text style={s.offlineTx}>Could not load your claims · this list may be incomplete</Text>
          </View>
        )}

        {visible.length === 0 && (
          <View style={s.empty}>
            <Text style={{ fontSize: 38 }}>🧾</Text>
            <Text style={s.emptyText}>
              {offline ? 'Your claims could not be loaded' : 'No claims here yet'}
            </Text>
            {!offline && filter === 'All' && (
              <Text style={s.emptyHint}>
                Out of pocket for a trip or equipment? Raise a claim and the project’s finance team will refund it.
              </Text>
            )}
          </View>
        )}

        {visible.map((c) => {
          const st = statusStyleOf(c.status);
          const cat = categoryOf(c.category);
          // A part-approval must not read as a full one — show what was actually
          // sanctioned next to what was claimed.
          const cut =
            c.approvedAmountPaise != null && c.approvedAmountPaise !== c.amountPaise;
          return (
            <TouchableOpacity
              key={c.id}
              style={s.card}
              activeOpacity={0.85}
              onPress={() => navigation?.navigate('ExpenseDetail', { claimId: c.id })}
            >
              <View style={s.cardTop}>
                <View style={s.catTag}>
                  <Text style={s.catTagIcon}>{cat.icon}</Text>
                  <Text style={s.catTagText}>{cat.label}</Text>
                </View>
                <Text style={s.claimNo}>{c.claimNo}</Text>
                <View style={[s.statusBadge, { backgroundColor: st.bg }]}>
                  <Text style={[s.statusText, { color: st.color }]}>{st.label}</Text>
                </View>
              </View>

              <Text style={s.title} numberOfLines={2}>{c.title}</Text>
              <Text style={s.project}>{c.projectName ?? 'Project'} · spent {fmtDate(c.expenseDate)}</Text>

              <View style={s.amountRow}>
                <Text style={s.amount}>{formatMoney(c.amountPaise, c.currency)}</Text>
                {cut && (
                  <Text style={s.amountCut}>
                    approved {formatMoney(c.approvedAmountPaise, c.currency)}
                  </Text>
                )}
              </View>

              {c.status === 'info_requested' && !!c.decisionNote && (
                <View style={s.actionNeeded}>
                  <Text style={s.actionNeededText} numberOfLines={2}>
                    Finance needs: {c.decisionNote}
                  </Text>
                </View>
              )}

              {c.status === 'paid' && !!c.paymentReference && (
                <Text style={s.paidRef}>
                  Paid {fmtDate(c.paidAt)} · ref {c.paymentReference}
                </Text>
              )}

              {c.status === 'rejected' && !!c.decisionNote && (
                <Text style={s.rejectNote} numberOfLines={2}>Reason: {c.decisionNote}</Text>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={s.fabWrap}>
        <TouchableOpacity style={s.fab} activeOpacity={0.85} onPress={() => navigation?.navigate('RaiseExpense')}>
          <Text style={s.fabPlus}>＋</Text>
          <Text style={s.fabText}>Claim an expense</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F4F6' },

  header: {
    backgroundColor: '#1E1B4B',
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  headerTitle: { fontSize: 22, fontWeight: '700', color: '#FFF' },
  headerSub: { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  headerBack: { fontSize: 26, color: '#FFF', fontWeight: '600' },

  statStrip: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#1E1B4B', paddingBottom: 18, paddingHorizontal: 20,
  },
  statItem: { flex: 1, alignItems: 'center' },
  statNum: { fontSize: 18, fontWeight: '800' },
  statLabel: { fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  statDivider: { width: 1, height: 32, backgroundColor: 'rgba(255,255,255,0.15)' },

  filterBar: { backgroundColor: '#FFF', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  filterChip: { paddingVertical: 7, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#F3F4F6' },
  filterChipActive: { backgroundColor: '#4F46E5' },
  filterText: { fontSize: 13, color: '#6B7280', fontWeight: '600' },
  filterTextActive: { color: '#FFF' },

  scroll: { flex: 1 },

  offline: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginHorizontal: 16, marginBottom: 12, marginTop: 8 },
  offlineDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#F59E0B' },
  offlineTx: { fontSize: 12, color: '#B45309', fontWeight: '600' },

  card: {
    backgroundColor: '#FFF', marginHorizontal: 16, marginBottom: 12,
    borderRadius: 14, padding: 14,
    elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  catTag: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#EEF2FF', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  catTagIcon: { fontSize: 11 },
  catTagText: { fontSize: 11, fontWeight: '700', color: '#4F46E5' },
  claimNo: { flex: 1, fontSize: 12, color: '#9CA3AF', fontWeight: '600', marginLeft: 8 },
  statusBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  statusText: { fontSize: 10, fontWeight: '700' },

  title: { fontSize: 15, fontWeight: '700', color: '#1F2937', lineHeight: 21 },
  project: { fontSize: 12, color: '#6B7280', marginTop: 4 },

  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 10 },
  amount: { fontSize: 19, fontWeight: '800', color: '#111827' },
  amountCut: { fontSize: 12, color: '#7C3AED', fontWeight: '700' },

  actionNeeded: { backgroundColor: '#FEF3C7', borderRadius: 8, padding: 9, marginTop: 10 },
  actionNeededText: { fontSize: 12, color: '#92400E', fontWeight: '600' },

  paidRef: { fontSize: 11, color: '#047857', fontWeight: '600', marginTop: 8 },
  rejectNote: { fontSize: 12, color: '#B91C1C', marginTop: 8 },

  empty: { alignItems: 'center', paddingTop: 70, gap: 12, paddingHorizontal: 40 },
  emptyText: { fontSize: 14, color: '#9CA3AF', fontWeight: '500' },
  emptyHint: { fontSize: 12, color: '#9CA3AF', textAlign: 'center', lineHeight: 18 },

  fabWrap: { position: 'absolute', bottom: 16, left: 16, right: 16 },
  fab: {
    backgroundColor: '#4F46E5', borderRadius: 16, paddingVertical: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    elevation: 6, shadowColor: '#4F46E5', shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
  },
  fabPlus: { color: '#FFF', fontSize: 20, fontWeight: '700' },
  fabText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
});
