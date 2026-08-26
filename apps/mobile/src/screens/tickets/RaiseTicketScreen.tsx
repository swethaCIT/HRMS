import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, StatusBar, Modal, ActivityIndicator, Alert,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  DEPARTMENTS, PRIORITIES, WORK_MODES, DIRECTORY,
  Priority, WorkMode, Person, TicketDepartment, TicketCategory,
} from '../../data/ticketTaxonomy';
import { ticketApi } from '../../services/api';
import { getErrorMessage } from '../../utils/errorMessage';
import Icon from '../../components/Icon';
import { L, blue, zinc } from '../../data/luma';

type Step = 1 | 2 | 3;
const STEP_TITLES: Record<Step, string> = { 1: 'Basic Details', 2: 'Describe', 3: 'Review' };

export default function RaiseTicketScreen({ navigation }: any) {
  const [step, setStep] = useState<Step>(1);

  /* form state */
  const [dept, setDept]             = useState<TicketDepartment | null>(null);
  const [category, setCategory]     = useState<TicketCategory | null>(null);
  const [subCategory, setSubCat]    = useState<string | null>(null);
  const [workMode, setWorkMode]     = useState<WorkMode>('Office');
  const [priority, setPriority]     = useState<Priority>('Medium');
  const [notify, setNotify]         = useState<Person[]>([DIRECTORY[0], DIRECTORY[1]]);
  const [subject, setSubject]       = useState('');
  const [description, setDesc]      = useState('');
  const [attachments, setAttach]    = useState<string[]>([]);

  /* pickers */
  const [picker, setPicker] = useState<null | 'category' | 'subcategory' | 'notify'>(null);
  const [submitting, setSubmitting] = useState(false);

  /**
   * "HR › Payroll & Benefits › Reimbursement" is a real subcategory, and it is
   * the wrong door. A ticket raised here lands in the generic queue with no
   * policy check, no bill, no project finance routing and no settlement — so
   * the claimant waits on an agent who cannot actually pay them.
   */
  const isReimbursement = subCategory === 'Reimbursement';

  const canNext1 = !!dept && !!category && !!subCategory && !isReimbursement;
  const canNext2 = subject.trim().length > 0 && description.trim().length > 0;

  function chooseDept(d: TicketDepartment) {
    setDept(d);
    setCategory(null);
    setSubCat(null);
  }
  function chooseCategory(c: TicketCategory) {
    setCategory(c);
    setSubCat(null);
    setPicker(null);
  }

  function toggleNotify(p: Person) {
    setNotify(prev => prev.find(x => x.id === p.id) ? prev.filter(x => x.id !== p.id) : [...prev, p]);
  }

  async function submit() {
    if (submitting) return;
    setSubmitting(true);
    try {
      await ticketApi.create({
        subject: subject.trim(),
        dept: dept?.label,
        category: category?.label,
        subCategory,
        priority,
        description: description.trim(),
        workMode,
        notifyTo: notify.map((p) => p.name).join(', ') || undefined,
      });
      Alert.alert('Ticket submitted', 'Your ticket has been raised and is awaiting approval.', [
        { text: 'OK', onPress: () => navigation?.navigate?.('MyTickets') },
      ]);
    } catch (e) {
      Alert.alert('Could not submit ticket', getErrorMessage(e, 'Please try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={blue[600]} />

      <LinearGradient colors={L.gradientPrimary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <View style={s.header}>
          <TouchableOpacity
            style={s.glassIconBtn}
            onPress={() => (step === 1 ? navigation?.goBack() : setStep((step - 1) as Step))}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Icon name="chevron-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.headerTitle}>Raise a Ticket</Text>
            <Text style={s.headerStep}>Step {step} of 3: {STEP_TITLES[step]}</Text>
          </View>
        </View>

        <View style={s.progressWrap}>
          {[1, 2, 3].map(n => <View key={n} style={[s.progressSeg, n <= step && s.progressSegActive]} />)}
        </View>
      </LinearGradient>

      <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={s.card}>

          {/* ═══════ STEP 1 — Basic Details ═══════ */}
          {step === 1 && (
            <>
              <Text style={s.label}>SELECT DEPARTMENT</Text>
              <View style={s.deptGrid}>
                {DEPARTMENTS.map(d => {
                  const active = dept?.key === d.key;
                  return (
                    <TouchableOpacity key={d.key} style={[s.deptCard, active && s.deptCardActive]} onPress={() => chooseDept(d)} activeOpacity={0.8}>
                      <Icon name={d.icon} size={17} color={active ? L.primaryText : zinc[500]} />
                      <Text style={[s.deptLabel, active && s.deptLabelActive]}>{d.label}</Text>
                      {active && <Icon name="check" size={15} color={L.primaryText} strokeWidth={3} />}
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={s.label}>CATEGORY</Text>
              <TouchableOpacity style={[s.dropdown, !dept && s.dropdownDisabled]} onPress={() => dept && setPicker('category')} activeOpacity={dept ? 0.7 : 1}>
                <Text style={category ? s.dropdownVal : s.dropdownPlaceholder}>{category?.label ?? (dept ? 'Select category' : 'Select a department first')}</Text>
                <Icon name="chevron-down" size={16} color={zinc[500]} />
              </TouchableOpacity>

              <Text style={s.label}>SUB CATEGORY</Text>
              <TouchableOpacity style={[s.dropdown, !category && s.dropdownDisabled]} onPress={() => category && setPicker('subcategory')} activeOpacity={category ? 0.7 : 1}>
                <Text style={subCategory ? s.dropdownVal : s.dropdownPlaceholder}>{subCategory ?? (category ? 'Select sub category' : 'Select a category first')}</Text>
                <Icon name="chevron-down" size={16} color={zinc[500]} />
              </TouchableOpacity>

              {isReimbursement && (
                <View style={s.redirectCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Icon name="credit-card" size={16} color={L.success.fg} />
                    <Text style={s.redirectTitle}>Claim it instead</Text>
                  </View>
                  <Text style={s.redirectBody}>
                    Money you spent for the company is refunded through Claims, not a
                    ticket. There you attach the bill, pick the project it belongs to,
                    and your project's finance team approves and transfers it — with the
                    payment reference recorded so you can chase it.
                  </Text>
                  <TouchableOpacity style={s.redirectBtn} activeOpacity={0.85} onPress={() => navigation?.replace?.('Claims') ?? navigation?.navigate('Claims')}>
                    <Text style={s.redirectBtnText}>Go to Claims</Text>
                    <Icon name="chevron-right" size={15} color="#FFF" />
                  </TouchableOpacity>
                </View>
              )}

              <Text style={s.label}>WORK MODE</Text>
              <View style={s.pillRow}>
                {WORK_MODES.map(m => (
                  <TouchableOpacity key={m} style={[s.pill, workMode === m && s.pillActive]} onPress={() => setWorkMode(m)}>
                    <Text style={[s.pillText, workMode === m && s.pillTextActive]}>{m}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={s.label}>PRIORITY</Text>
              <View style={s.pillRow}>
                {PRIORITIES.map(p => {
                  const active = priority === p.key;
                  return (
                    <TouchableOpacity key={p.key} style={[s.priPill, active && { backgroundColor: p.bg, borderColor: p.color }]} onPress={() => setPriority(p.key)}>
                      <View style={[s.priDot, { backgroundColor: p.color }]} />
                      <Text style={[s.priText, active && { color: p.color, fontWeight: '700' }]}>{p.key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={s.notifyHead}>
                <Text style={s.label}>NOTIFY TO</Text>
                <TouchableOpacity onPress={() => setPicker('notify')}>
                  <Text style={s.addPerson}>+ Add Person</Text>
                </TouchableOpacity>
              </View>
              <View style={s.chipWrap}>
                {notify.length === 0 && <Text style={s.notifyEmpty}>No one added</Text>}
                {notify.map(p => (
                  <View key={p.id} style={s.notifyChip}>
                    <View style={s.chipAvatar}><Text style={s.chipAvatarText}>{p.initials}</Text></View>
                    <Text style={s.chipName}>{p.name}</Text>
                    <TouchableOpacity onPress={() => toggleNotify(p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Icon name="x" size={12} color={zinc[500]} />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            </>
          )}

          {/* ═══════ STEP 2 — Describe ═══════ */}
          {step === 2 && (
            <>
              <Text style={s.label}>SUBJECT</Text>
              <TextInput style={s.input} placeholder="Brief summary of the issue" placeholderTextColor={zinc[400]} value={subject} onChangeText={setSubject} maxLength={120} />
              <Text style={s.charCount}>{subject.length}/120</Text>

              <Text style={s.label}>DESCRIPTION</Text>
              <TextInput
                style={[s.input, s.textArea]}
                placeholder="Describe the issue in detail — what happened, when, and any steps to reproduce..."
                placeholderTextColor={zinc[400]}
                value={description}
                onChangeText={setDesc}
                multiline
                numberOfLines={6}
                textAlignVertical="top"
              />

              <Text style={s.label}>ATTACHMENTS (OPTIONAL)</Text>
              <TouchableOpacity
                style={s.attachBtn}
                onPress={() => Alert.alert(
                  'Attachments not available yet',
                  'Files cannot be attached from the app yet. Describe the problem in the description, and IT will ask for a screenshot if they need one.',
                )}
              >
                <Icon name="link" size={16} color={L.primaryText} />
                <Text style={s.attachText}>Add attachment</Text>
              </TouchableOpacity>
              {attachments.map((a, i) => (
                <View key={i} style={s.fileRow}>
                  <Icon name="file-text" size={14} color={zinc[500]} />
                  <Text style={s.fileName} numberOfLines={1}>{a}</Text>
                  <TouchableOpacity onPress={() => setAttach(prev => prev.filter((_, idx) => idx !== i))}>
                    <Icon name="x" size={13} color={zinc[500]} />
                  </TouchableOpacity>
                </View>
              ))}
            </>
          )}

          {/* ═══════ STEP 3 — Review ═══════ */}
          {step === 3 && (
            <>
              <Text style={s.reviewHeading}>Review your ticket</Text>
              <Text style={s.reviewSub}>Please confirm the details before submitting.</Text>

              <ReviewRow label="Department"   value={dept?.label} />
              <ReviewRow label="Category"     value={category?.label} />
              <ReviewRow label="Sub Category" value={subCategory ?? undefined} />
              <ReviewRow label="Work Mode"    value={workMode} />
              <ReviewRow
                label="Priority"
                custom={
                  <View style={[s.priPill, { backgroundColor: PRIORITIES.find(p => p.key === priority)?.bg, borderColor: PRIORITIES.find(p => p.key === priority)?.color }]}>
                    <View style={[s.priDot, { backgroundColor: PRIORITIES.find(p => p.key === priority)?.color }]} />
                    <Text style={[s.priText, { color: PRIORITIES.find(p => p.key === priority)?.color, fontWeight: '700' }]}>{priority}</Text>
                  </View>
                }
              />
              <ReviewRow label="Subject" value={subject} />

              <Text style={s.reviewLabel}>DESCRIPTION</Text>
              <Text style={s.reviewDesc}>{description}</Text>

              <Text style={s.reviewLabel}>NOTIFY TO</Text>
              <View style={s.chipWrap}>
                {notify.length === 0
                  ? <Text style={s.notifyEmpty}>No one</Text>
                  : notify.map(p => (
                    <View key={p.id} style={s.notifyChip}>
                      <View style={s.chipAvatar}><Text style={s.chipAvatarText}>{p.initials}</Text></View>
                      <Text style={s.chipName}>{p.name}</Text>
                    </View>
                  ))}
              </View>

              {attachments.length > 0 && (
                <>
                  <Text style={s.reviewLabel}>ATTACHMENTS</Text>
                  {attachments.map((a, i) => (
                    <View key={i} style={s.fileRow}><Icon name="file-text" size={14} color={zinc[500]} /><Text style={s.fileName}>{a}</Text></View>
                  ))}
                </>
              )}
            </>
          )}
        </View>

        {/* SLA note */}
        {dept && (
          <View style={s.slaNote}>
            <Icon name="help-circle" size={14} color={L.secondary} />
            <Text style={s.slaText}>
              Tickets assigned to <Text style={{ fontWeight: '700' }}>{dept.label}</Text> are usually resolved within {dept.slaHours} hours.
            </Text>
          </View>
        )}
      </ScrollView>

      {/* ── Footer button ── */}
      <View style={s.footer}>
        {step === 1 && (
          <TouchableOpacity style={[s.primaryBtn, !canNext1 && s.primaryBtnOff]} disabled={!canNext1} onPress={() => setStep(2)}>
            <Text style={s.primaryText}>Next  →  Describe</Text>
          </TouchableOpacity>
        )}
        {step === 2 && (
          <View style={s.footerRow}>
            <TouchableOpacity style={s.secondaryBtn} onPress={() => setStep(1)}><Text style={s.secondaryText}>← Back</Text></TouchableOpacity>
            <TouchableOpacity style={[s.primaryBtn, { flex: 1 }, !canNext2 && s.primaryBtnOff]} disabled={!canNext2} onPress={() => setStep(3)}>
              <Text style={s.primaryText}>Next  →  Review</Text>
            </TouchableOpacity>
          </View>
        )}
        {step === 3 && (
          <View style={s.footerRow}>
            <TouchableOpacity style={s.secondaryBtn} onPress={() => setStep(2)} disabled={submitting}><Text style={s.secondaryText}>← Back</Text></TouchableOpacity>
            <TouchableOpacity style={[s.primaryBtn, { flex: 1, backgroundColor: L.success.solid }, submitting && { opacity: 0.7 }]} onPress={submit} disabled={submitting}>
              {submitting
                ? <ActivityIndicator color="#FFF" />
                : (<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="check" size={15} color="#FFF" strokeWidth={3} /><Text style={s.primaryText}>Submit Ticket</Text></View>)}
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* ── Category picker ── */}
      <Modal visible={picker === 'category'} transparent animationType="slide">
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setPicker(null)}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <Text style={s.sheetTitle}>Select Category — {dept?.label}</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {dept?.categories.map(c => (
                <TouchableOpacity key={c.label} style={s.sheetOption} onPress={() => chooseCategory(c)}>
                  <Text style={[s.sheetOptionText, category?.label === c.label && s.sheetOptionActive]}>{c.label}</Text>
                  <Text style={s.sheetCount}>{c.subcategories.length}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Sub Category picker ── */}
      <Modal visible={picker === 'subcategory'} transparent animationType="slide">
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setPicker(null)}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <Text style={s.sheetTitle}>Select Sub Category — {category?.label}</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {category?.subcategories.map(sub => (
                <TouchableOpacity key={sub} style={s.sheetOption} onPress={() => { setSubCat(sub); setPicker(null); }}>
                  <Text style={[s.sheetOptionText, subCategory === sub && s.sheetOptionActive]}>{sub}</Text>
                  {subCategory === sub && <Icon name="check" size={16} color={L.primaryText} strokeWidth={3} />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Notify picker ── */}
      <Modal visible={picker === 'notify'} transparent animationType="slide">
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setPicker(null)}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <Text style={s.sheetTitle}>Notify People</Text>
            {/* Directory is a fixed 6-person mock list — see Backend Gaps in the
                Tickets screen report; this picker is not backed by the real
                employee directory yet. */}
            <ScrollView style={{ maxHeight: 380 }}>
              {DIRECTORY.map(p => {
                const on = !!notify.find(x => x.id === p.id);
                return (
                  <TouchableOpacity key={p.id} style={s.personRow} onPress={() => toggleNotify(p)}>
                    <View style={s.chipAvatar}><Text style={s.chipAvatarText}>{p.initials}</Text></View>
                    <Text style={s.personName}>{p.name}</Text>
                    <View style={[s.checkbox, on && s.checkboxOn]}>{on && <Icon name="check" size={13} color="#FFF" strokeWidth={3} />}</View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity style={[s.primaryBtn, { marginTop: 12 }]} onPress={() => setPicker(null)}>
              <Text style={s.primaryText}>Done</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

function ReviewRow({ label, value, custom }: { label: string; value?: string; custom?: React.ReactNode }) {
  return (
    <View style={s.reviewRow}>
      <Text style={s.reviewRowLabel}>{label}</Text>
      {custom ?? <Text style={s.reviewRowVal}>{value ?? '—'}</Text>}
    </View>
  );
}

/* ════════════════════════════════════════════════════════ */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: L.page },

  header: { paddingTop: 48, paddingBottom: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' },
  glassIconBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: L.glassBg, borderWidth: 1, borderColor: L.glassBorder, marginRight: 10,
  },
  headerTitle: { fontSize: 19, fontWeight: '700', color: '#FFF' },
  headerStep:  { fontSize: 12, color: 'rgba(255,255,255,0.65)', marginTop: 2 },

  progressWrap: { flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 14 },
  progressSeg:       { flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' },
  progressSegActive: { backgroundColor: '#FFFFFF' },

  scroll: { flex: 1 },

  card: { backgroundColor: L.card, margin: 16, borderRadius: L.radius.lg, padding: 18, ...L.shadowMedium },

  label: { fontSize: 11, fontWeight: '700', color: L.sub, letterSpacing: 0.8, marginBottom: 10, marginTop: 4 },

  deptGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 8 },
  deptCard: {
    width: '47%', flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1.5, borderColor: L.border, borderRadius: L.radius.md,
    paddingVertical: 14, paddingHorizontal: 14, backgroundColor: zinc[50],
  },
  deptCardActive: { borderColor: L.primary, backgroundColor: blue[50] },
  deptLabel:      { fontSize: 14, fontWeight: '600', color: '#374151', flex: 1 },
  deptLabelActive:{ color: L.primaryText },

  dropdown: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderWidth: 1, borderColor: L.border, borderRadius: L.radius.sm,
    padding: 14, marginBottom: 8, backgroundColor: zinc[50],
  },
  dropdownDisabled:    { backgroundColor: zinc[100], opacity: 0.7 },
  dropdownVal:         { fontSize: 15, color: L.ink, fontWeight: '500' },
  dropdownPlaceholder: { fontSize: 14, color: L.faint },

  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  pill: { paddingVertical: 9, paddingHorizontal: 18, borderRadius: 20, borderWidth: 1.5, borderColor: L.border, backgroundColor: zinc[50] },
  pillActive:     { borderColor: L.primary, backgroundColor: blue[50] },
  pillText:       { fontSize: 13, color: L.sub, fontWeight: '600' },
  pillTextActive: { color: L.primaryText },

  priPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingVertical: 9, paddingHorizontal: 14,
    borderRadius: 20, borderWidth: 1.5, borderColor: L.border, backgroundColor: zinc[50],
  },
  priDot:  { width: 8, height: 8, borderRadius: 4 },
  priText: { fontSize: 13, color: L.sub, fontWeight: '600' },

  notifyHead:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  addPerson:   { fontSize: 13, color: L.primaryText, fontWeight: '700' },
  chipWrap:    { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  notifyEmpty: { fontSize: 13, color: L.faint, fontStyle: 'italic' },
  notifyChip:  {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#EEF2FF', borderRadius: 20, paddingVertical: 5, paddingHorizontal: 8,
    borderWidth: 1, borderColor: '#C7D2FE',
  },
  chipAvatar:     { width: 22, height: 22, borderRadius: 11, backgroundColor: L.secondary, alignItems: 'center', justifyContent: 'center' },
  chipAvatarText: { color: '#FFF', fontSize: 9, fontWeight: '700' },
  chipName:       { fontSize: 12, color: '#3730A3', fontWeight: '600' },

  redirectCard: {
    backgroundColor: L.success.bg, borderRadius: L.radius.md, padding: 14, marginTop: 12,
    borderWidth: 1, borderColor: L.success.border, gap: 8,
  },
  redirectTitle: { fontSize: 14, fontWeight: '800', color: L.success.fg },
  redirectBody: { fontSize: 12, color: '#166534', lineHeight: 18 },
  redirectBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: L.success.solid, borderRadius: L.radius.sm, paddingVertical: 12, marginTop: 4,
  },
  redirectBtnText: { color: '#FFF', fontSize: 14, fontWeight: '700' },

  input: {
    borderWidth: 1, borderColor: L.border, borderRadius: L.radius.sm,
    padding: 14, fontSize: 15, color: L.ink, backgroundColor: zinc[50],
  },
  textArea:  { minHeight: 130, marginBottom: 8 },
  charCount: { fontSize: 11, color: L.faint, textAlign: 'right', marginTop: 4, marginBottom: 8 },

  attachBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1.5, borderColor: '#C7D2FE', borderStyle: 'dashed', borderRadius: L.radius.sm,
    paddingVertical: 16, backgroundColor: '#F5F3FF', marginBottom: 10,
  },
  attachText: { fontSize: 14, color: L.primaryText, fontWeight: '600' },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: zinc[50], borderRadius: 8, padding: 10, marginBottom: 6 },
  fileName: { flex: 1, fontSize: 13, color: '#374151' },

  reviewHeading: { fontSize: 17, fontWeight: '800', color: L.ink },
  reviewSub:     { fontSize: 13, color: L.sub, marginTop: 2, marginBottom: 12 },
  reviewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  reviewRowLabel: { fontSize: 13, color: L.sub },
  reviewRowVal:   { fontSize: 14, color: L.ink, fontWeight: '600', flex: 1, textAlign: 'right', marginLeft: 12 },
  reviewLabel:    { fontSize: 11, fontWeight: '700', color: L.faint, letterSpacing: 0.6, marginTop: 14, marginBottom: 6 },
  reviewDesc:     { fontSize: 14, color: '#374151', lineHeight: 20 },

  slaNote: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 16, marginTop: 2,
    backgroundColor: '#EEF2FF', borderRadius: L.radius.md, padding: 12, borderLeftWidth: 3, borderLeftColor: L.secondary,
  },
  slaText: { flex: 1, fontSize: 12, color: '#3730A3', lineHeight: 18 },

  footer: {
    backgroundColor: L.card, padding: 16, borderTopWidth: 1, borderTopColor: L.borderSubtle, ...L.shadowLarge,
  },
  footerRow:    { flexDirection: 'row', gap: 12 },
  primaryBtn:   { backgroundColor: L.primary, borderRadius: L.radius.md, paddingVertical: 16, alignItems: 'center' },
  primaryBtnOff:{ backgroundColor: L.primaryDisabled },
  primaryText:  { color: '#FFF', fontSize: 15, fontWeight: '700' },
  secondaryBtn: { borderWidth: 1.5, borderColor: L.border, borderRadius: L.radius.md, paddingVertical: 16, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  secondaryText:{ color: L.sub, fontSize: 15, fontWeight: '700' },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet:   { backgroundColor: L.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingTop: 16 },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: L.border, alignSelf: 'center', marginBottom: 16 },
  sheetTitle:  { fontSize: 16, fontWeight: '700', color: L.ink, marginBottom: 8 },
  sheetOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  sheetOptionText:   { fontSize: 15, color: '#374151', flex: 1 },
  sheetOptionActive: { color: L.primaryText, fontWeight: '700' },
  sheetCount:  { fontSize: 12, color: L.faint, backgroundColor: zinc[100], borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },

  personRow:  { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: L.borderSubtle },
  personName: { flex: 1, fontSize: 15, color: L.ink, fontWeight: '500' },
  checkbox:   { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: L.border, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: L.primary, borderColor: L.primary },
});
