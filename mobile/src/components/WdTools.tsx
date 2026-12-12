// 인출계획 — 웹 인출계획 제목 옆 기능: 도움말(계좌 인출 순서·전략), 인출설정 창, 계좌 통합(가상) 창
//   계산(계좌별 기준연도 말 잔액·안세공·자동 제안·저장값)은 서버(/api/mypm/wdcons, wdplan op consApply 등),
//   앱은 계좌를 통합1/통합2/유지로 나누는 조작과 합계·유효 범위 표시만 한다(웹 wdPrepStep2Html 과 같은 규칙).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Alert } from '@/lib/alert';
import { api, AuthError, type WdConsPerson, type WdConsView, type WdEdit, type WdView } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTheme, type Theme } from '@/lib/theme';

const tap = () => { Haptics.selectionAsync().catch(() => {}); };
const GREEN = '#15803d', AMBER = '#b45309', PURPLE = '#7c3aed', BLUE = '#1d4ed8';
const M = 1_000_000;
const mv = (won: number) => Math.round((won || 0) / M);
const fmt = (n: number) => n.toLocaleString('ko-KR');
const digits = (v: string) => v.replace(/[^0-9]/g, '');

function Sheet({ visible, title, onClose, right, children }: { visible: boolean; title: string; onClose: () => void; right?: React.ReactNode; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>닫기</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{title}</Text>
          <View style={{ minWidth: 40, alignItems: 'flex-end' }}>{right}</View>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60, gap: 12, maxWidth: 640, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── 도움말: 계좌 인출 순서·전략 (웹 wdHelpModal) ──
export function WdHelpSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const H = ({ children }: { children: React.ReactNode }) => <Text style={[s.h, { color: t.text }]}>{children}</Text>;
  const Row3 = ({ a, ac, b, c }: { a: string; ac?: string; b: string; c: string }) => (
    <View style={[s.hr, { borderTopColor: t.line }]}>
      <Text style={[s.hk, { color: ac ?? t.text }]}>{a}</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.hv, { color: t.text }]}>{b}</Text>
        <Text style={[s.hm, { color: t.sub }]}>{c}</Text>
      </View>
    </View>
  );
  const Box = ({ title, children }: { title: string; children: string }) => (
    <View style={[s.box, { backgroundColor: t.accentSoft }]}>
      <Text style={[s.hv, { color: t.text, fontWeight: '800' }]}>{title}</Text>
      <Text style={[s.hv, { color: t.text, marginTop: 3 }]}>{children}</Text>
    </View>
  );
  return (
    <Sheet visible={visible} title="계좌 인출 순서·전략" onClose={onClose}>
      <H>연금계좌 안의 돈은 세 종류</H>
      <View style={[s.card, { backgroundColor: t.card }]}>
        <Row3 a="안세공" ac={GREEN} b="세액공제를 받지 않고 넣은 원금" c="세금 없음 · 언제 꺼내도 비과세" />
        <Row3 a="과세분" ac={AMBER} b="세공(세액공제 받고 넣은 원금) + 운용수익(안세공·퇴직원금에서 생긴 수익 포함)" c="연금소득세 5.5% / 4.4% / 3.3% (70세 미만 / 70~79세 / 80세~) · 연 1,500만원 초과 시 전액 16.5%" />
        <Row3 a="퇴직원금" ac={PURPLE} b="DC·IRP로 받은 퇴직금(이연퇴직소득)" c="퇴직소득세의 70% (연금수령 11년차부터 60%)" />
      </View>
      <Text style={[s.hm, { color: t.sub }]}>세법상 한 계좌에서 돈을 꺼내면 안세공 → 퇴직원금 → 과세분 순서로 나온 것으로 봅니다. 그래서 어떤 돈을 꺼낼지는 계좌를 나눠 두어야 고를 수 있습니다.</Text>

      <H>이 앱의 연간 인출 순서 (나·배우자 각각)</H>
      <View style={[s.card, { backgroundColor: t.card }]}>
        <Row3 a="① 과세분" ac={AMBER} b="안세공이 없는 계좌(예: 개인통합1)" c="매년 기본인출액만큼 (안세공·퇴직원금이 남아 있는 동안)" />
        <Row3 a="② 안세공" ac={GREEN} b="안세공이 있는 계좌" c="부족분을 채움 · 비과세" />
        <Row3 a="③ 퇴직원금" ac={PURPLE} b="DC 계좌" c="그래도 부족하면 · 퇴직소득세 감면" />
        <Row3 a="④ 과세분" ac={AMBER} b="나머지 (②③을 다 쓴 뒤)" c="목표액을 채울 때까지" />
      </View>

      <H>왜 이렇게 하나</H>
      <Box title="① 낮은 세율 구간을 매년 채우기">과세분은 1년에 1,500만원까지만 3.3~5.5%이고, 넘으면 전액 16.5%입니다. 과세분만 든 계좌에서 매년 기본인출액(1,500만원 이하 권장)씩 꺼내 이 저율 한도를 해마다 활용합니다.</Box>
      <Box title="② 안세공 계좌는 비상금처럼">안세공은 언제, 얼마를 꺼내도 세금이 없고 연금수령한도(초과 시 기타소득세)도 걱정할 필요가 없습니다. 안세공을 한 계좌에 모아 두면 큰 지출·의료비 같은 목돈이 필요할 때 세금 없이 꺼내는 비상금 통장으로 쓸 수 있습니다.</Box>
      <Box title="③ 계좌 통합으로 분리">'계좌 통합'에서 과세분 위주 계좌(통합1)와 안세공 계좌(통합2)로 나누면 위 순서대로 꺼낼 수 있습니다. 나누지 않으면 한 계좌에서 안세공이 먼저 빠져나가 ①을 활용하기 어렵습니다.</Box>
      <Text style={[s.hm, { color: t.sub }]}>※ 세율·한도는 현재 세법 기준의 단순화입니다. 1,500만원 초과 시 16.5% 분리과세 대신 종합과세를 고를 수도 있습니다.</Text>
    </Sheet>
  );
}

