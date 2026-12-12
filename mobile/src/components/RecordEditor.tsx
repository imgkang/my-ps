// 계좌기록 추가·수정 시트 — 날짜 + 계좌별 평가액. 저장은 서버(/api/mypm/records)가 한 건 반영
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Alert } from '@/lib/alert';
import * as Haptics from 'expo-haptics';
import { accName } from '@/lib/accounts';
import { api, AuthError, type AppSettings, type RecRow } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { useTheme } from '@/lib/theme';

const today = () => {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const digits = (v: string) => v.replace(/[^\d]/g, '');

export function RecordEditor({ visible, rec, accIds, current, settings, onClose, onSaved }: {
  visible: boolean;
  rec: RecRow | null; // null 이면 새 기록
  accIds: string[];
  current: Record<string, number>; // 계좌별 현재 평가액(서버 계산) — 「현재 평가액으로 채우기」
  settings: AppSettings;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const [date, setDate] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setDate(rec ? `${rec.year}-${String(rec.month).padStart(2, '0')}-${String(rec.day ?? 1).padStart(2, '0')}` : today());
    setVals(Object.fromEntries(accIds.map((id) => [id, rec?.accounts[id] ? String(rec.accounts[id]) : ''])));
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, rec]);

  const total = accIds.reduce((s, id) => s + (Number(vals[id]) || 0), 0);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date));
  const canSave = validDate && !busy;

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
  const doSave = () => {
    if (!token) return;
    const accounts = Object.fromEntries(accIds.map((id) => [id, Number(vals[id]) || 0]));
    run(() => api.editRecord(token, rec ? { op: 'update', id: rec.id, date, accounts } : { op: 'add', date, accounts }));
  };
  const save = () => {
    if (!canSave) return;
    if (!rec && total === 0) {
      Alert.alert('모든 계좌 금액이 0이에요', '그래도 추가할까요?', [{ text: '취소', style: 'cancel' }, { text: '추가', onPress: doSave }]);
      return;
    }
    doSave();
  };
  const remove = () => {
    if (!rec || !token) return;
    Alert.alert('이 기록을 삭제할까요?', `${rec.label}${rec.auto ? ' (자동기록 — 다시 들어오지 않아요)' : ''}`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(() => api.editRecord(token, { op: 'delete', id: rec.id })) },
    ]);
  };
  const fillCurrent = () => {
    Haptics.selectionAsync().catch(() => {});
    setVals(Object.fromEntries(accIds.map((id) => [id, current[id] ? String(Math.round(current[id])) : ''])));
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{rec ? '기록 수정' : '기록 추가'}</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          {rec?.auto ? (
            <Text style={[s.note, { color: t.accent, backgroundColor: t.accentSoft }]}>서버 자동기록이에요. 고치면 직접 입력한 기록으로 바뀌어요.</Text>
          ) : null}
          <View>
            <Text style={[s.label, { color: t.sub }]}>기록 날짜</Text>
            <TextInput value={date} onChangeText={setDate} placeholder="2026-12-31" placeholderTextColor={t.sub}
              keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
            {!validDate && date ? <Text style={[s.help, { color: t.up }]}>YYYY-MM-DD 형식으로 입력해 주세요</Text> : null}
          </View>

          <View style={s.rowHead}>
            <Text style={[s.label, { color: t.sub, marginBottom: 0 }]}>계좌별 평가액 (원)</Text>
            <Pressable onPress={fillCurrent} hitSlop={8} style={[s.fill, { borderColor: t.accent }]}>
              <Text style={[s.fillText, { color: t.accent }]}>현재 평가액으로 채우기</Text>
            </Pressable>
          </View>
          {accIds.map((id) => (
            <View key={id} style={s.accRow}>
              <Text style={[s.accName, { color: t.text }]} numberOfLines={1}>{accName(id, settings)}</Text>
              <TextInput value={vals[id] ? won(Number(vals[id])) : ''} onChangeText={(v) => setVals((o) => ({ ...o, [id]: digits(v) }))}
                placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.accInput]} />
            </View>
          ))}
          <View style={[s.total, { borderTopColor: t.line }]}>
            <Text style={[s.totalK, { color: t.sub }]}>합계</Text>
            <Text style={[s.totalV, { color: t.text }]}>{won(total)}원 <Text style={{ color: t.sub, fontWeight: '500' }}>({eok(total)})</Text></Text>
          </View>

          {rec ? (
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
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, fontVariant: ['tabular-nums'] },
  help: { fontSize: 13, marginTop: 6 },
  note: { fontSize: 13.5, borderRadius: 10, padding: 10, overflow: 'hidden', fontWeight: '600' },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  fillText: { fontSize: 13, fontWeight: '700' },
  accRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: -6 },
  accName: { flex: 1, fontSize: 15, fontWeight: '600' },
  accInput: { width: 165, textAlign: 'right' },
  total: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  totalK: { fontSize: 15, fontWeight: '600' },
  totalV: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  del: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 14, alignItems: 'center', marginTop: 6 },
  delText: { fontSize: 16, fontWeight: '700' },
});
