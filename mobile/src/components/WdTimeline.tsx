// 인출 구간 그림 — 가로: 연도(나이), 세로: 월 인출액. 구간마다 막대 하나.
//   막대를 누르면 그래프 아래에 간단 편집(시작 연도·금액) — 저장은 구간 전체를 서버로(onSave → /api/mypm/wdplan op:'periods').
//   더 자세한 건 「자세히」(onOpen), 「+앞 구간」「+뒤 구간」은 그 자리에 새 구간 추가(onAdd). 계산은 서버.
//   x축: 짧은 구간도 누르기 쉽고 연도 글자가 겹치지 않게 구간마다 최소 폭을 두고 나머지를 기간 비례로 나눈다.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { toInput, typeLabel } from '@/components/WdPeriodSheet';
import { Alert } from '@/lib/alert';
import type { WdPeriodInput, WdView } from '@/lib/api';
import { useTheme } from '@/lib/theme';

const H = 170, TOP = 24, BOT = 36;     // 막대 영역: TOP~(H-BOT)
const MINW = 50;                       // 구간 막대 최소 폭(px)
const COLORS = ['#22c55e', '#3b82f6', '#a855f7', '#f97316', '#14b8a6', '#ec4899'];
const tap = () => Haptics.selectionAsync().catch(() => {});
const step = (v: number) => (v >= 300 ? 10 : 5);
const AMT_LABEL: Record<string, string> = { fixed: '만원/월 · 세후', nominal: '만원/월 · 명목·세전', drain: '만원/월 · 최대', pct: '해마다 잔액의 %' };

// 구간 폭: 기간 비례, 단 최소 MINW (남는 폭을 나머지 구간에 다시 비례 배분)
function widths(lens: number[], w: number): number[] {
  const n = lens.length;
  if (!n || w <= 0) return lens.map(() => 0);
  const minW = Math.min(MINW, w / n);
  const fixed = new Array<boolean>(n).fill(false);
  let out = lens.map(() => 0);
  for (let k = 0; k < n; k++) {
    const restW = w - fixed.filter(Boolean).length * minW;
    const restL = lens.reduce((a, l, i) => a + (fixed[i] ? 0 : l), 0) || 1;
    out = lens.map((l, i) => (fixed[i] ? minW : (l / restL) * restW));
    const under = out.findIndex((x, i) => !fixed[i] && x < minW);
    if (under < 0) break;
    out.forEach((x, i) => { if (!fixed[i] && x < minW) fixed[i] = true; });
  }
  return out;
}

