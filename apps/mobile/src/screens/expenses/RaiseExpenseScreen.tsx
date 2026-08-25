import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  StatusBar, Alert, ActivityIndicator, KeyboardAvoidingView, Platform,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { expenseApi, projectApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import { EXPENSE_CATEGORIES, formatMoney } from '../../data/expenseTaxonomy';

type PayoutMethod = 'bank_transfer' | 'upi';

interface PickedFile {
  uri: string;
  name: string;
  type: string;
  kind: 'bill' | 'bank_statement';
}

/** Today as yyyy-mm-dd, for the date field's default and its upper bound. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Raise a reimbursement claim.
 *
 * Three steps, because the form is long and the third one (bank details) is
 * where a mistake costs the most: a wrong account number means the money
 * arrives somewhere else. The review step shows it back before submitting.
 *
 * The claim is created FIRST and the files uploaded against it afterwards —
 * an attachment needs a claim id to belong to. That ordering means a failed
 * upload leaves a real claim with missing evidence rather than losing the whole
 * submission, so the failure is reported with the claim number and the
 * claimant can attach from the detail screen instead of retyping everything.
 */
export default function RaiseExpenseScreen({ navigation }: any) {
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);

  /* ── Projects ── */
  const [projects, setProjects] = useState<{ id: string; name: string; key?: string }[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectId, setProjectId] = useState('');

  /* ── What ── */
  const [category, setCategory] = useState('travel');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayIso());

  /* ── Where the money goes ── */
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>('bank_transfer');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [bankBranch, setBankBranch] = useState('');
  const [upiId, setUpiId] = useState('');

  /* ── Evidence ── */
  const [files, setFiles] = useState<PickedFile[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await projectApi.list();
        const rows = Array.isArray(data) ? data : [];
        setProjects(rows);
        if (rows.length === 1) setProjectId(rows[0].id);
      } catch {
        setProjects([]);
      } finally {
        setLoadingProjects(false);
      }
    })();
  }, []);

  const amountNum = Number(amount);
  const amountValid = Number.isFinite(amountNum) && amountNum > 0;

  const pick = async (kind: 'bill' | 'bank_statement') => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        // A bill is usually a photo or a PDF; anything else is not evidence.
        type: ['image/*', 'application/pdf'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      setFiles((prev) => [
        ...prev,
        {
          uri: a.uri,
          name: a.name ?? `${kind}-${Date.now()}`,
          type: a.mimeType ?? 'application/octet-stream',
          kind,
        },
      ]);
    } catch (err) {
      Alert.alert('Could not attach file', getErrorMessage(err));
    }
  };

  const removeFile = (idx: number) =>
    setFiles((prev) => prev.filter((_, i) => i !== idx));

  /* ── Per-step gating ── */

  const step1Ok = !!projectId && !!title.trim() && amountValid && !!expenseDate;
  const step2Ok =
    payoutMethod === 'upi'
      ? /^[\w.\-]{2,64}@[a-zA-Z]{2,32}$/.test(upiId.trim())
      : !!bankAccountHolder.trim() &&
        !!bankName.trim() &&
        /^\d{9,18}$/.test(bankAccountNumber.trim()) &&
        // Typed twice, and both must agree. The server cannot catch a
        // well-formed but wrong account number, so this is the only place the
        // mistake can still be caught.
        bankAccountNumber.trim() === confirmAccountNumber.trim() &&
        /^[A-Z]{4}0[A-Z0-9]{6}$/.test(bankIfsc.trim().toUpperCase());

  const hasBill = files.some((f) => f.kind === 'bill');

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);
    let claimNo = '';
    try {
      const { data } = await expenseApi.create({
        projectId,
        category,
        title: title.trim(),
        description: description.trim() || undefined,
        amount: amountNum,
        expenseDate,
        payoutMethod,
        ...(payoutMethod === 'bank_transfer'
          ? {
              bankAccountHolder: bankAccountHolder.trim(),
              bankName: bankName.trim(),
              bankAccountNumber: bankAccountNumber.trim(),
              bankIfsc: bankIfsc.trim().toUpperCase(),
              bankBranch: bankBranch.trim() || undefined,
            }
          : { upiId: upiId.trim() }),
      });
      claimNo = data?.claimNo ?? '';

      // Uploads are sequential rather than parallel: several multi-megabyte
      // photos at once on a phone network is how the whole batch times out.
      const failed: string[] = [];
      for (const f of files) {
        try {
          await expenseApi.upload(data.id, { uri: f.uri, name: f.name, type: f.type }, f.kind);
        } catch {
          failed.push(f.name);
        }
      }

      if (failed.length) {
        Alert.alert(
          `Claim ${claimNo} raised — some files did not attach`,
          `${failed.join(', ')} could not be uploaded. Open the claim and attach them; finance cannot process it without the bill.`,
          [{ text: 'Open claim', onPress: () => navigation.replace('ExpenseDetail', { claimId: data.id }) }],
        );
        return;
      }

      Alert.alert(
        `Claim ${claimNo} sent to finance`,
        'The project’s finance team has been notified by email and in the app. You will hear back when it is approved.',
        [{ text: 'Done', onPress: () => navigation.replace('ExpenseDetail', { claimId: data.id }) }],
      );
    } catch (err) {
      Alert.alert('Could not raise the claim', getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedProject = projects.find((p) => p.id === projectId);

  return (
    <KeyboardAvoidingView style={s.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle="light-content" backgroundColor="#1E1B4B" />

      <View style={s.header}>
        <TouchableOpacity
          onPress={() => (step > 1 ? setStep(step - 1) : navigation.goBack())}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={s.headerBack}>←</Text>
        </TouchableOpacity>
        <View style={{ marginLeft: 10 }}>
          <Text style={s.headerTitle}>Claim an expense</Text>
          <Text style={s.headerSub}>Step {step} of 3</Text>
        </View>
      </View>

      {/* progress */}
      <View style={s.progressWrap}>
        {[1, 2, 3].map((n) => (
          <View key={n} style={[s.progressSeg, n <= step && s.progressSegOn]} />
        ))}
      </View>

      <ScrollView style={s.scroll} contentContainerStyle={{ padding: 16, paddingBottom: 120 }}>
        {/* ══ STEP 1 — what was spent ══ */}
        {step === 1 && (
          <>
            <Text style={s.sectionLabel}>Which project bears the cost?</Text>
            <Text style={s.sectionHint}>
              This decides which finance team reviews and pays your claim.
            </Text>
            {loadingProjects ? (
              <ActivityIndicator style={{ marginVertical: 20 }} color="#4F46E5" />
            ) : projects.length === 0 ? (
              <View style={s.warnBox}>
                <Text style={s.warnText}>
                  No projects are available to claim against. Ask an admin to add you to one.
                </Text>
              </View>
            ) : (
              <View style={s.optionList}>
                {projects.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    style={[s.option, projectId === p.id && s.optionOn]}
                    onPress={() => setProjectId(p.id)}
                  >
                    <View style={[s.radio, projectId === p.id && s.radioOn]} />
                    <Text style={[s.optionText, projectId === p.id && s.optionTextOn]}>
                      {p.name}{p.key ? ` · ${p.key}` : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <Text style={s.sectionLabel}>Category</Text>
            <View style={s.chipWrap}>
              {EXPENSE_CATEGORIES.map((c) => (
                <TouchableOpacity
                  key={c.key}
                  style={[s.chip, category === c.key && s.chipOn]}
                  onPress={() => setCategory(c.key)}
                >
                  <Text style={[s.chipText, category === c.key && s.chipTextOn]}>
                    {c.icon} {c.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={s.sectionLabel}>What was it for?</Text>
            <TextInput
              style={s.input}
              placeholder="e.g. Client visit — Chennai, 3 days"
              placeholderTextColor="#9CA3AF"
              value={title}
              onChangeText={setTitle}
              maxLength={160}
            />

            <Text style={s.sectionLabel}>Amount (₹)</Text>
            <TextInput
              style={s.input}
              placeholder="12450.50"
              placeholderTextColor="#9CA3AF"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
            />
            {!!amount && !amountValid && (
              <Text style={s.errText}>Enter the amount as a number, e.g. 12450.50</Text>
            )}

            <Text style={s.sectionLabel}>When did you spend it?</Text>
            <TextInput
              style={s.input}
              placeholder={todayIso()}
              placeholderTextColor="#9CA3AF"
              value={expenseDate}
              onChangeText={setExpenseDate}
              autoCapitalize="none"
            />
            <Text style={s.fieldHint}>Format: YYYY-MM-DD</Text>

            <Text style={s.sectionLabel}>Detail (optional)</Text>
            <TextInput
              style={[s.input, s.textarea]}
              placeholder="Flights, hotel and local travel for the go-live review."
              placeholderTextColor="#9CA3AF"
              value={description}
              onChangeText={setDescription}
              multiline
              maxLength={4000}
            />
          </>
        )}

        {/* ══ STEP 2 — where the refund goes ══ */}
        {step === 2 && (
          <>
            <Text style={s.sectionLabel}>How should we refund you?</Text>
            <View style={s.segRow}>
              {(['bank_transfer', 'upi'] as PayoutMethod[]).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[s.seg, payoutMethod === m && s.segOn]}
                  onPress={() => setPayoutMethod(m)}
                >
                  <Text style={[s.segText, payoutMethod === m && s.segTextOn]}>
                    {m === 'bank_transfer' ? 'Bank transfer' : 'UPI'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={s.infoBox}>
              <Text style={s.infoText}>
                These details are stored with this claim and shown only to the finance
                team paying it. Once approved they are not changed — so check them now.
              </Text>
            </View>

            {payoutMethod === 'bank_transfer' ? (
              <>
                <Text style={s.sectionLabel}>Account holder name</Text>
                <TextInput style={s.input} placeholder="As printed on the passbook" placeholderTextColor="#9CA3AF" value={bankAccountHolder} onChangeText={setBankAccountHolder} />

                <Text style={s.sectionLabel}>Bank</Text>
                <TextInput style={s.input} placeholder="e.g. HDFC Bank" placeholderTextColor="#9CA3AF" value={bankName} onChangeText={setBankName} />

                <Text style={s.sectionLabel}>Account number</Text>
                <TextInput style={s.input} placeholder="9 to 18 digits" placeholderTextColor="#9CA3AF" value={bankAccountNumber} onChangeText={setBankAccountNumber} keyboardType="number-pad" />

                <Text style={s.sectionLabel}>Confirm account number</Text>
                <TextInput style={s.input} placeholder="Type it again" placeholderTextColor="#9CA3AF" value={confirmAccountNumber} onChangeText={setConfirmAccountNumber} keyboardType="number-pad" />
                {!!confirmAccountNumber && bankAccountNumber.trim() !== confirmAccountNumber.trim() && (
                  <Text style={s.errText}>The two account numbers do not match.</Text>
                )}

                <Text style={s.sectionLabel}>IFSC</Text>
                <TextInput
                  style={s.input}
                  placeholder="e.g. HDFC0001234"
                  placeholderTextColor="#9CA3AF"
                  value={bankIfsc}
                  onChangeText={(t) => setBankIfsc(t.toUpperCase())}
                  autoCapitalize="characters"
                />

                <Text style={s.sectionLabel}>Branch (optional)</Text>
                <TextInput style={s.input} placeholder="e.g. MG Road, Bengaluru" placeholderTextColor="#9CA3AF" value={bankBranch} onChangeText={setBankBranch} />
              </>
            ) : (
              <>
                <Text style={s.sectionLabel}>UPI id</Text>
                <TextInput
                  style={s.input}
                  placeholder="name@bank"
                  placeholderTextColor="#9CA3AF"
                  value={upiId}
                  onChangeText={setUpiId}
                  autoCapitalize="none"
                />
              </>
            )}

            <Text style={[s.sectionLabel, { marginTop: 26 }]}>Evidence</Text>
            <Text style={s.sectionHint}>
              Finance needs the bill, and a bank statement line showing you paid it.
            </Text>

            <View style={{ gap: 10, marginTop: 10 }}>
              <TouchableOpacity style={s.attachBtn} onPress={() => pick('bill')}>
                <Text style={s.attachBtnText}>📎  Attach bill / receipt</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.attachBtn} onPress={() => pick('bank_statement')}>
                <Text style={s.attachBtnText}>🏦  Attach bank statement</Text>
              </TouchableOpacity>
            </View>

            {files.map((f, i) => (
              <View key={`${f.uri}-${i}`} style={s.fileRow}>
                <Text style={s.fileKind}>{f.kind === 'bill' ? 'Bill' : 'Statement'}</Text>
                <Text style={s.fileName} numberOfLines={1}>{f.name}</Text>
                <TouchableOpacity onPress={() => removeFile(i)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={s.fileRemove}>✕</Text>
                </TouchableOpacity>
              </View>
            ))}

            {!hasBill && (
              <Text style={s.softWarn}>
                No bill attached yet. You can still submit and add it later, but finance
                will send the claim back without one.
              </Text>
            )}
          </>
        )}

        {/* ══ STEP 3 — review ══ */}
        {step === 3 && (
          <>
            <Text style={s.reviewAmount}>{formatMoney(Math.round(amountNum * 100))}</Text>
            <Text style={s.reviewTitle}>{title.trim()}</Text>

            <View style={s.reviewCard}>
              <Row k="Project" v={selectedProject?.name ?? '—'} />
              <Row k="Category" v={EXPENSE_CATEGORIES.find((c) => c.key === category)?.label ?? category} />
              <Row k="Spent on" v={expenseDate} />
              {!!description.trim() && <Row k="Detail" v={description.trim()} />}
            </View>

            <Text style={s.reviewSection}>Refund to</Text>
            <View style={s.reviewCard}>
              {payoutMethod === 'bank_transfer' ? (
                <>
                  <Row k="Method" v="Bank transfer" />
                  <Row k="Holder" v={bankAccountHolder.trim()} />
                  <Row k="Bank" v={bankName.trim()} />
                  {/* Masked even back to the claimant: the point of the review
                      step is confirming the tail digits, not re-displaying the
                      whole number on a screen someone may be looking over. */}
                  <Row k="Account" v={`•••• ${bankAccountNumber.trim().slice(-4)}`} />
                  <Row k="IFSC" v={bankIfsc.trim().toUpperCase()} />
                  {!!bankBranch.trim() && <Row k="Branch" v={bankBranch.trim()} />}
                </>
              ) : (
                <>
                  <Row k="Method" v="UPI" />
                  <Row k="UPI id" v={upiId.trim()} />
                </>
              )}
            </View>

            <Text style={s.reviewSection}>Attached</Text>
            <View style={s.reviewCard}>
              {files.length === 0 ? (
                <Text style={s.reviewEmpty}>Nothing attached</Text>
              ) : (
                files.map((f, i) => (
                  <Row key={i} k={f.kind === 'bill' ? 'Bill' : 'Statement'} v={f.name} />
                ))
              )}
            </View>

            <Text style={s.submitHint}>
              Submitting notifies the {selectedProject?.name ?? 'project'} finance team by
              email and in the app.
            </Text>
          </>
        )}
      </ScrollView>

      {/* ── Footer action ── */}
      <View style={s.footer}>
        {step < 3 ? (
          <TouchableOpacity
            style={[s.primaryBtn, !(step === 1 ? step1Ok : step2Ok) && s.primaryBtnOff]}
            disabled={!(step === 1 ? step1Ok : step2Ok)}
            onPress={() => setStep(step + 1)}
          >
            <Text style={s.primaryBtnText}>Continue</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[s.primaryBtn, submitting && s.primaryBtnOff]}
            disabled={submitting}
            onPress={submit}
          >
            {submitting ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={s.primaryBtnText}>Send to finance</Text>
            )}
          </TouchableOpacity>
        )}
      </View>
    </KeyboardAvoidingView>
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

  progressWrap: { flexDirection: 'row', gap: 4, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#FFF' },
  progressSeg: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#E5E7EB' },
  progressSegOn: { backgroundColor: '#4F46E5' },

  scroll: { flex: 1 },

  sectionLabel: { fontSize: 13, fontWeight: '700', color: '#374151', marginTop: 18, marginBottom: 6 },
  sectionHint: { fontSize: 12, color: '#6B7280', marginBottom: 4, lineHeight: 17 },
  fieldHint: { fontSize: 11, color: '#9CA3AF', marginTop: 4 },
  errText: { fontSize: 12, color: '#B91C1C', marginTop: 5, fontWeight: '600' },
  softWarn: { fontSize: 12, color: '#B45309', marginTop: 12, lineHeight: 17, fontWeight: '600' },

  input: {
    backgroundColor: '#FFF', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 15, color: '#111827', borderWidth: 1, borderColor: '#E5E7EB',
  },
  textarea: { minHeight: 96, textAlignVertical: 'top' },

  optionList: { gap: 8, marginTop: 4 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#FFF', borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: '#E5E7EB',
  },
  optionOn: { borderColor: '#4F46E5', backgroundColor: '#EEF2FF' },
  optionText: { fontSize: 14, color: '#374151', fontWeight: '600', flex: 1 },
  optionTextOn: { color: '#4F46E5' },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: '#D1D5DB' },
  radioOn: { borderColor: '#4F46E5', backgroundColor: '#4F46E5' },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E5E7EB' },
  chipOn: { backgroundColor: '#4F46E5', borderColor: '#4F46E5' },
  chipText: { fontSize: 12, color: '#6B7280', fontWeight: '600' },
  chipTextOn: { color: '#FFF' },

  segRow: { flexDirection: 'row', gap: 8 },
  seg: { flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center' },
  segOn: { backgroundColor: '#4F46E5', borderColor: '#4F46E5' },
  segText: { fontSize: 14, fontWeight: '700', color: '#6B7280' },
  segTextOn: { color: '#FFF' },

  infoBox: { backgroundColor: '#EEF2FF', borderRadius: 10, padding: 12, marginTop: 14 },
  infoText: { fontSize: 12, color: '#3730A3', lineHeight: 18 },
  warnBox: { backgroundColor: '#FEF3C7', borderRadius: 10, padding: 12, marginTop: 8 },
  warnText: { fontSize: 12, color: '#92400E', lineHeight: 18 },

  attachBtn: {
    backgroundColor: '#FFF', borderRadius: 12, paddingVertical: 14, alignItems: 'center',
    borderWidth: 1, borderColor: '#C7D2FE', borderStyle: 'dashed',
  },
  attachBtnText: { fontSize: 14, fontWeight: '700', color: '#4F46E5' },

  fileRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10,
    backgroundColor: '#FFF', borderRadius: 10, padding: 12,
  },
  fileKind: { fontSize: 10, fontWeight: '800', color: '#4F46E5', backgroundColor: '#EEF2FF', borderRadius: 5, paddingHorizontal: 7, paddingVertical: 3 },
  fileName: { flex: 1, fontSize: 12, color: '#374151' },
  fileRemove: { fontSize: 15, color: '#9CA3AF', fontWeight: '700' },

  reviewAmount: { fontSize: 34, fontWeight: '800', color: '#111827', marginTop: 6 },
  reviewTitle: { fontSize: 16, fontWeight: '600', color: '#374151', marginTop: 4, marginBottom: 16 },
  reviewSection: { fontSize: 13, fontWeight: '700', color: '#374151', marginTop: 20, marginBottom: 8 },
  reviewCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, gap: 10 },
  reviewEmpty: { fontSize: 13, color: '#9CA3AF' },
  submitHint: { fontSize: 12, color: '#6B7280', marginTop: 18, lineHeight: 18 },

  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  rowK: { fontSize: 12, color: '#9CA3AF', fontWeight: '600', width: 82 },
  rowV: { flex: 1, fontSize: 13, color: '#111827', fontWeight: '600' },

  footer: { padding: 16, backgroundColor: '#FFF', borderTopWidth: 1, borderTopColor: '#E5E7EB' },
  primaryBtn: {
    backgroundColor: '#4F46E5', borderRadius: 14, paddingVertical: 16, alignItems: 'center',
  },
  primaryBtnOff: { backgroundColor: '#A5B4FC' },
  primaryBtnText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
});
