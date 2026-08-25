import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, StatusBar,
  Alert, ActivityIndicator, Linking,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { expenseApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import { getErrorMessage } from '../../utils/errorMessage';
import {
  statusStyleOf, categoryOf, formatMoney, fmtDate, fmtDateTime,
  ATTACHMENT_KIND_LABEL, EVENT_LABEL,
} from '../../data/expenseTaxonomy';
import { ExpenseClaim, ExpenseAttachment, ExpenseClaimEvent } from '../../types';

/**
 * The claimant's view of one claim: where it stands, what finance said, what is
 * attached, and its full history.
 *
 * Read-only except for two things the claimant genuinely owns — attaching more
 * evidence (which also puts a sent-back claim straight back into finance's
 * queue) and withdrawing a claim nobody has decided yet.
 */
export default function ExpenseDetailScreen({ route, navigation }: any) {
  const claimId: string = route?.params?.claimId;

  const [claim, setClaim] = useState<ExpenseClaim | null>(null);
  const [attachments, setAttachments] = useState<ExpenseAttachment[]>([]);
  const [history, setHistory] = useState<ExpenseClaimEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!claimId) return;
    try {
      // Fetched together: three sequential awaits would show the screen
      // assembling itself a section at a time on a slow connection.
      const [c, a, h] = await Promise.all([
        expenseApi.getOne(claimId),
        expenseApi.attachments(claimId).catch(() => ({ data: [] })),
        expenseApi.history(claimId).catch(() => ({ data: [] })),
      ]);
      setClaim(c.data);
      setAttachments(Array.isArray(a.data) ? a.data : []);
      setHistory(Array.isArray(h.data) ? h.data : []);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [claimId]);

  useLivePolling(load);

  const attach = async (kind: 'bill' | 'bank_statement') => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'application/pdf'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      setBusy(true);
      await expenseApi.upload(
        claimId,
        { uri: a.uri, name: a.name ?? `${kind}-${Date.now()}`, type: a.mimeType ?? 'application/octet-stream' },
        kind,
      );
      await load();
      Alert.alert(
        'Attached',
        claim?.status === 'info_requested'
          ? 'Your claim has gone back to finance for review.'
          : 'Finance can now see this document.',
      );
    } catch (err) {
      Alert.alert('Could not attach', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const withdraw = () => {
    Alert.alert('Withdraw this claim?', 'Finance will be told it no longer needs reviewing.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Withdraw',
        style: 'destructive',
        onPress: async () => {
          try {
            setBusy(true);
            await expenseApi.cancel(claimId);
            await load();
          } catch (err) {
            Alert.alert('Could not withdraw', getErrorMessage(err));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const openFile = async (url: string | null) => {
    if (!url) {
      Alert.alert('No link available', 'File storage is not configured on this server.');
      return;
    }
    const ok = await Linking.canOpenURL(url).catch(() => false);
    if (ok) Linking.openURL(url);
    else Alert.alert('Could not open the file');
  };

  if (loading) {
    return (
      <View style={[s.root, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator color="#4F46E5" size="large" />
      </View>
    );
  }

  if (failed || !claim) {
    return (
      <View style={s.root}>
        <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />
        <View style={s.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={s.headerBack}>←</Text>
          </TouchableOpacity>
          <Text style={[s.headerTitle, { marginLeft: 10 }]}>Claim</Text>
        </View>
        <View style={s.empty}>
          <Text style={{ fontSize: 38 }}>🧾</Text>
          <Text style={s.emptyText}>This claim could not be loaded</Text>
          <TouchableOpacity style={s.retryBtn} onPress={load}>
            <Text style={s.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const st = statusStyleOf(claim.status);
  const cat = categoryOf(claim.category);
  const canEdit = claim.status === 'submitted' || claim.status === 'info_requested';
  const cut = claim.approvedAmountPaise != null && claim.approvedAmountPaise !== claim.amountPaise;
  const bills = attachments.filter((a) => a.kind === 'bill');
  const statements = attachments.filter((a) => a.kind === 'bank_statement');

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />

      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Text style={s.headerBack}>←</Text>
        </TouchableOpacity>
        <View style={{ marginLeft: 10, flex: 1 }}>
          <Text style={s.headerTitle}>{claim.claimNo}</Text>
          <Text style={s.headerSub}>{claim.projectName ?? 'Project'}</Text>
        </View>
      </View>

      <ScrollView style={s.scroll} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* ── Headline ── */}
        <View style={s.hero}>
          <View style={[s.statusBadge, { backgroundColor: st.bg, alignSelf: 'flex-start' }]}>
            <Text style={[s.statusText, { color: st.color }]}>{st.label}</Text>
          </View>
          <Text style={s.heroAmount}>{formatMoney(claim.amountPaise, claim.currency)}</Text>
          {cut && (
            <Text style={s.heroApproved}>
              Approved for {formatMoney(claim.approvedAmountPaise, claim.currency)}
            </Text>
          )}
          <Text style={s.heroTitle}>{claim.title}</Text>
          <Text style={s.heroMeta}>{cat.icon} {cat.label} · spent {fmtDate(claim.expenseDate)}</Text>
        </View>

        {/* ── What finance said ── */}
        {!!claim.decisionNote && (
          <View
            style={[
              s.noteBox,
              claim.status === 'rejected' && { backgroundColor: '#FEE2E2' },
              claim.status === 'info_requested' && { backgroundColor: '#FEF3C7' },
            ]}
          >
            <Text style={s.noteLabel}>
              {claim.status === 'info_requested' ? 'Finance needs' : 'Finance said'}
            </Text>
            <Text style={s.noteText}>{claim.decisionNote}</Text>
            {!!claim.decidedByName && (
              <Text style={s.noteBy}>— {claim.decidedByName} · {fmtDateTime(claim.decidedAt)}</Text>
            )}
          </View>
        )}

        {/* ── Payment ── */}
        {claim.status === 'paid' && (
          <View style={s.paidBox}>
            <Text style={s.paidTitle}>
              {formatMoney(claim.approvedAmountPaise ?? claim.amountPaise, claim.currency)} transferred
            </Text>
            <Text style={s.paidLine}>
              To {claim.payoutMethod === 'upi' ? 'your UPI id' : `${claim.bankName ?? 'your bank'} •••• ${claim.bankAccountLast4 ?? '****'}`}
            </Text>
            <Text style={s.paidLine}>Reference {claim.paymentReference}</Text>
            <Text style={s.paidHint}>
              Allow a working day for it to appear. Quote the reference if you need to chase it.
            </Text>
          </View>
        )}

        {!!claim.description && (
          <>
            <Text style={s.section}>Detail</Text>
            <View style={s.card}><Text style={s.body}>{claim.description}</Text></View>
          </>
        )}

        {/* ── Refund destination (masked) ── */}
        <Text style={s.section}>Refund to</Text>
        <View style={s.card}>
          {claim.payoutMethod === 'upi' ? (
            <Row k="Method" v="UPI" />
          ) : (
            <>
              <Row k="Holder" v={claim.bankAccountHolder ?? '—'} />
              <Row k="Bank" v={claim.bankName ?? '—'} />
              {/* Only the last four are ever sent to this screen — the full
                  number lives behind finance's audited payout endpoint. */}
              <Row k="Account" v={`•••• ${claim.bankAccountLast4 ?? '****'}`} />
              <Row k="IFSC" v={claim.bankIfsc ?? '—'} />
            </>
          )}
        </View>

        {/* ── Evidence ── */}
        <Text style={s.section}>Evidence</Text>
        {attachments.length === 0 && (
          <View style={s.card}>
            <Text style={s.emptyInline}>
              Nothing attached yet. Finance cannot process a claim without the bill.
            </Text>
          </View>
        )}
        {attachments.map((a) => (
          <TouchableOpacity key={a.id} style={s.fileRow} onPress={() => openFile(a.downloadUrl)}>
            <Text style={s.fileKind}>{ATTACHMENT_KIND_LABEL[a.kind] ?? a.kind}</Text>
            <Text style={s.fileName} numberOfLines={1}>{a.filename}</Text>
            <Text style={s.fileOpen}>Open ›</Text>
          </TouchableOpacity>
        ))}

        {canEdit && (
          <View style={{ gap: 10, marginTop: 12 }}>
            <TouchableOpacity style={s.attachBtn} disabled={busy} onPress={() => attach('bill')}>
              <Text style={s.attachBtnText}>
                📎  {bills.length ? 'Attach another bill' : 'Attach the bill'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.attachBtn} disabled={busy} onPress={() => attach('bank_statement')}>
              <Text style={s.attachBtnText}>
                🏦  {statements.length ? 'Attach another statement' : 'Attach bank statement'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── History ── */}
        <Text style={s.section}>History</Text>
        <View style={s.card}>
          {history.length === 0 ? (
            <Text style={s.emptyInline}>No activity recorded</Text>
          ) : (
            history.map((e, i) => (
              <View key={e.id} style={[s.event, i === history.length - 1 && { borderBottomWidth: 0, paddingBottom: 0 }]}>
                <View style={s.eventDot} />
                <View style={{ flex: 1 }}>
                  <Text style={s.eventLabel}>{EVENT_LABEL[e.action] ?? e.action}</Text>
                  {!!e.note && <Text style={s.eventNote}>{e.note}</Text>}
                  <Text style={s.eventMeta}>
                    {e.actorName ?? 'System'}{e.actorRole ? ` · ${e.actorRole}` : ''} · {fmtDateTime(e.createdAt)}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>

        {canEdit && (
          <TouchableOpacity style={s.withdrawBtn} disabled={busy} onPress={withdraw}>
            <Text style={s.withdrawText}>Withdraw this claim</Text>
          </TouchableOpacity>
        )}

        {busy && <ActivityIndicator style={{ marginTop: 18 }} color="#4F46E5" />}
      </ScrollView>
    </View>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View style={s.row}>
      <Text style={s.rowK}>{k}</Text>
      <Text style={s.rowV}>{v}</Text>
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F4F6' },

  header: {
    backgroundColor: '#1E1B4B',
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center',
  },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#FFF' },
  headerSub: { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  headerBack: { fontSize: 26, color: '#FFF', fontWeight: '600' },

  scroll: { flex: 1 },

  hero: { backgroundColor: '#FFF', borderRadius: 14, padding: 16, gap: 6 },
  statusBadge: { borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4 },
  statusText: { fontSize: 11, fontWeight: '700' },
  heroAmount: { fontSize: 32, fontWeight: '800', color: '#111827', marginTop: 6 },
  heroApproved: { fontSize: 13, fontWeight: '700', color: '#7C3AED' },
  heroTitle: { fontSize: 16, fontWeight: '600', color: '#374151', marginTop: 4 },
  heroMeta: { fontSize: 12, color: '#6B7280' },

  noteBox: { backgroundColor: '#EEF2FF', borderRadius: 12, padding: 14, marginTop: 12, gap: 4 },
  noteLabel: { fontSize: 11, fontWeight: '800', color: '#4B5563', textTransform: 'uppercase' },
  noteText: { fontSize: 14, color: '#1F2937', lineHeight: 20 },
  noteBy: { fontSize: 11, color: '#6B7280', marginTop: 4 },

  paidBox: { backgroundColor: '#D1FAE5', borderRadius: 12, padding: 14, marginTop: 12, gap: 3 },
  paidTitle: { fontSize: 16, fontWeight: '800', color: '#065F46' },
  paidLine: { fontSize: 13, color: '#047857', fontWeight: '600' },
  paidHint: { fontSize: 11, color: '#059669', marginTop: 4, lineHeight: 16 },

  section: { fontSize: 13, fontWeight: '700', color: '#374151', marginTop: 22, marginBottom: 8 },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, gap: 10 },
  body: { fontSize: 14, color: '#374151', lineHeight: 20 },
  emptyInline: { fontSize: 13, color: '#9CA3AF', lineHeight: 19 },

  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  rowK: { fontSize: 12, color: '#9CA3AF', fontWeight: '600', width: 76 },
  rowV: { flex: 1, fontSize: 13, color: '#111827', fontWeight: '600' },

  fileRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8,
    backgroundColor: '#FFF', borderRadius: 10, padding: 12,
  },
  fileKind: { fontSize: 10, fontWeight: '800', color: '#4F46E5', backgroundColor: '#EEF2FF', borderRadius: 5, paddingHorizontal: 7, paddingVertical: 3 },
  fileName: { flex: 1, fontSize: 12, color: '#374151' },
  fileOpen: { fontSize: 12, color: '#4F46E5', fontWeight: '700' },

  attachBtn: {
    backgroundColor: '#FFF', borderRadius: 12, paddingVertical: 14, alignItems: 'center',
    borderWidth: 1, borderColor: '#C7D2FE', borderStyle: 'dashed',
  },
  attachBtnText: { fontSize: 14, fontWeight: '700', color: '#4F46E5' },

  event: { flexDirection: 'row', gap: 10, paddingBottom: 12, marginBottom: 12, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  eventDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4F46E5', marginTop: 5 },
  eventLabel: { fontSize: 13, fontWeight: '700', color: '#1F2937' },
  eventNote: { fontSize: 12, color: '#4B5563', marginTop: 2, lineHeight: 17 },
  eventMeta: { fontSize: 11, color: '#9CA3AF', marginTop: 3 },

  withdrawBtn: { marginTop: 24, borderRadius: 12, paddingVertical: 14, alignItems: 'center', borderWidth: 1, borderColor: '#FCA5A5' },
  withdrawText: { fontSize: 14, fontWeight: '700', color: '#B91C1C' },

  empty: { alignItems: 'center', paddingTop: 80, gap: 12 },
  emptyText: { fontSize: 14, color: '#9CA3AF', fontWeight: '500' },
  retryBtn: { marginTop: 8, backgroundColor: '#4F46E5', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 22 },
  retryText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
});
