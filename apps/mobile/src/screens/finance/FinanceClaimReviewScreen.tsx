import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  StatusBar, Alert, ActivityIndicator, Linking, Modal,
} from 'react-native';
import { expenseApi } from '../../services/api';
import { useLivePolling } from '../../utils/useLivePolling';
import { getErrorMessage } from '../../utils/errorMessage';
import {
  statusStyleOf, categoryOf, formatMoney, fmtDate, fmtDateTime,
  ATTACHMENT_KIND_LABEL, EVENT_LABEL,
} from '../../data/expenseTaxonomy';
import { ExpenseClaim, ExpenseAttachment, ExpenseClaimEvent } from '../../types';

type Sheet = null | 'approve' | 'reject' | 'info' | 'pay';

interface PayoutDetails {
  payoutMethod: 'bank_transfer' | 'upi';
  accountHolder: string | null;
  bankName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  branch: string | null;
  upiId: string | null;
  amount: number;
  currency: string;
}

/**
 * Finance's review of one claim: the evidence, then the decision.
 *
 * The full bank details are NOT loaded with the claim — they are fetched on an
 * explicit tap, from an endpoint that only serves approved claims and records
 * the read on the claim's history. So the reviewer sees the account number at
 * the moment they need it to make the transfer, and there is a record of who
 * looked. Everything before that point shows only the last four digits.
 */
