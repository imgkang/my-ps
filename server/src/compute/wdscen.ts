// 인출계획 시나리오 — 웹 loadWdScenario·_wdWriteScenario·_wdcRunOne·_wdcInputs 를 서버로.
//   시나리오는 번들 mypm.wdScenarios(웹 localStorage 'mypm_wdScenarios' 와 같은 목록)에 저장된다.
//   각 항목: { name, savedAt:'M/D', wdPlan, appSettings, annualPlan, metrics }
//   불러오기는 '가정'만 바꾼다 — 생년·배우자·사용 계좌 같은 사실 정보는 현재 값 유지.
import { accNameOf, type AnnualCtx } from './annual.js';
import { simulateWithdrawalWithDrain, type WithdrawalResult } from './withdrawal.js';
import { buildWdInput, normSettings, normWdPlan, wdEndAge, wdMetrics, type WdMetrics } from './wdplan.js';

const clone = <T>(v: T): T => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

export function scenarioList(mypm: any): any[] {
  return Array.isArray(mypm?.wdScenarios) ? mypm.wdScenarios : [];
}

/** 시나리오의 설정 중 가정 항목(연금 수령·주택연금·건보·퇴직소득세율)만 현재 설정에 적용 (웹 _applyScenarioAssumptions) */
export function applyAssumptions(as: any, sa: any) {
  for (const who of ['my', 'wife']) {
    const src = sa?.[who];
    if (!src || !as[who]) continue;
    for (const k of ['np', 'gp', 'sp']) if (src[k] && typeof src[k] === 'object') as[who][k] = { ...(as[who][k] || {}), ...clone(src[k]) };
    if (src.retireTaxRate != null) as[who].retireTaxRate = src.retireTaxRate;
  }
  if (sa?.housing && typeof sa.housing === 'object') as.housing = clone(sa.housing);
  if (sa?.health && typeof sa.health === 'object') as.health = { ...(as.health || {}), ...clone(sa.health) };
}

/** 시나리오를 적용한 mypm 사본 (저장하지 않음). 적립계획이 없는 예전 저장본은 현재 적립계획 유지 */
export function scenarioMypm(mypm: any, sc: any, cy: number): any {
  const as = clone(mypm?.appSettings || {});
  if (sc?.appSettings) applyAssumptions(as, sc.appSettings);
  const base = sc?.wdPlan ? clone(sc.wdPlan) : sc?.settings ? { ...clone(mypm?.wdPlan || {}), ...clone(sc.settings) } : clone(mypm?.wdPlan || {});
  const wd = normWdPlan(base, cy);
  wd.myBirthYear = as.myBirthYear; wd.myBirthMonth = as.myBirthMonth;
  wd.wifeBirthYear = as.wifeBirthYear; wd.wifeBirthMonth = as.wifeBirthMonth;
  let ap = mypm?.annualPlan;
  if (sc?.annualPlan && typeof sc.annualPlan === 'object') {
    ap = clone(sc.annualPlan);
    if (!Array.isArray(ap.monthlyPlans)) ap.monthlyPlans = [];
  }
  return { ...mypm, appSettings: as, wdPlan: wd, annualPlan: ap };
}

/** 웹 computeWdMetrics 와 같은 이름의 지표 — 시나리오 목록·웹 시나리오 표가 그대로 읽는다 */
export function scenarioMetrics(m: WdMetrics): any {
  return {
    totalWithdraw: m.totalWithdraw, totalTax: m.totalTax, totalTarget: 0, finalBalance: m.finalBalance, pvBalance: m.pvBalance,
    score: m.totalWithdraw + m.finalBalance - m.totalTax,
    survivabilityScore: m.survivalAge, monthlyNetManwon: m.monthlyNetManwon, minMonthlyNetManwon: m.minMonthlyNetManwon,
    effectiveTaxRate: m.effectiveTaxRate, depletedYear: m.depletedYear, depletedEarly: m.depletedEarly, survivalAge: m.survivalAge,
    lastPrivPV: m.lastPrivPV, unmetPV: m.unmetPV, scoreV: 4, gapFrom: m.gapFrom, gapTo: m.gapTo,
    myDryYear: m.myDryYear, wifeDryYear: m.wifeDryYear, endAge: m.endAge,
    healthAvgM: m.health?.avg ?? 0, taxAvgM: m.tax?.avg ?? 0,
  };
}

