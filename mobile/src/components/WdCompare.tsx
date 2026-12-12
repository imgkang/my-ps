// ⚖️ 시나리오 비교 — 웹 「시나리오 비교」(runWdCompare·_wdcRenderResult·_wdcSummary).
//   계산은 서버(/api/mypm/wdcompare: 지금 잔액에서 각 시나리오 설정으로 다시 계산 + 수익률 ±1·±2%p), 앱은 표·그래프·요약 문장만.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LineChart } from '@/components/LineChart';
import { Pv } from '@/components/ui';
import { Alert } from '@/lib/alert';
import { api, AuthError, type WdCmpItem, type WdCmpRun, type WdScenario } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTheme, type Theme } from '@/lib/theme';

const tap = () => Haptics.selectionAsync().catch(() => {});
const COLORS = ['#2563eb', '#f97316', '#10b981'];
const STRESS = [2, 1, 0, -1, -2];
const f = (v: number) => Math.round(v).toLocaleString('ko-KR');
const f1 = (v: number) => (v > 0 && v < 10 ? v.toFixed(1) : f(v));
const eok = (won: number) => `${(won / 1e8).toFixed(1)}억`;

type Item = WdCmpItem & { color: string };
type Part = { t: string; c?: string; b?: boolean };

// 마지막 잔액 판정: 비교용 숫자(v, 클수록 좋음)·표시 (웹 _wdcEnd)
function endOf(r: WdCmpRun, by: number, noAge: boolean, nom: boolean) {
  const d = r.m.depletedYear, ea = r.endAge;
  if (d != null && by > 0 && d - by < ea) return { v: -(ea - (d - by)) * 1e9, dep: d - by as number | null, bal: 0, main: `${d - by}세 바닥`, sub: `${d}년`, red: true };
  const sub = [nom ? `명목 ${((r.m.finalBalance || 0) / 100).toFixed(1)}억` : '', noAge ? '' : `${ea}세 기준`].filter(Boolean).join(' · ');
  return { v: r.m.pvBalance * 1e6, dep: null as number | null, bal: r.m.pvBalance, main: `${(r.m.pvBalance / 100).toFixed(1)}억 남음`, sub, red: false };
}
// 받침에 맞는 조사
function josa(word: string, kind: '가' | '는') {
  const ch = String(word || '').trim().slice(-1);
  const c = ch.charCodeAt(0);
  let bat = false;
  if (c >= 0xac00 && c <= 0xd7a3) bat = (c - 0xac00) % 28 !== 0;
  else if (/[0-9]/.test(ch)) bat = '013678'.includes(ch);
  else if (/[lmnrLMNR]/.test(ch)) bat = true;
  return kind === '가' ? (bat ? '이' : '가') : (bat ? '은' : '는');
}