// ── 인출설정 창 (웹 wdSettingsModal) ──
export function WdSettingsSheet({ visible, view, onClose, onSaved }: { visible: boolean; view: WdView; onClose: () => void; onSaved: () => void }) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const st = view.settings;
  const [age, setAge] = useState('');
  const [basic, setBasic] = useState('');
  const [myC, setMyC] = useState(false);
  const [wifeC, setWifeC] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setAge(String(st.retireAge ?? 60)); setBasic(String(st.basicWithdraw ?? 15));
    setMyC(!!st.myAutoConsolidate); setWifeC(!!st.wifeAutoConsolidate);
  }, [visible, st.retireAge, st.basicWithdraw, st.myAutoConsolidate, st.wifeAutoConsolidate]);
  const save = async () => {
    if (!token) return;
    const a = Number(age), bw = Number(basic);
    if (!(a >= 40 && a <= 90)) { Alert.alert('그래프 시작 나이', '40~90세 사이로 입력해 주세요.'); return; }
    if (!(bw >= 0 && bw <= 1000)) { Alert.alert('기본인출액', '0~1,000백만원 사이로 입력해 주세요.'); return; }
    const turnsOffCons = view.cons.virtual && (!myC || (view.hasWife && !wifeC));
    const go = async () => {
      setBusy(true);
      try {
        await api.editWd(token, { op: 'settings', retireAge: a, basicWithdraw: bw, myAutoConsolidate: myC, ...(view.hasWife ? { wifeAutoConsolidate: wifeC } : {}) });
        onSaved();
      } catch (e) {
        if (e instanceof AuthError) { signOut(); return; }
        Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : String(e));
      } finally { setBusy(false); }
    };
    if (turnsOffCons) Alert.alert('계좌 통합 해제', '통합 사용을 끄면 계좌 통합의 가상 적용도 함께 해제돼요.', [{ text: '취소', style: 'cancel' }, { text: '적용', onPress: go }]);
    else go();
  };
  const field = [s.input, { borderColor: t.line, color: t.text, backgroundColor: t.card }];
  const Tog = ({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) => (
    <Pressable onPress={() => { tap(); onPress(); }} style={[s.pill, { borderColor: on ? t.accent : t.line, backgroundColor: on ? t.accentSoft : t.card }]}>
      <Text style={[s.pillT, { color: on ? t.accent : t.sub }]}>{on ? '✓ ' : ''}{label}</Text>
    </Pressable>
  );
  return (
    <Sheet visible={visible} title="인출설정" onClose={onClose}
      right={<Pressable onPress={save} disabled={busy} hitSlop={10}>{busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: t.accent, fontWeight: '700' }]}>적용</Text>}</Pressable>}>
      <View style={[s.card, { backgroundColor: t.card, padding: 14, gap: 18 }]}>
        <View>
          <Text style={[s.label, { color: t.sub }]}>그래프 시작 나이</Text>
          <View style={s.unitRow}>
            <TextInput value={age} onChangeText={(v) => setAge(digits(v).slice(0, 2))} keyboardType="number-pad" style={[field, { width: 100 }]} />
            <Text style={[s.unit, { color: t.sub }]}>세</Text>
          </View>
          <Text style={[s.help, { color: t.sub }]}>연도별 그래프·표를 이 나이부터 보여 줘요. 인출 시작이 더 이르면 그 해부터.</Text>
        </View>
        <View>
          <Text style={[s.label, { color: t.sub }]}>연금계좌 통합 사용</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Tog on={myC} label="본인" onPress={() => setMyC(!myC)} />
            {view.hasWife ? <Tog on={wifeC} label={view.wifeTitle} onPress={() => setWifeC(!wifeC)} /> : null}
          </View>
          <Text style={[s.help, { color: t.sub }]}>켜면 인출을 시작할 때 연금계좌를 통합1(과세분)·통합2(안세공)로 나눠 계산해요. 나누는 방법은 「계좌 통합」에서 정해요.</Text>
        </View>
        <View>
          <Text style={[s.label, { color: t.sub }]}>사적연금 기본인출액</Text>
          <View style={s.unitRow}>
            <TextInput value={basic} onChangeText={(v) => setBasic(digits(v).slice(0, 4))} keyboardType="number-pad" style={[field, { width: 120 }]} />
            <Text style={[s.unit, { color: t.sub }]}>백만원 / 계좌 / 년</Text>
          </View>
          <Text style={[s.help, { color: t.sub }]}>과세분만 든 계좌(통합1)에서 해마다 먼저 꺼내는 금액이에요. 연금소득세 저율 한도(연 1,500만원) 안으로 두는 것을 권해요.</Text>
        </View>
      </View>
      <Text style={[s.hm, { color: t.sub }]}>수익률·물가·연금 수입·인출 구간은 인출계획 화면에서 바로 바꿔요.</Text>
    </Sheet>
  );
}