/** 지금 설정(mypm)으로 계산한 지표 — 저장용 */
export function metricsFor(ctx: AnnualCtx, mypm: any): any | null {
  const cy = ctx.cy;
  const wp = normWdPlan(mypm?.wdPlan, cy);
  const b = buildWdInput(ctx, mypm, wp);
  if (!b) return null;
  try { return scenarioMetrics(wdMetrics(simulateWithdrawalWithDrain(b.input), wp, normSettings(mypm?.appSettings, cy), cy)); }
  catch { return null; }
}

// ── 비교 ──
export interface CmpRun {
  m: { monthlyNetManwon: number; minMonthlyNetManwon: number; pvBalance: number; finalBalance: number; effectiveTaxRate: number;
       depletedYear: number | null; survivalAge: number | null };
  endAge: number; rate: number; hasDrain: boolean;
}
export interface CmpResult extends CmpRun {
  hasPlan: boolean;
  years: number[];
  net: number[]; tax: number[]; hlt: number[]; bal: number[];   // 오늘 돈 가치: 세후 월(만원), 세금 월(만원, 건보 제외), 건보료 월(만원), 잔액(억)
  netPV: number; netNom: number; taxPV: number; taxNom: number; minYr: number | null; minM: number;
  inputs: [string, string][];
}

function inputsOf(ctx: AnnualCtx, mypm: any, wp: any, cy: number): [string, string][] {
  const s = normSettings(mypm?.appSettings, cy);
  const by = Number(s.myBirthYear) || 0;
  const age = (y: number) => (by > 0 && y ? ` (${y - by}세)` : '');
  const f = (v: any) => Math.round(Number(v) || 0).toLocaleString('ko-KR');
  const ps = (wp.periods || []).slice().sort((a: any, b: any) => (a.startYear || 0) - (b.startYear || 0));
  const start = ps[0]?.startYear || wp.startYear;
  const pDesc = ps.map((p: any) => {
    const amt = p.type === 'drain' ? '소진 최대' : p.type === 'pct' ? `잔액의 ${p.pct || 4}%` : `월 ${f(p.totalAmount)}만${p.type === 'nominal' ? '(명목)' : ''}`;
    return `${p.startYear}~ ${amt}`;
  }).join('\n') || '-';
  const np = (who: string) => { const n = s[who]?.np; return n && n.use !== false && n.monthlyManwon ? `${n.startYear || '-'}년~ 월 ${f(n.monthlyManwon)}만` : '없음'; };
  const hs = s.housing;
  const live = ctx.plans.filter((p) => (p.monthlyAmt || 0) > 0 && (Number(p.endYear) || 0) >= cy && (p.startYear || 0) < ctx.planCutoffFor(p));
  const planEnd = live.length ? Math.max(...live.map((p) => Math.min(Number(p.endYear) || 0, ctx.planCutoffFor(p) - 1))) : 0;
  const byAcc: Record<string, number> = {};
  live.forEach((p) => { byAcc[p.accId] = (byAcc[p.accId] || 0) + (p.monthlyAmt || 0); });
  const planDesc = live.length
    ? `월 ${f(Object.values(byAcc).reduce((a, b) => a + b, 0))}만 · ${planEnd}년까지\n${Object.entries(byAcc).map(([id, v]) => `${accNameOf(id, s)} ${f(v)}`).join(', ')}`
    : '없음';
  const rows: [string, string][] = [
    ['인출 시작', start ? `${start}년${age(start)}` : '-'],
    ['인출 방식', pDesc],
    ['계산 종료 나이', `${wdEndAge(wp)}세`],
    ['예상 수익률', `${wp.returnRate ?? '-'}%`],
    ['물가상승률', `${wp.inflation ?? '-'}%`],
    ['국민연금(본인)', np('my')],
  ];
  if (s.hasWife) rows.push([`국민연금(${s.wifeTitle || '배우자'})`, np('wife')]);
  rows.push(['주택연금', hs?.use ? `${hs.startYear || '-'}년~ 월 ${f(hs.monthlyManwon)}만` : '없음']);
  rows.push(['앞으로 적립', planDesc]);
  return rows;
}

