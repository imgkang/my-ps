// 과거 기록 일괄 추가 — 웹 「🗂️ 과거 기록 추가」: 매월 같은 날 넣었던 지난 입금을 기간으로 한 번에 기록
//   안세공: 없음 / 매월 고정 / 해마다 공제 한도 넘는 금액, 연도별 안세공은 표에서 직접 고칠 수 있음(그 해 마지막 달부터 채움)
//   저장은 서버(/api/mypm/deposits op:'bulk')
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { accName, isIsaAcc, wdStartedAccs } from '@/lib/accounts';
import { Alert } from '@/lib/alert';
import { api, AuthError, type AppSettings, type Txn } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { recurDates, recurPlan, todayStr, type AnseMode } from '@/lib/deposits';
import { eok, won } from '@/lib/format';
import { useTheme } from '@/lib/theme';

const digits = (v: string) => v.replace(/[^\d]/g, '');
const commas = (v: string) => (v ? won(Number(v)) : '');
const tap = () => Haptics.selectionAsync().catch(() => {});

export function BulkTxnSheet({ visible, accIds, defaultAcc, settings, txns, onClose, onSaved }: {
  visible: boolean; accIds: string[]; defaultAcc: string | null; settings: AppSettings; txns: Txn[];
  onClose: () => void; onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const started = wdStartedAccs(settings);
  const choices = accIds.filter((id) => !started.has(id));

  const [acc, setAcc] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<AnseMode>('none');
  const [fixed, setFixed] = useState('');
  const [limit, setLimit] = useState('400');
  const [toCash, setToCash] = useState(false);
  const [ov, setOv] = useState<Record<string, string>>({}); // 연도별 안세공 직접 수정
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const now = new Date();
    setAcc(defaultAcc && choices.includes(defaultAcc) ? defaultAcc : choices[0] ?? '');
    setStart(`${now.getFullYear() - 1}-${String(now.getMonth() + 1).padStart(2, '0')}-25`);
    setEnd(todayStr()); setAmount(''); setMode('none'); setFixed(''); setLimit('400'); setToCash(false); setOv({}); setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  // 기간·금액·방식이 바뀌면 직접 고친 안세공은 버린다
  useEffect(() => { setOv({}); }, [acc, start, end, amount, mode, fixed, limit]);

  const isa = !!acc && isIsaAcc(acc, settings);
  const amt = Number(amount) || 0;
  const rows = useMemo(() => {
    const r = recurPlan(recurDates(start, end), amt, isa ? 'none' : mode, Number(fixed) || 0, (Number(limit) || 0) * 10000);
    if (!isa) for (const [y, v] of Object.entries(ov)) {
      const yr = r.filter((x) => x.date.startsWith(y));
      let left = Math.max(0, Math.min(Number(v) || 0, yr.length * amt));
      for (let k = yr.length - 1; k >= 0; k--) { const a = Math.min(amt, left); yr[k].anse = a; left -= a; }
    }
    return r;
  }, [start, end, amt, mode, fixed, limit, isa, ov]);
  const byYear = useMemo(() => {
    const m = new Map<string, { n: number; a: number; s: number }>();
    for (const r of rows) { const y = r.date.slice(0, 4); const g = m.get(y) ?? { n: 0, a: 0, s: 0 }; g.n++; g.a += r.amount; g.s += r.anse; m.set(y, g); }
    return [...m.entries()];
  }, [rows]);
  const tot = rows.reduce((s, r) => s + r.amount, 0), anseTot = rows.reduce((s, r) => s + r.anse, 0);
  const first = rows[0]?.date, last = rows[rows.length - 1]?.date;
  const dup = first ? txns.filter((x) => x.accId === acc && !x.transfer && Number(x.amount) > 0 && x.date >= first && x.date <= last!).length : 0;
  const day = Number(start.slice(8, 10));
  const canSave = !!acc && amt > 0 && rows.length > 0 && !busy;

  const save = async () => {
    if (!canSave || !token) return;
    setBusy(true);
    try {
      await api.editDeposit(token, { op: 'bulk', accId: acc, rows: rows.map((r) => ({ date: r.date, amount: r.amount, ...(r.anse ? { anse: r.anse } : {}) })), toCash });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved();
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally { setBusy(false); }
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>과거 기록 추가</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700', textAlign: 'right' }]}>{rows.length && amt ? `${rows.length}건 추가` : '추가'}</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <Text style={[s.lead, { color: t.sub }]}>매월 같은 날 넣었던 지난 입금을 기간으로 한 번에 기록해요.</Text>
          <View>
            <Text style={[s.label, { color: t.sub }]}>계좌</Text>
            <View style={s.wrap}>
              {choices.map((id) => {
                const on = id === acc;
                return (
                  <Pressable key={id} onPress={() => { tap(); setAcc(id); }} style={[s.pill, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
                    <Text style={[s.pillText, { color: on ? '#fff' : t.text }]}>{accName(id, settings)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={s.two}>
            <View style={{ flex: 1 }}>
              <Text style={[s.label, { color: t.sub }]}>첫 입금일</Text>
              <TextInput value={start} onChangeText={setStart} maxLength={10} keyboardType="numbers-and-punctuation" style={field} placeholderTextColor={t.sub} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.label, { color: t.sub }]}>마지막 입금일</Text>
              <TextInput value={end} onChangeText={setEnd} maxLength={10} keyboardType="numbers-and-punctuation" style={field} placeholderTextColor={t.sub} />
            </View>
          </View>
          {day ? <Text style={[s.help, { color: t.sub, marginTop: -12 }]}>매월 {day}일 입금{day > 28 ? ' (그 날이 없는 달은 말일)' : ''}{!isa && mode === 'limit' ? ' · 한도는 이 적립분만 따져 계산해요(같은 해 다른 입금은 빼고 보세요)' : ''}</Text> : null}

          <View>
            <Text style={[s.label, { color: t.sub }]}>매월 입금액 (원)</Text>
            <TextInput value={commas(amount)} onChangeText={(v) => setAmount(digits(v))} placeholder="예: 500,000" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.amount]} />
          </View>

          {!isa ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>안세공 (세액공제 안 받은 금액)</Text>
              <View style={[s.seg, { backgroundColor: t.line }]}>
                {(['none', 'fixed', 'limit'] as const).map((k) => {
                  const on = k === mode;
                  return (
                    <Pressable key={k} onPress={() => { tap(); setMode(k); }} style={[s.segBtn, on && { backgroundColor: t.card }]}>
                      <Text style={[s.segText, { color: on ? t.text : t.sub }]}>{k === 'none' ? '없음' : k === 'fixed' ? '매월 고정' : '한도 초과분'}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {mode === 'fixed' ? (
                <TextInput value={commas(fixed)} onChangeText={(v) => setFixed(digits(v))} placeholder="매월 안세공 (원), 예: 100,000" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, { marginTop: 10 }]} />
              ) : mode === 'limit' ? (
                <View style={[s.inline, { marginTop: 10 }]}>
                  <Text style={[s.help, { color: t.sub, marginTop: 0 }]} numberOfLines={1}>연 공제 한도</Text>
                  <TextInput value={limit} onChangeText={(v) => setLimit(digits(v))} keyboardType="number-pad" style={[field, { flex: 1, minWidth: 0 }]} />
                  <Text style={[s.help, { color: t.sub, marginTop: 0 }]} numberOfLines={1}>만원</Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={[s.switchRow, { backgroundColor: t.card, borderColor: t.line }]}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[s.switchTitle, { color: t.text }]}>계좌 현금(예수금)에도 더하기</Text>
              <Text style={[s.help, { color: t.sub }]}>지난 기록이면 끄세요 — 그 돈은 이미 투자돼 있어요</Text>
            </View>
            <Switch value={toCash} onValueChange={setToCash} trackColor={{ true: t.accent }} />
          </View>

          {/* 미리보기 */}
          <View style={[s.prev, { backgroundColor: t.card, borderColor: t.line }]}>
            {!rows.length || !amt ? (
              <Text style={[s.help, { color: t.sub, marginTop: 0 }]}>기간과 매월 입금액을 넣으면 추가될 기록을 미리 보여 드려요.</Text>
            ) : (
              <>
                <View style={s.sumRow}>
                  <Text style={[s.sumText, { color: t.text }]}><Text style={s.b}>{rows.length}</Text>건</Text>
                  <Text style={[s.sumText, { color: t.text }]}>입금 <Text style={s.b}>{eok(tot)}</Text></Text>
                  {!isa ? <Text style={[s.sumText, { color: t.text }]}>안세공 <Text style={s.b}>{eok(anseTot)}</Text></Text> : null}
                </View>
                <Text style={[s.help, { color: t.sub }]}>{first} ~ {last}</Text>
                <View style={[s.tRow, s.tHead, { borderBottomColor: t.line }]}>
                  <Text style={[s.tc, s.ty, { color: t.sub }]}>연도</Text>
                  <Text style={[s.tc, s.tn, { color: t.sub }]}>건수</Text>
                  <Text style={[s.tc, s.tAmt, { color: t.sub }]}>입금</Text>
                  {!isa ? <Text style={[s.tc, s.ta, { color: t.sub }]}>안세공</Text> : null}
                </View>
                {byYear.map(([y, g]) => (
                  <View key={y} style={s.tRow}>
                    <Text style={[s.tc, s.ty, { color: t.text }]}>{y}</Text>
                    <Text style={[s.tc, s.tn, { color: t.text }]}>{g.n}</Text>
                    <Text style={[s.tc, s.tAmt, { color: t.text }]}>{won(g.a)}</Text>
                    {!isa ? (
                      <TextInput value={y in ov ? commas(ov[y]) : won(g.s)} keyboardType="number-pad"
                        onChangeText={(v) => setOv((o) => { const n = { ...o }; const d = digits(v); if (d === '') delete n[y]; else n[y] = d; return n; })}
                        style={[s.tc, s.tIn, { color: t.text, borderColor: y in ov ? t.accent : t.line }]} />
                    ) : null}
                  </View>
                ))}
                {!isa ? <Text style={[s.help, { color: t.sub }]}>안세공은 연도별로 직접 고칠 수 있어요 (그 해 마지막 달부터 채워요)</Text> : null}
                {dup ? <Text style={[s.warn, { color: '#b45309' }]}>이 계좌에 같은 기간 입금기록이 이미 {dup}건 있어요. 겹치지 않는지 확인해 주세요.</Text> : null}
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, minWidth: 64 },
  lead: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, borderWidth: 1 },
  pillText: { fontSize: 14.5, fontWeight: '600' },
  two: { flexDirection: 'row', gap: 10 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 12, fontSize: 16, fontVariant: ['tabular-nums'] },
  amount: { fontSize: 20, fontWeight: '700' },
  help: { fontSize: 12.5, marginTop: 6, lineHeight: 18 },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  segText: { fontSize: 14, fontWeight: '700' },
  switchRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  switchTitle: { fontSize: 15, fontWeight: '600' },
  prev: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  sumRow: { flexDirection: 'row', gap: 14, flexWrap: 'wrap' },
  sumText: { fontSize: 15 },
  b: { fontWeight: '800' },
  tRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 6 },
  tHead: { borderBottomWidth: StyleSheet.hairlineWidth, marginTop: 10, paddingBottom: 6 },
  tc: { fontSize: 13.5, textAlign: 'right', fontVariant: ['tabular-nums'] },
  ty: { width: 44, textAlign: 'left' },
  tn: { width: 34 },
  tAmt: { flex: 1, minWidth: 0 },
  tIn: { width: 108, borderWidth: 1, borderRadius: 8, paddingVertical: 4, paddingHorizontal: 6 },
  ta: { width: 108 },
  warn: { fontSize: 13, fontWeight: '600', marginTop: 10, lineHeight: 18 },
});