// ── 계좌 통합 (가상 시뮬레이션, 웹 consolidateModal) ──
type Bk = { pp1: string[]; pp2: string[]; keep: string[]; anse: string };
function initBk(p: WdConsPerson, appliedAnse: number | null): Bk {
  const nonDc = p.accounts.filter((a) => !a.dc);
  const pp1 = p.auto ? p.auto.pp1Ids.filter((id) => nonDc.some((a) => a.id === id)) : nonDc.filter((a) => mv(a.total) > 0).map((a) => a.id);
  const pp2 = p.auto ? p.auto.pp2Ids.filter((id) => nonDc.some((a) => a.id === id)) : [];
  const keep = p.accounts.filter((a) => a.dc || (!pp1.includes(a.id) && !pp2.includes(a.id))).map((a) => a.id);
  const by = (ids: string[], k: 'total' | 'anse') => ids.reduce((x, id) => x + mv(p.accounts.find((a) => a.id === id)?.[k] ?? 0), 0);
  const def = Math.max(0, by(nonDc.map((a) => a.id), 'anse') - by(pp2, 'total'));
  return { pp1, pp2, keep, anse: String(appliedAnse != null ? mv(appliedAnse) : def) };
}
function calc(p: WdConsPerson, b: Bk) {
  const get = (id: string) => p.accounts.find((a) => a.id === id);
  const sum = (ids: string[], k: 'total' | 'anse') => ids.reduce((x, id) => x + mv(get(id)?.[k] ?? 0), 0);
  const consolidating = p.accounts.filter((a) => !b.keep.includes(a.id)).map((a) => a.id);
  const pp1T = sum(b.pp1, 'total'), pp2T = sum(b.pp2, 'total'), totA = sum(consolidating, 'anse');
  const min = Math.max(0, totA - pp2T), max = Math.min(pp1T, totA);
  const a1 = Math.max(min, Math.min(max, Number(b.anse) || 0));
  return { pp1T, pp2T, totA, min, max, a1, pp1Reg: Math.max(0, pp1T - a1), pp2A: Math.max(0, totA - a1), pp2Reg: Math.max(0, pp2T - Math.max(0, totA - a1)) };
}

