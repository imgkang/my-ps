// 인출 구간 추가·편집 시트 — 저장은 서버(/api/mypm/wdplan op:'periods', 구간 전체를 한 번에)
//   웹 「인출 상세설정」 구간 카드와 같은 항목: 시작 연도 · 인출 방식(고정가치/고정금액/소진 최대/인출율) · 부부 인출 배분
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Alert } from '@/lib/alert';
import { api, AuthError, type WdPeriod, type WdPeriodInput, type WdView } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { won } from '@/lib/format';
import { Pv } from '@/components/ui';
import { useTheme } from '@/lib/theme';

const tap = () => Haptics.selectionAsync().catch(() => {});
const digits = (v: string) => v.replace(/[^\d]/g, '');
const decimal = (v: string) => v.replace(/[^\d.]/g, '');
const commas = (v: string) => (v ? won(Number(v)) : '');
type Type = WdPeriod['type'];
type Contrib = WdPeriod['wifeContrib'];

export const typeLabel = (t: Type) => (t === 'pct' ? '인출율' : t === 'nominal' ? '고정금액' : t === 'drain' ? '소진 최대' : '고정가치');
export const contribLabel = (c: Contrib, wt: string) => (c === 'topup' ? '본인 고정액' : c === 'ratio' ? '비율로 나눔' : c === 'drain' ? `${wt} 소진 최대` : `${wt} 고정액`);
const TYPE_HELP: Record<Type, string> = {
  fixed: '오늘 돈 가치로 정한 금액을 매년 물가만큼 올려서 꺼내요. 세후(실수령) 기준이에요.',
  nominal: '정한 금액을 그대로(물가 반영 없이) 꺼내요. 세전(계좌 인출액) 기준이라 세금은 이 금액 안에서 내요.',
  drain: '정한 연도 말에 계좌가 딱 바닥나도록, 매년 같은 금액(오늘 돈 가치·세후)으로 꺼낼 수 있는 최대 금액을 계산해요.',
  pct: '매년 남은 잔액의 일정 비율만큼 꺼내요.',
};

export const toInput = (p: WdPeriod): WdPeriodInput => ({
  startYear: p.startYear, type: p.type, totalAmount: p.totalAmount, myAmount: p.myAmount, wifeAmount: p.wifeAmount, wifeContrib: p.wifeContrib,
  wifeRatio: p.wifeRatio, pct: p.pct, drainYear: p.drainYear, wifeDrainYear: p.wifeDrainYear, splitValType: p.splitValType,
});