// 한 줄 요약 (웹 _wdcSummary 규칙 그대로)
function summaryLines(items: Item[], by: number, t: Theme): Part[][] {
  const ok = items.filter((it) => it.r);
  if (ok.length < 2) return [];
  const nm = (it: Item, k?: '가' | '는'): Part[] => [{ t: it.name, c: it.color, b: true }, ...(k ? [{ t: josa(it.name, k) }] : [])];
  const R = (s: string): Part => ({ t: s, c: t.up, b: true });
  const B = (s: string): Part => ({ t: s, b: true });
  const out: Part[][] = [];
  const byInc = ok.slice().sort((a, b) => b.r!.m.monthlyNetManwon - a.r!.m.monthlyNetManwon);
  const incGap = byInc[0].r!.m.monthlyNetManwon - byInc[byInc.length - 1].r!.m.monthlyNetManwon;
  if (incGap >= 5) out.push([...nm(byInc[0], '가'), { t: ' 매달 평균 ' }, B(`${f(incGap)}만원`), { t: ' 더 받아요' },
    ...(ok.length > 2 ? [{ t: ' (' }, ...nm(byInc[byInc.length - 1]), { t: ' 대비)' }] : []), { t: '.' }]);
  else out.push([{ t: '매달 받는 평균 금액은 거의 같아요.' }]);
  const baseDep = ok.filter((it) => endOf(it.r!, by, false, false).dep != null);
  baseDep.forEach((it) => out.push([...nm(it, '는'), { t: ' 기대 수익률대로여도 ' }, R(`${endOf(it.r!, by, false, false).dep}세`), { t: '에 잔액이 바닥나고, 그 뒤로는 공적·주택연금만 받아요.' }]));
  const st = ok.every((it) => it.stress?.['-1']);
  let safest: Item | null = null;
  if (st) {
    const e1 = ok.map((it) => ({ it, e: endOf(it.stress!['-1']!, by, false, false) })).sort((a, b) => b.e.v - a.e.v);
    safest = e1[0].it;
    const bad = e1.filter((x) => x.e.dep != null && !baseDep.includes(x.it));
    const good = e1.filter((x) => x.e.dep == null);
    const goodParts = (sep: string) => good.flatMap((x, i) => [...(i ? [{ t: ' ' }] : []), ...nm(x.it, '는'), { t: ` ${x.it.r!.endAge}세${sep} ${(x.e.bal / 100).toFixed(1)}억이 남아요.` }]);
    if (bad.length) {
      out.push([{ t: '수익률이 1%p만 낮아져도 ' }, ...bad.flatMap((x, i) => [...(i ? [{ t: ', ' }] : []), ...nm(x.it, '는'), { t: ' ' }, R(`${x.e.dep}세`), { t: '에' }]),
        { t: ' 바닥나요.' }, ...(good.length ? [{ t: ' ' }, ...goodParts('에도')] : [])]);
    } else if (good.length === e1.length) {
      out.push([{ t: `수익률이 1%p 낮아져도 모두 ${ok[0].r!.endAge}세까지 버텨요. 그때 남는 돈은 ` }, ...nm(safest, '가'), { t: ` 가장 많아요(${(e1[0].e.bal / 100).toFixed(1)}억).` }]);
    } else if (good.length) {
      out.push([{ t: '수익률이 1%p 낮아져도 ' }, ...goodParts('에')]);
    } else {
      out.push([{ t: '수익률이 1%p 낮아지면 ' }, ...e1.flatMap((x, i) => [...(i ? [{ t: ', ' }] : []), ...nm(x.it), { t: ` ${x.e.dep}세` }]), { t: '에 바닥나요.' }]);
    }
  }
  ok.forEach((it) => {
    const r = it.r!;
    if (!baseDep.includes(it) && r.m.monthlyNetManwon > 0 && r.minM < r.m.monthlyNetManwon * 0.7)
      out.push([...nm(it, '는'), { t: ` ${r.minYr}년${by > 0 && r.minYr ? `(${r.minYr - by}세)` : ''}에 월 ${f(r.minM)}만원까지 줄어드는 해가 있어요.` }]);
  });
  const byTax = ok.slice().sort((a, b) => a.r!.taxPV - b.r!.taxPV);
  const taxGap = byTax[byTax.length - 1].r!.taxPV - byTax[0].r!.taxPV;
  if (taxGap >= 3e7) out.push([{ t: '세금·건보료는 ' }, ...nm(byTax[0], '가'), { t: ` ${(taxGap / 1e8).toFixed(1)}억 덜 내요.` }]);
  if (safest) {
    if (incGap < 5) out.push([{ t: '👉 받는 돈이 비슷하니 더 안정적인 ' }, ...nm(safest, '가'), { t: ' 유리해요.' }]);
    else if (safest === byInc[0]) out.push([{ t: '👉 ' }, ...nm(safest, '가'), { t: ' 더 많이 받으면서 더 안정적이에요.' }]);
    else out.push([{ t: '👉 많이 받기는 ' }, ...nm(byInc[0]), { t: ', 안정성은 ' }, ...nm(safest, '가'), { t: ' 유리해요. 수익률이 기대보다 낮을 가능성을 얼마나 걱정하는지에 따라 고르세요.' }]);
  }
  return out;
}

