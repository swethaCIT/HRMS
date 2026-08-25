import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Modal, StatusBar, ActivityIndicator, Alert,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { claimApi, claimCategoryApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';

interface Category { id: string; name: string; group: 'business_expense' | 'compensation_benefit' }
interface PolicyPreview { receiptRequired: boolean; requiredFields: string[]; amountLimit: string | null }
interface ReceiptAsset { uri: string; name: string; type: string }

/** Last 60 days (today first) — covers how far back an expense is realistically filed without a full calendar widget. */
function lastDays(n: number): Date[] {
  const out: Date[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    out.push(d);
  }
  return out;
}
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const dayLabel = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });

export default function CreateClaimScreen({ navigation }: any) {
  const employee = useSelector((s: RootState) => s.auth.employee);
  const days = useMemo(() => lastDays(60), []);
  const [selectedDay, setSelectedDay] = useState(days[0]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);

  const [amount, setAmount] = useState('');
  const [businessPurpose, setBusinessPurpose] = useState('');
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<ReceiptAsset | null>(null);

  const [policyPreview, setPolicyPreview] = useState<PolicyPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [draftId, setDraftId] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    claimCategoryApi.list().then(({ data }) => setCategories(data as Category[])).catch(() => {});
  }, []);

  // Re-resolve the policy preview whenever category or expense date changes — it never
  // locks anything, it just tells the form what to require (mirrors what submit() will do).
  useEffect(() => {
    if (!categoryId) { setPolicyPreview(null); return; }
    setPreviewLoading(true);
    claimApi.previewPolicy(categoryId, dayKey(selectedDay))
      .then(({ data }) => setPolicyPreview(data as PolicyPreview | null))
      .catch(() => setPolicyPreview(null))
      .finally(() => setPreviewLoading(false));
  }, [categoryId, selectedDay]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const requiresPurpose = policyPreview?.requiredFields.includes('businessPurpose') ?? false;
  const amountNum = Number(amount);

  const canSubmit =
    !!categoryId &&
    amountNum > 0 &&
    (!requiresPurpose || businessPurpose.trim().length > 0) &&
    (!policyPreview?.receiptRequired || !!receipt);

  const pickReceipt = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow photo library access to attach a receipt.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    setReceipt({
      uri: asset.uri,
      name: asset.fileName || `receipt-${Date.now()}.jpg`,
      type: asset.mimeType || 'image/jpeg',
    });
  }, []);

  /** Create the draft once, then reuse its id for every subsequent save/submit in this session. */
  async function ensureDraft(): Promise<string> {
    if (draftId) return draftId;
    if (!employee?.id) throw new Error('Your employee profile has not loaded. Please sign in again.');
    const { data } = await claimApi.create({
      categoryId,
      claimedAmount: amountNum,
      expenseDate: dayKey(selectedDay),
      businessPurpose: businessPurpose.trim() || undefined,
      notes: notes.trim() || undefined,
      submit: false,
    });
    setDraftId(data.id);
    return data.id;
  }

  async function uploadReceiptIfPicked(id: string) {
    if (!receipt) return;
    await claimApi.uploadReceipt(id, receipt);
    setReceipt(null); // already attached server-side; don't re-upload on a later save
  }

  async function handleSaveDraft() {
    if (savingDraft || submitting) return;
    setSavingDraft(true);
    try {
      const id = await ensureDraft();
      await uploadReceiptIfPicked(id);
      Alert.alert('Draft saved', 'Find it under My Claims and submit it whenever you’re ready.', [
        { text: 'OK', onPress: () => navigation?.goBack?.() },
      ]);
    } catch (e) {
      Alert.alert('Could not save draft', getErrorMessage(e, 'Please try again.'));
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleSubmit() {
    if (!canSubmit || savingDraft || submitting) return;
    setSubmitting(true);
    try {
      const id = await ensureDraft();
      await uploadReceiptIfPicked(id);
      await claimApi.submit(id);
      Alert.alert('Claim submitted', 'Your claim has been sent for approval.', [
        { text: 'OK', onPress: () => navigation?.goBack?.() },
      ]);
    } catch (e) {
      Alert.alert(
        'Could not submit claim',
        getErrorMessage(e, draftId ? 'Your draft was saved — you can retry submitting it from My Claims.' : 'Please try again.'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  const businessCategories = categories.filter((c) => c.group === 'business_expense');
  const benefitCategories = categories.filter((c) => c.group === 'compensation_benefit');

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />

      <View style={s.header}>
        <TouchableOpacity style={s.iconBtn} onPress={() => navigation?.goBack?.()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Text style={s.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>New Claim</Text>
      </View>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={s.card}>
          <Text style={s.label}>CATEGORY</Text>
          <TouchableOpacity style={s.dropdown} onPress={() => setShowCategoryPicker(true)}>
            <Text style={selectedCategory ? s.dropdownText : s.placeholder}>
              {selectedCategory?.name ?? 'Select what this expense is for'}
            </Text>
            <Text style={s.dropdownArrow}>▾</Text>
          </TouchableOpacity>

          <Text style={s.label}>EXPENSE DATE</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 4 }}>
            {days.map((d) => {
              const active = dayKey(d) === dayKey(selectedDay);
              return (
                <TouchableOpacity
                  key={dayKey(d)}
                  style={[s.dayChip, active && s.dayChipActive]}
                  onPress={() => setSelectedDay(d)}
                  activeOpacity={0.8}
                >
                  <Text style={[s.dayChipText, active && s.dayChipTextActive]}>{dayLabel(d)}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={s.label}>AMOUNT (₹)</Text>
          <TextInput
            style={s.input}
            placeholder="0.00"
            placeholderTextColor="#9CA3AF"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
          />
          {!!policyPreview?.amountLimit && (
            <Text style={s.hintSmall}>Policy limit for this category: ₹{Number(policyPreview.amountLimit).toLocaleString('en-IN')}</Text>
          )}

          <Text style={s.label}>PURPOSE{requiresPurpose ? '' : ' (OPTIONAL)'}</Text>
          <TextInput
            style={s.input}
            placeholder="e.g. Client meeting — Bangalore"
            placeholderTextColor="#9CA3AF"
            value={businessPurpose}
            onChangeText={setBusinessPurpose}
          />

          <Text style={s.label}>NOTES (OPTIONAL)</Text>
          <TextInput
            style={[s.input, s.textArea]}
            placeholder="Anything else the approver should know"
            placeholderTextColor="#9CA3AF"
            value={notes}
            onChangeText={setNotes}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
          />

          <Text style={s.label}>
            RECEIPT{policyPreview?.receiptRequired ? ' (REQUIRED)' : ' (OPTIONAL)'}
          </Text>
          <TouchableOpacity style={s.receiptBox} onPress={pickReceipt} activeOpacity={0.8}>
            <Text style={s.receiptBoxText}>{receipt ? `📎 ${receipt.name}` : '📷  Attach a photo of the receipt'}</Text>
          </TouchableOpacity>

          {previewLoading && <ActivityIndicator style={{ marginTop: 8 }} color="#4F46E5" />}
          {!previewLoading && categoryId && !policyPreview && (
            <Text style={s.hintWarn}>No policy is configured for this category on this date yet — contact HR/Admin.</Text>
          )}
        </View>
      </ScrollView>

      <View style={s.footer}>
        <TouchableOpacity
          style={[s.secondaryBtn, savingDraft && s.btnOff]}
          onPress={handleSaveDraft}
          disabled={savingDraft || submitting || !categoryId || amountNum <= 0}
        >
          {savingDraft ? <ActivityIndicator color="#4F46E5" /> : <Text style={s.secondaryText}>Save Draft</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.primaryBtn, (!canSubmit || submitting) && s.btnOff]}
          onPress={handleSubmit}
          disabled={!canSubmit || submitting || savingDraft}
        >
          {submitting ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Submit</Text>}
        </TouchableOpacity>
      </View>

      {/* ── Category picker ── */}
      <Modal visible={showCategoryPicker} transparent animationType="slide">
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setShowCategoryPicker(false)}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              <Text style={s.sheetSection}>Business Expense</Text>
              {businessCategories.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[s.sheetOption, c.id === categoryId && s.sheetOptionActive]}
                  onPress={() => { setCategoryId(c.id); setShowCategoryPicker(false); }}
                >
                  <Text style={[s.sheetOptionText, c.id === categoryId && s.sheetOptionTextActive]}>{c.name}</Text>
                  {c.id === categoryId && <Text style={{ color: '#4F46E5', fontWeight: '700' }}>✓</Text>}
                </TouchableOpacity>
              ))}
              <Text style={[s.sheetSection, { marginTop: 12 }]}>Compensation & Benefits</Text>
              {benefitCategories.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[s.sheetOption, c.id === categoryId && s.sheetOptionActive]}
                  onPress={() => { setCategoryId(c.id); setShowCategoryPicker(false); }}
                >
                  <Text style={[s.sheetOptionText, c.id === categoryId && s.sheetOptionTextActive]}>{c.name}</Text>
                  {c.id === categoryId && <Text style={{ color: '#4F46E5', fontWeight: '700' }}>✓</Text>}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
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
    backgroundColor: '#FFF', margin: 16, borderRadius: 16, padding: 18,
    elevation: 2, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },

  label: { fontSize: 11, fontWeight: '700', color: '#6B7280', letterSpacing: 0.8, marginBottom: 10, marginTop: 4 },

  dropdown: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10,
    padding: 14, marginBottom: 16, backgroundColor: '#FAFAFA',
  },
  dropdownText: { fontSize: 15, color: '#1F2937', fontWeight: '500' },
  placeholder: { fontSize: 14, color: '#9CA3AF' },
  dropdownArrow: { fontSize: 16, color: '#6B7280' },

  dayChip: {
    paddingVertical: 9, paddingHorizontal: 14, borderRadius: 20,
    borderWidth: 1.5, borderColor: '#E5E7EB', backgroundColor: '#FAFAFA',
  },
  dayChipActive: { borderColor: '#4F46E5', backgroundColor: '#EEF2FF' },
  dayChipText: { fontSize: 12.5, fontWeight: '600', color: '#6B7280' },
  dayChipTextActive: { color: '#4F46E5' },

  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10,
    padding: 14, fontSize: 15, color: '#1F2937', backgroundColor: '#FAFAFA', marginBottom: 4,
  },
  textArea: { minHeight: 90 },
  hintSmall: { fontSize: 11.5, color: '#6B7280', marginTop: 6, marginBottom: 4 },
  hintWarn: { fontSize: 12, color: '#B45309', marginTop: 10 },

  receiptBox: {
    borderWidth: 1.5, borderColor: '#E5E7EB', borderStyle: 'dashed', borderRadius: 10,
    padding: 16, alignItems: 'center', backgroundColor: '#FAFAFA', marginTop: 4,
  },
  receiptBoxText: { fontSize: 13.5, color: '#4F46E5', fontWeight: '600' },

  footer: {
    backgroundColor: '#FFF', padding: 16, flexDirection: 'row', gap: 10,
    borderTopWidth: 1, borderTopColor: '#F3F4F6',
    elevation: 8, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: -2 },
  },
  secondaryBtn: { flex: 1, borderRadius: 12, paddingVertical: 16, alignItems: 'center', borderWidth: 1.5, borderColor: '#4F46E5' },
  secondaryText: { color: '#4F46E5', fontSize: 15, fontWeight: '700' },
  primaryBtn: { flex: 1, backgroundColor: '#4F46E5', borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  primaryText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  btnOff: { opacity: 0.55 },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingTop: 16 },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#E5E7EB', alignSelf: 'center', marginBottom: 16 },
  sheetSection: { fontSize: 11, fontWeight: '800', color: '#9CA3AF', letterSpacing: 0.6, marginBottom: 4 },
  sheetOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  sheetOptionActive: {},
  sheetOptionText: { fontSize: 15, color: '#374151' },
  sheetOptionTextActive: { color: '#4F46E5', fontWeight: '700' },
});