export default function FinanceClaimReviewScreen({ route, navigation }: any) {
  const claimId: string = route?.params?.claimId;

  const [claim, setClaim] = useState<ExpenseClaim | null>(null);
  const [attachments, setAttachments] = useState<ExpenseAttachment[]>([]);
  const [history, setHistory] = useState<ExpenseClaimEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [note, setNote] = useState('');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [reference, setReference] = useState('');

  const [payout, setPayout] = useState<PayoutDetails | null>(null);
  const [payoutBusy, setPayoutBusy] = useState(false);

  const load = useCallback(async () => {
    if (!claimId) return;
    try {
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

  const openSheet = (which: Sheet) => {
    setNote('');
    setApprovedAmount('');
    setReference('');
    setSheet(which);
  };

  const act = async (fn: () => Promise<any>, done: string) => {
    try {
      setBusy(true);
      await fn();
      setSheet(null);
      await load();
      Alert.alert(done);
    } catch (err) {
      Alert.alert('Could not complete that', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const revealPayout = async () => {
    try {
      setPayoutBusy(true);
      const { data } = await expenseApi.payoutDetails(claimId);
      setPayout(data);
      // Refresh the history so the reviewer sees their own access logged — the
      // audit trail is not a hidden mechanism, it is part of the workflow.
      await load();
    } catch (err) {
      Alert.alert('Could not load payout details', getErrorMessage(err));
    } finally {
      setPayoutBusy(false);
    }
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
        <ActivityIndicator color="#059669" size="large" />
      </View>
    );
  }

  if (failed || !claim) {
    return (
      <View style={s.root}>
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
  const open = claim.status === 'submitted' || claim.status === 'info_requested';
  const payable = claim.status === 'approved';
  const bills = attachments.filter((a) => a.kind === 'bill');
  const statements = attachments.filter((a) => a.kind === 'bank_statement');
  const amountNum = Number(approvedAmount);
  const cutValid =
    !approvedAmount.trim() ||
    (Number.isFinite(amountNum) && amountNum > 0 && amountNum * 100 <= claim.amountPaise);
  // The server enforces this too; mirroring it here means the reviewer is told
  // before they submit rather than after.
  const cutNeedsNote =
    !!approvedAmount.trim() && Number.isFinite(amountNum) && amountNum * 100 < claim.amountPaise;

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#064E3B" />

      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Text style={s.headerBack}>←</Text>
        </TouchableOpacity>
        <View style={{ marginLeft: 10, flex: 1 }}>
          <Text style={s.headerTitle}>{claim.claimNo}</Text>
          <Text style={s.headerSub}>{claim.projectName ?? 'Unassigned project'}</Text>
        </View>
      </View>

      <ScrollView style={s.scroll} contentContainerStyle={{ padding: 16, paddingBottom: 130 }}>
        <View style={s.hero}>
          <View style={[s.statusBadge, { backgroundColor: st.bg, alignSelf: 'flex-start' }]}>
            <Text style={[s.statusText, { color: st.color }]}>{st.label}</Text>
          </View>
          <Text style={s.heroAmount}>{formatMoney(claim.amountPaise, claim.currency)}</Text>
          {claim.approvedAmountPaise != null && claim.approvedAmountPaise !== claim.amountPaise && (
            <Text style={s.heroApproved}>
              Sanctioned {formatMoney(claim.approvedAmountPaise, claim.currency)}
            </Text>
          )}
          <Text style={s.heroTitle}>{claim.title}</Text>
          <Text style={s.heroMeta}>
            {claim.raisedByName ?? 'Employee'} · {cat.icon} {cat.label} · spent {fmtDate(claim.expenseDate)}
          </Text>
        </View>

        {!!claim.description && (
          <>
            <Text style={s.section}>What they said</Text>
            <View style={s.card}><Text style={s.body}>{claim.description}</Text></View>
          </>
        )}

        {/* ── Evidence: the thing being reviewed ── */}
        <Text style={s.section}>Evidence</Text>
        {attachments.length === 0 ? (
          <View style={[s.card, { backgroundColor: '#FEF3C7' }]}>
            <Text style={s.warnText}>
              Nothing attached. Send this back for the bill rather than approving it on trust.
            </Text>
          </View>
        ) : (
          <>
            {(!bills.length || !statements.length) && (
              <View style={[s.card, { backgroundColor: '#FEF3C7', marginBottom: 8 }]}>
                <Text style={s.warnText}>
                  Missing {!bills.length ? 'the bill' : 'a bank statement'}.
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
          </>
        )}

        {/* ── Where the money goes ── */}
        <Text style={s.section}>Refund destination</Text>
        <View style={s.card}>
          {claim.payoutMethod === 'upi' ? (
            <Row k="Method" v="UPI" />
          ) : (
            <>
              <Row k="Holder" v={claim.bankAccountHolder ?? '—'} />
              <Row k="Bank" v={claim.bankName ?? '—'} />
              <Row k="Account" v={payout?.accountNumber ?? `•••• ${claim.bankAccountLast4 ?? '****'}`} />
              <Row k="IFSC" v={claim.bankIfsc ?? '—'} />
            </>
          )}
          {payout?.upiId && <Row k="UPI id" v={payout.upiId} />}

          {!payout && (
            <TouchableOpacity
              style={[s.revealBtn, !payable && claim.status !== 'paid' && s.revealBtnOff]}
              disabled={payoutBusy || (!payable && claim.status !== 'paid')}
              onPress={revealPayout}
            >
              {payoutBusy ? (
                <ActivityIndicator color="#047857" />
              ) : (
                <Text style={s.revealText}>
                  {payable || claim.status === 'paid'
                    ? '🔓  Show full details to make the transfer'
                    : 'Full details unlock once approved'}
                </Text>
              )}
            </TouchableOpacity>
          )}
          {!!payout && (
            <Text style={s.revealNote}>
              This access has been recorded on the claim history.
            </Text>
          )}
        </View>

        {/* ── History ── */}
        <Text style={s.section}>History</Text>
        <View style={s.card}>
          {history.length === 0 ? (
            <Text style={s.emptyInline}>No activity recorded</Text>
          ) : (
            history.map((e, i) => (
              <View key={e.id} style={[s.event, i === history.length - 1 && { borderBottomWidth: 0, paddingBottom: 0, marginBottom: 0 }]}>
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
      </ScrollView>

      {/* ── Action bar ── */}
      {(open || payable) && (
        <View style={s.actionBar}>
          {open && (
            <>
              <TouchableOpacity style={[s.actBtn, s.actGhost]} onPress={() => openSheet('info')}>
                <Text style={s.actGhostText}>Send back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actBtn, s.actDanger]} onPress={() => openSheet('reject')}>
                <Text style={s.actDangerText}>Reject</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actBtn, s.actPrimary]} onPress={() => openSheet('approve')}>
                <Text style={s.actPrimaryText}>Approve</Text>
              </TouchableOpacity>
            </>
          )}
          {payable && (
            <TouchableOpacity style={[s.actBtn, s.actPay]} onPress={() => openSheet('pay')}>
              <Text style={s.actPrimaryText}>
                Record transfer of {formatMoney(claim.approvedAmountPaise ?? claim.amountPaise, claim.currency)}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ── Decision sheets ── */}
      <Modal visible={sheet !== null} transparent animationType="slide" onRequestClose={() => setSheet(null)}>
        <View style={s.modalBg}>
          <View style={s.sheet}>
            <View style={s.sheetGrip} />

            {sheet === 'approve' && (
              <>
                <Text style={s.sheetTitle}>Approve {claim.claimNo}</Text>
                <Text style={s.sheetHint}>
                  Claimed {formatMoney(claim.amountPaise, claim.currency)}. Leave the amount
                  blank to approve it in full.
                </Text>
                <TextInput
                  style={s.input}
                  placeholder={`Sanction a smaller amount (₹) — optional`}
                  placeholderTextColor="#9CA3AF"
                  value={approvedAmount}
                  onChangeText={setApprovedAmount}
                  keyboardType="decimal-pad"
                />
                {!cutValid && (
                  <Text style={s.errText}>
                    Must be a positive amount no greater than {formatMoney(claim.amountPaise, claim.currency)}.
                  </Text>
                )}
                <TextInput
                  style={[s.input, s.textarea]}
                  placeholder={cutNeedsNote ? 'Why the amount was reduced (required)' : 'Note to the claimant (optional)'}
                  placeholderTextColor="#9CA3AF"
                  value={note}
                  onChangeText={setNote}
                  multiline
                />
                {cutNeedsNote && !note.trim() && (
                  <Text style={s.errText}>Explain the reduction — the claimant sees this.</Text>
                )}
                <SheetActions
                  busy={busy}
                  disabled={!cutValid || (cutNeedsNote && !note.trim())}
                  label="Approve"
                  onCancel={() => setSheet(null)}
                  onConfirm={() =>
                    act(
                      () =>
                        expenseApi.approve(claimId, {
                          ...(approvedAmount.trim() ? { approvedAmount: amountNum } : {}),
                          ...(note.trim() ? { note: note.trim() } : {}),
                        }),
                      'Approved. The claimant has been notified.',
                    )
                  }
                />
              </>
            )}

            {sheet === 'reject' && (
              <>
                <Text style={s.sheetTitle}>Reject {claim.claimNo}</Text>
                <Text style={s.sheetHint}>
                  The reason is required and is shown to the claimant — a refusal they cannot
                  act on just comes back unchanged.
                </Text>
                <TextInput
                  style={[s.input, s.textarea]}
                  placeholder="e.g. Outside the travel policy for this grade"
                  placeholderTextColor="#9CA3AF"
                  value={note}
                  onChangeText={setNote}
                  multiline
                />
                <SheetActions
                  busy={busy}
                  disabled={!note.trim()}
                  label="Reject"
                  danger
                  onCancel={() => setSheet(null)}
                  onConfirm={() => act(() => expenseApi.reject(claimId, note.trim()), 'Rejected. The claimant has been notified.')}
                />
              </>
            )}

            {sheet === 'info' && (
              <>
                <Text style={s.sheetTitle}>Send back for more</Text>
                <Text style={s.sheetHint}>
                  The claim stays open. Attaching what you ask for puts it straight back in
                  your queue.
                </Text>
                <TextInput
                  style={[s.input, s.textarea]}
                  placeholder="e.g. The bill is illegible — please attach a clearer photo"
                  placeholderTextColor="#9CA3AF"
                  value={note}
                  onChangeText={setNote}
                  multiline
                />
                <SheetActions
                  busy={busy}
                  disabled={!note.trim()}
                  label="Send back"
                  onCancel={() => setSheet(null)}
                  onConfirm={() => act(() => expenseApi.requestInfo(claimId, note.trim()), 'Sent back to the claimant.')}
                />
              </>
            )}

            {sheet === 'pay' && (
              <>
                <Text style={s.sheetTitle}>Record the transfer</Text>
                <Text style={s.sheetHint}>
                  Confirm only once the money has actually left. The reference is the
                  claimant’s proof, so it is required.
                </Text>
                <TextInput
                  style={s.input}
                  placeholder="Bank reference / UTR"
                  placeholderTextColor="#9CA3AF"
                  value={reference}
                  onChangeText={setReference}
                  autoCapitalize="characters"
                />
                <TextInput
                  style={[s.input, s.textarea]}
                  placeholder="Note (optional)"
                  placeholderTextColor="#9CA3AF"
                  value={note}
                  onChangeText={setNote}
                  multiline
                />
                <SheetActions
                  busy={busy}
                  disabled={!reference.trim()}
                  label="Mark paid"
                  onCancel={() => setSheet(null)}
                  onConfirm={() =>
                    act(
                      () => expenseApi.markPaid(claimId, reference.trim(), note.trim() || undefined),
                      'Recorded. The claimant has been told the money is on its way.',
                    )
                  }
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function SheetActions({
  busy, disabled, label, danger, onCancel, onConfirm,
}: {
  busy: boolean; disabled?: boolean; label: string; danger?: boolean;
  onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <View style={s.sheetActions}>
      <TouchableOpacity style={[s.sheetBtn, s.sheetCancel]} onPress={onCancel} disabled={busy}>
        <Text style={s.sheetCancelText}>Cancel</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[s.sheetBtn, danger ? s.sheetDanger : s.sheetConfirm, (disabled || busy) && { opacity: 0.5 }]}
        onPress={onConfirm}
        disabled={disabled || busy}
      >
        {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.sheetConfirmText}>{label}</Text>}
      </TouchableOpacity>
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
    backgroundColor: '#064E3B',
    paddingTop: 48, paddingBottom: 16, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center',
  },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#FFF' },
  headerSub: { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  headerBack: { fontSize: 26, color: '#FFF', fontWeight: '600' },

  scroll: { flex: 1 },

  hero: { backgroundColor: '#FFF', borderRadius: 14, padding: 16, gap: 5 },
  statusBadge: { borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4 },
  statusText: { fontSize: 11, fontWeight: '700' },
  heroAmount: { fontSize: 32, fontWeight: '800', color: '#111827', marginTop: 6 },
  heroApproved: { fontSize: 13, fontWeight: '700', color: '#7C3AED' },
  heroTitle: { fontSize: 16, fontWeight: '600', color: '#374151', marginTop: 4 },
  heroMeta: { fontSize: 12, color: '#6B7280', lineHeight: 18 },

  section: { fontSize: 13, fontWeight: '700', color: '#374151', marginTop: 22, marginBottom: 8 },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, gap: 10 },
  body: { fontSize: 14, color: '#374151', lineHeight: 20 },
  warnText: { fontSize: 13, color: '#92400E', fontWeight: '600', lineHeight: 19 },
  emptyInline: { fontSize: 13, color: '#9CA3AF' },

  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  rowK: { fontSize: 12, color: '#9CA3AF', fontWeight: '600', width: 76 },
  rowV: { flex: 1, fontSize: 13, color: '#111827', fontWeight: '600' },

  revealBtn: {
    backgroundColor: '#ECFDF5', borderRadius: 10, paddingVertical: 13, alignItems: 'center',
    borderWidth: 1, borderColor: '#A7F3D0', marginTop: 4,
  },
  revealBtnOff: { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB' },
  revealText: { fontSize: 13, fontWeight: '700', color: '#047857' },
  revealNote: { fontSize: 11, color: '#6B7280', fontStyle: 'italic' },

  fileRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8,
    backgroundColor: '#FFF', borderRadius: 10, padding: 12,
  },
  fileKind: { fontSize: 10, fontWeight: '800', color: '#047857', backgroundColor: '#ECFDF5', borderRadius: 5, paddingHorizontal: 7, paddingVertical: 3 },
  fileName: { flex: 1, fontSize: 12, color: '#374151' },
  fileOpen: { fontSize: 12, color: '#059669', fontWeight: '700' },

  event: { flexDirection: 'row', gap: 10, paddingBottom: 12, marginBottom: 12, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  eventDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#059669', marginTop: 5 },
  eventLabel: { fontSize: 13, fontWeight: '700', color: '#1F2937' },
  eventNote: { fontSize: 12, color: '#4B5563', marginTop: 2, lineHeight: 17 },
  eventMeta: { fontSize: 11, color: '#9CA3AF', marginTop: 3 },

  actionBar: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    flexDirection: 'row', gap: 8, padding: 14,
    backgroundColor: '#FFF', borderTopWidth: 1, borderTopColor: '#E5E7EB',
  },
  actBtn: { flex: 1, borderRadius: 12, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  actGhost: { backgroundColor: '#F3F4F6' },
  actGhostText: { fontSize: 13, fontWeight: '700', color: '#4B5563' },
  actDanger: { backgroundColor: '#FEE2E2' },
  actDangerText: { fontSize: 13, fontWeight: '700', color: '#B91C1C' },
  actPrimary: { backgroundColor: '#059669' },
  actPrimaryText: { fontSize: 13, fontWeight: '700', color: '#FFF' },
  actPay: { backgroundColor: '#7C3AED' },

  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 30, gap: 10 },
  sheetGrip: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#E5E7EB', alignSelf: 'center', marginBottom: 6 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: '#111827' },
  sheetHint: { fontSize: 12, color: '#6B7280', lineHeight: 18 },

  input: {
    backgroundColor: '#F9FAFB', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 15, color: '#111827', borderWidth: 1, borderColor: '#E5E7EB', marginTop: 4,
  },
  textarea: { minHeight: 88, textAlignVertical: 'top' },
  errText: { fontSize: 12, color: '#B91C1C', fontWeight: '600' },

  sheetActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  sheetBtn: { flex: 1, borderRadius: 12, paddingVertical: 15, alignItems: 'center', justifyContent: 'center' },
  sheetCancel: { backgroundColor: '#F3F4F6' },
  sheetCancelText: { fontSize: 14, fontWeight: '700', color: '#4B5563' },
  sheetConfirm: { backgroundColor: '#059669' },
  sheetDanger: { backgroundColor: '#DC2626' },
  sheetConfirmText: { fontSize: 14, fontWeight: '700', color: '#FFF' },

  empty: { alignItems: 'center', paddingTop: 80, gap: 12 },
  emptyText: { fontSize: 14, color: '#9CA3AF', fontWeight: '500' },
  retryBtn: { marginTop: 8, backgroundColor: '#059669', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 22 },
  retryText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
});
