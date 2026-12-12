// 계좌이전 — 웹 「🔁 계좌이전」(ISA 만기 이전 포함)을 앱식으로
//   새 이전: 보내는·받는 계좌, 이전일, 이전 원금, 받는 계좌 안세공, 이전 후 남는 안세공, 이전 총액(원금+운용수익),
//           보유 종목·계좌기록 옮기기, 입금기록 계승(받는 계좌가 원래 입금일 기준으로 XIRR 계산)
//   기존 이전 편집: 계좌·이전일·원금은 고정 — 이전 총액, 받는 계좌 안세공, 입금기록 계승만. 삭제는 짝을 함께
//   저장은 서버(/api/mypm/deposits op:'transfer' | 'transferEdit' | 'delete')
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { accName, isIsaAcc } from '@/lib/accounts';
import { Alert } from '@/lib/alert';
import { api, AuthError, type AppSettings, type DepositEdit, type Txn } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { autoInherit, isDate, todayStr, transferPair, transferSources } from '@/lib/deposits';
import { won } from '@/lib/format';
import { useTheme } from '@/lib/theme';

const digits = (v: string) => v.replace(/[^\d]/g, '');
const commas = (v: string) => (v ? won(Number(v)) : '');
const tap = () => Haptics.selectionAsync().catch(() => {});

