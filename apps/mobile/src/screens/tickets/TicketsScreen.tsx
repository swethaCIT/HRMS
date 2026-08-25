import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
} from 'react-native';
import {
  PRIORITIES, STATUS_STYLE, APPROVAL_STYLE,
  Ticket, TicketStatus,
} from '../../data/ticketTaxonomy';
import { ticketApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';

function fmtDate(iso: string): string {
  try { return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return iso; }
}
function mapTicket(t: any): Ticket {
  return {
    id: t.ticketId || t.id,
    subject: t.subject,
    dept: t.dept,
    category: t.category,
    subCategory: t.subCategory,
    priority: t.priority,
    status: t.status,
    approval: t.approval,
    createdAt: fmtDate(t.createdAt),
    agent: t.agent,
    description: t.description,
    timeline: [{ label: 'Ticket submitted', at: fmtDate(t.createdAt), by: 'You' }],
  };
}

const DEPT_ICON: Record<string, string> = { HR: '🧑‍💼', IT: '💻', Admin: '🗂️', Others: '❓' };

/* Neutral/gray chip for cancelled (and any status not in STATUS_STYLE). */
const NEUTRAL_STATUS = { color: '#6B7280', bg: '#F3F4F6' };
function statusStyleOf(status: string): { color: string; bg: string } {
  return (STATUS_STYLE as Record<string, { color: string; bg: string }>)[status] ?? NEUTRAL_STATUS;
}

/* Same idea as statusStyleOf: a ticket whose priority or approval isn't one of
   the known values must render neutrally, not crash the whole list. Both of
   these were previously dereferenced bare — `PRIORITIES.find(...)!` and
   `APPROVAL_STYLE[t.approval]` — while the status lookup beside them had
   already been hardened. */
const NEUTRAL_PRIORITY = { key: '—' as any, color: '#6B7280', bg: '#F3F4F6' };
const NEUTRAL_APPROVAL = { color: '#6B7280', bg: '#F3F4F6', icon: '—' };
function priorityStyleOf(priority: string) {
  return PRIORITIES.find(p => p.key === priority) ?? NEUTRAL_PRIORITY;
}
function approvalStyleOf(approval: string) {
  return (APPROVAL_STYLE as Record<string, { color: string; bg: string; icon: string }>)[approval] ?? NEUTRAL_APPROVAL;
}


/**
 * Starts empty. This list used to be seeded with four invented tickets
 * (TKT-1043 "Laptop not powering on" and friends) which were also retained on
 * any fetch failure — so the first thing an employee saw on this tab, and
 * every count in the Open/In-Progress/Resolved strip, was fabricated.
 */

const FILTERS: ('All' | TicketStatus)[] = ['All', 'Open', 'In Progress', 'Resolved', 'Closed'];

export default function TicketsScreen({ navigation }: any) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [filter, setFilter]   = useState<'All' | TicketStatus>('All');
  const [offline, setOffline] = useState(false);

  /* fetch my real tickets on mount; show nothing rather than fixtures on failure */
  const loadTickets = React.useCallback(async () => {
    try {
      const { data } = await ticketApi.getMine();
      setTickets(Array.isArray(data) ? data.map(mapTicket) : []);
      setOffline(false);
    } catch {
      // Show nothing rather than stale fixtures, and say the load failed.
      setTickets([]);
      setOffline(true);
    }
  }, []);

  /* Refetch on focus, then keep polling every 15s while this screen stays
   * open, so a manager's approve/reject shows up while the employee is
   * looking, not only after raising/withdrawing a ticket themselves. */
  useLivePolling(loadTickets);

  const visible = filter === 'All' ? tickets : tickets.filter(t => t.status === filter);

  const counts = {
    open: tickets.filter(t => t.status === 'Open').length,
    progress: tickets.filter(t => t.status === 'In Progress').length,
    resolved: tickets.filter(t => t.status === 'Resolved' || t.status === 'Closed').length,
  };

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />

      {/* ── Header ── */}
      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          {navigation?.canGoBack?.() && (
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={s.headerBack}>←</Text>
            </TouchableOpacity>
          )}
          <View>
            <Text style={s.headerTitle}>Tickets</Text>
            <Text style={s.headerSub}>{tickets.length} total · {counts.open + counts.progress} active</Text>
          </View>
        </View>
      </View>

      {/* ── Stat strip ── */}
      <View style={s.statStrip}>
        <View style={s.statItem}>
          <Text style={[s.statNum, { color: '#60A5FA' }]}>{counts.open}</Text>
          <Text style={s.statLabel}>Open</Text>
        </View>
        <View style={s.statDivider} />
        <View style={s.statItem}>
          <Text style={[s.statNum, { color: '#FBBF24' }]}>{counts.progress}</Text>
          <Text style={s.statLabel}>In Progress</Text>
        </View>
        <View style={s.statDivider} />
        <View style={s.statItem}>
          <Text style={[s.statNum, { color: '#34D399' }]}>{counts.resolved}</Text>
          <Text style={s.statLabel}>Resolved</Text>
        </View>
      </View>

      {/* ── Filter chips ── */}
      <View style={s.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {FILTERS.map(f => (
            <TouchableOpacity
              key={f}
              style={[s.filterChip, filter === f && s.filterChipActive]}
              onPress={() => setFilter(f)}
            >
              <Text style={[s.filterText, filter === f && s.filterTextActive]}>{f}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* ── Ticket list ── */}
      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 96, paddingTop: 8 }}>
        {/* Reimbursement is not a ticket — it has its own flow, with the bill,
            the project it belongs to, and a finance approval that actually
            moves money. Signposted here because "raise a ticket" is most
            people's first instinct for anything they want from the company. */}
        <TouchableOpacity
          style={s.claimsCard}
          activeOpacity={0.85}
          onPress={() => navigation?.navigate('Claims')}
        >
          <Text style={s.claimsIcon}>🧾</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.claimsTitle}>Claiming an expense?</Text>
            <Text style={s.claimsBody}>
              Trips, hotels, equipment you paid for — refunded through Claims.
            </Text>
          </View>
          <Text style={s.claimsChevron}>›</Text>
        </TouchableOpacity>

        {offline && (
          <View style={s.offline}>
            <View style={s.offlineDot} />
            <Text style={s.offlineTx}>Could not load your tickets · this list may be incomplete</Text>
          </View>
        )}
        {visible.length === 0 && (
          <View style={s.empty}>
            <Text style={{ fontSize: 38 }}>🎫</Text>
            <Text style={s.emptyText}>
              {offline
                ? 'Your tickets could not be loaded'
                : `No ${filter !== 'All' ? filter.toLowerCase() + ' ' : ''}tickets`}
            </Text>
          </View>
        )}

        {visible.map(t => {
          const st  = statusStyleOf(t.status);
          const pri = priorityStyleOf(t.priority);
          const ap  = approvalStyleOf(t.approval);
          return (
            <TouchableOpacity
              key={t.id}
              style={s.card}
              activeOpacity={0.85}
              onPress={() => navigation?.navigate('TicketDetail', { ticket: t })}
            >
              <View style={s.cardTop}>
                <View style={s.deptTag}>
                  <Text style={s.deptTagIcon}>{DEPT_ICON[t.dept] ?? '🎫'}</Text>
                  <Text style={s.deptTagText}>{t.dept}</Text>
                </View>
                <Text style={s.ticketId}>{t.id}</Text>
                <View style={[s.statusBadge, { backgroundColor: st.bg }]}>
                  <Text style={[s.statusText, { color: st.color }]}>{t.status}</Text>
                </View>
              </View>

              <Text style={s.subject} numberOfLines={2}>{t.subject}</Text>
              <Text style={s.path}>{t.category} › {t.subCategory}</Text>

              {/* approval row */}
              <View style={s.approvalRow}>
                <View style={[s.approvalBadge, { backgroundColor: ap.bg }]}>
                  <Text style={[s.approvalText, { color: ap.color }]}>{ap.icon} {t.approval}</Text>
                </View>
                <Text style={s.approvalHint}>
                  {t.approval === 'Pending'  ? 'Awaiting manager approval'
                    : t.approval === 'Approved' ? 'Approved · being handled'
                    : 'Request rejected'}
                </Text>
              </View>

              <View style={s.cardFooter}>
                <View style={[s.priChip, { backgroundColor: pri.bg }]}>
                  <View style={[s.priDot, { backgroundColor: pri.color }]} />
                  <Text style={[s.priText, { color: pri.color }]}>{t.priority}</Text>
                </View>
                <Text style={s.metaText}>
                  {t.agent ? `${t.agent} · ` : ''}{t.createdAt}  ›
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* ── Raise a Ticket FAB ── */}
      <View style={s.fabWrap}>
        <TouchableOpacity
          style={s.fab}
          activeOpacity={0.85}
          onPress={() => navigation?.navigate('RaiseTicket')}
        >
          <Text style={s.fabPlus}>＋</Text>
          <Text style={s.fabText}>Raise a Ticket</Text>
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
  headerSub:   { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  headerBack:  { fontSize: 26, color: '#FFF', fontWeight: '600' },
  avatar:      { width: 36, height: 36, borderRadius: 18, backgroundColor: '#4F46E5', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.3)' },
  avatarText:  { color: '#FFF', fontWeight: '700', fontSize: 12 },

  /* stat strip */
  statStrip: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#1E1B4B', paddingBottom: 18, paddingHorizontal: 20,
  },
  statItem:    { flex: 1, alignItems: 'center' },
  statNum:     { fontSize: 22, fontWeight: '800' },
  statLabel:   { fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  statDivider: { width: 1, height: 32, backgroundColor: 'rgba(255,255,255,0.15)' },

  /* filter */
  filterBar: { backgroundColor: '#FFF', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  filterChip:       { paddingVertical: 7, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#F3F4F6' },
  filterChipActive: { backgroundColor: '#4F46E5' },
  filterText:       { fontSize: 13, color: '#6B7280', fontWeight: '600' },
  filterTextActive: { color: '#FFF' },

  scroll: { flex: 1 },

  /* offline banner */
  offline: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginHorizontal: 16, marginBottom: 12, marginTop: 8 },
  offlineDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#F59E0B' },
  offlineTx: { fontSize: 12, color: '#B45309', fontWeight: '600' },

  /* claims signpost */
  claimsCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#ECFDF5', borderRadius: 12, padding: 14,
    marginHorizontal: 16, marginTop: 8, marginBottom: 4,
    borderWidth: 1, borderColor: '#A7F3D0',
  },
  claimsIcon: { fontSize: 22 },
  claimsTitle: { fontSize: 14, fontWeight: '700', color: '#065F46' },
  claimsBody: { fontSize: 12, color: '#047857', marginTop: 2, lineHeight: 17 },
  claimsChevron: { fontSize: 22, color: '#059669', fontWeight: '700' },

  /* card */
  card: {
    backgroundColor: '#FFF', marginHorizontal: 16, marginBottom: 12,
    borderRadius: 14, padding: 14,
    elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  deptTag: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#EEF2FF', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  deptTagIcon: { fontSize: 11 },
  deptTagText: { fontSize: 11, fontWeight: '700', color: '#4F46E5' },
  ticketId:    { flex: 1, fontSize: 12, color: '#9CA3AF', fontWeight: '600', marginLeft: 8 },
  statusBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  statusText:  { fontSize: 10, fontWeight: '700' },

  subject: { fontSize: 15, fontWeight: '700', color: '#1F2937', lineHeight: 21 },
  path:    { fontSize: 12, color: '#6B7280', marginTop: 4 },

  approvalRow:   { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  approvalBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  approvalText:  { fontSize: 11, fontWeight: '700' },
  approvalHint:  { fontSize: 11, color: '#9CA3AF', flex: 1 },

  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 },
  priChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  priDot:  { width: 7, height: 7, borderRadius: 4 },
  priText: { fontSize: 11, fontWeight: '700' },
  metaText:{ fontSize: 11, color: '#9CA3AF' },

  /* empty */
  empty:     { alignItems: 'center', paddingTop: 70, gap: 12 },
  emptyText: { fontSize: 14, color: '#9CA3AF', fontWeight: '500' },

  /* fab */
  fabWrap: { position: 'absolute', bottom: 16, left: 16, right: 16 },
  fab: {
    backgroundColor: '#4F46E5', borderRadius: 16, paddingVertical: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    elevation: 6, shadowColor: '#4F46E5', shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
  },
  fabPlus: { color: '#FFF', fontSize: 20, fontWeight: '700' },
  fabText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
});
