import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar, Alert,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  PRIORITIES, STATUS_STYLE, APPROVAL_STYLE, DEPT_ICON_NAME, buildTracker, Ticket,
} from '../../data/ticketTaxonomy';
import { ticketApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import Icon from '../../components/Icon';
import { L, blue, zinc } from '../../data/luma';

const NEUTRAL_STATUS = { color: zinc[600], bg: zinc[100] };
function statusStyleOf(status: string): { color: string; bg: string } {
  return (STATUS_STYLE as Record<string, { color: string; bg: string }>)[status] ?? NEUTRAL_STATUS;
}

const NEUTRAL_PRIORITY = { key: '—' as any, color: zinc[600], bg: zinc[100] };
const NEUTRAL_APPROVAL = { color: zinc[600], bg: zinc[100], icon: 'help-circle' as const };
function priorityStyleOf(priority: string) {
  return PRIORITIES.find(p => p.key === priority) ?? NEUTRAL_PRIORITY;
}
function approvalStyleOf(approval: string) {
  return (APPROVAL_STYLE as Record<string, { color: string; bg: string; icon: any }>)[approval] ?? NEUTRAL_APPROVAL;
}

export default function TicketDetailScreen({ navigation, route }: any) {
  const ticket: Ticket | undefined = route?.params?.ticket;
  const [withdrawing, setWithdrawing] = useState(false);

  /* employee self-service: withdraw a ticket that is still open / pending approval */
  function handleWithdraw() {
    if (!ticket) return;
    Alert.alert('Withdraw Ticket', 'Withdraw this ticket? This cannot be undone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Withdraw',
        style: 'destructive',
        onPress: async () => {
          setWithdrawing(true);
          try {
            await ticketApi.cancel(ticket.id);
            setWithdrawing(false);
            navigation?.goBack();
          } catch (e: any) {
            setWithdrawing(false);
            Alert.alert('Could not withdraw', getErrorMessage(e, 'The ticket is still open. Please try again.'));
          }
        },
      },
    ]);
  }

  if (!ticket) {
    return (
      <View style={[s.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <Text style={{ color: L.sub }}>Ticket not found</Text>
      </View>
    );
  }

  const st      = statusStyleOf(ticket.status);
  const ap      = approvalStyleOf(ticket.approval);
  const pri     = priorityStyleOf(ticket.priority);
  const tracker = buildTracker(ticket);
  const canWithdraw = ticket.status === 'Open' || ticket.approval === 'Pending';

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          <TouchableOpacity style={s.glassIconBtn} onPress={() => navigation?.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Icon name="chevron-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.headerId}>{ticket.id}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
              <Icon name={DEPT_ICON_NAME[ticket.dept] ?? 'tag'} size={12} color="rgba(255,255,255,0.7)" />
              <Text style={s.headerDept}>{ticket.dept} Ticket</Text>
            </View>
          </View>
          <View style={[s.statusBadge, { backgroundColor: st.bg }]}>
            <Text style={[s.statusText, { color: st.color }]}>{ticket.status}</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>

        <View style={s.card}>
          <Text style={s.subject}>{ticket.subject}</Text>
          <Text style={s.path}>{ticket.category} › {ticket.subCategory}</Text>

          <View style={[s.approvalBanner, { backgroundColor: ap.bg }]}>
            <View style={[s.approvalIconWrap, { backgroundColor: '#FFFFFF' }]}>
              <Icon name={ap.icon} size={16} color={ap.color} strokeWidth={3} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.approvalTitle, { color: ap.color }]}>
                {ticket.approval === 'Pending'  ? 'Pending Approval'
                  : ticket.approval === 'Approved' ? 'Approved'
                  : 'Rejected'}
              </Text>
              <Text style={s.approvalDesc}>
                {ticket.approval === 'Pending'
                  ? 'Your request is waiting for manager approval.'
                  : ticket.approval === 'Approved'
                  ? `Approved and ${ticket.status === 'Resolved' || ticket.status === 'Closed' ? 'resolved' : 'being worked on'}.`
                  : 'This request was not approved. See the reason below.'}
              </Text>
            </View>
          </View>
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>STATUS</Text>
          <View style={s.tracker}>
            {tracker.map((stage, i) => {
              const last = i === tracker.length - 1;
              const dotColor = stage.rejected ? L.error.solid
                : stage.done ? L.success.solid
                : stage.current ? L.warning.solid
                : zinc[300];
              return (
                <View key={stage.label} style={s.stageRow}>
                  <View style={s.stageLeft}>
                    <View style={[s.stageDot, { backgroundColor: dotColor, borderColor: dotColor }]}>
                      {stage.done && !stage.rejected && <Icon name="check" size={11} color="#FFF" strokeWidth={3} />}
                      {stage.rejected && <Icon name="x" size={11} color="#FFF" strokeWidth={3} />}
                      {stage.current && !stage.done && !stage.rejected && <View style={s.stagePulse} />}
                    </View>
                    {!last && <View style={[s.stageLine, { backgroundColor: stage.done ? L.success.solid : L.border }]} />}
                  </View>
                  <View style={s.stageBody}>
                    <Text style={[
                      s.stageLabel,
                      (stage.done || stage.current) && { color: L.ink, fontWeight: '700' },
                      stage.rejected && { color: L.error.fg },
                    ]}>
                      {stage.label}
                    </Text>
                    {stage.current && !stage.done && <Text style={s.stageNow}>Current stage</Text>}
                  </View>
                </View>
              );
            })}
          </View>
        </View>

        <View style={s.card}>
          <Text style={s.cardTitle}>DETAILS</Text>
          <View style={s.kvRow}>
            <Text style={s.kvKey}>Department</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Icon name={DEPT_ICON_NAME[ticket.dept] ?? 'tag'} size={13} color={L.secondary} />
              <Text style={s.kvVal}>{ticket.dept}</Text>
            </View>
          </View>
          <View style={s.kvRow}><Text style={s.kvKey}>Category</Text><Text style={s.kvVal}>{ticket.category}</Text></View>
          <View style={s.kvRow}><Text style={s.kvKey}>Sub Category</Text><Text style={s.kvVal}>{ticket.subCategory}</Text></View>
          <View style={s.kvRow}>
            <Text style={s.kvKey}>Priority</Text>
            <View style={[s.priChip, { backgroundColor: pri.bg }]}>
              <View style={[s.priDot, { backgroundColor: pri.color }]} />
              <Text style={[s.priText, { color: pri.color }]}>{ticket.priority}</Text>
            </View>
          </View>
          <View style={s.kvRow}><Text style={s.kvKey}>Raised On</Text><Text style={s.kvVal}>{ticket.createdAt}</Text></View>
          {ticket.agent && (
            <View style={[s.kvRow, { borderBottomWidth: 0 }]}><Text style={s.kvKey}>Assigned To</Text><Text style={s.kvVal}>{ticket.agent}</Text></View>
          )}
        </View>

        {ticket.description ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>DESCRIPTION</Text>
            <Text style={s.descText}>{ticket.description}</Text>
          </View>
        ) : null}

        {ticket.timeline && ticket.timeline.length > 0 && (
          <View style={s.card}>
            <Text style={s.cardTitle}>ACTIVITY</Text>
            <View style={{ marginTop: 8 }}>
              {ticket.timeline.map((ev, i) => {
                const last    = i === ticket.timeline!.length - 1;
                const pending = ev.at === null;
                return (
                  <View key={i} style={s.evRow}>
                    <View style={s.evLeft}>
                      <View style={[s.evDot, pending && s.evDotPending]} />
                      {!last && <View style={s.evLine} />}
                    </View>
                    <View style={s.evBody}>
                      <Text style={[s.evLabel, pending && { color: L.faint }]}>{ev.label}</Text>
                      <Text style={s.evMeta}>{ev.at ?? 'Pending'}{ev.by ? ` · ${ev.by}` : ''}</Text>
                      {ev.note ? <Text style={s.evNote}>{ev.note}</Text> : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {ticket.notify && ticket.notify.length > 0 && (
          <View style={s.card}>
            <Text style={s.cardTitle}>NOTIFYING</Text>
            <View style={s.notifyWrap}>
              {ticket.notify.map(name => (
                <View key={name} style={s.notifyChip}>
                  <View style={s.chipAvatar}><Text style={s.chipAvatarText}>{name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</Text></View>
                  <Text style={s.chipName}>{name}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {canWithdraw && (
          <TouchableOpacity style={[s.withdrawBtn, withdrawing && s.withdrawBtnDisabled]} onPress={handleWithdraw} disabled={withdrawing} activeOpacity={0.85}>
            <Icon name="x" size={15} color={L.error.fg} />
            <Text style={s.withdrawText}>{withdrawing ? 'Withdrawing…' : 'Withdraw ticket'}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: {
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 16,
    flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  glassIconBtn: {
    width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder,
  },
  headerId:   { fontSize: 17, fontWeight: '700', color: '#FFF' },
  headerDept: { fontSize: 12, color: 'rgba(255,255,255,0.7)' },
  statusBadge:{ borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5 },
  statusText: { fontSize: 11, fontWeight: '700' },

  scroll: { flex: 1 },

  card: { backgroundColor: L.card, marginHorizontal: 16, marginTop: 12, borderRadius: L.radius.lg, padding: 16, ...L.shadowMedium },
  cardTitle: { fontSize: 11, fontWeight: '700', color: L.faint, letterSpacing: 0.8 },

  subject: { fontSize: 17, fontWeight: '800', color: L.ink, lineHeight: 23, marginTop: 4 },
  path:    { fontSize: 12, color: L.sub, marginTop: 4, marginBottom: 14 },

  approvalBanner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: L.radius.md, padding: 14 },
  approvalIconWrap: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  approvalTitle:  { fontSize: 15, fontWeight: '800' },
  approvalDesc:   { fontSize: 12, color: L.sub, marginTop: 2 },

  tracker: { marginTop: 14 },
  stageRow: { flexDirection: 'row' },
  stageLeft: { width: 28, alignItems: 'center' },
  stageDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  stagePulse:   { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFF' },
  stageLine:    { width: 2, flex: 1, marginVertical: 2 },
  stageBody:    { flex: 1, paddingBottom: 18, paddingLeft: 10, paddingTop: 1 },
  stageLabel:   { fontSize: 14, color: L.faint },
  stageNow:     { fontSize: 11, color: L.warning.fg, fontWeight: '600', marginTop: 2 },

  kvRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  kvKey: { fontSize: 13, color: L.sub },
  kvVal: { fontSize: 14, color: L.ink, fontWeight: '600' },

  priChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  priDot:  { width: 7, height: 7, borderRadius: 4 },
  priText: { fontSize: 11, fontWeight: '700' },

  descText: { fontSize: 14, color: '#374151', lineHeight: 21, marginTop: 10 },

  evRow:  { flexDirection: 'row' },
  evLeft: { width: 20, alignItems: 'center' },
  evDot:  { width: 10, height: 10, borderRadius: 5, backgroundColor: L.primary, marginTop: 3 },
  evDotPending: { backgroundColor: zinc[300] },
  evLine: { width: 2, flex: 1, backgroundColor: L.border, marginVertical: 2 },
  evBody: { flex: 1, paddingBottom: 16, paddingLeft: 10 },
  evLabel:{ fontSize: 14, color: L.ink, fontWeight: '600' },
  evMeta: { fontSize: 11, color: L.faint, marginTop: 2 },
  evNote: { fontSize: 12, color: L.sub, marginTop: 4, backgroundColor: zinc[50], borderRadius: 8, padding: 8, lineHeight: 17 },

  notifyWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  notifyChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EEF2FF', borderRadius: 20, paddingVertical: 5, paddingHorizontal: 8, borderWidth: 1, borderColor: '#C7D2FE' },
  chipAvatar: { width: 22, height: 22, borderRadius: 11, backgroundColor: L.secondary, alignItems: 'center', justifyContent: 'center' },
  chipAvatarText: { color: '#FFF', fontSize: 9, fontWeight: '700' },
  chipName: { fontSize: 12, color: '#3730A3', fontWeight: '600' },

  withdrawBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginHorizontal: 16, marginTop: 16, borderRadius: L.radius.md, paddingVertical: 15,
    backgroundColor: L.error.bg, borderWidth: 1, borderColor: L.error.border,
  },
  withdrawBtnDisabled: { opacity: 0.6 },
  withdrawText: { color: L.error.fg, fontSize: 15, fontWeight: '700' },
});
