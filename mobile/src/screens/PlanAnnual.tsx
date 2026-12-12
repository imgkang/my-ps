// 계획 › 연간 — 웹 「연간 계획」. 적립 계획과 연도별 평가액·원금 예상.
//   예상 평가액·원금 출처·이익률 같은 계산은 모두 서버(/api/mypm/annual), 앱은 받아서 표시만 한다.
//   편집: 적립 계획 추가·편집·삭제, 적립시 수익률(입력/실적 XIRR) — 서버 /api/mypm/plan
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LineChart } from '@/components/LineChart';
import { PlanSheet, runPlanEdit } from '@/components/PlanSheet';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { Alert } from '@/lib/alert';
import { accName } from '@/lib/accounts';
import { api, AuthError, type AnnualCell, type AnnualTotal, type AnnualView, type PlanItem } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { signColor, useTheme, type Theme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => Haptics.selectionAsync().catch(() => {});
const EV_COLOR = '#3b82f6', PRIN_COLOR = '#1e3a8a', CUM_COLOR = '#166534';
const M = 1e6;
const manStr = (v: number) => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(v >= 100000 ? 1 : 2).replace(/\.?0+$/, '')}억` : `${Math.round(v).toLocaleString('ko-KR')}만`);
const sgn = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
const signedEok = (won: number) => `${sgn(won)}${eok(Math.abs(won))}`;
const ratePct = (r: number | null) => (r == null ? '-' : `${sgn(r)}${Math.abs(r).toFixed(1)}%`);
const ym = (y: number, m: number) => `${y}.${m}`;

// 앞으로 적립할 금액 — 연도별 계좌 쌓은 막대 + 누적(선). 누르면 그 해 선택
function PlanBars({ years, byAcc, colors, selected, onSelect, t }: {
  years: number[]; byAcc: [string, number[]][]; colors: Record<string, string>; selected: number; onSelect: (i: number) => void; t: Theme;
}) {
  const tot = years.map((_, i) => byAcc.reduce((s, [, v]) => s + v[i], 0));
  const max = Math.max(1, ...tot);
  const H = 130;
  const step = Math.ceil(years.length / 6);
  return (
    <View>
      <View style={{ height: H, flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
        {years.map((y, i) => (
          <Pressable key={y} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }} onPress={() => { tap(); onSelect(i); }}>
            <View style={{ opacity: selected === i ? 1 : 0.5, borderRadius: 4, overflow: 'hidden' }}>
              {byAcc.slice().reverse().map(([id, v]) => (v[i] > 0 ? <View key={id} style={{ height: (v[i] / max) * H, backgroundColor: colors[id] }} /> : null))}
              {tot[i] <= 0 ? <View style={{ height: 2, backgroundColor: t.line }} /> : null}
            </View>
          </Pressable>
        ))}
      </View>
      <View style={{ height: 18, marginTop: 4 }}>
        {years.map((y, i) => ((i % step === (years.length - 1) % step) || i === selected ? (
          <Text key={y} numberOfLines={1} style={[s.axis, { color: i === selected ? t.text : t.sub, left: `${((i + 0.5) / years.length) * 100}%`, fontWeight: i === selected ? '700' : '400' }]}>{`'${String(y).slice(2)}`}</Text>
        ) : null))}
      </View>
    </View>
  );
}

