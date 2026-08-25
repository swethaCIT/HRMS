import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Modal, StatusBar, ActivityIndicator, Alert, Linking,
} from 'react-native';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { claimApi, claimCategoryApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import { claimStatusMeta, WITHDRAWABLE_STATUSES } from '../../data/claimStatus';

const money = (n: number | string | null | undefined) => `₹${Math.round(Number(n ?? 0)).toLocaleString('en-IN')}`;
const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return iso; }
};
const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return iso; }
};
const ACTION_LABEL: Record<string, string> = {
  APPROVED: 'Approved', REJECTED: 'Rejected', REVISION_REQUESTED: 'Revision requested',
  PARTIALLY_APPROVED: 'Partially approved', WITHDRAWN: 'Withdrawn', CANCELLED: 'Cancelled',
};

type DecisionModal = 'partial' | 'reject' | 'revision' | null;
type SettlementModal = 'processing' | 'complete' | null;

export default function ClaimDetailScreen({ navigation, route }: any) {
  const id: string = route?.params?.id;
  const employee = useSelector((s: RootState) => s.auth.employee);
  const user = useSelector((s: RootState) => s.auth.user);

  const [claim, setClaim] = useState<any>(null);
  const [categoryName, setCategoryName] = useState('');
  const [receipts, setReceipts] = useState<any[]>([]);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [settlement, setSettlement] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [decisionModal, setDecisionModal] = useState<DecisionModal>(null);
  const [decisionAmount, setDecisionAmount] = useState('');
  const [decisionReason, setDecisionReason] = useState('');

  const [settlementModal, setSettlementModal] = useState<SettlementModal>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');

  const [revisedAmount, setRevisedAmount] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [claimRes, receiptsRes, timelineRes, settlementRes] = await Promise.all([
        claimApi.getOne(id),
        claimApi.listReceipts(id).catch(() => ({ data: [] })),
        claimApi.timeline(id).catch(() => ({ data: [] })),
        claimApi.settlement(id).catch(() => ({ data: null })),
      ]);
      setClaim(claimRes.data);
      setReceipts(receiptsRes.data ?? []);
      setTimeline(timelineRes.data ?? []);
      setSettlement(settlementRes.data ?? null);
      setRevisedAmount(String(claimRes.data.claimedAmount));
      if (claimRes.data.categoryId) {
        claimCategoryApi.list().then(({ data }) => {
          const cat = (data as any[]).find((c) => c.id === claimRes.data.categoryId);
          if (cat) setCategoryName(cat.name);
        }).catch(() => {});
      }
    } catch (e) {
      Alert.alert('Could not load claim', getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading || !claim) {
    return (
      <View style={[s.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color="#4F46E5" />
      </View>
    );
  }

  const meta = claimStatusMeta(claim.status);
  const isOwner = !!employee?.id && claim.employeeId === employee.id;
  const pendingStep = timeline.find((t: any) => !t.action);
  const isMyDecision = !!user?.id && (pendingStep?.approverId === user.id || user.role === 'admin');
  const canDecide = isMyDecision && !isOwner;
  const canWithdraw = isOwner && WITHDRAWABLE_STATUSES.has(claim.status);
  const canResubmit = isOwner && claim.status === 'REVISION_REQUIRED';
  const canAdvanceSettlement =
    ['finance', 'hr', 'admin'].includes(user?.role ?? '') &&
    ['PAYMENT_PENDING', 'PAYMENT_PROCESSING', 'PAYROLL_PENDING', 'PAYROLL_PROCESSING'].includes(claim.status);
  const settlementStage: SettlementModal =
    claim.status === 'PAYMENT_PENDING' || claim.status === 'PAYROLL_PENDING' ? 'processing' : 'complete';

  async function decide(action: 'APPROVE' | 'PARTIALLY_APPROVE' | 'REJECT' | 'REQUEST_REVISION', extra?: { approvedAmount?: number; reason?: string }) {
    setBusy(true);
    try {
      await claimApi.decide(id, { action, ...extra });
      setDecisionModal(null);
      setDecisionAmount('');
      setDecisionReason('');
      await load();
    } catch (e) {
      Alert.alert('Could not save decision', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function confirmApprove() {
    Alert.alert('Approve claim', `Approve the full ${money(claim.claimedAmount)}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Approve', onPress: () => decide('APPROVE') },
    ]);
  }

  function submitDecisionModal() {
    if (decisionModal === 'partial') {
      const amt = Number(decisionAmount);
      if (!(amt > 0) || amt >= Number(claim.claimedAmount)) {
        Alert.alert('Invalid amount', 'The approved amount must be greater than zero and less than the claimed amount.');
        return;
      }
      if (!decisionReason.trim()) { Alert.alert('Reason required', 'Explain why the amount was adjusted.'); return; }
      decide('PARTIALLY_APPROVE', { approvedAmount: amt, reason: decisionReason.trim() });
    } else if (decisionModal === 'reject') {
      if (!decisionReason.trim()) { Alert.alert('Reason required', 'Explain why this claim is being rejected.'); return; }
      decide('REJECT', { reason: decisionReason.trim() });
    } else if (decisionModal === 'revision') {
      if (!decisionReason.trim()) { Alert.alert('Reason required', 'Explain what needs to change.'); return; }
      decide('REQUEST_REVISION', { reason: decisionReason.trim() });
    }
  }

  async function handleWithdraw() {
    Alert.alert('Withdraw claim', 'Withdraw this claim?', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Withdraw', style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try { await claimApi.withdraw(id); await load(); }
          catch (e) { Alert.alert('Could not withdraw', getErrorMessage(e)); }
          finally { setBusy(false); }
        },
      },
    ]);
  }

  async function handleResubmit() {
    setBusy(true);
    try {
      const amt = Number(revisedAmount);
      const payload: any = {};
      if (amt !== Number(claim.claimedAmount)) payload.claimedAmount = amt;
      await claimApi.resubmit(id, payload);
      await load();
    } catch (e) {
      Alert.alert('Could not resubmit', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitSettlement() {
    setBusy(true);
    try {
      await claimApi.processSettlement(id, {
        stage: settlementStage === 'processing' ? 'PROCESSING' : 'COMPLETE',
        paymentReference: paymentReference.trim() || undefined,
        paymentMethod: paymentMethod.trim() || undefined,
      });
      setSettlementModal(null);
      setPaymentReference('');
      setPaymentMethod('');
      await load();
    } catch (e) {
      Alert.alert('Could not update settlement', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />
      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={() => navigation?.goBack?.()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Text style={s.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>Claim Details</Text>
      </View>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={s.card}>
          <View style={s.topRow}>
            <Text style={s.category}>{categoryName || 'Claim'}</Text>
            <View style={[s.statusChip, { backgroundColor: meta.bg }]}>
              <Text style={[s.statusChipText, { color: meta.color }]}>{meta.label}</Text>
            </View>
          </View>

          <View style={s.amountsRow}>
            <View style={s.amountBox}>
              <Text style={s.amountLabel}>Claimed</Text>
              <Text style={s.amountValue}>{money(claim.claimedAmount)}</Text>
            </View>
            {claim.approvedAmount != null && (
              <View style={s.amountBox}>
                <Text style={s.amountLabel}>Approved</Text>
                <Text style={[s.amountValue, { color: '#065F46' }]}>{money(claim.approvedAmount)}</Text>
              </View>
            )}
            {claim.rejectedAmount != null && Number(claim.rejectedAmount) > 0 && (
              <View style={s.amountBox}>
                <Text style={s.amountLabel}>Adjusted</Text>
                <Text style={[s.amountValue, { color: '#991B1B' }]}>{money(claim.rejectedAmount)}</Text>
              </View>
            )}
          </View>

          <View style={s.rowsBlock}>
            <View style={s.infoRow}><Text style={s.infoK}>Expense Date</Text><Text style={s.infoV}>{fmtDate(claim.expenseDate)}</Text></View>
            {!!claim.businessPurpose && <View style={s.infoRow}><Text style={s.infoK}>Purpose</Text><Text style={s.infoV}>{claim.businessPurpose}</Text></View>}
            <View style={s.infoRow}><Text style={s.infoK}>Currency</Text><Text style={s.infoV}>{claim.currency}</Text></View>
            {!!claim.notes && <View style={s.infoRow}><Text style={s.infoK}>Notes</Text><Text style={s.infoV}>{claim.notes}</Text></View>}
            {!!claim.adjustmentReason && <View style={s.infoRow}><Text style={s.infoK}>Adjustment reason</Text><Text style={s.infoV}>{claim.adjustmentReason}</Text></View>}
          </View>

          {claim.status === 'REVISION_REQUIRED' && !!claim.revisionReason && (
            <View style={s.warnBox}>
              <Text style={s.warnTitle}>Revision requested</Text>
              <Text style={s.warnText}>{claim.revisionReason}</Text>
            </View>
          )}
        </View>

        {/* ── Receipts ── */}
        {receipts.length > 0 && (
          <View style={s.card}>
            <Text style={s.formTitle}>RECEIPTS</Text>
            {receipts.map((r: any) => (
              <TouchableOpacity
                key={r.id}
                style={s.receiptRow}
                onPress={() => r.downloadUrl && Linking.openURL(r.downloadUrl)}
              >
                <Text style={s.receiptName}>📎 {r.fileName}</Text>
                {!!r.downloadUrl && <Text style={s.receiptLink}>View</Text>}
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* ── Approval timeline ── */}
        {timeline.length > 0 && (
          <View style={s.card}>
            <Text style={s.formTitle}>APPROVAL TIMELINE</Text>
            {timeline.map((t: any) => (
              <View key={t.id} style={s.timelineRow}>
                <View style={[s.timelineDot, t.action && s.timelineDotDone]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.timelineStep}>Step {t.workflowStep} · {t.approverType.replace(/_/g, ' ')}</Text>
                  <Text style={s.timelineStatus}>
                    {t.action ? (ACTION_LABEL[t.action] ?? t.action) : 'Awaiting decision'}
                    {t.isAdminEscalation ? ' · escalated to Admin' : ''}
                  </Text>
                  {!!t.comments && <Text style={s.timelineComment}>“{t.comments}”</Text>}
                  {!!t.actionAt && <Text style={s.timelineWhen}>{fmtDateTime(t.actionAt)}</Text>}
                </View>
              </View>
            ))}
          </View>
        )}

        {/* ── Settlement ── */}
        {settlement && (
          <View style={s.card}>
            <Text style={s.formTitle}>SETTLEMENT</Text>
            <View style={s.infoRow}><Text style={s.infoK}>Amount</Text><Text style={s.infoV}>{money(settlement.amount)}</Text></View>
            <View style={s.infoRow}><Text style={s.infoK}>Type</Text><Text style={s.infoV}>{settlement.settlementType === 'REIMBURSEMENT' ? 'Reimbursement' : 'Payroll settlement'}</Text></View>
            <View style={s.infoRow}><Text style={s.infoK}>Status</Text><Text style={s.infoV}>{settlement.status}</Text></View>
            {!!settlement.paymentDate && <View style={s.infoRow}><Text style={s.infoK}>Payment date</Text><Text style={s.infoV}>{fmtDate(settlement.paymentDate)}</Text></View>}
            {!!settlement.paymentReference && <View style={s.infoRow}><Text style={s.infoK}>Reference</Text><Text style={s.infoV}>{settlement.paymentReference}</Text></View>}
          </View>
        )}

        {/* ── Employee: resubmit after revision ── */}
        {canResubmit && (
          <View style={s.card}>
            <Text style={s.formTitle}>RESUBMIT</Text>
            <Text style={s.label}>AMOUNT (₹)</Text>
            <TextInput style={s.input} value={revisedAmount} onChangeText={setRevisedAmount} keyboardType="decimal-pad" />
            <TouchableOpacity style={s.primaryBtn} onPress={handleResubmit} disabled={busy}>
              {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Resubmit</Text>}
            </TouchableOpacity>
          </View>
        )}

        {/* ── Employee: withdraw ── */}
        {canWithdraw && (
          <TouchableOpacity style={s.withdrawBtn} onPress={handleWithdraw} disabled={busy}>
            <Text style={s.withdrawText}>Withdraw Claim</Text>
          </TouchableOpacity>
        )}

        {/* ── Approver: decide ── */}
        {canDecide && (
          <View style={s.card}>
            <Text style={s.formTitle}>YOUR DECISION</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
              <TouchableOpacity style={[s.actBtn, s.approveBtn]} onPress={confirmApprove} disabled={busy}>
                <Text style={s.approveTx}>✓ Approve Full</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actBtn, s.partialBtn]} onPress={() => { setDecisionAmount(String(claim.claimedAmount)); setDecisionModal('partial'); }} disabled={busy}>
                <Text style={s.partialTx}>◐ Partial</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={[s.actBtn, s.revisionBtn]} onPress={() => setDecisionModal('revision')} disabled={busy}>
                <Text style={s.revisionTx}>↺ Revision</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actBtn, s.rejectBtn]} onPress={() => setDecisionModal('reject')} disabled={busy}>
                <Text style={s.rejectTx}>✕ Reject</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ── Finance/HR/Admin: settlement ── */}
        {canAdvanceSettlement && (
          <TouchableOpacity
            style={s.primaryBtnMargin}
            onPress={() => setSettlementModal(settlementStage)}
            disabled={busy}
          >
            <Text style={s.primaryText}>{settlementStage === 'processing' ? 'Mark Processing' : 'Mark Settled / Reimbursed'}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* ── Decision modal ── */}
      <Modal visible={!!decisionModal} transparent animationType="fade" onRequestClose={() => setDecisionModal(null)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>
              {decisionModal === 'partial' ? 'Partially approve' : decisionModal === 'reject' ? 'Reject claim' : 'Request revision'}
            </Text>
            {decisionModal === 'partial' && (
              <>
                <Text style={s.modalSub}>Approved amount (out of {money(claim.claimedAmount)})</Text>
                <TextInput style={s.input} value={decisionAmount} onChangeText={setDecisionAmount} keyboardType="decimal-pad" />
              </>
            )}
            <Text style={s.modalSub}>{decisionModal === 'partial' ? 'Reason for adjustment' : 'Reason'}</Text>
            <TextInput
              style={s.modalInput}
              placeholder="Explain your decision — the employee will see this"
              placeholderTextColor="#9CA3AF"
              value={decisionReason}
              onChangeText={setDecisionReason}
              multiline
            />
            <View style={s.modalActions}>
              <TouchableOpacity style={[s.modalBtn, s.modalCancel]} onPress={() => setDecisionModal(null)}>
                <Text style={s.modalCancelTx}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.modalBtn, s.modalConfirm]} onPress={submitDecisionModal} disabled={busy}>
                {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.modalConfirmTx}>Confirm</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Settlement modal ── */}
      <Modal visible={!!settlementModal} transparent animationType="fade" onRequestClose={() => setSettlementModal(null)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>{settlementStage === 'processing' ? 'Mark payment processing' : 'Mark settled'}</Text>
            <Text style={s.modalSub}>Payment reference (optional)</Text>
            <TextInput style={s.input} value={paymentReference} onChangeText={setPaymentReference} placeholder="e.g. NEFT-2026-08123" placeholderTextColor="#9CA3AF" />
            <Text style={s.modalSub}>Payment method (optional)</Text>
            <TextInput style={s.input} value={paymentMethod} onChangeText={setPaymentMethod} placeholder="e.g. Bank transfer, Payroll" placeholderTextColor="#9CA3AF" />
            <View style={s.modalActions}>
              <TouchableOpacity style={[s.modalBtn, s.modalCancel]} onPress={() => setSettlementModal(null)}>
                <Text style={s.modalCancelTx}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.modalBtn, s.modalConfirm]} onPress={submitSettlement} disabled={busy}>
                {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.modalConfirmTx}>Confirm</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F4F6' },
  header: {
    backgroundColor: '#1E1B4B', paddingTop: 48, paddingBottom: 16, paddingHorizontal: 16,
    flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  iconBtn: { width: 36, alignItems: 'flex-start' },
  backArrow: { fontSize: 24, color: '#FFF', fontWeight: '600' },
  headerTitle: { fontSize: 19, fontWeight: '700', color: '#FFF' },

  scroll: { flex: 1 },
  card: {
    backgroundColor: '#FFF', margin: 16, marginBottom: 0, marginTop: 16, borderRadius: 16, padding: 18,
    elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },

  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  category: { fontSize: 17, fontWeight: '800', color: '#1F2937' },
  statusChip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  statusChipText: { fontSize: 11.5, fontWeight: '700' },

  amountsRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  amountBox: { flex: 1, backgroundColor: '#F9FAFB', borderRadius: 10, padding: 12 },
  amountLabel: { fontSize: 11, color: '#6B7280', fontWeight: '600', marginBottom: 4 },
  amountValue: { fontSize: 16, fontWeight: '800', color: '#1F2937' },

  rowsBlock: { gap: 2 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  infoK: { fontSize: 12.5, color: '#6B7280' },
  infoV: { fontSize: 12.5, color: '#1F2937', fontWeight: '600', maxWidth: '65%', textAlign: 'right' },

  warnBox: { marginTop: 14, backgroundColor: '#FEF2F2', borderRadius: 10, padding: 12, borderLeftWidth: 3, borderLeftColor: '#EF4444' },
  warnTitle: { fontSize: 12, fontWeight: '700', color: '#991B1B', marginBottom: 3 },
  warnText: { fontSize: 13, color: '#7F1D1D', lineHeight: 18 },

  formTitle: { fontSize: 12, fontWeight: '700', color: '#374151', letterSpacing: 0.8, marginBottom: 12 },

  receiptRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  receiptName: { fontSize: 13.5, color: '#1F2937' },
  receiptLink: { fontSize: 12.5, color: '#4F46E5', fontWeight: '700' },

  timelineRow: { flexDirection: 'row', gap: 12, paddingVertical: 10 },
  timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#E5E7EB', marginTop: 4 },
  timelineDotDone: { backgroundColor: '#4F46E5' },
  timelineStep: { fontSize: 13, fontWeight: '700', color: '#1F2937' },
  timelineStatus: { fontSize: 12.5, color: '#6B7280', marginTop: 2 },
  timelineComment: { fontSize: 12.5, color: '#374151', marginTop: 3, fontStyle: 'italic' },
  timelineWhen: { fontSize: 11, color: '#9CA3AF', marginTop: 3 },

  label: { fontSize: 11, fontWeight: '700', color: '#6B7280', letterSpacing: 0.8, marginBottom: 8, marginTop: 4 },
  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10,
    padding: 12, fontSize: 14, color: '#1F2937', backgroundColor: '#FAFAFA', marginBottom: 12,
  },

  primaryBtn: { backgroundColor: '#4F46E5', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  primaryBtnMargin: { backgroundColor: '#4F46E5', borderRadius: 12, paddingVertical: 15, alignItems: 'center', margin: 16, marginTop: 16 },
  primaryText: { color: '#FFF', fontSize: 14.5, fontWeight: '700' },

  withdrawBtn: {
    margin: 16, marginTop: 16, borderRadius: 12, paddingVertical: 14, alignItems: 'center',
    borderWidth: 1.5, borderColor: '#FCA5A5', backgroundColor: '#FEF2F2',
  },
  withdrawText: { color: '#DC2626', fontSize: 14.5, fontWeight: '700' },

  actBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  approveBtn: { backgroundColor: '#4F46E5' },
  approveTx: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  partialBtn: { backgroundColor: '#EEF2FF', borderWidth: 1, borderColor: '#C7D2FE' },
  partialTx: { color: '#4F46E5', fontWeight: '700', fontSize: 13 },
  revisionBtn: { backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#FDE68A' },
  revisionTx: { color: '#B45309', fontWeight: '700', fontSize: 13 },
  rejectBtn: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  rejectTx: { color: '#DC2626', fontWeight: '700', fontSize: 13 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(17,24,39,0.55)', justifyContent: 'center', paddingHorizontal: 24 },
  modalCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 20 },
  modalTitle: { fontSize: 17, fontWeight: '800', color: '#1F2937', marginBottom: 10 },
  modalSub: { fontSize: 12.5, color: '#6B7280', marginBottom: 6, fontWeight: '600' },
  modalInput: { minHeight: 76, borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, padding: 12, fontSize: 14, color: '#1F2937', textAlignVertical: 'top', backgroundColor: '#F9FAFB' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, alignItems: 'center' },
  modalCancel: { backgroundColor: '#F3F4F6' },
  modalCancelTx: { color: '#1F2937', fontWeight: '700', fontSize: 14 },
  modalConfirm: { backgroundColor: '#4F46E5' },
  modalConfirmTx: { color: '#FFF', fontWeight: '700', fontSize: 14 },
});
