// 입출금 추가·수정 시트 — 저장은 서버(/api/mypm/deposits)가 최신 데이터에 한 건 반영
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Alert } from '@/lib/alert';
import * as Haptics from 'expo-haptics';
import { accName, isIsaAcc, wdStartedAccs } from '@/lib/accounts';
import { api, AuthError, type AppSettings, type Txn } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { useTheme } from '@/lib/theme';

const today = () => {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const digits = (v: string) => v.replace(/[^\d]/g, '');
const commas = (v: string) => (v ? won(Number(v)) : '');

export function TxnEditor({ visible, txn, accIds, defaultAcc, settings, onClose, onSaved }: {
  visible: boolean;
  txn: Txn | null; // null 이면 새로 추가
  accIds: string[];
  defaultAcc: string | null;
  settings: AppSettings;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const started = wdStartedAccs(settings);
  const choices = accIds.filter((id) => !started.has(id) || id === txn?.accId);

  const [acc, setAcc] = useState('');
  const [type, setType] = useState<'deposit' | 'withdraw'>('deposit');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [anse, setAnse] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const a = Number(txn?.amount) || 0;
    setAcc(txn?.accId ?? (defaultAcc && choices.includes(defaultAcc) ? defaultAcc : choices[0] ?? ''));
    setType(a < 0 ? 'withdraw' : 'deposit');
    setDate(txn?.date ?? today());
    setAmount(txn ? String(Math.abs(a)) : '');
    setAnse(txn?.anse ? String(txn.anse) : '');
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, txn]);

  const showAnse = type === 'deposit' && !!acc && !isIsaAcc(acc, settings);
  const amt = Number(amount) || 0;
  const anseAmt = showAnse ? Number(anse) || 0 : 0;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date));
  const canSave = !!acc && validDate && (amt > 0 || anseAmt > 0) && !busy;

  const run = async (fn: () => Promise<unknown>) => {
    if (!token) return;
    setBusy(true);
    try {
      await fn();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved();
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (!canSave || !token) return;
    const body = { accId: acc, date, amount: type === 'withdraw' ? -amt : amt, ...(anseAmt ? { anse: anseAmt } : {}) };
    run(() => api.editDeposit(token, txn?.id ? { op: 'update', id: txn.id, ...body } : { op: 'add', ...body }));
  };
  const remove = () => {
    if (!txn?.id || !token) return;
    const id = txn.id;
    Alert.alert('이 기록을 삭제할까요?', `${accName(txn.accId, settings)} · ${txn.date} · ${won(Number(txn.amount))}원`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(() => api.editDeposit(token, { op: 'delete', id })) },
    ]);
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{txn ? '입출금 수정' : '입출금 추가'}</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <View>
            <Text style={[s.label, { color: t.sub }]}>계좌</Text>
            <View style={s.wrap}>
              {choices.map((id) => {
                const on = id === acc;
                return (
                  <Pressable key={id} onPress={() => { Haptics.selectionAsync().catch(() => {}); setAcc(id); }}
                    style={[s.pill, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
                    <Text style={[s.pillText, { color: on ? '#fff' : t.text }]}>{accName(id, settings)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View>
            <Text style={[s.label, { color: t.sub }]}>종류</Text>
            <View style={[s.seg, { backgroundColor: t.line }]}>
              {(['deposit', 'withdraw'] as const).map((k) => {
                const on = k === type;
                return (
                  <Pressable key={k} onPress={() => { Haptics.selectionAsync().catch(() => {}); setType(k); }}
                    style={[s.segBtn, on && { backgroundColor: t.card }]}>
                    <Text style={[s.segText, { color: on ? (k === 'withdraw' ? t.down : t.text) : t.sub }]}>{k === 'deposit' ? '입금' : '출금'}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View>
            <Text style={[s.label, { color: t.sub }]}>날짜</Text>
            <TextInput value={date} onChangeText={setDate} placeholder="2026-12-31" placeholderTextColor={t.sub}
              keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
            {!validDate && date ? <Text style={[s.help, { color: t.up }]}>YYYY-MM-DD 형식으로 입력해 주세요</Text> : null}
          </View>

          <View>
            <Text style={[s.label, { color: t.sub }]}>금액 (원)</Text>
            <TextInput value={commas(amount)} onChangeText={(v) => setAmount(digits(v))} placeholder="0" placeholderTextColor={t.sub}
              keyboardType="number-pad" style={[field, s.amount]} />
            {amt > 0 ? <Text style={[s.help, { color: t.sub }]}>{eok(amt)}</Text> : null}
          </View>

          {showAnse ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>그중 안세공 (세액공제 안 받은 금액, 원)</Text>
              <TextInput value={commas(anse)} onChangeText={(v) => setAnse(digits(v))} placeholder="0" placeholderTextColor={t.sub}
                keyboardType="number-pad" style={field} />
            </View>
          ) : null}

          <Text style={[s.note, { color: t.sub }]}>저장하면 그 계좌의 현금과 거래내역에도 함께 반영돼요.</Text>

          {txn?.id ? (
            <Pressable onPress={remove} disabled={busy} style={[s.del, { borderColor: t.line, backgroundColor: t.card }]}>
              <Text style={[s.delText, { color: t.up }]}>이 기록 삭제</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, minWidth: 40 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, borderWidth: 1 },
  pillText: { fontSize: 14.5, fontWeight: '600' },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  segText: { fontSize: 15, fontWeight: '700' },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 13, fontSize: 17, fontVariant: ['tabular-nums'] },
  amount: { fontSize: 22, fontWeight: '700' },
  help: { fontSize: 13, marginTop: 6 },
  note: { fontSize: 13, lineHeight: 19 },
  del: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 14, alignItems: 'center' },
  delText: { fontSize: 16, fontWeight: '700' },
});
