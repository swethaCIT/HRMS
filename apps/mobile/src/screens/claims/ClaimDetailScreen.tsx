import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Modal, StatusBar, ActivityIndicator, Alert, Linking,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { claimApi, claimCategoryApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import { claimStatusMeta, WITHDRAWABLE_STATUSES } from '../../data/claimStatus';
import Icon from '../../components/Icon';
import { L, blue, zinc } from '../../data/luma';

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
        <ActivityIndicator color={L.primary} />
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
      setDecisionModal(null); setDecisionAmount(''); setDecisionReason('');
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
      setSettlementModal(null); setPaymentReference(''); setPaymentMethod('');
      await load();
    } catch (e) {
      Alert.alert('Could not update settlement', getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          <TouchableOpacity style={s.glassIconBtn} onPress={() => navigation?.goBack?.()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Icon name="chevron-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={s.headerTitle}>Claim Details</Text>
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={s.card}>
          <View style={s.topRow}>
            <Text style={s.category}>{categoryName || 'Claim'}</Text>
            <View style={[s.statusChip, { backgroundColor: meta.bg }]}><Text style={[s.statusChipText, { color: meta.color }]}>{meta.label}</Text></View>
          </View>

          <View style={s.amountsRow}>
            <View style={s.amountBox}>
              <Text style={s.amountLabel}>Claimed</Text>
              <Text style={s.amountValue}>{money(claim.claimedAmount)}</Text>
            </View>
            {claim.approvedAmount != null && (
              <View style={s.amountBox}><Text style={s.amountLabel}>Approved</Text><Text style={[s.amountValue, { color: L.success.fg }]}>{money(claim.approvedAmount)}</Text></View>
            )}
            {claim.rejectedAmount != null && Number(claim.rejectedAmount) > 0 && (
              <View style={s.amountBox}><Text style={s.amountLabel}>Adjusted</Text><Text style={[s.amountValue, { color: L.error.fg }]}>{money(claim.rejectedAmount)}</Text></View>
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
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="alert-triangle" size={13} color={L.error.fg} />
                <Text style={s.warnTitle}>Revision requested</Text>
              </View>
              <Text style={s.warnText}>{claim.revisionReason}</Text>
            </View>
          )}
        </View>

        {receipts.length > 0 && (
          <View style={s.card}>
            <Text style={s.formTitle}>RECEIPTS</Text>
            {receipts.map((r: any) => (
              <TouchableOpacity key={r.id} style={s.receiptRow} onPress={() => r.downloadUrl && Linking.openURL(r.downloadUrl)}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon name="file-text" size={14} color={zinc[500]} />
                  <Text style={s.receiptName}>{r.fileName}</Text>
                </View>
                {!!r.downloadUrl && <Text style={s.receiptLink}>View</Text>}
              </TouchableOpacity>
            ))}
          </View>
        )}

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

        {canWithdraw && (
          <TouchableOpacity style={s.withdrawBtn} onPress={handleWithdraw} disabled={busy}>
            <Icon name="x" size={14} color={L.error.fg} />
            <Text style={s.withdrawText}>Withdraw Claim</Text>
          </TouchableOpacity>
        )}

        {canDecide && (
          <View style={s.card}>
            <Text style={s.formTitle}>YOUR DECISION</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
              <TouchableOpacity style={[s.actBtn, s.approveBtn]} onPress={confirmApprove} disabled={busy}>
                <Icon name="check" size={13} color="#FFF" strokeWidth={3} /><Text style={s.approveTx}>Approve Full</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actBtn, s.partialBtn]} onPress={() => { setDecisionAmount(String(claim.claimedAmount)); setDecisionModal('partial'); }} disabled={busy}>
                <Icon name="pie-chart" size={13} color={L.primaryText} /><Text style={s.partialTx}>Partial</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={[s.actBtn, s.revisionBtn]} onPress={() => setDecisionModal('revision')} disabled={busy}>
                <Icon name="refresh-cw" size={13} color={L.warning.fg} /><Text style={s.revisionTx}>Revision</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.actBtn, s.rejectBtn]} onPress={() => setDecisionModal('reject')} disabled={busy}>
                <Icon name="x" size={13} color={L.error.fg} /><Text style={s.rejectTx}>Reject</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {canAdvanceSettlement && (
          <TouchableOpacity style={s.primaryBtnMargin} onPress={() => setSettlementModal(settlementStage)} disabled={busy}>
            <Text style={s.primaryText}>{settlementStage === 'processing' ? 'Mark Processing' : 'Mark Settled / Reimbursed'}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      <Modal visible={!!decisionModal} transparent animationType="fade" onRequestClose={() => setDecisionModal(null)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>{decisionModal === 'partial' ? 'Partially approve' : decisionModal === 'reject' ? 'Reject claim' : 'Request revision'}</Text>
            {decisionModal === 'partial' && (
              <>
                <Text style={s.modalSub}>Approved amount (out of {money(claim.claimedAmount)})</Text>
                <TextInput style={s.input} value={decisionAmount} onChangeText={setDecisionAmount} keyboardType="decimal-pad" />
              </>
            )}
            <Text style={s.modalSub}>{decisionModal === 'partial' ? 'Reason for adjustment' : 'Reason'}</Text>
            <TextInput style={s.modalInput} placeholder="Explain your decision — the employee will see this" placeholderTextColor={zinc[400]} value={decisionReason} onChangeText={setDecisionReason} multiline />
            <View style={s.modalActions}>
              <TouchableOpacity style={[s.modalBtn, s.modalCancel]} onPress={() => setDecisionModal(null)}><Text style={s.modalCancelTx}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={[s.modalBtn, s.modalConfirm]} onPress={submitDecisionModal} disabled={busy}>
                {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.modalConfirmTx}>Confirm</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!settlementModal} transparent animationType="fade" onRequestClose={() => setSettlementModal(null)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>{settlementStage === 'processing' ? 'Mark payment processing' : 'Mark settled'}</Text>
            <Text style={s.modalSub}>Payment reference (optional)</Text>
            <TextInput style={s.input} value={paymentReference} onChangeText={setPaymentReference} placeholder="e.g. NEFT-2026-08123" placeholderTextColor={zinc[400]} />
            <Text style={s.modalSub}>Payment method (optional)</Text>
            <TextInput style={s.input} value={paymentMethod} onChangeText={setPaymentMethod} placeholder="e.g. Bank transfer, Payroll" placeholderTextColor={zinc[400]} />
            <View style={s.modalActions}>
              <TouchableOpacity style={[s.modalBtn, s.modalCancel]} onPress={() => setSettlementModal(null)}><Text style={s.modalCancelTx}>Cancel</Text></TouchableOpacity>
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
  root: { flex: 1, backgroundColor: L.page },
  header: { paddingTop: 48, paddingBottom: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  glassIconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder },
  headerTitle: { fontSize: 19, fontWeight: '700', color: '#FFF' },

  scroll: { flex: 1 },
  card: { backgroundColor: L.card, marginHorizontal: 16, marginTop: 16, borderRadius: L.radius.lg, padding: 18, ...L.shadowMedium },

  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  category: { fontSize: 17, fontWeight: '800', color: L.ink },
  statusChip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  statusChipText: { fontSize: 11.5, fontWeight: '700' },

  amountsRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  amountBox: { flex: 1, backgroundColor: zinc[50], borderRadius: L.radius.sm, padding: 12 },
  amountLabel: { fontSize: 11, color: L.sub, fontWeight: '600', marginBottom: 4 },
  amountValue: { fontSize: 16, fontWeight: '800', color: L.ink },

  rowsBlock: { gap: 2 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  infoK: { fontSize: 12.5, color: L.sub },
  infoV: { fontSize: 12.5, color: L.ink, fontWeight: '600', maxWidth: '65%', textAlign: 'right' },

  warnBox: { marginTop: 14, backgroundColor: L.error.bg, borderRadius: L.radius.sm, padding: 12, borderLeftWidth: 3, borderLeftColor: L.error.solid },
  warnTitle: { fontSize: 12, fontWeight: '700', color: L.error.fg },
  warnText: { fontSize: 13, color: L.error.fg, lineHeight: 18, marginTop: 3 },

  formTitle: { fontSize: 12, fontWeight: '700', color: '#374151', letterSpacing: 0.8, marginBottom: 12 },

  receiptRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  receiptName: { fontSize: 13.5, color: L.ink },
  receiptLink: { fontSize: 12.5, color: L.primaryText, fontWeight: '700' },

  timelineRow: { flexDirection: 'row', gap: 12, paddingVertical: 10 },
  timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: zinc[300], marginTop: 4 },
  timelineDotDone: { backgroundColor: L.primary },
  timelineStep: { fontSize: 13, fontWeight: '700', color: L.ink },
  timelineStatus: { fontSize: 12.5, color: L.sub, marginTop: 2 },
  timelineComment: { fontSize: 12.5, color: '#374151', marginTop: 3, fontStyle: 'italic' },
  timelineWhen: { fontSize: 11, color: L.faint, marginTop: 3 },

  label: { fontSize: 11, fontWeight: '700', color: L.sub, letterSpacing: 0.8, marginBottom: 8, marginTop: 4 },
  input: { borderWidth: 1, borderColor: L.border, borderRadius: L.radius.sm, padding: 12, fontSize: 14, color: L.ink, backgroundColor: zinc[50], marginBottom: 12 },

  primaryBtn: { backgroundColor: L.primary, borderRadius: L.radius.md, paddingVertical: 14, alignItems: 'center' },
  primaryBtnMargin: { backgroundColor: L.primary, borderRadius: L.radius.md, paddingVertical: 15, alignItems: 'center', margin: 16, marginTop: 16 },
  primaryText: { color: '#FFF', fontSize: 14.5, fontWeight: '700' },

  withdrawBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    margin: 16, marginTop: 16, borderRadius: L.radius.md, paddingVertical: 14,
    borderWidth: 1.5, borderColor: L.error.border, backgroundColor: L.error.bg,
  },
  withdrawText: { color: L.error.fg, fontSize: 14.5, fontWeight: '700' },

  actBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12, borderRadius: L.radius.sm },
  approveBtn: { backgroundColor: L.primary },
  approveTx: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  partialBtn: { backgroundColor: '#EEF2FF', borderWidth: 1, borderColor: '#C7D2FE' },
  partialTx: { color: L.primaryText, fontWeight: '700', fontSize: 13 },
  revisionBtn: { backgroundColor: L.warning.bg, borderWidth: 1, borderColor: L.warning.border },
  revisionTx: { color: L.warning.fg, fontWeight: '700', fontSize: 13 },
  rejectBtn: { backgroundColor: L.error.bg, borderWidth: 1, borderColor: L.error.border },
  rejectTx: { color: L.error.fg, fontWeight: '700', fontSize: 13 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(17,24,39,0.55)', justifyContent: 'center', paddingHorizontal: 24 },
  modalCard: { backgroundColor: L.card, borderRadius: L.radius.xl, padding: 20 },
  modalTitle: { fontSize: 17, fontWeight: '800', color: L.ink, marginBottom: 10 },
  modalSub: { fontSize: 12.5, color: L.sub, marginBottom: 6, fontWeight: '600' },
  modalInput: { minHeight: 76, borderWidth: 1, borderColor: L.border, borderRadius: L.radius.md, padding: 12, fontSize: 14, color: L.ink, textAlignVertical: 'top', backgroundColor: zinc[50] },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalBtn: { flex: 1, paddingVertical: 13, borderRadius: L.radius.md, alignItems: 'center' },
  modalCancel: { backgroundColor: zinc[100] },
  modalCancelTx: { color: L.ink, fontWeight: '700', fontSize: 14 },
  modalConfirm: { backgroundColor: L.primary },
  modalConfirmTx: { color: '#FFF', fontWeight: '700', fontSize: 14 },
});
