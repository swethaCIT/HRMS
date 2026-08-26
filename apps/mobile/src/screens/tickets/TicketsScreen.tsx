import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  PRIORITIES, STATUS_STYLE, APPROVAL_STYLE, DEPT_ICON_NAME,
  Ticket, TicketStatus,
} from '../../data/ticketTaxonomy';
import { ticketApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import Icon from '../../components/Icon';
import { L, blue, zinc } from '../../data/luma';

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

/* Neutral/gray chip for cancelled (and any status not in STATUS_STYLE). */
const NEUTRAL_STATUS = { color: zinc[600], bg: zinc[100] };
function statusStyleOf(status: string): { color: string; bg: string } {
  return (STATUS_STYLE as Record<string, { color: string; bg: string }>)[status] ?? NEUTRAL_STATUS;
}

/* Same idea as statusStyleOf: a ticket whose priority or approval isn't one of
   the known values must render neutrally, not crash the whole list. */
const NEUTRAL_PRIORITY = { key: '—' as any, color: zinc[600], bg: zinc[100] };
const NEUTRAL_APPROVAL = { color: zinc[600], bg: zinc[100], icon: 'help-circle' as const };
function priorityStyleOf(priority: string) {
  return PRIORITIES.find(p => p.key === priority) ?? NEUTRAL_PRIORITY;
}
function approvalStyleOf(approval: string) {
  return (APPROVAL_STYLE as Record<string, { color: string; bg: string; icon: any }>)[approval] ?? NEUTRAL_APPROVAL;
}

/**
 * Starts empty. This list used to be seeded with four invented tickets, which
 * were also retained on any fetch failure — so the first thing an employee
 * saw on this tab, and every count in the Open/In-Progress/Resolved strip,
 * was fabricated.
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
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            {navigation?.canGoBack?.() && (
              <TouchableOpacity style={s.glassIconBtn} onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Icon name="chevron-left" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            )}
            <View>
              <Text style={s.headerTitle}>Tickets</Text>
              <Text style={s.headerSub}>{tickets.length} total · {counts.open + counts.progress} active</Text>
            </View>
          </View>
        </View>

        <View style={s.statStrip}>
          <View style={s.statItem}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={[s.statDot, { backgroundColor: blue[300] }]} /><Text style={s.statNum}>{counts.open}</Text>
            </View>
            <Text style={s.statLabel}>Open</Text>
          </View>
          <View style={s.statDivider} />
          <View style={s.statItem}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={[s.statDot, { backgroundColor: '#FDE68A' }]} /><Text style={s.statNum}>{counts.progress}</Text>
            </View>
            <Text style={s.statLabel}>In Progress</Text>
          </View>
          <View style={s.statDivider} />
          <View style={s.statItem}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={[s.statDot, { backgroundColor: '#86EFAC' }]} /><Text style={s.statNum}>{counts.resolved}</Text>
            </View>
            <Text style={s.statLabel}>Resolved</Text>
          </View>
        </View>
      </LinearGradient>

      {/* ── Filter chips ── */}
      <View style={s.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {FILTERS.map(f => (
            <TouchableOpacity key={f} style={[s.filterChip, filter === f && s.filterChipActive]} onPress={() => setFilter(f)}>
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
        <TouchableOpacity style={s.claimsCard} activeOpacity={0.85} onPress={() => navigation?.navigate('Claims')}>
          <View style={s.claimsIconWrap}><Icon name="credit-card" size={18} color={L.success.fg} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.claimsTitle}>Claiming an expense?</Text>
            <Text style={s.claimsBody}>Trips, hotels, equipment you paid for — refunded through Claims.</Text>
          </View>
          <Icon name="chevron-right" size={18} color={L.success.fg} />
        </TouchableOpacity>

        {offline && (
          <View style={s.offline}>
            <Icon name="alert-triangle" size={14} color={L.warning.fg} />
            <Text style={s.offlineTx}>Could not load your tickets · this list may be incomplete</Text>
          </View>
        )}
        {visible.length === 0 && (
          <View style={s.empty}>
            <Icon name="tag" size={32} color={zinc[300]} />
            <Text style={s.emptyText}>
              {offline ? 'Your tickets could not be loaded' : `No ${filter !== 'All' ? filter.toLowerCase() + ' ' : ''}tickets`}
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
                  <Icon name={DEPT_ICON_NAME[t.dept] ?? 'tag'} size={11} color={L.secondary} />
                  <Text style={s.deptTagText}>{t.dept}</Text>
                </View>
                <Text style={s.ticketId}>{t.id}</Text>
                <View style={[s.statusBadge, { backgroundColor: st.bg }]}>
                  <Text style={[s.statusText, { color: st.color }]}>{t.status}</Text>
                </View>
              </View>

              <Text style={s.subject} numberOfLines={2}>{t.subject}</Text>
              <Text style={s.path}>{t.category} › {t.subCategory}</Text>

              <View style={s.approvalRow}>
                <View style={[s.approvalBadge, { backgroundColor: ap.bg }]}>
                  <Icon name={ap.icon} size={11} color={ap.color} strokeWidth={3} />
                  <Text style={[s.approvalText, { color: ap.color }]}>{t.approval}</Text>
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
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Text style={s.metaText}>{t.agent ? `${t.agent} · ` : ''}{t.createdAt}</Text>
                  <Icon name="chevron-right" size={13} color={zinc[300]} />
                </View>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* ── Raise a Ticket FAB ── */}
      <View style={s.fabWrap}>
        <TouchableOpacity style={s.fab} activeOpacity={0.85} onPress={() => navigation?.navigate('RaiseTicket')}>
          <Icon name="plus" size={18} color="#FFF" />
          <Text style={s.fabText}>Raise a Ticket</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: {
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  glassIconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
  },
  headerTitle: { fontSize: 22, fontWeight: '700', color: '#FFF' },
  headerSub:   { fontSize: 12, color: 'rgba(255,255,255,0.65)', marginTop: 2 },

  /* stat strip */
  statStrip: { flexDirection: 'row', alignItems: 'center', paddingBottom: 18, paddingHorizontal: 20 },
  statItem:    { flex: 1, alignItems: 'center' },
  statDot:     { width: 7, height: 7, borderRadius: 3.5 },
  statNum:     { fontSize: 22, fontWeight: '800', color: '#FFF' },
  statLabel:   { fontSize: 11, color: 'rgba(255,255,255,0.65)', marginTop: 3 },
  statDivider: { width: 1, height: 32, backgroundColor: 'rgba(255,255,255,0.18)' },

  /* filter */
  filterBar: { backgroundColor: L.card, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  filterChip:       { paddingVertical: 7, paddingHorizontal: 16, borderRadius: 20, backgroundColor: zinc[100] },
  filterChipActive: { backgroundColor: L.primary },
  filterText:       { fontSize: 13, color: L.sub, fontWeight: '600' },
  filterTextActive: { color: '#FFF' },

  scroll: { flex: 1 },

  /* offline banner */
  offline: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: L.warning.bg, borderWidth: 1, borderColor: L.warning.border, borderRadius: L.radius.sm, paddingVertical: 8, paddingHorizontal: 12, marginHorizontal: 16, marginBottom: 12, marginTop: 8 },
  offlineTx: { fontSize: 12, color: L.warning.fg, fontWeight: '600' },

  /* claims signpost */
  claimsCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: L.success.bg, borderRadius: L.radius.md,
    padding: 14, marginHorizontal: 16, marginTop: 8, marginBottom: 4,
    borderWidth: 1, borderColor: L.success.border,
  },
  claimsIconWrap: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  claimsTitle: { fontSize: 14, fontWeight: '700', color: L.success.fg },
  claimsBody: { fontSize: 12, color: '#166534', marginTop: 2, lineHeight: 17 },

  /* card */
  card: { backgroundColor: L.card, marginHorizontal: 16, marginBottom: 12, borderRadius: L.radius.lg, padding: 14, ...L.shadowMedium },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  deptTag: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#EEF2FF', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  deptTagText: { fontSize: 11, fontWeight: '700', color: L.secondary },
  ticketId:    { flex: 1, fontSize: 12, color: L.faint, fontWeight: '600', marginLeft: 8 },
  statusBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  statusText:  { fontSize: 10, fontWeight: '700' },

  subject: { fontSize: 15, fontWeight: '700', color: L.ink, lineHeight: 21 },
  path:    { fontSize: 12, color: L.sub, marginTop: 4 },

  approvalRow:   { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  approvalBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  approvalText:  { fontSize: 11, fontWeight: '700' },
  approvalHint:  { fontSize: 11, color: L.faint, flex: 1 },

  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 },
  priChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  priDot:  { width: 7, height: 7, borderRadius: 4 },
  priText: { fontSize: 11, fontWeight: '700' },
  metaText:{ fontSize: 11, color: L.faint },

  /* empty */
  empty:     { alignItems: 'center', paddingTop: 70, gap: 12 },
  emptyText: { fontSize: 14, color: L.faint, fontWeight: '500' },

  /* fab */
  fabWrap: { position: 'absolute', bottom: 16, left: 16, right: 16 },
  fab: {
    backgroundColor: L.primary, borderRadius: L.radius.lg, paddingVertical: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    ...L.shadowLarge, shadowColor: blue[600],
  },
  fabText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
});
