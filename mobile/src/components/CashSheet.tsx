// 현금 시트 — 웹 「💵 현금 입력」 창을 앱식으로: 계좌별 잔액, 현금 조정(더하기·빼기), 잔액 맞추기, 직접 조정한 기록 수정·삭제
//   저장은 서버(/api/mypm/cash)가 최신 데이터에 한 건 반영. 입출금·매매·배당이 남긴 연동 기록은 각 화면에서 고친다
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { accName } from '@/lib/accounts';
import { Alert } from '@/lib/alert';
import { api, AuthError, isLinkedAdj, type CashAdj } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import type { PortfolioData } from '@/lib/usePortfolio';

type Mode = 'set' | 'add' | 'sub';
const SHOW = 20;
const today = () => {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const digits = (v: string) => v.replace(/[^\d]/g, '');
const commas = (v: string) => (v ? won(Number(v)) : '');
const signed = (r: CashAdj) => (r.type === 'add' ? 1 : -1) * (Number(r.amount) || 0);
const signedWon = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${won(Math.abs(n))}`;

export function CashSheet({ visible, focusAcc, editId, data, onClose, onSaved }: {
  visible: boolean;
  focusAcc: string | null;   // 처음 선택할 계좌(없으면 첫 계좌)
  editId?: string | null;    // 바로 고칠 조정 기록
  data: PortfolioData;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const accIds = useMemo(() => Object.keys(data.derived.data?.accounts ?? {}), [data]);
  const cashOf = (id: string) => Number(data.cash[id]) || 0;
  const total = accIds.reduce((s, id) => s + cashOf(id), 0);
  const manual = useMemo(() => data.cashAdj
    .filter((r) => !isLinkedAdj(r) && accIds.includes(r.accId))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.id).localeCompare(String(a.id)))), [data, accIds]);

  const [acc, setAcc] = useState('');
  const [mode, setMode] = useState<Mode>('set');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<CashAdj | null>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);

  const reset = (a: string, rec: CashAdj | null) => {
    setEditing(rec);
    setAcc(rec?.accId ?? a);
    setMode(rec ? rec.type : 'set');
    setAmount(rec ? String(rec.amount) : '');
    setDate(rec?.date ?? today());
    setNote(rec?.note ?? '');
  };
  useEffect(() => {
    if (!visible) return;
    const rec = editId ? data.cashAdj.find((r) => r.id === editId) ?? null : null;
    reset(focusAcc && accIds.includes(focusAcc) ? focusAcc : accIds[0] ?? '', rec);
    setBusy(false); setMore(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, focusAcc, editId]);

  // 미리보기: 고치는 중이면 원래 기록 효과를 뺀 잔액에서 다시 계산
  const base = cashOf(acc) - (editing && editing.accId === acc ? signed(editing) : 0);
  const amt = Number(amount) || 0;
  const delta = mode === 'set' ? (amount === '' ? 0 : amt - Math.round(base)) : mode === 'add' ? amt : -amt;
  const after = base + delta;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date));
  const canSave = !!acc && validDate && !busy && (mode === 'set' ? amount !== '' && delta !== 0 : amt > 0);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    if (!token) return;
    setBusy(true);
    try {
      await fn();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      reset(acc, null);
      onSaved();
      Alert.alert(done);
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (!canSave || !token) return;
    const n = note.trim();
    if (mode === 'set') {
      run(() => api.editCash(token, { op: 'set', accId: acc, date, balance: amt, ...(n ? { note: n } : {}) }),
        `${accName(acc, data.settings)} 현금을 ${won(amt)}원으로 맞췄어요 (${signedWon(delta)}원)`);
    } else {
      const body = { accId: acc, date, type: mode, amount: amt, note: n };
      run(() => api.editCash(token, editing ? { op: 'update', id: editing.id, ...body } : { op: 'add', ...body }),
        editing ? '조정 기록을 고쳤어요' : `${accName(acc, data.settings)} 현금 ${signedWon(delta)}원`);
    }
  };
  const remove = () => {
    if (!editing || !token) return;
    const r = editing;
    Alert.alert('이 조정 기록을 삭제할까요?', `${accName(r.accId, data.settings)} · ${r.date} · ${signedWon(signed(r))}원${r.note ? ` · ${r.note}` : ''}\n\n계좌 현금이 조정 전으로 돌아가요.`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(() => api.editCash(token, { op: 'delete', id: r.id }), '조정 기록을 삭제했어요') },
    ]);
  };

  const tap = () => Haptics.selectionAsync().catch(() => {});
  const field = [s.input, { color: t.text, backgroundColor: t.bg, borderColor: t.line }];
  const modes: Mode[] = editing ? ['add', 'sub'] : ['set', 'add', 'sub'];
  const shown = more ? manual : manual.slice(0, SHOW);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <View style={{ width: 40 }} />
          <Text style={[s.headTitle, { color: t.text }]}>현금</Text>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.accent }]}>닫기</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          {/* 계좌별 잔액 — 누르면 그 계좌를 조정 */}
          <View style={[s.card, { backgroundColor: t.card, borderColor: t.line, paddingBottom: 6 }]}>
            <Text style={[s.label, { color: t.sub }]}>현금 합계 (예수금)</Text>
            <Text style={[s.big, { color: t.text }]}>{won(total)}<Text style={[s.unit, { color: t.sub }]}> 원</Text></Text>
            <View style={{ marginTop: 8 }}>
              {accIds.map((id) => {
                const on = id === acc;
                return (
                  <Pressable key={id} onPress={() => { tap(); if (!editing) setAcc(id); else reset(id, null); }}
                    style={({ pressed }) => [s.accRow, { borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                    <View style={[s.dot, { backgroundColor: on ? t.accent : 'transparent', borderColor: on ? t.accent : t.line }]} />
                    <Text style={[s.accName, { color: t.text, fontWeight: on ? '700' : '500' }]} numberOfLines={1}>{accName(id, data.settings)}</Text>
                    <Text style={[s.accVal, { color: cashOf(id) < 0 ? t.up : t.text }]}>{won(cashOf(id))}원</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 조정 입력 */}
          <View style={[s.card, { backgroundColor: t.card, borderColor: t.line, gap: 16 }]}>
            <View style={s.titleRow}>
              <Text style={[s.cardTitle, { color: t.text }]}>{editing ? '조정 기록 고치기' : `${accName(acc, data.settings)} 현금 조정`}</Text>
              {editing ? <Pressable onPress={() => { tap(); reset(acc, null); }} hitSlop={8}><Text style={[s.link, { color: t.accent }]}>새로 입력</Text></Pressable> : null}
            </View>

            {editing ? (
              <View style={s.wrap}>
                {accIds.map((id) => {
                  const on = id === acc;
                  return (
                    <Pressable key={id} onPress={() => { tap(); setAcc(id); }}
                      style={[s.pill, { backgroundColor: on ? t.accent : t.bg, borderColor: on ? t.accent : t.line }]}>
                      <Text style={[s.pillText, { color: on ? '#fff' : t.text }]}>{accName(id, data.settings)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View style={[s.seg, { backgroundColor: t.chip }]}>
              {modes.map((k) => {
                const on = k === mode;
                return (
                  <Pressable key={k} onPress={() => { tap(); if ((k === 'set') !== (mode === 'set')) setAmount(''); setMode(k); }} style={[s.segBtn, on && { backgroundColor: t.card }]}>
                    <Text style={[s.segText, { color: on ? (k === 'sub' ? t.down : k === 'add' ? t.up : t.text) : t.sub }]}>
                      {k === 'set' ? '잔액 맞추기' : k === 'add' ? '더하기' : '빼기'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View>
              <Text style={[s.fLabel, { color: t.sub }]}>{mode === 'set' ? '실제 잔액 (증권사 앱의 예수금, 원)' : '금액 (원)'}</Text>
              <TextInput value={commas(amount)} onChangeText={(v) => setAmount(digits(v))} placeholder={mode === 'set' ? won(base) : '0'}
                placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.amount]} />
              {mode === 'set' && amount === '' ? <Text style={[s.help, { color: t.sub }]}>증권사 앱에 보이는 예수금을 그대로 넣으면 차이만큼 기록돼요</Text> : null}
            </View>

            <View style={s.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={[s.fLabel, { color: t.sub }]}>날짜</Text>
                <TextInput value={date} onChangeText={setDate} placeholder="2026-12-31" placeholderTextColor={t.sub}
                  keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
              </View>
              <View style={{ flex: 1.3 }}>
                <Text style={[s.fLabel, { color: t.sub }]}>메모</Text>
                <TextInput value={note} onChangeText={setNote} placeholder={mode === 'set' ? '잔액 맞추기' : '수수료, 이용료 등'} placeholderTextColor={t.sub}
                  maxLength={60} style={field} />
              </View>
            </View>
            {!validDate && date ? <Text style={[s.help, { color: t.up, marginTop: -8 }]}>날짜는 YYYY-MM-DD 형식이에요</Text> : null}

            <View style={[s.preview, { backgroundColor: t.bg }]}>
              <View style={s.pvRow}><Text style={[s.pvK, { color: t.sub }]}>지금</Text><Text style={[s.pvV, { color: t.text }]}>{won(base)}원</Text></View>
              <View style={s.pvRow}><Text style={[s.pvK, { color: t.sub }]}>조정</Text><Text style={[s.pvV, { color: delta > 0 ? t.up : delta < 0 ? t.down : t.sub }]}>{signedWon(delta)}원</Text></View>
              <View style={[s.pvRow, s.pvTotal, { borderTopColor: t.line }]}><Text style={[s.pvK, { color: t.text, fontWeight: '700' }]}>저장 후</Text><Text style={[s.pvV, { color: after < 0 ? t.up : t.text, fontSize: 17 }]}>{won(after)}원</Text></View>
              {after < 0 ? <Text style={[s.help, { color: t.up }]}>저장하면 현금이 마이너스가 돼요</Text> : null}
              {mode === 'set' && amount !== '' && delta === 0 ? <Text style={[s.help, { color: t.sub }]}>지금 잔액과 같아요</Text> : null}
            </View>

            <Pressable onPress={save} disabled={!canSave} style={({ pressed }) => [s.saveBtn, { backgroundColor: canSave ? t.accent : t.line, opacity: pressed ? 0.85 : 1 }]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>{editing ? '고친 내용 저장' : mode === 'set' ? '이 잔액으로 맞추기' : '저장'}</Text>}
            </Pressable>
            {editing ? (
              <Pressable onPress={remove} disabled={busy} hitSlop={6} style={{ alignItems: 'center' }}>
                <Text style={[s.delText, { color: t.up }]}>이 기록 삭제</Text>
              </Pressable>
            ) : null}
          </View>

          {/* 직접 조정한 기록 */}
          <View style={[s.card, { backgroundColor: t.card, borderColor: t.line, paddingVertical: 8 }]}>
            <Text style={[s.cardTitle, { color: t.text, marginTop: 8, marginBottom: 4 }]}>직접 조정한 기록 {manual.length}건</Text>
            {manual.length === 0 ? <Text style={[s.empty, { color: t.sub }]}>아직 없어요</Text> : null}
            {shown.map((r, i) => {
              const on = editing?.id === r.id;
              return (
                <Pressable key={r.id} onPress={() => { tap(); reset(r.accId, r); }}
                  style={({ pressed }) => [s.hRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, on && { backgroundColor: t.accentSoft }, pressed && { opacity: 0.6 }]}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={[s.hName, { color: t.text }]} numberOfLines={1}>{r.note || (r.type === 'add' ? '현금 더하기' : '현금 빼기')}</Text>
                    <Text style={[s.hMeta, { color: t.sub }]} numberOfLines={1}>{r.date} · {accName(r.accId, data.settings)}</Text>
                  </View>
                  <Text style={[s.hVal, { color: r.type === 'add' ? t.up : t.down }]}>{signedWon(signed(r))}원</Text>
                </Pressable>
              );
            })}
            {manual.length > SHOW ? (
              <Pressable onPress={() => setMore((v) => !v)} style={{ alignItems: 'center', paddingVertical: 12 }} hitSlop={8}>
                <Text style={[s.link, { color: t.accent }]}>{more ? '접기' : `${manual.length - SHOW}건 더 보기`}</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={[s.foot, { color: t.sub }]}>기록을 누르면 고치거나 지울 수 있어요. 입출금·매수·매도·배당으로 바뀐 현금은 각 기록에서 고치고, 「거래내역」에서 모두 볼 수 있어요.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, fontWeight: '700', minWidth: 40, textAlign: 'right' },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 16 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { fontSize: 14, fontWeight: '700' },
  label: { fontSize: 14 },
  big: { fontSize: 28, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 16, fontWeight: '600' },
  accRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth, gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
  accName: { flex: 1, fontSize: 15 },
  accVal: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 13, paddingVertical: 8, borderWidth: 1 },
  pillText: { fontSize: 14, fontWeight: '600' },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  segText: { fontSize: 14.5, fontWeight: '700' },
  fLabel: { fontSize: 13.5, fontWeight: '600', marginBottom: 7 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 12, fontSize: 16, fontVariant: ['tabular-nums'] },
  amount: { fontSize: 22, fontWeight: '700' },
  twoCol: { flexDirection: 'row', gap: 10 },
  help: { fontSize: 12.5, marginTop: 6, lineHeight: 18 },
  preview: { borderRadius: 12, padding: 12, gap: 6 },
  pvRow: { flexDirection: 'row', justifyContent: 'space-between' },
  pvTotal: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, marginTop: 2 },
  pvK: { fontSize: 14 },
  pvV: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  saveBtn: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  saveText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  delText: { fontSize: 15, fontWeight: '700', paddingVertical: 4 },
  empty: { textAlign: 'center', paddingVertical: 18, fontSize: 14.5 },
  hRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 4, borderRadius: 8 },
  hName: { fontSize: 15, fontWeight: '600' },
  hMeta: { fontSize: 12.5, marginTop: 2, fontVariant: ['tabular-nums'] },
  hVal: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  foot: { fontSize: 12.5, marginHorizontal: 4, lineHeight: 18 },
});