function simOf(ctx: AnnualCtx, mypm: any, wp: any): WithdrawalResult | null {
  const b = buildWdInput(ctx, mypm, wp);
  if (!b) return null;
  try { return simulateWithdrawalWithDrain(b.input); } catch { return null; }
}
function runBrief(sim: WithdrawalResult, wp: any, s: any, cy: number): CmpRun {
  const m = wdMetrics(sim, wp, s, cy);
  return {
    m: { monthlyNetManwon: m.monthlyNetManwon, minMonthlyNetManwon: m.minMonthlyNetManwon, pvBalance: m.pvBalance, finalBalance: m.finalBalance,
         effectiveTaxRate: m.effectiveTaxRate, depletedYear: m.depletedYear, survivalAge: m.survivalAge },
    endAge: wdEndAge(wp), rate: Number(wp.returnRate) || 0, hasDrain: (wp.periods || []).some((p: any) => p.type === 'drain'),
  };
}

export const STRESS = [-1, -2, 1, 2];

/** 한 시나리오(또는 현재 설정)를 계산: 기본 + 수익률 ±1·±2%p (웹 _wdcRunOne·runWdCompare) */
export function compareOne(ctx: AnnualCtx, mypm: any, opts: { endAge?: number | null; hasPlan: boolean }):
  { r: CmpResult; stress: Record<string, CmpRun | null> } | null {
  const cy = ctx.cy;
  const s = normSettings(mypm?.appSettings, cy);
  const wp = normWdPlan(mypm?.wdPlan, cy);
  if (opts.endAge) wp.endAge = opts.endAge;
  const sim = simOf(ctx, mypm, wp);
  if (!sim) return null;
  const base = runBrief(sim, wp, s, cy);
  const inf = (wp.inflation || 2.2) / 100;
  const ys = sim.years.filter((yr) => sim.balances[yr] !== null && sim.summary[yr]);
  const disc = (yr: number) => Math.pow(1 + inf, yr - cy);
  const net: number[] = [], tax: number[] = [], hlt: number[] = [], bal: number[] = [];
  let netPV = 0, netNom = 0, taxPV = 0, taxNom = 0, minV = Infinity, minYr: number | null = null;
  for (const yr of ys) {
    const sm = sim.summary[yr];
    const n = (sm.totalInc - sm.totalTax) / disc(yr);
    netPV += n; netNom += (sm.totalInc - sm.totalTax) || 0; taxPV += (sm.totalTax || 0) / disc(yr); taxNom += sm.totalTax || 0;
    net.push(Math.round(n / 12 / 10000));
    tax.push(Math.round(((sm.pensionTax || 0) + (sm.retireTax || 0) + (sm.npTax || 0)) / disc(yr) / 12 / 1000) / 10);
    hlt.push(Math.round((sm.healthIns || 0) / disc(yr) / 12 / 1000) / 10);
    if (n < minV) { minV = n; minYr = yr; }
    bal.push(Math.round(sim.allAccIds.reduce((a, id) => a + ((sim.balances[yr] as any)?.[id]?.total || 0), 0) / disc(yr) / 1e6) / 100);
  }
  const r: CmpResult = {
    ...base, hasPlan: opts.hasPlan, years: ys, net, tax, hlt, bal,
    netPV: Math.round(netPV), netNom: Math.round(netNom), taxPV: Math.round(taxPV), taxNom: Math.round(taxNom),
    minYr, minM: isFinite(minV) ? Math.round(minV / 12 / 10000) : 0,
    inputs: inputsOf(ctx, mypm, wp, cy),
  };
  const stress: Record<string, CmpRun | null> = {};
  for (const d of STRESS) {
    const w2 = { ...wp, returnRate: Math.max(0, (Number(wp.returnRate) || 4) + d) };
    const s2 = simOf(ctx, mypm, w2);
    stress[String(d)] = s2 ? runBrief(s2, w2, s, cy) : null;
  }
  return { r, stress };
}