export function TransferSheet({ visible, editId, accIds, settings, txns, onClose, onSaved }: {
  visible: boolean; editId: string | null; accIds: string[]; settings: AppSettings; txns: Txn[];
  onClose: () => void; onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const pair = useMemo(() => {
    const x = editId ? txns.find((y) => y.id === editId) : null;
    return x ? transferPair(txns, x) : null;
  }, [editId, txns]);
  const editing = !!pair;

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [date, setDate] = useState('');
  const [prin, setPrin] = useState('');
  const [anse, setAnse] = useState('');
  const [anseRemain, setAnseRemain] = useState('');
  const [total, setTotal] = useState('');
  const [move, setMove] = useState(true);
  const [inhOn, setInhOn] = useState(true);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setBusy(false); setAnseRemain(''); setMove(true);
    if (pair) {
      const p = Math.abs(Number(pair.to.amount) || 0), tot = Number(pair.to.transfer?.total) || 0;
      const inh = pair.to.transfer?.inherit;
      setFrom(pair.from.accId); setTo(pair.to.accId); setDate(pair.to.date); setPrin(String(p));
      setAnse(pair.to.anse ? String(pair.to.anse) : ''); setTotal(tot && tot !== p ? String(tot) : '');
      setInhOn(Array.isArray(inh) ? inh.length > 0 : true);
      const s0: Record<string, number> = {};
      for (const i of inh ?? []) if (i.srcId) s0[i.srcId] = Number(i.amount) || 0;
      setSel(Array.isArray(inh) ? s0 : autoInherit(transferSources(txns, pair.from.accId, pair.to.date, pair.from), p));
    } else {
      setFrom(accIds[0] ?? ''); setTo(accIds[1] ?? ''); setDate(todayStr()); setPrin(''); setAnse(''); setTotal(''); setInhOn(true); setSel({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, editId]);

  const p = Number(prin) || 0;
  const fromIsa = !!from && isIsaAcc(from, settings), toIsa = !!to && isIsaAcc(to, settings);
  const validDate = isDate(date);
  const sources = useMemo(() => (from && validDate ? transferSources(txns, from, date, pair?.from ?? null) : []), [txns, from, date, validDate, pair]);
  // 새 이전: 계좌·날짜·원금이 바뀌면 최근 입금부터 다시 자동 선택 (웹과 같음)
  useEffect(() => { if (visible && !editing) setSel(autoInherit(sources, p)); }, [visible, editing, sources, p]);

  // 이전일 기준 이전 계좌 현황 · 이전 후 남는 현황
  const before = useMemo(() => {
    const xs = txns.filter((x) => x.accId === from && x.date <= date && (!pair || (x !== pair.from && x !== pair.to)));
    return {
      prin: xs.filter((x) => Number(x.amount) > 0).reduce((s, x) => s + Number(x.amount), 0),
      anse: fromIsa ? 0 : Math.max(0, xs.reduce((s, x) => s + (Number(x.anse) || 0), 0)),
    };
  }, [txns, from, date, fromIsa, pair]);
  const selSum = Object.values(sel).reduce((s, v) => s + (Number(v) || 0), 0);
  const inhOk = !inhOn || !sources.length || selSum === p;

  const err = (() => {
    if (editing) {
      const tot = Number(total) || 0;
      if (tot && tot < p) return '이전 총액은 이전 원금보다 작을 수 없어요';
      return null;
    }
    if (!from || !to || from === to) return '서로 다른 두 계좌를 골라 주세요';
    if (!validDate) return date ? '이전일은 YYYY-MM-DD 형식이에요' : '이전일을 넣어 주세요';
    if (!(p > 0)) return '이전할 원금을 넣어 주세요';
    if (anseRemain !== '' && Number(anseRemain) > before.anse) return `남는 안세공이 지금 안세공(${won(before.anse)}원)보다 클 수 없어요`;
    if ((Number(total) || 0) && Number(total) < p) return '이전 총액은 이전 원금보다 작을 수 없어요';
    return null;
  })();
  const canSave = !err && inhOk && !busy;

  const run = async (e: DepositEdit) => {
    if (!token) return;
    setBusy(true);
    try {
      await api.editDeposit(token, e);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved();
    } catch (x) {
      if (x instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', x instanceof Error ? x.message : '잠시 후 다시 시도해 주세요');
    } finally { setBusy(false); }
  };
  const save = () => {
    if (!canSave) return;
    const inherit = inhOn ? Object.entries(sel).filter(([, v]) => v > 0).map(([srcId, amount]) => ({ srcId, amount })) : [];
    const anseN = toIsa ? 0 : Number(anse) || 0;
    if (pair) run({ op: 'transferEdit', id: pair.to.id!, total: Number(total) || 0, anse: anseN, inherit });
    else run({
      op: 'transfer', from, to, date, principal: p, anse: anseN, total: Number(total) || 0, moveHistory: move, inherit,
      ...(!fromIsa && anseRemain !== '' ? { anseRemain: Number(anseRemain) } : {}),
    });
  };
  const remove = () => {
    if (!pair) return;
    Alert.alert('이 계좌이전을 삭제할까요?', `${accName(pair.from.accId, settings)} → ${accName(pair.to.accId, settings)} · ${pair.to.date} · ${won(p)}원\n\n보낸·받은 기록을 함께 지워요. 옮겨진 보유 종목·계좌기록은 그대로예요.`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run({ op: 'delete', id: pair.to.id! }) },
    ]);
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  const pills = (value: string, set: (v: string) => void, disabledId?: string) => (
    <View style={s.wrap}>
      {accIds.map((id) => {
        const on = id === value, off = id === disabledId;
        return (
          <Pressable key={id} disabled={off} onPress={() => { tap(); set(id); }}
            style={[s.pill, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line, opacity: off ? 0.35 : 1 }]}>
            <Text style={[s.pillText, { color: on ? '#fff' : t.text }]}>{accName(id, settings)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  const kv = (k: string, v: string, color?: string) => (
    <View style={s.kv}><Text style={[s.k, { color: t.sub }]}>{k}</Text><Text style={[s.v, { color: color ?? t.text }]}>{v}</Text></View>
  );

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{editing ? '계좌이전 편집' : '계좌이전'}</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700', textAlign: 'right' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          {editing ? (
            <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
              <Text style={[s.route, { color: t.text }]}>{accName(from, settings)}  →  {accName(to, settings)}</Text>
              {kv('이전일', date)}
              {kv('이전 원금', `${won(p)}원`)}
              <Text style={[s.help, { color: t.sub }]}>계좌·이전일·원금은 고칠 수 없어요(보유 종목 이동과 묶여 있어요). 바꾸려면 삭제 후 다시 기록해 주세요.</Text>
            </View>
          ) : (
            <>
              <View><Text style={[s.label, { color: t.sub }]}>보내는 계좌</Text>{pills(from, (v) => { setFrom(v); setAnseRemain(''); if (v === to) setTo(''); })}</View>
              <View><Text style={[s.label, { color: t.sub }]}>받는 계좌</Text>{pills(to, setTo, from)}</View>
              <View style={s.two}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.label, { color: t.sub }]}>이전일</Text>
                  <TextInput value={date} onChangeText={setDate} maxLength={10} keyboardType="numbers-and-punctuation" style={field} />
                </View>
                <View style={{ flex: 1.3 }}>
                  <Text style={[s.label, { color: t.sub }]}>이전할 원금 (원)</Text>
                  <TextInput value={commas(prin)} onChangeText={(v) => setPrin(digits(v))} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.bold]} />
                </View>
              </View>
              {from && validDate ? (
                <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
                  <Text style={[s.boxTitle, { color: t.text }]}>{accName(from, settings)} · 이전일 기준</Text>
                  {kv('원금', `${won(before.prin)}원`)}
                  {!fromIsa ? kv('안세공', `${won(before.anse)}원`) : null}
                  {p > 0 ? (
                    <>
                      <View style={[s.hr, { backgroundColor: t.line }]} />
                      {kv('이전 후 남는 원금', `${won(before.prin - p)}원`, before.prin - p < 0 ? t.up : undefined)}
                      {!fromIsa ? kv('이전 후 남는 안세공', `${won(anseRemain !== '' ? Number(anseRemain) : before.anse)}원`) : null}
                    </>
                  ) : null}
                </View>
              ) : null}
            </>
          )}

          <View>
            <Text style={[s.label, { color: t.sub }]}>이전 총액 (원금 + 운용수익, 원)</Text>
            <TextInput value={commas(total)} onChangeText={(v) => setTotal(digits(v))} placeholder={p ? `비우면 원금과 같음 (${won(p)})` : '비우면 원금과 같음'} placeholderTextColor={t.sub} keyboardType="number-pad" style={field} />
          </View>
          {!toIsa ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>받는 계좌 안세공 (원)</Text>
              <TextInput value={commas(anse)} onChangeText={(v) => setAnse(digits(v))} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={field} />
            </View>
          ) : null}
          {!editing && !fromIsa ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>이전 후 남는 안세공 (보내는 계좌, 원)</Text>
              <TextInput value={commas(anseRemain)} onChangeText={(v) => setAnseRemain(digits(v))} placeholder={`비우면 그대로 (${won(before.anse)})`} placeholderTextColor={t.sub} keyboardType="number-pad" style={field} />
            </View>
          ) : null}
          {!editing ? (
            <View style={[s.switchRow, { backgroundColor: t.card, borderColor: t.line }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[s.switchTitle, { color: t.text }]}>투자기록도 받는 계좌로 옮기기</Text>
                <Text style={[s.help, { color: t.sub }]}>보유 종목 수량·평균단가와 계좌기록 평가액을 받는 계좌로 합쳐요. 끄면 금액만 이전해요.</Text>
              </View>
              <Switch value={move} onValueChange={setMove} trackColor={{ true: t.accent }} />
            </View>
          ) : null}

          {/* 입금기록 계승 */}
          <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
            <View style={s.inhHead}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[s.switchTitle, { color: t.text }]}>입금기록 계승</Text>
                <Text style={[s.help, { color: t.sub }]}>받는 계좌가 원래 입금일 기준으로 수익률(XIRR)을 계산해요</Text>
              </View>
              <Switch value={inhOn} onValueChange={setInhOn} trackColor={{ true: t.accent }} />
            </View>
            {inhOn ? (
              sources.length === 0 ? (
                <Text style={[s.help, { color: t.sub }]}>{from ? '보내는 계좌에 이전일 전의 입금기록이 없어요' : '보내는 계좌를 먼저 골라 주세요'}</Text>
              ) : (
                <>
                  <View style={s.inhBar}>
                    <Text style={[s.help, { color: t.sub, marginTop: 0, flex: 1 }]}>보내는 계좌의 입금기록 (최근 순)</Text>
                    <Pressable onPress={() => { tap(); setSel(autoInherit(sources, p)); }} hitSlop={6}><Text style={[s.link, { color: t.accent }]}>최근 입금부터 자동 선택</Text></Pressable>
                  </View>
                  {sources.map((d) => {
                    const v = sel[d.key];
                    const on = v != null && v > 0;
                    return (
                      <View key={d.key} style={[s.inhRow, { borderTopColor: t.line }]}>
                        <Pressable disabled={d.avail <= 0 && !on} hitSlop={6}
                          onPress={() => { tap(); setSel((o) => { const n = { ...o }; if (on) delete n[d.key]; else n[d.key] = d.avail; return n; }); }}
                          style={[s.check, { borderColor: on ? t.accent : t.line, backgroundColor: on ? t.accent : 'transparent', opacity: d.avail <= 0 && !on ? 0.3 : 1 }]}>
                          {on ? <Text style={s.checkMark}>✓</Text> : null}
                        </Pressable>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.inhDate, { color: t.text }]}>{d.date}</Text>
                          <Text style={[s.inhMeta, { color: t.sub }]}>{d.avail < d.amount ? `남은 ${won(d.avail)} / ` : ''}{won(d.amount)}원</Text>
                        </View>
                        <TextInput value={on ? won(v) : ''} editable={on} keyboardType="number-pad"
                          onChangeText={(x) => setSel((o) => ({ ...o, [d.key]: Math.min(Number(digits(x)) || 0, d.avail) }))}
                          style={[s.inhIn, { color: t.text, borderColor: on ? t.line : 'transparent', backgroundColor: on ? t.bg : 'transparent' }]} />
                      </View>
                    );
                  })}
                  <Text style={[s.inhSum, { color: inhOk ? t.accent : t.up }]}>
                    선택 합계 {won(selSum)}원 / 이전 원금 {won(p)}원{inhOk ? ' ✓' : ' — 같아야 저장돼요'}
                  </Text>
                </>
              )
            ) : null}
          </View>

          {err ? <Text style={[s.err, { color: t.up }]}>{err}</Text> : null}
          {editing ? (
            <Pressable onPress={remove} disabled={busy} style={[s.del, { borderColor: t.line, backgroundColor: t.card }]}>
              <Text style={[s.delText, { color: t.up }]}>이 계좌이전 삭제</Text>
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
  pill: { borderRadius: 999, paddingHorizontal: 13, paddingVertical: 8, borderWidth: 1 },
  pillText: { fontSize: 14, fontWeight: '600' },
  two: { flexDirection: 'row', gap: 10 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 12, fontSize: 16, fontVariant: ['tabular-nums'] },
  bold: { fontWeight: '700' },
  help: { fontSize: 12.5, marginTop: 6, lineHeight: 18 },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 4 },
  boxTitle: { fontSize: 14.5, fontWeight: '700', marginBottom: 4 },
  route: { fontSize: 17, fontWeight: '800', marginBottom: 6 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  k: { fontSize: 14 },
  v: { fontSize: 14.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  switchTitle: { fontSize: 15, fontWeight: '600' },
  inhHead: { flexDirection: 'row', alignItems: 'center' },
  inhBar: { flexDirection: 'row', alignItems: 'center', marginTop: 12, marginBottom: 4 },
  link: { fontSize: 13.5, fontWeight: '700' },
  inhRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#fff', fontSize: 14, fontWeight: '800' },
  inhDate: { fontSize: 14.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  inhMeta: { fontSize: 12.5, marginTop: 1, fontVariant: ['tabular-nums'] },
  inhIn: { width: 118, borderWidth: 1, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 8, fontSize: 14.5, textAlign: 'right', fontVariant: ['tabular-nums'] },
  inhSum: { fontSize: 13.5, fontWeight: '700', marginTop: 10 },
  err: { fontSize: 13.5, fontWeight: '600', textAlign: 'center' },
  del: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 14, alignItems: 'center' },
  delText: { fontSize: 16, fontWeight: '700' },
});
