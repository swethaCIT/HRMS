import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
} from 'react-native';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { expenseApi, financeTeamApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import {
  statusStyleOf, categoryOf, formatMoney, totalPaise, fmtDate,
} from '../../data/expenseTaxonomy';
import { ExpenseClaim } from '../../types';

const QUEUES: { key: string; label: string; hint: string }[] = [
  { key: 'submitted', label: 'To review', hint: 'Waiting on you' },
  { key: 'approved', label: 'To pay', hint: 'Approved — transfer due' },
  { key: 'info_requested', label: 'Sent back', hint: 'Waiting on the claimant' },
  { key: 'paid', label: 'Paid', hint: 'Completed' },
];

/**
 * The finance analyst's home: what is waiting on them, and for how much.
 *
 * Two queues carry the actual work — "to review" (a decision is owed) and "to
 * pay" (money is owed). Separating them is the whole point of keeping APPROVED
 * and PAID as distinct states: a single "open" pile hides the claims where
 * someone is already waiting on a transfer that was promised.
 */
export default function FinanceDashboardScreen({ navigation }: any) {
  const user = useSelector((st: RootState) => st.auth.user);
  const [claims, setClaims] = useState<ExpenseClaim[]>([]);
  const [myProjectIds, setMyProjectIds] = useState<string[]>([]);
  const [queue, setQueue] = useState('submitted');
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    try {
      // The whole inbox in one call, filtered client-side, so switching queues
      // is instant and the totals across all four stay consistent. The roster
      // comes along because a claim on a project this analyst does NOT own only
      // reached them through the unassigned-project fallback — which is worth
      // flagging, and cannot be told apart from a normal claim without it.
      const [inbox, mine] = await Promise.all([
        expenseApi.inbox(),
        financeTeamApi.mine().catch(() => ({ data: [] })),
      ]);
      setClaims(Array.isArray(inbox.data) ? inbox.data : []);
      setMyProjectIds(Array.isArray(mine.data) ? mine.data : []);
      setOffline(false);
    } catch {
      setClaims([]);
      setOffline(true);
    }
  }, []);

  useLivePolling(load);

  const byStatus = (status: string) => claims.filter((c) => c.status === status);
  const toReview = byStatus('submitted');
  const toPay = byStatus('approved');
  const visible = byStatus(queue);

  // Approved-but-unpaid is the number finance is actually accountable for.
  const owedPaise = totalPaise(toPay, 'approved');

  // A claim from a project this analyst is not assigned to can only have
  // arrived via the no-roster fallback. Checking against the roster, not
  // against `projectName` (which every claim carries), is what makes this
  // detectable at all.
  const unrouted = myProjectIds.length
    ? claims.filter((c) => !myProjectIds.includes(c.projectId))
    : [];

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#064E3B" />

      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.headerHi}>Project finance</Text>
          <Text style={s.headerTitle}>{user?.email ?? 'Finance'}</Text>
        </View>
        <TouchableOpacity style={s.bell} onPress={() => navigation?.navigate('Notifications')}>
          <Text style={{ fontSize: 17 }}>🔔</Text>
        </TouchableOpacity>
      </View>

      <View style={s.statStrip}>
        <View style={s.statItem}>
          <Text style={s.statNum}>{toReview.length}</Text>
          <Text style={s.statLabel}>To review</Text>
        </View>
        <View style={s.statDivider} />
        <View style={s.statItem}>
          <Text style={s.statNum}>{toPay.length}</Text>
          <Text style={s.statLabel}>To pay</Text>
        </View>
        <View style={s.statDivider} />
        <View style={s.statItem}>
          <Text style={[s.statNum, { fontSize: 16 }]}>{formatMoney(owedPaise)}</Text>
          <Text style={s.statLabel}>Owed out</Text>
        </View>
      </View>

      <View style={s.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {QUEUES.map((q) => {
            const n = byStatus(q.key).length;
            return (
              <TouchableOpacity
                key={q.key}
                style={[s.filterChip, queue === q.key && s.filterChipActive]}
                onPress={() => setQueue(q.key)}
              >
                <Text style={[s.filterText, queue === q.key && s.filterTextActive]}>
                  {q.label}{n ? ` · ${n}` : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView style={s.scroll} contentContainerStyle={{ paddingBottom: 40, paddingTop: 8 }}>
        {offline && (
          <View style={s.offline}>
            <View style={s.offlineDot} />
            <Text style={s.offlineTx}>Could not load the queue · this list may be incomplete</Text>
          </View>
        )}

        {unrouted.length > 0 && (
          <View style={s.warnBanner}>
            <Text style={s.warnBannerText}>
              {unrouted.length} claim(s) came from a project with no finance owner. Ask an
              admin to assign one so they stop reaching everybody.
            </Text>
          </View>
        )}

        {visible.length === 0 && (
          <View style={s.empty}>
            <Text style={{ fontSize: 38 }}>{queue === 'submitted' ? '✅' : '🧾'}</Text>
            <Text style={s.emptyText}>
              {offline
                ? 'The queue could not be loaded'
                : queue === 'submitted'
                  ? 'Nothing waiting on you'
                  : `No claims in ${QUEUES.find((q) => q.key === queue)?.label.toLowerCase()}`}
            </Text>
          </View>
        )}

        {visible.map((c) => {
          const st = statusStyleOf(c.status);
          const cat = categoryOf(c.category);
          return (
            <TouchableOpacity
              key={c.id}
              style={s.card}
              activeOpacity={0.85}
              onPress={() => navigation?.navigate('FinanceClaimReview', { claimId: c.id })}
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

              <Text style={s.amount}>
                {formatMoney(c.status === 'paid' || c.status === 'approved'
                  ? (c.approvedAmountPaise ?? c.amountPaise)
                  : c.amountPaise, c.currency)}
              </Text>
              <Text style={s.title} numberOfLines={2}>{c.title}</Text>

              <View style={s.metaRow}>
                <Text style={s.who}>{c.raisedByName ?? 'Employee'}</Text>
                <Text style={s.metaDot}>·</Text>
                <Text style={s.meta}>{c.projectName ?? 'Unassigned project'}</Text>
              </View>
              <Text style={s.meta}>
                Spent {fmtDate(c.expenseDate)} · raised {fmtDate(c.createdAt)}
              </Text>

              {c.status === 'approved' && (
                <View style={s.payPrompt}>
                  <Text style={s.payPromptText}>
                    Approved — transfer and record the reference ›
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F4F6' },

  // Green, not the indigo of the employee/manager apps: finance is a different
  // remit, and the colour is the fastest signal of which app you are in.
  header: {
    backgroundColor: '#064E3B',
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center',
  },
  headerHi: { fontSize: 12, color: 'rgba(255,255,255,0.6)' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#FFF', marginTop: 2 },
  bell: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center', justifyContent: 'center',
  },

  statStrip: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#064E3B', paddingBottom: 18, paddingHorizontal: 20,
  },
  statItem: { flex: 1, alignItems: 'center' },
  statNum: { fontSize: 22, fontWeight: '800', color: '#6EE7B7' },
  statLabel: { fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  statDivider: { width: 1, height: 32, backgroundColor: 'rgba(255,255,255,0.15)' },

  filterBar: { backgroundColor: '#FFF', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  filterChip: { paddingVertical: 7, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#F3F4F6' },
  filterChipActive: { backgroundColor: '#059669' },
  filterText: { fontSize: 13, color: '#6B7280', fontWeight: '600' },
  filterTextActive: { color: '#FFF' },

  scroll: { flex: 1 },

  offline: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginHorizontal: 16, marginBottom: 12, marginTop: 8 },
  offlineDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#F59E0B' },
  offlineTx: { fontSize: 12, color: '#B45309', fontWeight: '600' },

  warnBanner: { backgroundColor: '#FEF3C7', borderRadius: 10, padding: 12, marginHorizontal: 16, marginBottom: 12 },
  warnBannerText: { fontSize: 12, color: '#92400E', lineHeight: 18 },

  card: {
    backgroundColor: '#FFF', marginHorizontal: 16, marginBottom: 12,
    borderRadius: 14, padding: 14,
    elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  catTag: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ECFDF5', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  catTagIcon: { fontSize: 11 },
  catTagText: { fontSize: 11, fontWeight: '700', color: '#047857' },
  claimNo: { flex: 1, fontSize: 12, color: '#9CA3AF', fontWeight: '600', marginLeft: 8 },
  statusBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  statusText: { fontSize: 10, fontWeight: '700' },

  amount: { fontSize: 22, fontWeight: '800', color: '#111827' },
  title: { fontSize: 14, fontWeight: '600', color: '#374151', marginTop: 3, lineHeight: 20 },

  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  who: { fontSize: 12, fontWeight: '700', color: '#111827' },
  metaDot: { fontSize: 12, color: '#D1D5DB' },
  meta: { fontSize: 12, color: '#6B7280' },

  payPrompt: { backgroundColor: '#EDE9FE', borderRadius: 8, padding: 9, marginTop: 10 },
  payPromptText: { fontSize: 12, color: '#5B21B6', fontWeight: '700' },

  empty: { alignItems: 'center', paddingTop: 70, gap: 12, paddingHorizontal: 40 },
  emptyText: { fontSize: 14, color: '#9CA3AF', fontWeight: '500', textAlign: 'center' },
});