export function WdCompare({ visible, scenarios, initial, myBirthYear, endAge, onClose }: {
  visible: boolean; scenarios: WdScenario[]; initial: string[]; myBirthYear: number; endAge: number; onClose: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const [sel, setSel] = useState<string[]>([]);
  const [ea, setEa] = useState('');
  const [eaApplied, setEaApplied] = useState<number | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSame, setShowSame] = useState(false);
  const [yIdx, setYIdx] = useState<Record<string, number>>({});
  const seq = useRef(0);
  const by = myBirthYear;

  const opts = useMemo(() => [{ key: 'cur', name: '현재 설정' }, ...scenarios.map((x) => ({ key: String(x.idx), name: x.name }))], [scenarios]);

  useEffect(() => {
    if (!visible) return;
    setSel(initial.slice(0, 3)); setEa(''); setEaApplied(null); setShowSame(false); setYIdx({});
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!visible || !token) return;
    if (sel.length < 2) { setItems(null); setErr(null); return; }
    const my = ++seq.current;
    setBusy(true); setErr(null);
    api.wdCompare(token, sel, eaApplied)
      .then((res) => { if (my === seq.current) setItems(res.items.map((it, i) => ({ ...it, color: COLORS[i] }))); })
      .catch(async (e) => {
        if (my !== seq.current) return;
        if (e instanceof AuthError) { await signOut(); return; }
        setErr(e instanceof Error ? e.message : '계산하지 못했어요');
      })
      .finally(() => { if (my === seq.current) setBusy(false); });
  }, [visible, token, sel, eaApplied]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (k: string) => {
    tap();
    if (sel.includes(k)) setSel(sel.filter((x) => x !== k));
    else if (sel.length >= 3) Alert.alert('최대 3개까지 비교할 수 있어요');
    else setSel([...sel, k]);
  };
  const applyEa = () => {
    const v = ea.trim();
    if (!v) { setEaApplied(null); return; }
    const a = Math.round(Number(v.replace(/[^\d]/g, '')));
    if (!(a >= 70 && a <= 120)) { Alert.alert('비교 시점은 70~120세로 입력하세요'); return; }
    setEaApplied(a);
  };

  const ok = (items ?? []).filter((it) => it.r);
  const eas = [...new Set(ok.map((it) => it.r!.endAge))];
  const sameEa = eas.length === 1 ? eas[0] : null;
  const stDone = ok.length > 0 && ok.every((it) => it.stress && ['-2', '-1', '1', '2'].every((d) => d in it.stress!));

  // 표 한 줄: 값(비교용)·표시, better hi|lo → 더 나은 칸 초록
  const metricRows: { lbl: string; val: (r: NonNullable<Item['r']>) => number; main: (r: NonNullable<Item['r']>) => string; sub?: (r: NonNullable<Item['r']>) => string; red?: (r: NonNullable<Item['r']>) => boolean; dir: 'hi' | 'lo' }[] = [
    { lbl: '평균 월 세후 수령', val: (r) => r.m.monthlyNetManwon, main: (r) => `${f(r.m.monthlyNetManwon)}만`, dir: 'hi' },
    { lbl: '가장 적게 받는 해', val: (r) => r.minM, main: (r) => `${f(r.minM)}만`, sub: (r) => `${r.minYr || '-'}년${by > 0 && r.minYr ? ` (${r.minYr - by}세)` : ''}`, dir: 'hi' },
    { lbl: `${sameEa ? `${sameEa}세까지` : '계산종료까지'} 받는 세후 총액`, val: (r) => r.netPV, main: (r) => eok(r.netPV), sub: (r) => `명목 ${eok(r.netNom)}${sameEa ? '' : ` · ${r.endAge}세까지`}`, dir: 'hi' },
    { lbl: '세금+건보료 총액', val: (r) => r.taxPV, main: (r) => eok(r.taxPV), sub: (r) => `명목 ${eok(r.taxNom)}`, dir: 'lo' },
    { lbl: '실효세율', val: (r) => r.m.effectiveTaxRate, main: (r) => `${r.m.effectiveTaxRate}%`, dir: 'lo' },
    { lbl: sameEa ? `${sameEa}세 잔액` : '마지막 잔액', val: (r) => endOf(r, by, !!sameEa, true).v, main: (r) => endOf(r, by, !!sameEa, true).main,
      sub: (r) => endOf(r, by, !!sameEa, true).sub, red: (r) => endOf(r, by, !!sameEa, true).red, dir: 'hi' },
  ];

  const head = (
    <View style={[s.tr, s.thead, { borderBottomColor: t.line }]}>
      <View style={s.tdL} />
      {(items ?? []).map((it) => (
        <View key={it.key} style={s.td}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <View style={[s.dot, { backgroundColor: it.color }]} />
            <Text style={[s.th, { color: t.text }]} numberOfLines={2}>{it.name}</Text>
          </View>
        </View>
      ))}
    </View>
  );
  const cell = (it: Item, best: boolean, main: string, sub?: string, red?: boolean, extra?: string, pv = false) => (
    <View key={it.key} style={[s.td, best && { backgroundColor: '#ecfdf5', borderRadius: 6 }]}>
      {(() => {
        const cs = [s.cv, { color: red ? t.up : best ? '#047857' : t.text }, best && { fontWeight: '800' as const }];
        const mm = pv ? /^(.*[0-9][억만])( .+)?$/.exec(main) : null;   // 「2.5억 남음」 → 숫자에만 표시
        if (!mm) return <Text style={cs}>{main}</Text>;
        return (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Pv style={cs}>{mm[1]}</Pv>{mm[2] ? <Text style={cs}>{mm[2]}</Text> : null}
          </View>
        );
      })()}
      {sub ? <Text style={[s.cs, { color: t.sub }]}>{sub}</Text> : null}
      {extra ? <Text style={[s.cs, { color: t.sub }]}>{extra}</Text> : null}
    </View>
  );

  // 연도별 그래프 (오늘 돈 가치) — 모든 시나리오 연도를 합쳐 x축, 없는 해는 선을 끊음
  const allYears = useMemo(() => [...new Set(ok.flatMap((it) => it.r!.years))].sort((a, b) => a - b), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const chart = (key: 'net' | 'tax' | 'bal', title: string, unit: string) => {
    if (!allYears.length) return null;
    const series = ok.map((it, i) => ({
      color: it.color, width: i === 0 ? 3.5 : 2, dashed: i > 0,
      values: allYears.map((y) => { const j = it.r!.years.indexOf(y); return j >= 0 ? it.r![key][j] : NaN; }),
    }));
    const yi = Math.min(yIdx[key] ?? 0, allYears.length - 1);
    const y = allYears[yi];
    const fmtV = (v: number) => (key === 'bal' ? `${v.toFixed(1)}억` : key === 'tax' ? `${f1(v)}만` : `${f(v)}만`);
    return (
      <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }]}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <Text style={[s.sec, { color: t.text, marginTop: 0 }]}>{title} </Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 3 }}>
            <Pv style={[s.secSub, { color: t.sub }]}>{unit.split(' ')[0]}</Pv>
            <Text style={[s.secSub, { color: t.sub }]}>{unit.slice(unit.split(' ')[0].length)}</Text>
          </View>
        </View>
        <LineChart xs={allYears} series={series} selected={yi} onSelect={(i) => setYIdx({ ...yIdx, [key]: i })} height={170} />
        <View style={s.axisRow}>
          <Text style={[s.axisT, { color: t.sub }]}>{allYears[0]}</Text>
          <Text style={[s.axisT, { color: t.sub }]}>{allYears[allYears.length - 1]}</Text>
        </View>
        <View style={[s.info, { backgroundColor: t.chip }]}>
          <Text style={[s.infoT, { color: t.text }]}>{y}년{by > 0 ? <Text style={{ color: t.sub, fontWeight: '500' }}> ({y - by}세)</Text> : null}</Text>
          {ok.map((it) => {
            const j = it.r!.years.indexOf(y);
            const v = j >= 0 ? it.r![key][j] : null;
            const h = key === 'tax' && j >= 0 ? it.r!.hlt[j] : 0;
            return (
              <View key={it.key} style={s.kv}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  <View style={[s.dot, { backgroundColor: it.color }]} />
                  <Text style={[s.k, { color: t.sub }]} numberOfLines={1}>{it.name}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                  <Pv on={v != null} style={[s.v, { color: t.text }]}>{v == null ? '-' : fmtV(v)}</Pv>
                  {h > 0 ? <Text style={[s.v, { color: t.sub, fontWeight: '500' }]}>  건보 </Text> : null}
                  {h > 0 ? <Pv style={[s.v, { color: t.sub, fontWeight: '500' }]}>{`${f1(h)}만`}</Pv> : null}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    );
  };

  const lines = items && stDone ? summaryLines(items, by, t) : [];
  const labels = ok[0]?.r?.inputs.map((x) => x[0]) ?? [];
  let diffN = 0;
  const inputRows = labels.map((lbl, li) => {
    const vals = (items ?? []).map((it) => (it.r ? it.r.inputs[li]?.[1] ?? '-' : '-'));
    const differ = vals.some((v) => v !== vals[0]);
    if (differ) diffN++;
    return { lbl, vals, differ };
  });

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={[s.top, { borderBottomColor: t.line }]}>
          <Text style={[s.title, { color: t.text }]}>⚖️ 시나리오 비교</Text>
          <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: t.accent, fontSize: 16, fontWeight: '700' }}>닫기</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60, maxWidth: 720, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
          <Text style={[s.note, { color: t.sub, marginTop: 0 }]}>지금 계좌 잔액에서 각 시나리오의 인출 설정·가정·적립계획으로 다시 계산해요</Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', marginTop: 2 }}>
            <Pv style={[s.note, { color: t.sub, marginTop: 0, fontWeight: '700' }]}>123</Pv>
            <Text style={[s.note, { color: t.sub, marginTop: 0 }]}> 오늘 돈 가치(현재가치) · 표시 없으면 그해 실제 금액(명목)</Text>
          </View>
          <View style={s.chips}>
            {opts.map((o) => {
              const i = sel.indexOf(o.key);
              const c = i >= 0 ? COLORS[i] : undefined;
              return (
                <Pressable key={o.key} onPress={() => toggle(o.key)}
                  style={[s.chip, { borderColor: c ?? t.line, backgroundColor: i >= 0 ? t.card : 'transparent' }]}>
                  <View style={[s.dot, { backgroundColor: c ?? t.line }]} />
                  <Text style={[s.chipT, { color: i >= 0 ? t.text : t.sub, fontWeight: i >= 0 ? '700' : '500' }]}>{o.name}</Text>
                </Pressable>
              );
            })}
            <Text style={[s.cs, { color: t.sub }]}>최대 3개</Text>
          </View>
          <View style={s.eaRow}>
            <Text style={[s.k, { color: t.text }]}>📍 비교 시점 · 본인</Text>
            <TextInput value={ea} onChangeText={(v) => setEa(v.replace(/[^\d]/g, ''))} onBlur={applyEa} onSubmitEditing={applyEa}
              placeholder={String(endAge)} placeholderTextColor={t.sub} keyboardType="number-pad" returnKeyType="done" maxLength={3}
              style={[s.eaIn, { color: t.text, borderColor: t.line, backgroundColor: t.card }]} />
            <Text style={[s.k, { color: t.text }]}>세</Text>
            {eaApplied ? <Pressable onPress={() => { setEa(''); setEaApplied(null); }} hitSlop={8}><Text style={{ color: t.accent, fontSize: 13, fontWeight: '600' }}>원래대로</Text></Pressable> : null}
          </View>
          <Text style={[s.cs, { color: t.sub, marginTop: 2 }]}>{eaApplied ? '모든 시나리오에 같이 적용' : '비우면 각 시나리오의 계산 종료 나이'}</Text>

          {sel.length < 2 ? <Text style={[s.empty, { color: t.sub }]}>비교할 시나리오를 2개 이상 고르세요.</Text>
            : err ? <Text style={[s.empty, { color: t.up }]}>{err}</Text>
            : !items ? <View style={{ paddingVertical: 40 }}><ActivityIndicator color={t.accent} /></View>
            : ok.length < 2 ? <Text style={[s.empty, { color: t.up }]}>계산하지 못했어요 ({items.filter((it) => !it.r).map((it) => it.name || it.key).join(', ')}).</Text>
            : (
              <View style={{ opacity: busy ? 0.5 : 1 }}>
                {lines.length ? (
                  <>
                    <Text style={[s.sec, { color: t.text }]}>💡 한 줄 요약</Text>
                    <View style={[s.sum, { backgroundColor: t.card, borderColor: t.line }]}>
                      {lines.map((ln, i) => (
                        <Text key={i} style={[s.sumT, { color: t.text }]}>
                          {ln.map((p, j) => <Text key={j} style={[p.c ? { color: p.c } : null, p.b ? { fontWeight: '800' } : null]}>{p.t}</Text>)}
                        </Text>
                      ))}
                    </View>
                  </>
                ) : null}

                <Text style={[s.sec, { color: t.text }]}>📊 핵심 지표{sameEa ? <Text style={[s.secSub, { color: t.sub }]}> (본인 {sameEa}세 기준)</Text> : null}</Text>
                <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }]}>
                  {head}
                  {metricRows.map((row) => {
                    const vs = (items ?? []).map((it) => (it.r ? row.val(it.r) : null));
                    const nums = vs.filter((v): v is number => v != null);
                    const best = row.dir === 'hi' ? Math.max(...nums) : Math.min(...nums);
                    const allSame = nums.every((v) => Math.abs(v - nums[0]) < 1e-9);
                    return (
                      <View key={row.lbl} style={[s.tr, { borderBottomColor: t.line }]}>
                        <View style={s.tdL}><Text style={[s.lbl, { color: t.sub }]}>{row.lbl}</Text></View>
                        {(items ?? []).map((it, i) => it.r
                          ? cell(it, !allSame && vs[i] === best, row.main(it.r), row.sub?.(it.r), row.red?.(it.r), undefined, row.lbl !== '실효세율')
                          : <View key={it.key} style={s.td}><Text style={[s.cv, { color: t.sub }]}>-</Text></View>)}
                      </View>
                    );
                  })}
                  <Text style={[s.note, { color: t.sub }]}>작은 '명목'은 그해 실제 금액으로 더한 값 · 세금과 건강보험료를 뺀 금액 · 더 나은 쪽을 초록으로 표시</Text>
                </View>

                <Text style={[s.sec, { color: t.text }]}>📈 수익률이 달라지면 <Text style={[s.secSub, { color: t.sub }]}>({sameEa ? `${sameEa}세 잔액` : '마지막 잔액'})</Text></Text>
                <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }]}>
                  {head}
                  {STRESS.map((d) => {
                    const get = (it: Item): WdCmpRun | null => (d === 0 ? it.r : it.stress?.[String(d)] ?? null);
                    const es = (items ?? []).map((it) => { const r = get(it); return r ? endOf(r, by, !!sameEa, false) : null; });
                    const nums = es.filter(Boolean).map((e) => e!.v);
                    const best = Math.max(...nums);
                    const allSame = nums.every((v) => Math.abs(v - nums[0]) < 1e-9);
                    const lbl = d === 0 ? '기대 수익률' : d > 0 ? `+${d}%p 높을 때` : `${d}%p 낮을 때`;
                    return (
                      <View key={d} style={[s.tr, { borderBottomColor: t.line }, d === 0 && { backgroundColor: t.chip }]}>
                        <View style={s.tdL}>
                          <Text style={[s.lbl, { color: d === 0 ? t.text : t.sub, fontWeight: d === 0 ? '700' : '400' }]}>{lbl}</Text>
                          {d === 0 ? <Text style={[s.cs, { color: t.sub }]}>{[...new Set(ok.map((it) => `${it.r!.rate}%`))].join(' / ')}</Text> : null}
                        </View>
                        {(items ?? []).map((it, i) => {
                          const r = get(it), e = es[i];
                          if (!r || !e) return <View key={it.key} style={s.td}><Text style={[s.cs, { color: t.sub }]}>{it.r && !stDone ? '계산 중…' : '-'}</Text></View>;
                          return cell(it, !allSame && e.v === best, e.main, e.sub, e.red, r.hasDrain ? `월 평균 ${f(r.m.monthlyNetManwon)}만` : undefined, true);
                        })}
                      </View>
                    );
                  })}
                  <Text style={[s.note, { color: t.sub }]}>인출 기간 수익률만 바꿔 다시 계산 · '소진 최대' 구간은 잔액 대신 받는 금액이 달라져요(월 평균 표시)</Text>
                </View>

                <Text style={[s.sec, { color: t.text }]}>📉 연도별로 보기</Text>
                {chart('net', '💴 월 세후 수령액', '만원')}
                {chart('tax', '💸 세금', '만원/월 · 건강보험료 제외')}
                {chart('bal', '🏦 남은 잔액', '억원')}

                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 18, marginBottom: 8 }}>
                  <Text style={[s.sec, { color: t.text, marginTop: 0, marginBottom: 0, flex: 1 }]}>🔍 무엇이 다른가 <Text style={[s.secSub, { color: t.sub }]}>{diffN}개 항목 다름</Text></Text>
                  <Pressable onPress={() => { tap(); setShowSame(!showSame); }} style={[s.smallBtn, { backgroundColor: t.chip }]}>
                    <Text style={{ color: t.text, fontSize: 13, fontWeight: '700' }}>{showSame ? '다른 것만' : '모두 보기'}</Text>
                  </Pressable>
                </View>
                <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }]}>
                  {head}
                  {inputRows.filter((x) => x.differ || showSame).map((x) => (
                    <View key={x.lbl} style={[s.tr, { borderBottomColor: t.line }]}>
                      <View style={s.tdL}><Text style={[s.lbl, { color: t.sub }]}>{x.lbl}</Text></View>
                      {x.vals.map((v, i) => (
                        <View key={i} style={[s.td, { alignItems: 'flex-start' }, x.differ && { backgroundColor: '#fffbeb', borderRadius: 6 }]}>
                          <Text style={[s.inT, { color: x.differ ? '#1f2937' : t.text }]}>{v}</Text>
                        </View>
                      ))}
                    </View>
                  ))}
                  {!diffN && !showSame ? <Text style={[s.note, { color: t.sub }]}>입력값이 모두 같아요.</Text> : null}
                </View>
                {ok.some((it) => !it.r!.hasPlan) ? (
                  <Text style={[s.note, { color: '#d97706' }]}>⚠️ {ok.filter((it) => !it.r!.hasPlan).map((it) => it.name).join(', ')}: 예전에 저장돼 적립계획이 없어 현재 적립계획으로 계산했어요.</Text>
                ) : null}
              </View>
            )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 17, fontWeight: '700' },
  note: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 12 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipT: { fontSize: 14 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  eaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  eaIn: { width: 64, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  empty: { fontSize: 14, paddingVertical: 30, textAlign: 'center' },
  sec: { fontSize: 15.5, fontWeight: '800', marginTop: 20, marginBottom: 8 },
  secSub: { fontSize: 12, fontWeight: '500' },
  sum: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 6 },
  sumT: { fontSize: 14, lineHeight: 21 },
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 10, marginBottom: 10 },
  tr: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6, gap: 4 },
  thead: { paddingTop: 2 },
  tdL: { width: '30%', paddingRight: 4, justifyContent: 'center' },
  td: { flex: 1, alignItems: 'flex-end', paddingHorizontal: 4, paddingVertical: 3 },
  th: { fontSize: 13, fontWeight: '800', flexShrink: 1 },
  lbl: { fontSize: 12.5, lineHeight: 17 },
  cv: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'right' },
  cs: { fontSize: 11, marginTop: 1, textAlign: 'right' },
  inT: { fontSize: 12, lineHeight: 17 },
  axisRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  axisT: { fontSize: 11 },
  info: { borderRadius: 10, padding: 10, marginTop: 8, gap: 5 },
  infoT: { fontSize: 14, fontWeight: '800' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  k: { fontSize: 13.5 },
  v: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  smallBtn: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
});

