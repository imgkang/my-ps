// 적립 계획 추가·편집 시트 — 저장은 서버(/api/mypm/plan). 웹 「계좌 적립 계획」 폼과 같은 항목
//   매월/매년 · 금액·안세공(만원) · 기간 · 인출 이후에도 적립 · (ISA) 만기 시 연금계좌로 이전
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Alert } from '@/lib/alert';
import { accName, isIsaAcc, isWifeAcc } from '@/lib/accounts';
import { api, AuthError, type AppSettings, type IsaPreview, type PlanEdit, type PlanEditResult, type PlanInput, type PlanItem } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { won } from '@/lib/format';
import { useTheme } from '@/lib/theme';

const p2 = (x: number) => String(x).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${p2(m)}-${p2(d)}`;
const today = () => { const d = new Date(); return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const digits = (v: string) => v.replace(/[^\d]/g, '');
const commas = (v: string) => (v ? won(Number(v)) : '');
const DC = new Set(['dc', 'wife_dc']);
const tap = () => Haptics.selectionAsync().catch(() => {});
const man = (v: number) => Math.round(v / 10000).toLocaleString('ko-KR');

// 확인이 필요한 응답(ask)이면 사용자에게 묻고 같은 요청을 답과 함께 다시 보낸다
export async function runPlanEdit(token: string, e: PlanEdit): Promise<PlanEditResult | null> {
  const ask = (title: string, msg: string, buttons: { text: string; value: string | boolean | null; destructive?: boolean }[]) =>
    new Promise<string | boolean | null>((res) => Alert.alert(title, msg, buttons.map((b) => ({
      text: b.text, style: b.value === null ? 'cancel' : b.destructive ? 'destructive' : 'default', onPress: () => res(b.value),
    }))));
  let cur: PlanEdit = e;
  for (let i = 0; i < 4; i++) {
    const r = await api.editPlan(token, cur);
    if (r.ok || !r.ask) return r;
    const a = r.ask;
    if (a.kind === 'refresh' && cur.op === 'update') {
      const v = await ask('이 계획으로 만든 입금기록', '이미 만들어진 지난 입금기록을 어떻게 할까요?', [
        { text: '취소', value: null }, { text: '기존 기록 유지', value: 'keep' }, { text: '지우고 새 설정으로', value: 'redo', destructive: true }]);
      if (v === null) return null;
      cur = { ...cur, refresh: v as 'keep' | 'redo' };
    } else if (a.kind === 'past' && (cur.op === 'add' || cur.op === 'update')) {
      const v = await ask('지난 기간 적립 기록', `${a.first} ~ ${a.last}, 총 ${a.count}회 적립이 지난 기간에 있어요.\n입금 기록으로 추가할까요?`, [
        { text: '취소', value: null }, { text: '추가 안 함', value: 'skip' }, { text: '추가', value: 'add' }]);
      if (v === null) return null;
      cur = { ...cur, past: v as 'add' | 'skip' };
    } else if (a.kind === 'deleteRecords' && cur.op === 'delete') {
      const v = await ask('계획 삭제', `이 계획으로 만든 입금기록 ${a.count}건도 함께 지울까요?`, [
        { text: '취소', value: null }, { text: '계획만 삭제', value: false }, { text: '기록도 삭제', value: true, destructive: true }]);
      if (v === null) return null;
      cur = { ...cur, withRecords: v as boolean };
    } else return r;
  }
  return null;
}

export function PlanSheet({ visible, plan, accIds, settings, onClose, onSaved }: {
  visible: boolean; plan: PlanItem | null; accIds: string[]; settings: AppSettings; onClose: () => void; onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const choices = accIds.filter((id) => !DC.has(id) || plan?.accId === id);

  const [acc, setAcc] = useState('');
  const [freq, setFreq] = useState<'monthly' | 'annual'>('monthly');
  const [amt, setAmt] = useState('');
  const [anse, setAnse] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [jan1, setJan1] = useState(false);
  const [cont, setCont] = useState(false);
  const [trOn, setTrOn] = useState(false);
  const [trTo, setTrTo] = useState('');
  const [trDate, setTrDate] = useState('');
  const [trMode, setTrMode] = useState<'all' | 'keep' | 'fixed'>('all');
  const [trAmt, setTrAmt] = useState('');
  const [trSeg, setTrSeg] = useState('');
  const [pv, setPv] = useState<IsaPreview | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const p = plan;
    setAcc(p?.accId ?? choices.find((id) => !DC.has(id)) ?? '');
    setFreq(p?.frequency ?? 'monthly');
    setAmt(p ? String(p.monthlyAmt) : '');
    setAnse(p?.monthlyAnse ? String(p.monthlyAnse) : '');
    setStart(p ? ymd(p.startYear, p.startMonth, p.startDay) : today());
    setEnd(p ? ymd(p.endYear, p.endMonth, p.endDay) : '');
    setJan1(!!p?.annualJan1);
    setCont(!!p?.continueAfterWd);
    const tr = p?.isaTransfer;
    setTrOn(!!tr?.on); setTrTo(tr?.toAccId ?? ''); setTrDate(tr?.maturity ?? (p ? ymd(p.endYear, p.endMonth, p.endDay) : ''));
    setTrMode(tr?.mode ?? 'all'); setTrAmt(tr?.amt ? String(tr.amt) : ''); setTrSeg(tr?.seg != null ? String(tr.seg) : '');
    setPv(null); setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, plan]);

  const isa = !!acc && isIsaAcc(acc, settings);
  const toChoices = accIds.filter((id) => !DC.has(id) && !isIsaAcc(id, settings) && isWifeAcc(id, settings) === isWifeAcc(acc, settings));
  useEffect(() => { if (trOn && !toChoices.includes(trTo)) setTrTo(toChoices[0] ?? ''); }, [trOn, acc]); // eslint-disable-line react-hooks/exhaustive-deps

  const amtN = Number(amt) || 0, anseN = isa ? 0 : Number(anse) || 0;
  const cy = new Date().getFullYear();
  const input = (): PlanInput => ({
    accId: acc, frequency: freq, monthlyAmt: amtN, monthlyAnse: anseN, start, end,
    ...(cont ? { continueAfterWd: true } : {}), ...(freq === 'annual' && jan1 ? { annualJan1: true } : {}),
    isaTransfer: isa && trOn ? { on: true, toAccId: trTo, maturity: trDate, mode: trMode, amt: trMode === 'all' ? 0 : Number(trAmt) || 0, seg: trSeg === '' ? null : Number(trSeg) } : null,
  });
  const trValid = !isa || !trOn || (!!trTo && isDate(trDate) && Number(trDate.slice(0, 4)) > cy && (trMode === 'all' || Number(trAmt) > 0));
  const canSave = !!acc && amtN > 0 && anseN <= amtN && isDate(start) && isDate(end) && start <= end && trValid && !busy;

  // ISA 만기 예상 잔고 미리보기 (입력이 멈추면 서버에 물어봄)
  useEffect(() => {
    if (!visible || !token || !isa || !trOn || !isDate(trDate) || !isDate(start) || !isDate(end) || Number(trDate.slice(0, 4)) <= cy) { setPv(null); return; }
    const h = setTimeout(() => {
      api.isaPreview(token, { ...input(), id: plan?.id }, { on: true, toAccId: trTo, maturity: trDate, mode: trMode, amt: Number(trAmt) || 0, seg: trSeg === '' ? null : Number(trSeg) })
        .then(setPv).catch(() => setPv(null));
    }, 400);
    return () => clearTimeout(h);
  }, [visible, token, isa, trOn, trDate, trMode, trAmt, trSeg, acc, freq, amt, start, end, jan1, cont]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (e: PlanEdit) => {
    if (!token) return;
    setBusy(true);
    try {
      const r = await runPlanEdit(token, e);
      if (!r) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved();
    } catch (err) {
      if (err instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요');
    } finally { setBusy(false); }
  };
  const save = () => { if (canSave) run(plan ? { op: 'update', id: plan.id, plan: input(), past: 'ask', refresh: 'ask' } : { op: 'add', plan: input(), past: 'ask' }); };
  const remove = () => {
    if (!plan) return;
    Alert.alert('이 적립 계획을 삭제할까요?', `${accName(plan.accId, settings)} · ${plan.frequency === 'annual' ? '연' : '월'} ${plan.monthlyAmt.toLocaleString('ko-KR')}만원`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run({ op: 'delete', id: plan.id, withRecords: 'ask' }) },
    ]);
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  const Pills = ({ ids, value, onPick }: { ids: string[]; value: string; onPick: (id: string) => void }) => (
    <View style={s.wrap}>
      {ids.map((id) => {
        const on = id === value;
        return (
          <Pressable key={id} onPress={() => { tap(); onPick(id); }} style={[s.pill, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
            <Text style={[s.pillText, { color: on ? '#fff' : t.text }]}>{accName(id, settings)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  const Seg = <K extends string>({ items, value, onPick }: { items: [K, string][]; value: K; onPick: (k: K) => void }) => (
    <View style={[s.seg, { backgroundColor: t.line }]}>
      {items.map(([k, label]) => {
        const on = k === value;
        return (
          <Pressable key={k} onPress={() => { tap(); onPick(k); }} style={[s.segBtn, on && { backgroundColor: t.card }]}>
            <Text style={[s.segText, { color: on ? t.text : t.sub }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  const Toggle = ({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) => (
    <Pressable onPress={() => { tap(); onChange(!value); }} style={[s.toggle, { borderColor: t.line, backgroundColor: t.card }]}>
      <View style={{ flex: 1 }}>
        <Text style={[s.toggleText, { color: t.text }]}>{label}</Text>
        {sub ? <Text style={[s.help, { color: t.sub, marginTop: 2 }]}>{sub}</Text> : null}
      </View>
      <Switch value={value} onValueChange={(v) => { tap(); onChange(v); }} trackColor={{ true: t.accent }} />
    </Pressable>
  );

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{plan ? '적립 계획 편집' : '적립 계획 추가'}</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700', textAlign: 'right' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <View>
            <Text style={[s.label, { color: t.sub }]}>계좌</Text>
            <Pills ids={choices} value={acc} onPick={setAcc} />
            {!plan ? <Text style={[s.help, { color: t.sub }]}>퇴직계좌(DB/DC) 자동 적립은 아직 웹 연간계획에서 설정해 주세요.</Text> : null}
          </View>

          <View>
            <Text style={[s.label, { color: t.sub }]}>주기</Text>
            <Seg items={[['monthly', '매월'], ['annual', '매년']]} value={freq} onPick={setFreq} />
          </View>

          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={[s.label, { color: t.sub }]}>{freq === 'annual' ? '매년' : '매월'} 적립 (만원)</Text>
              <TextInput value={commas(amt)} onChangeText={(v) => setAmt(digits(v))} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.big]} />
            </View>
            {!isa ? (
              <View style={{ flex: 1 }}>
                <Text style={[s.label, { color: t.sub }]}>그중 안세공 (만원)</Text>
                <TextInput value={commas(anse)} onChangeText={(v) => setAnse(digits(v))} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.big]} />
              </View>
            ) : null}
          </View>
          {anseN > amtN ? <Text style={[s.help, { color: t.up, marginTop: -14 }]}>안세공은 적립금액보다 클 수 없어요</Text> : null}

          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={[s.label, { color: t.sub }]}>시작일</Text>
              <TextInput value={start} onChangeText={setStart} placeholder="2026-01-01" placeholderTextColor={t.sub} keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.label, { color: t.sub }]}>종료일</Text>
              <TextInput value={end} onChangeText={setEnd} placeholder="2035-12-01" placeholderTextColor={t.sub} keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
            </View>
          </View>
          {(start && !isDate(start)) || (end && !isDate(end)) ? <Text style={[s.help, { color: t.up, marginTop: -14 }]}>YYYY-MM-DD 형식으로 입력해 주세요</Text>
            : isDate(start) && isDate(end) && start > end ? <Text style={[s.help, { color: t.up, marginTop: -14 }]}>종료일이 시작일보다 빨라요</Text> : null}

          <View style={{ gap: 10 }}>
            {freq === 'annual' ? <Toggle label="다음 해부터 1월 1일에 입금" sub="ISA처럼 첫 해만 시작일, 이후 매년 1월 1일" value={jan1} onChange={setJan1} /> : null}
            <Toggle label="인출을 시작한 뒤에도 계속 적립" sub="끄면 인출 시작 연도부터는 계산에서 빼요" value={cont} onChange={setCont} />
          </View>

          {isa ? (
            <View style={{ gap: 12 }}>
              <Toggle label="만기 때 연금계좌로 이전" sub="ISA 만기 잔고를 개인연금·IRP 로 옮기는 것으로 계산" value={trOn} onChange={setTrOn} />
              {trOn ? (
                <View style={[s.box, { borderColor: t.line, backgroundColor: t.card }]}>
                  {toChoices.length ? (
                    <View>
                      <Text style={[s.label, { color: t.sub }]}>받을 계좌</Text>
                      <Pills ids={toChoices} value={trTo} onPick={setTrTo} />
                    </View>
                  ) : <Text style={[s.help, { color: t.up }]}>이전받을 수 있는 연금계좌(개인연금·IRP)가 없어요</Text>}
                  <View>
                    <Text style={[s.label, { color: t.sub }]}>만기일</Text>
                    <TextInput value={trDate} onChangeText={setTrDate} placeholder={`${cy + 3}-01-01`} placeholderTextColor={t.sub} keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
                    {isDate(trDate) && Number(trDate.slice(0, 4)) <= cy ? <Text style={[s.help, { color: t.up }]}>만기일은 내년 이후여야 해요 (올해 이전은 계좌이전 기록으로)</Text> : null}
                  </View>
                  <View>
                    <Text style={[s.label, { color: t.sub }]}>이전 방식</Text>
                    <Seg items={[['all', '전부'], ['keep', '일부 남기기'], ['fixed', '금액 지정']]} value={trMode} onPick={setTrMode} />
                  </View>
                  {trMode !== 'all' ? (
                    <View>
                      <Text style={[s.label, { color: t.sub }]}>{trMode === 'keep' ? '남길 금액' : '이전 금액'} (만원)</Text>
                      <TextInput value={commas(trAmt)} onChangeText={(v) => setTrAmt(digits(v))} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={field} />
                    </View>
                  ) : null}
                  <View>
                    <Text style={[s.label, { color: t.sub }]}>세액공제 인정액 (만원)</Text>
                    <TextInput value={commas(trSeg)} onChangeText={(v) => setTrSeg(digits(v))} placeholder="비우면 자동 (10%, 최대 300만)" placeholderTextColor={t.sub} keyboardType="number-pad" style={field} />
                  </View>
                  {pv ? (
                    <Text style={[s.help, { color: (trMode !== 'all' && (Number(trAmt) || 0) * 10000 >= pv.B) ? t.up : t.text, lineHeight: 20 }]}>
                      만기 예상 잔고 약 <Text style={{ fontWeight: '700' }}>{man(pv.B)}만원</Text> (예상수익률 {pv.rate}%){'\n'}
                      <Text style={{ color: t.sub }}>= 기존 잔고분 {man(pv.baseOnly)} + 계획 입금분 {man(pv.B - pv.baseOnly)} (이 계획 입금 {pv.count}회 · 원금 {pv.prinThis.toLocaleString('ko-KR')}만원){'\n'}</Text>
                      {trMode !== 'all' && (Number(trAmt) || 0) * 10000 >= pv.B
                        ? `${trMode === 'keep' ? '남길 금액' : '이전 금액'}은 예상 잔고보다 작아야 해요`
                        : `→ 이전 ${man(pv.X)}만원 (세공 ${man(pv.seg)}${trSeg === '' ? '(자동)' : ''} · 안세공 ${man(pv.X - pv.seg)})${pv.B - pv.X > 5000 ? `, 남는 ${man(pv.B - pv.X)}만원은 0원 처리` : ''}`}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}

          <Text style={[s.help, { color: t.sub, lineHeight: 19 }]}>적립은 매월 1일(매년은 시작월·일)에 들어오는 것으로 계산해요. 지난 기간이 있으면 저장할 때 입금기록으로 추가할지 물어봐요.</Text>

          {plan ? (
            <Pressable onPress={remove} disabled={busy} style={[s.del, { borderColor: t.line, backgroundColor: t.card }]}>
              <Text style={[s.delText, { color: t.up }]}>이 계획 삭제</Text>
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
  big: { fontSize: 20, fontWeight: '700' },
  help: { fontSize: 13, marginTop: 6 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 12 },
  toggleText: { fontSize: 15, fontWeight: '600' },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 16 },
  del: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 14, alignItems: 'center' },
  delText: { fontSize: 16, fontWeight: '700' },
});