// 연간 이익률 막대(가운데 0선). 실적 진하게, 예상 연하게
function RateBars({ years, rate, lastRecYear, selected, onSelect, t }: {
  years: number[]; rate: (number | null)[]; lastRecYear: number; selected: number; onSelect: (i: number) => void; t: Theme;
}) {
  const H = 70;
  const vals = rate.map((v) => v ?? 0);
  const hi = Math.max(1, ...vals), lo = Math.min(0, ...vals);
  const zero = (hi / (hi - lo)) * H;
  return (
    <View style={{ height: H, flexDirection: 'row', gap: 3, marginTop: 6 }}>
      {years.map((y, i) => {
        const v = rate[i];
        const h = v == null ? 0 : (Math.abs(v) / (hi - lo)) * H;
        const proj = y > lastRecYear;
        const col = v == null ? 'transparent' : v >= 0 ? (proj ? '#93c5fd' : '#3b82f6') : (proj ? '#fca5a5' : '#ef4444');
        return (
          <Pressable key={y} style={{ flex: 1, height: H }} onPress={() => { tap(); onSelect(i); }}>
            <View style={{ position: 'absolute', left: 0, right: 0, top: v != null && v >= 0 ? zero - h : zero, height: Math.max(h, v == null ? 0 : 1),
              backgroundColor: col, borderRadius: 2, opacity: selected === i ? 1 : 0.6 }} />
          </Pressable>
        );
      })}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: zero, height: 1, backgroundColor: t.line }} />
    </View>
  );
}

function Row({ k, v, color, t, bold, small }: { k: string; v: string; color?: string; t: Theme; bold?: boolean; small?: boolean }) {
  return (
    <View style={s.kv}>
      <Text style={[small ? s.kSmall : s.k, { color: t.sub }]}>{k}</Text>
      <Text style={[small ? s.vSmall : s.v, { color: color ?? t.text }, bold && { fontWeight: '800' }]}>{v}</Text>
    </View>
  );
}