// idx: 편집할 구간(없으면 insertAt 위치에 새 구간)
export function WdPeriodSheet({ visible, view, idx, insertAt, onClose, onSaved }: {
  visible: boolean; view: WdView; idx: number | null; insertAt: number; onClose: () => void; onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const wt = view.wifeTitle || '아내';
  const hasWife = view.hasWife;
  const cy = view.currentYear;
  const cur = idx != null ? view.periods[idx] : null;
  const [startYear, setStartYear] = useState('');
  const [type, setType] = useState<Type>('fixed');
  const [total, setTotal] = useState('');
  const [pct, setPct] = useState('4');
  const [drainYear, setDrainYear] = useState('');
  const [contrib, setContrib] = useState<Contrib>('fixed');
  const [wifeAmt, setWifeAmt] = useState('');
  const [myAmt, setMyAmt] = useState('');
  const [ratio, setRatio] = useState('50');
  const [wifeDrainYear, setWifeDrainYear] = useState('');
  const [splitVal, setSplitVal] = useState<'pv' | 'nominal'>('pv');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    // 새 구간: 바로 앞 구간(없으면 뒤 구간) 값을 그대로 복사하고 시작 연도만 정함 (웹 _wdInsertPeriodAt)
    const prev = view.periods[insertAt - 1], next = view.periods[insertAt];
    const src = cur ?? prev ?? next ?? null;
    const sy = cur ? cur.startYear : prev ? prev.startYear + 1 : Math.max(view.settings.minStartYear ?? cy + 2, (next?.startYear ?? cy + 3) - 1);
    setStartYear(String(sy));
    setType(src?.type ?? 'fixed');
    setTotal(String(src?.totalAmount ?? 300));
    setPct(String(src?.pct ?? 4));
    setDrainYear(String(src?.drainYear ?? view.settings.maxYear));
    setContrib(src?.wifeContrib ?? 'fixed');
    setWifeAmt(String(src?.wifeAmount ?? 0));
    setMyAmt(String(src?.myAmount ?? 0));
    setRatio(String(src?.wifeRatio ?? 50));
    setWifeDrainYear(String(src?.wifeDrainYear ?? src?.drainYear ?? view.settings.maxYear));
    setSplitVal(src?.splitValType ?? 'pv');
  }, [visible, idx, insertAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const sy = Number(startYear) || 0;
  const ages = (y: number) => {
    if (!y) return '';
    const parts: string[] = [];
    if (view.myBirthYear) parts.push(`나 ${y - view.myBirthYear}세`);
    if (hasWife && view.wifeBirthYear) parts.push(`${wt} ${y - view.wifeBirthYear}세`);
    return parts.join(' · ');
  };
  const pos = idx ?? insertAt;
  const others = view.periods.filter((_, i) => i !== idx);
  const nextStart = idx != null ? view.periods[idx + 1]?.startYear : view.periods[insertAt]?.startYear;
  const endYear = nextStart ? nextStart - 1 : view.settings.maxYear;
  const minY = pos === 0 ? view.settings.minStartYear : null;
  const yearErr = startYear.length < 4 ? '' : minY && sy < minY ? `구간 1은 ${minY}년부터 정할 수 있어요 (55세)` : sy > view.settings.maxYear ? `계산 종료(${view.settings.maxYear}년)보다 늦어요` : '';
  const fixedLike = type === 'fixed' || type === 'nominal';

  const save = async () => {
    if (!token || busy) return;
    const p: WdPeriodInput = {
      startYear: sy, type, totalAmount: Number(total) || 0, pct: Number(pct) || 4,
      drainYear: type === 'drain' ? Number(drainYear) || null : cur?.drainYear ?? null,
      wifeContrib: hasWife && fixedLike ? contrib : (cur?.wifeContrib ?? 'fixed'),
      wifeAmount: Number(wifeAmt) || 0, myAmount: Number(myAmt) || 0, wifeRatio: Number(ratio) || 0,
      wifeDrainYear: contrib === 'drain' ? Number(wifeDrainYear) || null : cur?.wifeDrainYear ?? null,
      splitValType: splitVal,
    };
    const list = others.map(toInput);
    list.splice(pos, 0, p);
    list.sort((a, b) => a.startYear - b.startYear);
    setBusy(true);
    try { await api.editWd(token, { op: 'periods', periods: list }); onSaved(); }
    catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally { setBusy(false); }
  };
  const remove = () => {
    if (idx == null || !token) return;
    if (view.periods.length <= 1) { Alert.alert('구간을 하나 이상 두어야 해요'); return; }
    Alert.alert(`구간 ${idx + 1} 삭제`, '이 인출 구간을 지울까요?', [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: async () => {
        setBusy(true);
        try { await api.editWd(token, { op: 'periods', periods: others.map(toInput) }); onSaved(); }
        catch (e) {
          if (e instanceof AuthError) { await signOut(); return; }
          Alert.alert('삭제하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
        } finally { setBusy(false); }
      } },
    ]);
  };

  const field = [s.input, { color: t.text, borderColor: t.line, backgroundColor: t.card }];
  const canSave = !busy && sy >= 2000 && !yearErr && (type !== 'pct' || (Number(pct) > 0 && Number(pct) <= 20)) && (type !== 'drain' || Number(drainYear) >= sy);
  const Pills = <K extends string>({ items, value, onPick }: { items: [K, string][]; value: K; onPick: (k: K) => void }) => (
    <View style={s.wrap}>
      {items.map(([k, label]) => {
        const on = k === value;
        return (
          <Pressable key={k} onPress={() => { tap(); onPick(k); }} style={[s.pill, { borderColor: on ? t.accent : t.line, backgroundColor: on ? t.accent : t.card }]}>
            <Text style={[s.pillText, { color: on ? '#fff' : t.text }]}>{label}</Text>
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
  // 입력칸이 있는 조각은 컴포넌트가 아니라 함수로 그린다(다시 그릴 때 입력칸이 새로 만들어져 키보드가 닫히지 않게)
  const yearField = (label: string, value: string, onChange: (v: string) => void, hint?: string) => (
    <View>
      <Text style={[s.label, { color: t.sub }]}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <TextInput value={value} onChangeText={(v) => onChange(digits(v).slice(0, 4))} keyboardType="number-pad" maxLength={4} style={[field, { width: 110 }]} />
        <Text style={[s.help, { color: t.sub, marginTop: 0, flex: 1 }]}>{hint ?? ages(Number(value))}</Text>
      </View>
    </View>
  );
  const valBasis = type === 'nominal' ? '명목·세전' : '세후';   // 현재가치는 만원 옆 「오늘」로 표시

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{cur ? `구간 ${pos + 1} 편집` : '인출 구간 추가'}</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700', textAlign: 'right' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <View>
            {yearField('시작 연도', startYear, setStartYear)}
            <Text style={[s.help, { color: yearErr ? t.up : t.sub }]}>
              {yearErr || `${sy || '?'}~${endYear}년 (다음 구간 전까지)${minY && pos === 0 ? ` · ${minY}년부터 가능` : ''}`}
            </Text>
          </View>

          <View>
            <Text style={[s.label, { color: t.sub }]}>인출 방식</Text>
            <Pills items={[['fixed', '고정가치'], ['nominal', '고정금액'], ['drain', '소진 최대'], ['pct', '인출율']]} value={type} onPick={setType} />
            <Text style={[s.help, { color: t.sub, lineHeight: 19 }]}>{TYPE_HELP[type]}</Text>
          </View>

          {fixedLike ? (
            <View>
              <View style={s.unitRow}>
                <Text style={[s.label, { color: t.sub }]}>월 인출액 (</Text>
                <Pv on={type === 'fixed'} style={[s.label, { color: t.sub }]}>만원</Pv>
                <Text style={[s.label, { color: t.sub }]}> · {valBasis})</Text>
              </View>
              <TextInput value={commas(total)} onChangeText={(v) => setTotal(digits(v))} placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={[field, s.big]} />
              <Text style={[s.help, { color: t.sub }]}>{view.settings.pensionMode === 'include' ? '공적연금·주택연금을 포함한 금액이에요 (연금이 나오면 계좌에서 그만큼 덜 꺼내요)' : '공적연금·주택연금은 이 금액에 더해서 받아요'}</Text>
            </View>
          ) : type === 'pct' ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>인출율 (% / 년)</Text>
              <TextInput value={pct} onChangeText={(v) => setPct(decimal(v))} keyboardType="decimal-pad" style={[field, s.big, { width: 140 }]} />
            </View>
          ) : (
            <View>
              {yearField('이 연도 말까지 계좌 소진', drainYear, setDrainYear)}
              {Number(drainYear) && Number(drainYear) < sy ? <Text style={[s.help, { color: t.up }]}>소진 연도는 시작 연도 이후여야 해요</Text> : null}
              <Text style={[s.help, { color: t.sub }]}>저장하면 꺼낼 수 있는 최대 월 금액을 계산해 보여드려요{hasWife ? ` (본인·${wt} 공통)` : ''}.</Text>
            </View>
          )}

          {hasWife && fixedLike ? (
            <View style={[s.box, { borderColor: t.line, backgroundColor: t.card }]}>
              <View>
                <Text style={[s.label, { color: t.sub }]}>인출 배분 — 본인·{wt} 계좌에서 어떻게 나눠 꺼낼지</Text>
                <Pills items={(['fixed', 'topup', 'ratio', 'drain'] as Contrib[]).map((c) => [c, contribLabel(c, wt)] as [Contrib, string])} value={contrib} onPick={setContrib} />
              </View>
              {contrib === 'fixed' || contrib === 'topup' ? (
                <>
                  <View>
                    <View style={s.unitRow}>
                      <Text style={[s.label, { color: t.sub }]}>{contrib === 'fixed' ? `${wt}` : '본인'} 월 금액 (</Text>
                      <Pv on={splitVal === 'pv'} style={[s.label, { color: t.sub }]}>만원</Pv>
                      <Text style={[s.label, { color: t.sub }]}>) · 나머지는 {contrib === 'fixed' ? '본인' : wt}</Text>
                    </View>
                    <TextInput value={commas(contrib === 'fixed' ? wifeAmt : myAmt)} onChangeText={(v) => (contrib === 'fixed' ? setWifeAmt : setMyAmt)(digits(v))}
                      placeholder="0" placeholderTextColor={t.sub} keyboardType="number-pad" style={field} />
                  </View>
                  <View>
                    <Text style={[s.label, { color: t.sub }]}>이 금액의 기준</Text>
                    <Seg items={[['pv', type === 'nominal' ? '현재가치(세전)' : '현재가치(세후)'], ['nominal', '명목(세전)']]} value={splitVal} onPick={setSplitVal} />
                    <Text style={[s.help, { color: t.sub }]}>명목(세전): 계좌에서 정확히 이 금액만 꺼내고 세금은 그 안에서 내요 (연금소득 1,500만원 관리용)</Text>
                  </View>
                </>
              ) : contrib === 'ratio' ? (
                <View>
                  <Text style={[s.label, { color: t.sub }]}>{wt} 비율 (%) · 나머지는 본인</Text>
                  <TextInput value={ratio} onChangeText={(v) => setRatio(digits(v).slice(0, 3))} keyboardType="number-pad" style={[field, { width: 110 }]} />
                </View>
              ) : (
                yearField(`${wt} 계좌 소진 연도`, wifeDrainYear, setWifeDrainYear)
              )}
            </View>
          ) : null}

          {cur?.drain && (type === 'drain' || contrib === 'drain') ? (
            cur.drain.infeasible ? <Text style={[s.help, { color: t.sub }]}>⚠️ 다른 구간 설정 때문에 계산할 수 없어요</Text> : (
              <View style={s.unitRow}>
                <Text style={[s.help, { color: t.sub }]}>지금 계산: 최대 월 </Text>
                <Pv style={[s.help, { color: t.sub }]}>{`${(type === 'drain' ? cur.totalAmount : cur.wifeAmount).toLocaleString('ko-KR')}만원`}</Pv>
                {cur.drain.capped ? <Text style={[s.help, { color: t.sub }]}> (상한)</Text> : null}
              </View>
            )
          ) : null}

          {cur ? (
            <Pressable onPress={remove} disabled={busy} style={[s.del, { borderColor: t.line, backgroundColor: t.card }]}>
              <Text style={[s.delText, { color: t.up }]}>이 구간 삭제</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  unitRow: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, minWidth: 40 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, borderWidth: 1 },
  pillText: { fontSize: 14.5, fontWeight: '600' },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  segText: { fontSize: 14.5, fontWeight: '700' },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 13, fontSize: 17, fontVariant: ['tabular-nums'] },
  big: { fontSize: 20, fontWeight: '700' },
  help: { fontSize: 13, marginTop: 6 },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 16 },
  del: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 14, alignItems: 'center' },
  delText: { fontSize: 16, fontWeight: '700' },
});