export function WdConsSheet({ visible, onClose, onSaved, onOpenWeb }: { visible: boolean; onClose: () => void; onSaved: () => void; onOpenWeb: () => void }) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const [v, setV] = useState<WdConsView | null>(null);
  const [bk, setBk] = useState<Record<string, Bk>>({});
  const [busy, setBusy] = useState(false);
  const [dcIn, setDcIn] = useState<Record<string, string>>({});
  const fail = useCallback((e: unknown) => {
    if (e instanceof AuthError) { signOut(); return; }
    Alert.alert('처리하지 못했어요', e instanceof Error ? e.message : String(e));
  }, [signOut]);
  const load = useCallback(async (keepBuckets?: boolean) => {
    if (!token) return;
    try {
      const x = await api.wdCons(token);
      setV(x);
      setDcIn(Object.fromEntries(x.people.map((p) => [p.who, p.dcEarnedManwon ? fmt(p.dcEarnedManwon) : ''])));
      setBk((cur) => Object.fromEntries(x.people.map((p) => [p.who, keepBuckets && cur[p.who] ? cur[p.who]
        : initBk(p, x.applied ? (p.who === 'my' ? x.applied.myPP1Anse : x.applied.wifePP1Anse) : null)])));
    } catch (e) { fail(e); }
  }, [token, fail]);
  useEffect(() => { if (visible) { setV(null); load(); } }, [visible, load]);

  const edit = async (e: WdEdit, close = true) => {
    if (!token) return;
    setBusy(true);
    try { await api.editWd(token, e); onSaved(); if (close) onClose(); else await load(true); }
    catch (err) { fail(err); }
    finally { setBusy(false); }
  };
  const apply = () => {
    if (!v) return;
    const body: WdEdit = { op: 'consApply' };
    for (const p of v.people) {
      const b = bk[p.who]; if (!b) continue;
      body[p.who] = { pp1Ids: b.pp1, pp1AnseMv: calc(p, b).a1 };
    }
    edit(body);
  };
  const move = (who: string, id: string, to: 'pp1' | 'pp2' | 'keep') => {
    tap();
    setBk((cur) => {
      const b = cur[who]; if (!b) return cur;
      const nb: Bk = { ...b, pp1: b.pp1.filter((x) => x !== id), pp2: b.pp2.filter((x) => x !== id), keep: b.keep.filter((x) => x !== id) };
      nb[to] = [...nb[to], id];
      return { ...cur, [who]: nb };
    });
  };

  const body = useMemo(() => {
    if (!v) return <ActivityIndicator color={t.accent} style={{ marginTop: 40 }} />;
    if (!v.ready) return <Text style={[s.hv, { color: t.sub }]}>{v.message}</Text>;
    return v.people.map((p) => {
      const b = bk[p.who]; if (!b) return null;
      const c = calc(p, b);
      const who = p.who === 'my' ? '본인' : v.wifeTitle;
      const dcAcc = p.accounts.find((a) => a.dc);
      const nonDc = p.accounts.filter((a) => !a.dc);
      const dcBox = dcAcc ? (
        <View style={[s.note, { backgroundColor: '#fffbeb', borderColor: '#fde68a' }]}>
          <Text style={[s.hm, { color: '#78350f' }]}>퇴직 시 IRP(DC)로 이전 · 이전액은 운용수익 포함 전액 퇴직소득세 대상</Text>
          <View style={[s.unitRow, { marginTop: 6 }]}>
            <Text style={[s.hm, { color: '#78350f', flexShrink: 1 }]}>근로소득 처리액 (임원 한도초과분 등, IRP 이전 불가)</Text>
            <TextInput value={dcIn[p.who] ?? ''} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad"
              onChangeText={(x) => setDcIn((d) => ({ ...d, [p.who]: digits(x) ? fmt(Number(digits(x))) : '' }))}
              onEndEditing={() => { const n = Number(digits(dcIn[p.who] ?? '')) || 0; if (n !== p.dcEarnedManwon) edit({ op: 'dcEarned', who: p.who, manwon: n }, false); }}
              style={[s.input, { width: 96, paddingVertical: 7, fontSize: 14, borderColor: '#fcd34d', color: t.text, backgroundColor: '#fff', textAlign: 'right' }]} />
            <Text style={[s.hm, { color: '#78350f' }]}>만원</Text>
          </View>
          <Text style={[s.hm, { color: '#78350f', marginTop: 4 }]}>DC 잔액 {fmt(mv(dcAcc.dcRaw))} − 근로소득 {fmt(Math.round(p.dcEarnedManwon / 100))} = IRP(DC) 퇴직소득 {fmt(mv(dcAcc.total))}백만원 · 통합하지 않고 그대로 유지</Text>
        </View>
      ) : null;
      return (
        <View key={p.who} style={{ gap: 8 }}>
          <Text style={[s.h, { color: t.text }]}>{who} · {p.baseYear}년말 예상 잔액 기준</Text>
          {nonDc.length <= 1 ? (
            <>
              <Text style={[s.hv, { color: AMBER }]}>{nonDc.length ? '연금계좌가 1개여서 통합이 필요하지 않아요.' : '잔액이 있는 연금계좌가 없어요.'}</Text>
              {dcBox}
            </>
          ) : (
            <>
              <View style={[s.card, { backgroundColor: t.card }]}>
                <View style={[s.kv, { padding: 10 }]}>
                  <Text style={[s.hm, { color: t.sub, fontWeight: '700' }]}>계좌 배분</Text>
                  {p.auto ? <Pressable onPress={() => { tap(); setBk((cur) => ({ ...cur, [p.who]: initBk(p, null) })); }} hitSlop={6}><Text style={[s.hm, { color: t.down }]}>↺ 자동 제안으로</Text></Pressable> : null}
                </View>
                {nonDc.map((a) => {
                  const at = b.pp1.includes(a.id) ? 'pp1' : b.pp2.includes(a.id) ? 'pp2' : 'keep';
                  const Btn = ({ k, label, on }: { k: 'pp1' | 'pp2' | 'keep'; label: string; on: string }) => (
                    <Pressable onPress={() => move(p.who, a.id, k)} style={[s.bk, { borderColor: at === k ? on : t.line, backgroundColor: at === k ? on + '1f' : t.card }]}>
                      <Text style={[s.bkT, { color: at === k ? on : t.sub }]}>{label}</Text>
                    </Pressable>
                  );
                  return (
                    <View key={a.id} style={[s.accRow, { borderTopColor: t.line }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.hv, { color: t.text, fontWeight: '700' }]} numberOfLines={1}>{a.name}</Text>
                        <Text style={[s.hm, { color: t.sub }]}>{fmt(mv(a.total))}백만원{mv(a.anse) > 0 ? ` · 안세공 ${fmt(mv(a.anse))}` : ''}</Text>
                      </View>
                      <Btn k="pp1" label="통합1" on={GREEN} />
                      <Btn k="pp2" label="통합2" on={BLUE} />
                      <Btn k="keep" label="유지" on={AMBER} />
                    </View>
                  );
                })}
              </View>
              {dcBox}
              <View style={[s.note, { borderColor: GREEN, backgroundColor: GREEN + '12' }]}>
                <Text style={[s.hv, { color: GREEN, fontWeight: '800' }]}>개인통합1 · {c.pp1T > 0 ? `${fmt(c.pp1T)}백만원` : '—'}</Text>
                <Text style={[s.hm, { color: GREEN }]}>{b.pp1.map((id) => p.accounts.find((a) => a.id === id)?.name).filter(Boolean).join(', ') || '없음'}</Text>
                <Text style={[s.hm, { color: GREEN, marginTop: 8 }]}>배정 안세공 (백만원) · 유효 {fmt(c.min)}~{fmt(c.max)}</Text>
                <View style={[s.unitRow, { marginTop: 4 }]}>
                  <TextInput value={b.anse} onChangeText={(x) => setBk((cur) => ({ ...cur, [p.who]: { ...b, anse: digits(x) } }))} keyboardType="number-pad"
                    style={[s.input, { width: 110, paddingVertical: 8, fontSize: 16, borderColor: GREEN + '80', color: t.text, backgroundColor: t.card }]} />
                  {c.min === 0 ? (
                    <Pressable onPress={() => { tap(); setBk((cur) => ({ ...cur, [p.who]: { ...b, anse: '0' } })); }} style={[s.bk, { borderColor: GREEN, backgroundColor: GREEN + '1f' }]}>
                      <Text style={[s.bkT, { color: GREEN }]}>최적(0)</Text>
                    </Pressable>
                  ) : <Text style={[s.hm, { color: t.up, fontWeight: '700' }]}>최소 {fmt(c.min)}</Text>}
                </View>
                {Number(b.anse || 0) !== c.a1 ? <Text style={[s.hm, { color: t.up }]}>유효 범위로 맞춰 {fmt(c.a1)}백만원으로 적용돼요</Text> : null}
                <Text style={[s.hm, { color: GREEN, marginTop: 4 }]}>연금소득세 재원: {fmt(c.pp1Reg)}백만원</Text>
              </View>
              <View style={[s.note, { borderColor: t.line, backgroundColor: t.card }]}>
                <Text style={[s.hv, { color: t.text, fontWeight: '800' }]}>개인통합2 · {c.pp2T > 0 ? `${fmt(c.pp2T)}백만원` : '—'}</Text>
                <Text style={[s.hm, { color: t.sub }]}>{b.pp2.map((id) => p.accounts.find((a) => a.id === id)?.name).filter(Boolean).join(', ') || '없음'}</Text>
                <Text style={[s.hm, { color: t.sub, marginTop: 6 }]}>안세공 {fmt(c.pp2A)}백만원 (= 총안세공 − 통합1 배정)</Text>
                <Text style={[s.hm, { color: t.sub }]}>연금소득세 재원: {fmt(c.pp2Reg)}백만원</Text>
              </View>
            </>
          )}
        </View>
      );
    });
  }, [v, bk, dcIn, t]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Sheet visible={visible} title="계좌 통합" onClose={onClose}>
      <View style={[s.note, { borderColor: '#6366f1', backgroundColor: '#eef2ff' }]}>
        <Text style={[s.hv, { color: '#4338ca', fontWeight: '800' }]}>가상 시뮬레이션</Text>
        <Text style={[s.hm, { color: '#4338ca' }]}>실제 계좌는 그대로 두고, 인출을 시작할 때 이렇게 나눈다고 가정해 인출계획을 계산해요.{v?.applied ? '\n지금 가상 적용 중이에요.' : ''}</Text>
      </View>
      {body}
      <View style={[s.box, { backgroundColor: t.accentSoft }]}>
        <Text style={[s.hv, { color: t.text, fontWeight: '800' }]}>개인통합1 안세공을 0으로 만드는 이유</Text>
        <Text style={[s.hv, { color: t.text, marginTop: 3 }]}>안세공이 없으면 원할 때 자유롭게 저율과세(연 1,500만원 이내 인출 시 연금소득세 3.3~5.5%)로 인출할 수 있어요. 1,500만원 초과 시 전액 16.5%. 예) 연 1,500만원 인출 → 5.5%는 82.5만원, 16.5%는 247.5만원 → 연 165만원 절세.</Text>
      </View>
      {v?.ready ? (
        <View style={{ gap: 8, marginTop: 4 }}>
          <Pressable disabled={busy} onPress={() => { tap(); apply(); }} style={[s.btn, { backgroundColor: t.accent, opacity: busy ? 0.6 : 1 }]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={[s.btnT, { color: '#fff' }]}>가상 적용</Text>}
          </Pressable>
          {v.applied ? (
            <Pressable disabled={busy} onPress={() => { tap(); edit({ op: 'consClear' }); }} style={[s.btn, { borderWidth: 1, borderColor: t.line, backgroundColor: t.card }]}>
              <Text style={[s.btnT, { color: t.text }]}>가상 취소</Text>
            </Pressable>
          ) : null}
          {v.realAvailable ? (
            <Pressable onPress={() => { tap(); onClose(); onOpenWeb(); }} style={[s.btn, { borderWidth: 1, borderColor: '#ef4444', backgroundColor: t.card }]}>
              <Text style={[s.btnT, { color: '#b91c1c' }]}>실제 실행은 웹 화면에서 ›</Text>
            </Pressable>
          ) : <Text style={[s.hm, { color: t.sub, textAlign: 'center' }]}>실제 실행(계좌 정리)은 만 54세 이상일 때 웹 화면에서 할 수 있어요</Text>}
        </View>
      ) : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, minWidth: 40 },
  h: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  card: { borderRadius: 14, overflow: 'hidden' },
  hr: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  hk: { width: 88, fontSize: 13.5, fontWeight: '800' },
  hv: { fontSize: 13.5, lineHeight: 20 },
  hm: { fontSize: 12.5, lineHeight: 18 },
  box: { borderRadius: 12, padding: 12 },
  note: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 2 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  unitRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  unit: { fontSize: 15 },
  help: { fontSize: 12.5, marginTop: 6, lineHeight: 18 },
  input: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 11, fontSize: 17, fontVariant: ['tabular-nums'] },
  pill: { borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9, borderWidth: 1 },
  pillT: { fontSize: 14.5, fontWeight: '700' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  accRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth },
  bk: { borderRadius: 8, borderWidth: 1.5, paddingHorizontal: 8, paddingVertical: 6 },
  bkT: { fontSize: 12.5, fontWeight: '800' },
  btn: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  btnT: { fontSize: 16, fontWeight: '800' },
});