export default function PlanAnnual() {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const { data, reload } = usePortfolio();
  const [view, setView] = useState<AnnualView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);   // 당겨서 새로고침 중일 때만 위쪽 동그라미 표시
  const seq = useRef(0);
  const [sheet, setSheet] = useState<{ plan: PlanItem | null } | null>(null);
  const [planSel, setPlanSel] = useState(0);
  const [yearSel, setYearSel] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [rateEdit, setRateEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dataVersion = data?.derived.dataVersion;

  // 화면을 열 때와 데이터 버전이 바뀔 때 두 번 불릴 수 있어, 마지막 요청 결과만 쓴다
  //   (불러오기를 RefreshControl 에 묶으면 iOS 에서 켜졌다 바로 꺼질 때 동그라미가 멈춘 채 남는 문제가 있어 분리)
  const load = useCallback(async () => {
    if (!token) return;
    const my = ++seq.current;
    setErr(null);
    try { const v = await api.annual(token); if (my === seq.current) setView(v); }
    catch (e) {
      if (my !== seq.current) return;
      if (e instanceof AuthError) { await signOut(); return; }
      setErr(e instanceof Error ? e.message : '불러오기 실패');
    }
  }, [token, signOut]);
  const onPull = async () => {
    tap(); setPulling(true);
    try { await Promise.all([load(), reload()]); } finally { setPulling(false); }
  };
  useEffect(() => { load(); }, [load, dataVersion]);

  const settings = data?.settings ?? {};
  const accIds = useMemo(() => Object.keys(data?.derived.data?.accounts ?? {}), [data]);
  const colors = useMemo(() => Object.fromEntries((view?.plans.list ?? []).map((p) => [p.accId, p.color])), [view]);

  if (!view) return <Centered loading={!err} message={err ?? ''} action={err ? '다시 시도' : undefined} onAction={load} />;

  const cy = view.currentYear;
  const years = view.years;
  const sum = view.plans.summary;
  const ys = Math.min(Math.max(0, planSel), Math.max(0, sum.years.length - 1));
  const byAcc = view.plans.accOrder.filter((id) => sum.byAcc[id]?.some((v) => v > 0)).map((id) => [id, sum.byAcc[id]] as [string, number[]]);
  let run = 0;
  const cum = sum.years.map((_, i) => (run += byAcc.reduce((a, [, v]) => a + v[i], 0)));
  const ySel = yearSel ?? Math.max(0, years.indexOf(view.hero?.year ?? cy));
  const tSel = view.totals[ySel];
  const isProj = (y: number) => y > view.lastRecYear && y !== cy;
  const wdFlag = (y: number) => (view.wdStartYear && (y === view.wdStartYear - 1) ? ' 🏁' : '');

  const saveRate = async (body: { projRate?: number; projRateMode?: 'input' | 'xirr' }) => {
    if (!token) return;
    setBusy(true);
    try {
      const r = await runPlanEdit(token, { op: 'rate', ...body });
      if (r) { await load(); reload(); }
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally { setBusy(false); setRateEdit(null); }
  };
  const afterSave = () => { setSheet(null); load(); reload(); };

  // 계좌별로 묶은 적립 계획 목록
  const groups = view.plans.accOrder
    .map((id) => ({ id, plans: view.plans.list.filter((p) => p.accId === id), retire: view.plans.retire.find((r) => r.accId === id) }))
    .filter((g) => g.plans.length || g.retire);

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={t.accent} />}>

      {/* 큰 숫자: 인출 시작 직전(없으면 표의 마지막 해) 예상 평가액 */}
      <Card>
        {view.hero ? (
          <>
            <View style={s.heroHead}>
              <Text style={[s.label, { color: t.sub, flexShrink: 1 }]}>
                {view.hero.year}년 말{view.hero.age != null ? ` (${view.hero.age}세)` : ''} {view.hero.projected ? '예상 ' : ''}평가액
              </Text>
              {view.hero.wdPrev ? <Text style={[s.wdTag, { color: '#b45309', backgroundColor: '#fef3c7' }]} numberOfLines={1}>🏁 인출 직전</Text> : null}
            </View>
            <Text style={[s.big, { color: t.text }]} adjustsFontSizeToFit numberOfLines={1}>{won(Math.round(view.hero.ev))}<Text style={[s.unit, { color: t.sub }]}> 원</Text></Text>
            <View style={s.chips}>
              <Text style={[s.chip, { color: t.text, backgroundColor: t.chip }]}>원금 {eok(view.hero.prin)}</Text>
              <Text style={[s.chip, { color: signColor(t, view.hero.ev - view.hero.prin), backgroundColor: t.chip }]}>수익 {signedEok(view.hero.ev - view.hero.prin)}</Text>
              {view.hero.curYearEv != null ? <Text style={[s.chip, { color: t.text, backgroundColor: t.chip }]}>올해 말 {eok(view.hero.curYearEv)}</Text> : null}
            </View>
          </>
        ) : <Text style={[s.label, { color: t.sub }]}>계좌기록이나 적립 계획이 있으면 예상 평가액을 보여드려요.</Text>}

        <View style={[s.rateBox, { borderTopColor: t.line }]}>
          <View style={s.rateLine}>
            <Text style={[s.small, { color: t.sub, flexShrink: 1 }]}>적립 끝</Text>
            <Text style={[s.rateVal, { color: t.text }]} numberOfLines={1}>{view.planEnd ? `${view.planEnd.year}년${view.planEnd.age != null ? ` (${view.planEnd.age}세)` : ''}` : '계획 없음'}</Text>
          </View>
          <View style={[s.rateLine, { marginTop: 10 }]}>
            <Text style={[s.small, { color: t.sub, flexShrink: 1 }]}>적립하는 동안 수익률</Text>
            <View style={[s.rateSeg, { backgroundColor: t.chip }]}>
              <Pressable onPress={() => { tap(); if (view.projRate.mode === 'xirr') saveRate({ projRateMode: 'input' }); else setRateEdit(String(view.projRate.input)); }}
                style={[s.rateBtn, view.projRate.mode === 'input' && { backgroundColor: t.card }]}>
                <Text style={[s.rateBtnText, { color: view.projRate.mode === 'input' ? t.text : t.sub }]}>입력 {view.projRate.input}%{view.projRate.mode === 'input' ? ' ✎' : ''}</Text>
              </Pressable>
              <Pressable disabled={!view.projRate.xirr?.ok}
                onPress={() => { tap(); if (view.projRate.mode !== 'xirr') saveRate({ projRateMode: 'xirr' }); }}
                style={[s.rateBtn, view.projRate.mode === 'xirr' && { backgroundColor: t.card }, !view.projRate.xirr?.ok && { opacity: 0.45 }]}>
                <Text style={[s.rateBtnText, { color: view.projRate.mode === 'xirr' ? t.text : t.sub }]}>실적 {view.projRate.xirr ? `${view.projRate.xirr.pct}%` : '-'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
        {rateEdit != null ? (
          <View style={s.rateEditRow}>
            <TextInput value={rateEdit} onChangeText={(v) => setRateEdit(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" autoFocus
              style={[s.rateInput, { color: t.text, borderColor: t.line, backgroundColor: t.bg }]} />
            <Text style={[s.small, { color: t.sub }]}>%/년</Text>
            <View style={{ flex: 1 }} />
            <Pressable onPress={() => setRateEdit(null)} hitSlop={8}><Text style={[s.link, { color: t.sub }]}>취소</Text></Pressable>
            <Pressable disabled={busy} onPress={() => { const r = Number(rateEdit); if (isFinite(r) && r >= 0 && r <= 50) saveRate({ projRate: r }); else Alert.alert('0~50 사이로 입력해 주세요'); }} hitSlop={8}>
              {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.link, { color: t.accent, fontWeight: '700' }]}>저장</Text>}
            </Pressable>
          </View>
        ) : view.projRate.xirr && !view.projRate.xirr.ok ? (
          <Text style={[s.note, { color: t.sub }]}>실적 XIRR 은 입출금 기록이 5년 이상일 때 쓸 수 있어요 (지금 {view.projRate.xirr.years}년)</Text>
        ) : null}
      </Card>

      {/* 계좌 적립 계획 */}
      <SectionTitle right={
        <Pressable onPress={() => { tap(); setSheet({ plan: null }); }} style={[s.addBtn, { backgroundColor: t.accent }]}>
          <Text style={s.addText}>＋ 추가</Text>
        </Pressable>
      }>계좌 적립 계획</SectionTitle>
      <Card>
        {!view.plans.list.length && !view.plans.retire.length ? (
          <Text style={[s.empty, { color: t.sub }]}>아직 적립 계획이 없어요.{'\n'}＋ 추가로 계좌별 매월·매년 적립을 등록하면 앞으로 쌓일 금액과 예상 평가액을 보여드려요.</Text>
        ) : (
          <>
            <View style={s.tiles}>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>매월 적립</Text>
                <Text style={[s.tileV, { color: t.text }]}>{manStr(sum.perMonth)}</Text>
                {sum.perYear > 0 ? <Text style={[s.tileSub, { color: t.sub }]}>+ 연 {manStr(sum.perYear)}</Text> : null}
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>올해 남은</Text>
                <Text style={[s.tileV, { color: t.text }]}>{manStr(sum.thisYear)}</Text>
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>앞으로 총</Text>
                <Text style={[s.tileV, { color: t.text }]}>{manStr(sum.total)}</Text>
                {sum.anseTot > 0 ? <Text style={[s.tileSub, { color: t.sub }]}>안세공 {manStr(sum.anseTot)}</Text>
                  : sum.firstYear && sum.endYear ? <Text style={[s.tileSub, { color: t.sub }]}>{sum.firstYear === sum.endYear ? `${sum.firstYear}년` : `${sum.firstYear}~${sum.endYear}년`}</Text> : null}
              </View>
            </View>

            {sum.total > 0 && byAcc.length ? (
              <>
                <Text style={[s.cardTitle, { color: t.text }]}>연도별 적립 금액</Text>
                <PlanBars years={sum.years} byAcc={byAcc} colors={colors} selected={ys} onSelect={setPlanSel} t={t} />
                {/* 그래프 값 정보는 그래프 카드 안에 */}
                <View style={[s.info, { backgroundColor: t.chip }]}>
                  <View style={s.infoHead}>
                    <Text style={[s.infoTitle, { color: t.text }]}>{sum.years[ys]}년{sum.years[ys] === cy ? ' (남은)' : ''}</Text>
                    <Text style={[s.infoTitle, { color: t.text }]}>{manStr(byAcc.reduce((a, [, v]) => a + v[ys], 0))}원</Text>
                  </View>
                  {byAcc.filter(([, v]) => v[ys] > 0).map(([id, v]) => (
                    <View key={id} style={s.kv}>
                      <View style={s.leg}><View style={[s.dot, { backgroundColor: colors[id] }]} /><Text style={[s.k, { color: t.sub }]}>{accName(id, settings)}</Text></View>
                      <Text style={[s.v, { color: t.text }]}>{manStr(v[ys])}</Text>
                    </View>
                  ))}
                  <View style={s.kv}>
                    <View style={s.leg}><View style={[s.dot, { backgroundColor: CUM_COLOR }]} /><Text style={[s.k, { color: t.sub }]}>누적</Text></View>
                    <Text style={[s.v, { color: t.text }]}>{manStr(cum[ys])}</Text>
                  </View>
                </View>
                {sum.cutNote && sum.wdCut ? <Text style={[s.note, { color: t.sub }]}>※ 인출 시작({sum.wdCut}년)부터는 적립하지 않는 것으로 계산</Text> : null}
              </>
            ) : null}
          </>
        )}
      </Card>

      {groups.map((g) => (
        <Card key={g.id} style={{ paddingVertical: 6 }}>
          <View style={s.accHead}>
            <View style={s.leg}><View style={[s.dot, { backgroundColor: colors[g.id] ?? t.sub }]} /><Text style={[s.accName, { color: t.text }]}>{accName(g.id, settings)}</Text></View>
            <Text style={[s.small, { color: t.sub }]}>{(() => { const l = g.plans.reduce((a, p) => a + p.left, 0); return l > 0 ? `남은 ${l.toLocaleString('ko-KR')}만` : g.retire ? '자동 적립' : '남은 적립 없음'; })()}</Text>
          </View>
          {g.retire ? (
            <View style={[s.planRow, { borderTopColor: t.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.planAmt, { color: t.text }]}>{manStr(g.retire.totalDep)} <Text style={[s.small, { color: t.sub }]}>예정</Text></Text>
                <Text style={[s.planSub, { color: t.sub }]}>🏢 {g.retire.text}</Text>
                <Text style={[s.planNote, { color: t.accent }]}>퇴직연금 자동 적립 · 설정은 웹 연간계획에서</Text>
              </View>
            </View>
          ) : null}
          {g.plans.map((p) => (
            <Pressable key={p.id} onPress={() => { tap(); setSheet({ plan: p }); }} style={[s.planRow, { borderTopColor: t.line }]}>
              <View style={{ flex: 1 }}>
                <View style={s.planTop}>
                  <Text style={[s.planAmt, { color: t.text }]}>{p.monthlyAmt.toLocaleString('ko-KR')}<Text style={[s.small, { color: t.sub }]}>만/{p.frequency === 'annual' ? '연' : '월'}</Text></Text>
                  <Text style={[s.planSub, { color: t.sub }]}>{ym(p.startYear, p.startMonth)} ~ {ym(p.endYear, p.endMonth)}</Text>
                </View>
                {(p.frequency === 'annual' || p.monthlyAnse > 0) ? (
                  <Text style={[s.planSub, { color: t.sub }]}>
                    {[p.frequency === 'annual' ? (p.annualJan1 ? '매년 1월 1일' : `매년 ${p.startMonth}월`) : '', p.monthlyAnse > 0 ? `안세공 ${p.monthlyAnse.toLocaleString('ko-KR')}만` : ''].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
                <View style={[s.prog, { backgroundColor: t.chip }]}><View style={{ width: `${p.progress}%`, height: '100%', backgroundColor: p.color, borderRadius: 3 }} /></View>
                <Text style={[s.planSub, { color: t.sub }]}>지금까지 {p.done.toLocaleString('ko-KR')}만 · 앞으로 {p.left.toLocaleString('ko-KR')}만</Text>
                {p.cut ? <Text style={[s.planNote, { color: p.cut.ok ? t.accent : '#b45309' }]}>{p.cut.ok ? '▶' : '⏸'} {p.cut.text}</Text> : null}
                {p.isa ? <Text style={[s.planNote, { color: '#7c3aed' }]}>🔁 {p.isa}</Text> : null}
              </View>
              <Text style={[s.chev, { color: t.sub }]}>›</Text>
            </Pressable>
          ))}
        </Card>
      ))}

      {/* 원금·평가액 추이 */}
      <SectionTitle>평가액·원금 추이</SectionTitle>
      <Card>
        <LineChart xs={years} selected={ySel} onSelect={setYearSel}
          series={[
            { values: view.chart.prin.map((v) => v * M), color: PRIN_COLOR, dashed: true, width: 2 },
            { values: view.chart.ev.map((v, i) => v ?? view.chart.prin[i] * M), color: EV_COLOR },
          ]} />
        <View style={s.legend}>
          <View style={s.leg}><View style={[s.dot, { backgroundColor: EV_COLOR }]} /><Text style={[s.small, { color: t.sub }]}>평가액</Text></View>
          <View style={s.leg}><View style={[s.dot, { backgroundColor: PRIN_COLOR }]} /><Text style={[s.small, { color: t.sub }]}>원금</Text></View>
          <Text style={[s.small, { color: t.sub }]}>{view.lastRecYear + 1}년부터 예상</Text>
        </View>
        <Text style={[s.small, { color: t.sub, marginTop: 10 }]}>연간 이익률</Text>
        <RateBars years={years} rate={view.chart.rate} lastRecYear={view.lastRecYear} selected={ySel} onSelect={setYearSel} t={t} />
        {/* 그래프 값 정보는 그래프 카드 안에 */}
        {tSel ? (
          <View style={[s.info, { backgroundColor: t.chip }]}>
            <View style={s.infoHead}>
              <Text style={[s.infoTitle, { color: t.text }]}>{years[ySel]}년{isProj(years[ySel]) ? ' (예상)' : years[ySel] === cy ? ' (현재)' : ''}{wdFlag(years[ySel])}</Text>
              <Text style={[s.infoTitle, { color: t.text }]}>{tSel.ev != null ? eok(tSel.ev) : '-'}</Text>
            </View>
            <Row k="원금" v={eok(tSel.prin * M)} t={t} />
            <Row k="누적 수익" v={tSel.cumProfit == null ? '-' : `${signedEok(tSel.cumProfit * M)} (${ratePct(tSel.cumRate)})`} color={tSel.cumProfit == null ? t.sub : signColor(t, tSel.cumProfit)} t={t} />
            <Row k="그해 수익" v={tSel.profit == null ? '-' : signedEok(tSel.profit * M)} color={tSel.profit == null ? t.sub : signColor(t, tSel.profit)} t={t} />
            <Row k="연간 이익률" v={ratePct(view.chart.rate[ySel])} color={view.chart.rate[ySel] == null ? t.sub : signColor(t, view.chart.rate[ySel]!)} t={t} />
          </View>
        ) : null}
      </Card>

      {/* 연간 기록 및 계획 — 연도별(누르면 계좌별 자세히) */}
      <SectionTitle>연간 기록 및 계획</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {years.map((y, i) => [y, i] as const).reverse().map(([y, i]) => {
          const tot = view.totals[i];
          const on = open === i;
          const proj = isProj(y);
          return (
            <View key={y} style={i !== years.length - 1 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line } : null}>
              <Pressable onPress={() => { tap(); setOpen(on ? null : i); setYearSel(i); }} style={s.yRow}>
                <View style={{ width: 76 }}>
                  <Text style={[s.yTitle, { color: y === cy ? t.accent : t.text }]}>{y}{wdFlag(y)}</Text>
                  {proj ? <Text style={[s.badge, { color: '#6d28d9', backgroundColor: '#ede9fe' }]}>예상</Text> : y === cy ? <Text style={[s.badge, { color: t.accent, backgroundColor: t.accentSoft }]}>현재</Text> : null}
                </View>
                <View style={s.yCol}>
                  <Text style={[s.yNum, { color: proj ? '#6d28d9' : t.text }]}>{tot.ev != null ? eok(tot.ev) : '-'}</Text>
                  <Text style={[s.ySub, { color: t.sub }]}>원금 {eok(tot.prin * M)}{tot.planRem >= 0.5 ? ` +${eok(tot.planRem * M)}` : ''}</Text>
                </View>
                <View style={s.yCol}>
                  <Text style={[s.yNum, { color: tot.profit == null ? t.sub : signColor(t, tot.profit) }]}>{tot.profit == null ? '-' : signedEok(tot.profit * M)}</Text>
                  <Text style={[s.ySub, { color: tot.rate == null ? t.sub : signColor(t, tot.rate) }]}>{ratePct(tot.rate)}</Text>
                </View>
                <Text style={[s.chev, { color: t.sub, transform: [{ rotate: on ? '90deg' : '0deg' }] }]}>›</Text>
              </Pressable>
              {on ? <YearDetail view={view} i={i} t={t} settings={settings} /> : null}
            </View>
          );
        })}
      </Card>
      <Text style={[s.foot, { color: t.sub }]}>올해 원금 옆 +금액은 올해 남은 계획 입금이에요. 예상 칸은 적립 계획과 적립시 수익률({view.projRate.pct}%)로 계산해요.</Text>

      <PlanSheet visible={!!sheet} plan={sheet?.plan ?? null} accIds={accIds} settings={settings} onClose={() => setSheet(null)} onSaved={afterSave} />
    </ScrollView>
  );
}

// 한 해 자세히 — 합계 + 사람별·계좌별 평가액·원금(퇴직금)·안세공·세공·당해/누적수익
function YearDetail({ view, i, t, settings }: { view: AnnualView; i: number; t: Theme; settings: Parameters<typeof accName>[1] }) {
  const tot: AnnualTotal = view.totals[i];
  const cell = (c: AnnualCell, kind: string) => {
    const lines: [string, string, string?][] = [];
    lines.push([kind === 'dc' ? '퇴직금' : '원금', eok((kind === 'dc' ? c.retire : c.prin) * M)]);
    if (kind === 'pen' || kind === 'group') {
      if (c.anse >= 0.5) lines.push(['안세공', eok(c.anse * M)]);
      if (c.segong >= 0.5) lines.push(['세공', eok(c.segong * M)]);
      if (kind === 'group' && c.retire >= 0.5) lines.push(['퇴직금', eok(c.retire * M)]);
    }
    if (c.yearly != null) lines.push(['그해 수익', signedEok(c.yearly * M), signColor(t, c.yearly)]);
    if (c.cum != null) lines.push(['누적 수익', signedEok(c.cum * M), signColor(t, c.cum)]);
    return lines;
  };
  const title = (r: AnnualView['rows'][number]) => (r.kind === 'group' ? `${r.who === 'wife' ? (settings?.wifeTitle || '배우자') : '나'} 연금 합계` : r.name || accName(r.id, settings));
  return (
    <View style={[s.detail, { backgroundColor: t.chip }]}>
      <Row k="원금 증가" v={tot.prinInc == null ? '-' : signedEok(tot.prinInc * M)} t={t} small />
      <Row k="안세공 · 세공" v={`${eok(tot.anse * M)} · ${eok(tot.segong * M)}`} t={t} small />
      <Row k="평가액 증가" v={tot.inc == null ? '-' : signedEok(tot.inc * M)} color={tot.inc == null ? t.sub : signColor(t, tot.inc)} t={t} small />
      <Row k="누적 이익" v={tot.cumProfit == null ? '-' : `${signedEok(tot.cumProfit * M)} (${ratePct(tot.cumRate)})`} color={tot.cumProfit == null ? t.sub : signColor(t, tot.cumProfit)} t={t} small />
      {view.rows.map((r) => {
        const c = r.cells[i];
        if (r.kind !== 'group' && c.ev == null && Math.abs(c.prin) < 0.5) return null;
        return (
          <View key={r.id} style={[s.accBox, { backgroundColor: t.card }, r.kind === 'group' && { borderWidth: 1, borderColor: t.line }]}>
            <View style={s.kv}>
              <Text style={[s.accTitle, { color: t.text }]}>{title(r)}</Text>
              <Text style={[s.accTitle, { color: t.text }]}>{c.ev != null ? eok(c.ev) : '-'}</Text>
            </View>
            {cell(c, r.kind).map(([k, v, col]) => <Row key={k} k={k} v={v} color={col} t={t} small />)}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '600' },
  big: { fontSize: 32, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 18, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { fontSize: 13, fontWeight: '700', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden' },
  small: { fontSize: 12.5 },
  note: { fontSize: 12.5, marginTop: 8, lineHeight: 18 },
  heroHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  wdTag: { fontSize: 12.5, fontWeight: '700', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  rateBox: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  rateLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  rateVal: { fontSize: 15, fontWeight: '700' },
  rateSeg: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  rateBtn: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  rateBtnText: { fontSize: 13.5, fontWeight: '700' },
  rateEditRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  rateInput: { width: 80, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, fontWeight: '700' },
  link: { fontSize: 15 },
  addBtn: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  addText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  empty: { fontSize: 14, lineHeight: 21 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1 },
  tileV: { fontSize: 19, fontWeight: '800', marginTop: 3 },
  tileSub: { fontSize: 12, marginTop: 2 },
  cardTitle: { fontSize: 15, fontWeight: '700', marginTop: 16, marginBottom: 10 },
  axis: { position: 'absolute', width: 34, marginLeft: -17, textAlign: 'center', fontSize: 11 },
  info: { borderRadius: 12, padding: 12, marginTop: 10, gap: 6 },
  infoHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  infoTitle: { fontSize: 15, fontWeight: '800' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  k: { fontSize: 13.5 },
  v: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  kSmall: { fontSize: 12.5 },
  vSmall: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  leg: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  legend: { flexDirection: 'row', gap: 14, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' },
  accHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  accName: { fontSize: 15, fontWeight: '700' },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth },
  planTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  planAmt: { fontSize: 17, fontWeight: '800' },
  planSub: { fontSize: 12.5, marginTop: 3 },
  planNote: { fontSize: 12.5, marginTop: 4, fontWeight: '600' },
  prog: { height: 6, borderRadius: 3, marginTop: 7, overflow: 'hidden' },
  chev: { fontSize: 22, fontWeight: '300', width: 14, textAlign: 'center' },
  yRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12 },
  yTitle: { fontSize: 16, fontWeight: '800' },
  badge: { alignSelf: 'flex-start', fontSize: 11, fontWeight: '700', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginTop: 3, overflow: 'hidden' },
  yCol: { flex: 1, alignItems: 'flex-end' },
  yNum: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  ySub: { fontSize: 12, marginTop: 2, fontVariant: ['tabular-nums'] },
  detail: { borderRadius: 12, padding: 12, marginBottom: 12, gap: 6 },
  accBox: { borderRadius: 10, padding: 10, gap: 4, marginTop: 6 },
  accTitle: { fontSize: 14, fontWeight: '700' },
  foot: { fontSize: 12, marginHorizontal: 20, marginTop: 4, lineHeight: 17 },
});