export function WdTimeline({ view, onSave, onOpen, onAdd }: {
  view: WdView;
  onSave: (periods: WdPeriodInput[]) => Promise<void>;
  onOpen: (idx: number) => void;
  onAdd: (insertAt: number) => void;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  const [sy, setSy] = useState('');
  const [amt, setAmt] = useState('');
  const [busy, setBusy] = useState(false);
  const ps = view.periods;
  const by = view.myBirthYear;
  const maxYear = view.settings.maxYear;
  const minStart = view.settings.minStartYear ?? ps[0]?.startYear ?? view.currentYear;
  const endOf = (i: number) => (ps[i + 1]?.startYear ?? maxYear + 1);   // 다음 구간 시작(배타)
  const ws = widths(ps.map((p, i) => Math.max(1, endOf(i) - p.startYear)), w);
  const xs = ws.reduce<number[]>((a, x) => [...a, a[a.length - 1] + x], [0]);
  const scale = Math.ceil((Math.max(100, ...ps.map((p) => (p.type === 'pct' ? 0 : p.totalAmount || 0))) * 1.25) / 100) * 100;
  const Y = (v: number) => TOP + (1 - Math.min(v, scale) / scale) * (H - TOP - BOT);
  const pctH = (H - TOP - BOT) * 0.35;
  const age = (y: number) => (by ? `${y - by}세` : '');

  const p = sel != null ? ps[sel] : null;
  const isPct = p?.type === 'pct';
  const reset = () => { if (p) { setSy(String(p.startYear)); setAmt(String(isPct ? p.pct : p.totalAmount)); } };
  useEffect(() => { if (sel != null && sel >= ps.length) setSel(null); }, [ps.length, sel]);
  useEffect(reset, [sel, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // 시작 연도 범위: 앞 구간 다음 해 ~ 뒤 구간 전 해 (구간 1은 55세부터)
  const lo = sel == null ? 0 : sel === 0 ? minStart : ps[sel - 1].startYear + 1;
  let hi = sel == null ? 0 : sel + 1 < ps.length ? ps[sel + 1].startYear - 1 : maxYear;
  if (p?.type === 'drain' && p.drainYear) hi = Math.min(hi, p.drainYear);
  const syN = Number(sy) || 0, amtN = Number(amt);
  const changed = !!p && (syN !== p.startYear || amtN !== (isPct ? p.pct : p.totalAmount));
  const bump = (kind: 'y' | 'a', d: number) => {
    tap();
    if (kind === 'y') setSy(String(Math.max(lo, Math.min(hi, (syN || p!.startYear) + d))));
    else if (isPct) setAmt(String(Math.max(0.5, Math.min(20, Math.round(((amtN || 0) + d * 0.5) * 10) / 10))));
    else { const v = amtN || 0; const st = step(d > 0 ? v : v - 1); setAmt(String(Math.max(0, Math.round((v + d * st) / st) * st))); }
  };
  const save = async () => {
    if (!p || sel == null || busy) return;
    if (syN < lo || syN > hi) { Alert.alert('시작 연도를 확인해 주세요', `${lo}~${hi}년 사이로 정할 수 있어요`); return; }
    if (isPct ? !(amtN > 0 && amtN <= 20) : !(amtN >= 0)) { Alert.alert('금액을 확인해 주세요'); return; }
    if (!isPct && view.hasWife && p.wifeContrib === 'fixed' && amtN < (p.wifeAmount || 0)) {
      Alert.alert('금액을 확인해 주세요', `${view.wifeTitle || '아내'} 고정액(${p.wifeAmount}만)보다 작게 정할 수 없어요. 「자세히」에서 함께 고쳐 주세요`); return;
    }
    if (!isPct && view.hasWife && p.wifeContrib === 'topup' && amtN < (p.myAmount || 0)) {
      Alert.alert('금액을 확인해 주세요', `본인 고정액(${p.myAmount}만)보다 작게 정할 수 없어요. 「자세히」에서 함께 고쳐 주세요`); return;
    }
    const list = ps.map(toInput);
    list[sel] = { ...list[sel], startYear: syN, ...(isPct ? { pct: amtN } : { totalAmount: amtN }) };
    setBusy(true);
    try { await onSave(list); } catch { /* 알림은 onSave 쪽 */ } finally { setBusy(false); }
  };

  const pick = (x: number) => {
    const i = xs.findIndex((a, k) => k < ps.length && x >= a && x < xs[k + 1]);
    if (i < 0) return;
    tap();
    setSel(i === sel ? null : i);
  };

  const stepBtn = (label: string, on: () => void) => (
    <Pressable onPress={on} hitSlop={6} style={[st.stepBtn, { borderColor: t.line, backgroundColor: t.card }]}>
      <Text style={[st.stepT, { color: t.text }]}>{label}</Text>
    </Pressable>
  );
  const actBtn = (label: string, on: () => void, primary = false, disabled = false) => (
    <Pressable onPress={on} disabled={disabled}
      style={[st.act, primary ? { backgroundColor: t.accent, borderColor: t.accent } : { borderColor: t.line, backgroundColor: t.card }, disabled && { opacity: 0.4 }]}>
      <Text style={[st.actT, { color: primary ? '#fff' : t.text }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View>
      <View style={st.head}>
        <Text style={[st.unit, { color: t.sub }]}>월 인출액(만원) · 구간을 눌러 고쳐요</Text>
        <Pressable onPress={() => { tap(); setHelp((x) => !x); }} hitSlop={10}
          style={[st.helpBtn, { borderColor: help ? t.accent : t.sub }]}>
          <Text style={[st.helpT, { color: help ? t.accent : t.sub }]}>?</Text>
        </Pressable>
      </View>
      {help ? (
        <View style={[st.box, { backgroundColor: t.chip }]}>
          <Text style={[st.helpTxt, { color: t.sub }]}>
            막대 하나가 인출 구간 하나예요. 가로는 시작 연도(나이), 높이는 월 인출액이에요. 짧은 구간도 누르기 쉽게 막대 폭을 넓혀 두어 실제 기간과 비율이 조금 달라요.{'\n'}
            막대를 누르면 시작 연도와 금액을 바로 고칠 수 있고, 유형·배우자 분담 같은 건 「자세히」에서 고쳐요. 「+앞 구간」「+뒤 구간」으로 그 자리에 새 구간을 넣어요.{'\n'}
            점선 막대는 계좌 소진·잔액 비율 구간이에요.
          </Text>
        </View>
      ) : null}

      <View
        style={{ height: H }}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => true}
        onResponderRelease={(e) => pick(e.nativeEvent.locationX)}
      >
        {w > 0 ? (
          <View pointerEvents="none" style={{ width: w, height: H }}>
            <Svg width={w} height={H}>
              <Line x1={0} x2={w} y1={H - BOT} y2={H - BOT} stroke={t.line} strokeWidth={1} />
              {ps.map((q, i) => {
                const top = q.type === 'pct' ? H - BOT - pctH : Y(q.totalAmount || 0);
                const c = COLORS[i % COLORS.length];
                const on = sel === i, dim = sel != null && !on;
                return (
                  <Rect key={i} x={xs[i] + 1.5} y={top} width={Math.max(2, ws[i] - 3)} height={Math.max(3, H - BOT - top)} rx={6}
                    fill={c} fillOpacity={on ? 0.5 : dim ? 0.12 : q.type === 'pct' || q.type === 'drain' ? 0.18 : 0.28}
                    stroke={c} strokeOpacity={dim ? 0.45 : 1} strokeWidth={on ? 2.5 : 1.5}
                    strokeDasharray={q.type === 'drain' || q.type === 'pct' ? '5,4' : undefined} />
                );
              })}
            </Svg>
            {/* 막대 위 금액 */}
            {ps.map((q, i) => {
              const top = q.type === 'pct' ? H - BOT - pctH : Y(q.totalAmount || 0);
              const c = COLORS[i % COLORS.length];
              return (
                <View key={`l${i}`} pointerEvents="none" style={{ position: 'absolute', left: xs[i] - 6, width: ws[i] + 12, top: Math.max(0, top - 20), alignItems: 'center' }}>
                  <Text style={{ fontSize: ws[i] > 70 ? 13 : 12, fontWeight: '800', color: c, opacity: sel != null && sel !== i ? 0.5 : 1 }} numberOfLines={1}>
                    {q.type === 'pct' ? `${q.pct}%` : (q.totalAmount || 0).toLocaleString('ko-KR')}</Text>
                  {/* 오늘 돈 가치 표시는 막대 안쪽 윗부분에 작게(옆 숫자와 겹치지 않게) */}
                  {(q.type === 'fixed' || q.type === 'drain') && H - BOT - top >= 16 ? (
                    <Text style={{ fontSize: 9, fontWeight: '800', color: c, opacity: sel != null && sel !== i ? 0.35 : 0.7, marginTop: 4 }}>오늘</Text>
                  ) : null}
                </View>
              );
            })}
            {/* 아래 시작 연도(나이) — 막대 왼쪽 끝 */}
            {ps.map((q, i) => (
              <View key={`y${i}`} style={{ position: 'absolute', left: xs[i] + 2, width: ws[i] - 2, top: H - BOT + 4 }}>
                <Text style={{ fontSize: 11, fontWeight: sel === i ? '800' : '700', color: sel === i ? COLORS[i % COLORS.length] : t.text }} numberOfLines={1}>{q.startYear}</Text>
                {by ? <Text style={{ fontSize: 10.5, color: t.sub }} numberOfLines={1}>{age(q.startYear)}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
        {busy ? <View style={{ position: 'absolute', right: 4, top: 2 }}><ActivityIndicator color={t.accent} /></View> : null}
      </View>
      <Text style={[st.endT, { color: t.sub }]}>~{maxYear}년{by ? `(${maxYear - by}세)` : ''}까지</Text>

      {/* 간단 편집 (그래프 카드 안) */}
      {p && sel != null ? (
        <View style={[st.box, { backgroundColor: t.chip, marginTop: 6 }]}>
          <View style={st.edHead}>
            <View style={[st.dot, { backgroundColor: COLORS[sel % COLORS.length] }]} />
            <Text style={[st.edTitle, { color: t.text }]} numberOfLines={1}>
              구간 {sel + 1} · {p.startYear}~{endOf(sel) - 1}년
            </Text>
            <Text style={[st.badge, { color: t.accent, backgroundColor: t.accentSoft }]}>{typeLabel(p.type)}</Text>
            <Pressable onPress={() => { tap(); setSel(null); }} hitSlop={10}><Text style={[st.x, { color: t.sub }]}>✕</Text></Pressable>
          </View>

          <View style={st.fRow}>
            <View style={{ flex: 1 }}>
              <Text style={[st.fK, { color: t.sub }]}>시작 연도</Text>
              <Text style={[st.fSub, { color: t.sub }]}>{syN >= 1900 && by ? `${syN - by}세부터` : ''}{lo <= hi ? ` · ${lo}~${hi}` : ''}</Text>
            </View>
            {stepBtn('−', () => bump('y', -1))}
            <TextInput value={sy} onChangeText={(v) => setSy(v.replace(/[^0-9]/g, '').slice(0, 4))} keyboardType="number-pad"
              selectTextOnFocus style={[st.fIn, { color: t.text, borderColor: t.line, backgroundColor: t.card }]} />
            {stepBtn('+', () => bump('y', 1))}
          </View>
          <View style={st.fRow}>
            <View style={{ flex: 1 }}>
              <Text style={[st.fK, { color: t.sub }]}>{isPct ? '비율' : '금액'}</Text>
              <Text style={[st.fSub, { color: t.sub }]} numberOfLines={1}>{AMT_LABEL[p.type]}</Text>
            </View>
            {stepBtn('−', () => bump('a', -1))}
            <View>
              <TextInput value={amt} onChangeText={(v) => setAmt(v.replace(isPct ? /[^0-9.]/g : /[^0-9]/g, '').slice(0, 6))}
                keyboardType={isPct ? 'decimal-pad' : 'number-pad'} selectTextOnFocus
                style={[st.fIn, { color: t.text, borderColor: t.line, backgroundColor: t.card }]} />
              {p.type === 'fixed' || p.type === 'drain' ? <Text style={[st.fMark, { color: t.sub }]}>오늘</Text> : null}
            </View>
            {stepBtn('+', () => bump('a', 1))}
          </View>

          <View style={st.acts}>
            {actBtn(changed ? '저장' : '저장됨', save, true, !changed || busy)}
            {changed ? actBtn('되돌리기', () => { tap(); reset(); }) : actBtn('자세히', () => onOpen(sel))}
          </View>
          <View style={st.acts}>
            {actBtn('+ 앞 구간', () => { tap(); onAdd(sel); })}
            {actBtn('+ 뒤 구간', () => { tap(); onAdd(sel + 1); })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  unit: { fontSize: 12 },
  helpBtn: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  helpT: { fontSize: 13, fontWeight: '800' },
  box: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 4 },
  helpTxt: { fontSize: 12.5, lineHeight: 19 },
  endT: { fontSize: 10.5, textAlign: 'right', marginTop: 4 },
  edHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  edTitle: { flex: 1, fontSize: 14, fontWeight: '700' },
  badge: { fontSize: 11.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  x: { fontSize: 15, paddingLeft: 4 },
  fRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  fK: { fontSize: 13, fontWeight: '700' },
  fSub: { fontSize: 11, marginTop: 1 },
  fIn: { width: 84, height: 38, borderWidth: 1, borderRadius: 9, textAlign: 'center', fontSize: 16, fontWeight: '700', paddingHorizontal: 6 },
  fMark: { position: 'absolute', right: 5, top: 3, fontSize: 9, fontWeight: '800', opacity: 0.6 },
  stepBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepT: { fontSize: 18, fontWeight: '600', marginTop: -1 },
  acts: { flexDirection: 'row', gap: 8, marginTop: 8 },
  act: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  actT: { fontSize: 14, fontWeight: '700' },
});
