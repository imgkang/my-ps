// 인출계획 — 시뮬레이션 입력(계좌별 시작 잔액·적립 스케줄·연금 설정) 만들기와 결과 요약. 서버 전용(독점 로직).
// index.html 의 computeWithdrawalSim(데이터 수집 부분)·computeWdMetrics·_wdUpdateShortfall·
// _wdTaxStats·_wdHealthStats·_healthCfg 를 그대로 이식. 투영 자체는 compute/withdrawal.ts.
//
// 웹은 전역 상태(wdPlan·appSettings·wdConsolidated …)를 쓰지만 여기서는 AnnualCtx(연간계획 계산)와
// 정리한 설정(normWdPlan·normSettings)을 받아 계산한다.
// ⚠️ 이 계산식은 클라이언트로 노출되어선 안 된다(알고리즘 숨김 목적).
import { AnnualCtx, accNameOf as accNameOf2, isIsaAcc, isWifeAcc, wdPersonStartYears } from './annual.js';
import {
  simulateWithdrawalWithDrain, type AccState, type DepositPlanEntry, type WithdrawalInput, type WithdrawalResult,
} from './withdrawal.js';

const MY_ACC_IDS = ['dc', 'pension1', 'pension2', 'irp', 'isa'];
const WIFE_ACC_IDS = ['wife_dc', 'wife_pension1', 'wife_pension2', 'wife_irp', 'wife_isa'];
const DC_ACC_IDS = new Set(['dc', 'wife_dc']);
const ZERO: AccState = { anse: 0, dcPrincipal: 0, regular: 0, total: 0 };
const M = 1_000_000;

// ── 설정 정리 (웹 getWdDefaults/loadWdPlan, getDefaultAppSettings/_deepMergePersonCfg) ──
export function wdDefaults(cy: number) {
  return {
    _v2: true,
    startYear: cy + 2, retireAge: 60, annualTarget: 80,
    inflation: 2.2, returnRate: 4.0,
    retireTaxRate: 12, pensionTaxRateU70: 5.5, pensionTaxRate7080: 4.4, pensionTaxRateO80: 3.3, npTaxRate: 4, excessPensionTaxRate: 16.5,
    pensionBenefit10y: 70, pensionBenefit20y: 60, pensionBenefit30y: 50,
    myNPStartYear: cy + 7, myNPStartMonth: 1, myNPMonthly: 100, myNPDelay: 0,
    wifeNPStartYear: cy + 9, wifeNPStartMonth: 1, wifeNPMonthly: 100, wifeNPDelay: 0,
    basicWithdraw: 15,
    targetStartYear: cy + 7, wifeFixWithdraw: 0,
    myBirthYear: 0, myBirthMonth: 1, wifeBirthYear: 0, wifeBirthMonth: 1,
    method: 0, method1StartYear: 0, method1MyRatio: 50, endAge: 95,
    annualTargetType: 'fixed', withdrawalPct: 4, pctPublicMode: 'deduct',
    // 처음 기본: 계산 종료까지 계좌를 다 쓰는 「최대 소진」 구간 하나 (웹 getWdDefaults 와 같게)
    periods: [
      { startYear: cy + 2, type: 'drain', totalAmount: 0, myAmount: 0, wifeAmount: 0, wifeContrib: 'ratio', wifeRatio: 50, pct: 4, publicPensionMode: 'include', _v2: true },
    ],
  } as any;
}
/** 저장된 wdPlan + 기본값. 구버전(만원/년 → 만원/월)·구간 없는 옛 형식도 웹과 같이 바꿔 읽는다 */
export function normWdPlan(raw: any, cy: number): any {
  const data = { ...wdDefaults(cy), ...(raw && typeof raw === 'object' ? raw : {}) };
  if (!data._v2) {
    const mig = (v: any) => Math.round((Number(v) || 0) * 1_000_000 / 120_000);
    data.periods = (Array.isArray(data.periods) ? data.periods : []).map((p: any) => ({
      ...p, totalAmount: mig(p.totalAmount), wifeAmount: mig(p.wifeAmount), myAmount: mig(p.myAmount), _v2: true }));
    data._v2 = true;
  }
  if (!Array.isArray(data.periods) || !data.periods.length) {
    const periodStart = data.method === 1 ? (data.method1StartYear || data.startYear) : (data.targetStartYear || data.startYear);
    const amt = Math.round((data.annualTarget || 80) * 1_000_000 / 120_000);
    data.periods = [{ startYear: periodStart, endYear: 2080, type: data.annualTargetType || 'fixed', totalAmount: amt, myAmount: amt,
      wifeAmount: data.method === 1 ? amt : 0, wifeContrib: data.method === 1 ? 'ratio' : 'topup',
      wifeRatio: data.method === 1 ? 100 - (data.method1MyRatio ?? 50) : 50, pct: data.withdrawalPct || 4, _v2: true }];
    if (data.method === 1 && data.method1StartYear) data.startYear = data.method1StartYear;
  }
  return data;
}
function defaultPersonCfg(isWife: boolean, cy: number) {
  return {
    activeAccIds: isWife ? ['wife_pension1'] : ['pension1'], extraAccounts: [], withdrawalAccIds: [], wdStartedAccIds: [],
    np: { use: false, startYear: cy + 7, startMonth: 1, monthlyManwon: 100, delayYears: 0, earlyYears: 0 },
    gp: { use: false, startYear: cy + 7, startMonth: 1, monthlyManwon: 0, earlyYears: 0 },
    sp: { use: false, startYear: cy + 7, startMonth: 1, monthlyManwon: 0, delayYears: 0, earlyYears: 0 },
    retireTaxRate: 16.5, pensionBenefit10y: 70, pensionBenefit20y: 60, pensionBenefit30y: 50,
  } as any;
}
function mergePersonCfg(def: any, saved: any) {
  if (!saved || typeof saved !== 'object') return def;
  const r = { ...def, ...saved };
  r.np = { ...def.np, ...(saved.np || {}) };
  r.gp = { ...def.gp, ...(saved.gp || {}) };
  r.sp = { ...def.sp, ...(saved.sp || {}) };
  for (const k of ['activeAccIds', 'extraAccounts', 'withdrawalAccIds', 'wdStartedAccIds']) r[k] = Array.isArray(saved[k]) ? saved[k] : def[k];
  return r;
}
/** appSettings + 사람별 기본값 (웹 loadAppSettings 와 같은 병합) */
export function normSettings(raw: any, cy: number): any {
  const s = { ...(raw && typeof raw === 'object' ? raw : {}) };
  s.my = mergePersonCfg(defaultPersonCfg(false, cy), s.my);
  s.wife = mergePersonCfg(defaultPersonCfg(true, cy), s.wife);
  return s;
}
export const wdEndAge = (wp: any) => { const a = Math.round(Number(wp?.endAge)); return a >= 70 && a <= 120 ? a : 95; };
export const wdMaxYear = (wp: any, by: number) => (by > 0 ? by + wdEndAge(wp) : 2100);
export const wdPensionMode = (wp: any): 'include' | 'add' => (wp?.publicPensionMode || wp?.periods?.[0]?.publicPensionMode || 'include') === 'add' ? 'add' : 'include';
export function minPeriodStartYear(s: any): number | null {
  const my = Number(s.myBirthYear) || 0;
  const wife = (s.hasWife && Number(s.wifeBirthYear)) || 0;
  const by = my > 0 && wife > 0 ? Math.min(my, wife) : my > 0 ? my : wife;
  return by > 0 ? by + 55 : null;
}

// ── 건강보험료 설정 (웹 _healthCfg / _hiPropertyCalc) ──
const HI_PROP_GRADES: [number, number][] = [
  [450, 22], [900, 44], [1350, 66], [1800, 97], [2250, 122], [2700, 146], [3150, 171], [3600, 195], [4050, 219], [4500, 244],
  [5020, 268], [5590, 294], [6220, 320], [6930, 344], [7710, 365], [8590, 386], [9570, 412], [10700, 439], [11900, 465], [13300, 490],
  [14800, 516], [16400, 535], [18300, 559], [20400, 586], [22700, 611], [25300, 637], [28100, 659], [31300, 681], [34900, 706], [38800, 731],
  [43200, 757], [48100, 785], [53600, 812], [59700, 841], [66500, 881], [74000, 921], [82400, 961], [91800, 1001], [103000, 1041], [114000, 1091],
  [127000, 1141], [142000, 1191], [158000, 1241], [176000, 1291], [196000, 1341], [218000, 1391], [242000, 1451], [270000, 1511], [300000, 1571], [330000, 1641],
  [363000, 1711], [399300, 1781], [439230, 1851], [483153, 1921], [531468, 1991], [584615, 2061], [643077, 2131], [707385, 2201], [778124, 2271], [Infinity, 2341],
];
const HI_PROP_BASIC_DEDUCT = 10000;
const HI_POINT_VALUE_2026 = 211.5;
function hiPropertyCalc(p: any) {
  const hp = Number(p.housePrice) || 0;
  const oneHouse = p.oneHouse !== false;
  const ratio = !oneHouse ? 0.6 : hp <= 30000 ? 0.43 : hp <= 60000 ? 0.44 : 0.45;
  const houseBase = hp * ratio;
  const rent = (Number(p.rentDeposit) || 0) * 0.3;
  const base = houseBase + (Number(p.otherBase) || 0) + rent;
  const net = Math.max(0, base - HI_PROP_BASIC_DEDUCT - (Number(p.debt) || 0));
  let points = 0;
  if (net > 0) { const i = HI_PROP_GRADES.findIndex(([ub]) => net <= ub); points = HI_PROP_GRADES[i][1]; }
  const pv = Number(p.pointValue) || HI_POINT_VALUE_2026;
  return { houseBase, monthlyWon: Math.floor(points * pv / 10) * 10 };
}
function healthCfg(s: any) {
  const h = s.health || {};
  const prop = h.property || {};
  const pc = hiPropertyCalc(prop);
  return {
    use: h.use !== false, dependent: !!h.dependent, property: prop,
    propertyMonthlyManwon: pc.monthlyWon / 10000,
    propTaxBaseManwon: pc.houseBase + (Number(prop.otherBase) || 0),
    rate: h.rate ?? 7.19, ltcRate: h.ltcRate ?? 13.14, pubIncomeRatio: h.pubIncomeRatio ?? 50,
    minMonthlyWon: h.minMonthlyWon ?? 20160,
  };
}

// ── 인출기록(앱): mypm.wdRecords = { day, months: { 'YYYY-MM': { at, acc: { [accId]: 원 } } } } ──
export function wdRecordsOf(mypm: any): { day: number; months: Record<string, { at: string; acc: Record<string, number> }> } {
  const r = mypm?.wdRecords && typeof mypm.wdRecords === 'object' ? mypm.wdRecords : {};
  const d = Math.round(Number(r.day));
  const months: Record<string, { at: string; acc: Record<string, number> }> = {};
  for (const [k, v] of Object.entries(r.months && typeof r.months === 'object' ? r.months : {})) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(k) || !v || typeof v !== 'object') continue;
    const acc: Record<string, number> = {};
    for (const [id, a] of Object.entries((v as any).acc || {})) { const n = Number(a); if (n > 0) acc[id] = n; }
    months[k] = { at: String((v as any).at || ''), acc };
  }
  return { day: d >= 1 && d <= 28 ? d : 25, months };
}
function wdActualsOf(mypm: any): WithdrawalInput['actuals'] {
  const out: NonNullable<WithdrawalInput['actuals']> = {};
  for (const [k, v] of Object.entries(wdRecordsOf(mypm).months)) {
    const y = k.slice(0, 4);
    const e = out[y] || (out[y] = { n: 0, acc: {} });
    e.n++;
    for (const [id, a] of Object.entries(v.acc)) e.acc[id] = (e.acc[id] || 0) + a;
  }
  return Object.keys(out).length ? out : undefined;
}

// ── 시뮬레이션 입력 만들기 (웹 computeWithdrawalSim 의 데이터 수집 부분) ──
export interface AutoConsLog { pp2Ids: string[]; pp1Ids: string[]; totalAnse: number; pp2Total: number; pp1Total: number }
export interface WdBuild {
  input: WithdrawalInput;
  wp: any; s: any;
  virtualCons: boolean;                                   // 계좌통합 화면의 가상 통합 적용 중
  autoLog: { my: AutoConsLog | null; wife: AutoConsLog | null; myYear?: number; wifeYear?: number } | null;
  isaRouting: { year: number; from: string; to: string; dest: string; X: number }[];
}

function autoConsolidateForSim(nonDcIds: string[], state: Record<string, AccState>, pp1Key: string, pp2Key: string): AutoConsLog | null {
  nonDcIds = nonDcIds.filter((id) => (state[id]?.total || 0) > 0.5 || (state[id]?.anse || 0) > 0.5);
  const totalAnse = nonDcIds.reduce((s, id) => s + (state[id]?.anse || 0), 0);
  if (totalAnse <= 0) return null;
  let pp2Ids: string[] = [];
  const single = nonDcIds.find((id) => (state[id]?.total || 0) > totalAnse);
  if (single) pp2Ids = [single];
  else {
    const sorted = [...nonDcIds].sort((a, b) => (state[b]?.total || 0) - (state[a]?.total || 0));
    let running = 0;
    for (const id of sorted) { running += state[id]?.total || 0; pp2Ids.push(id); if (running > totalAnse) break; }
    if (running <= totalAnse) return null;
  }
  const pp2Total = pp2Ids.reduce((s, id) => s + (state[id]?.total || 0), 0);
  const pp1Ids = nonDcIds.filter((id) => !pp2Ids.includes(id));
  const pp1Total = pp1Ids.reduce((s, id) => s + (state[id]?.total || 0), 0);
  for (const id of nonDcIds) state[id] = { ...ZERO };
  state[pp2Key] = { anse: totalAnse, dcPrincipal: 0, regular: Math.max(0, pp2Total - totalAnse), total: pp2Total };
  state[pp1Key] = { anse: 0, dcPrincipal: 0, regular: pp1Total, total: pp1Total };
  return { pp2Ids, pp1Ids, totalAnse, pp2Total, pp1Total };
}

export function buildWdInput(ctx: AnnualCtx, mypm: any, wpIn?: any): WdBuild | null {
  const now = ctx.now;
  const cy = ctx.cy;
  const todayYear = cy;
  const todayStr = now.toISOString().slice(0, 10);
  const wp = wpIn || normWdPlan(mypm?.wdPlan, cy);
  const s = normSettings(mypm?.appSettings, cy);
  const hasWife = !!s.hasWife;
  const wdCons = mypm?.wdConsolidated && typeof mypm.wdConsolidated === 'object' ? mypm.wdConsolidated : null;
  const noIsa = (ids: string[]) => ids.filter((id) => !isIsaAcc(id, s));

  const startYear = Number(wp.startYear) || 0;
  if (!startYear) return null;
  const retireAge = wp.retireAge || 60;
  const myBirthYear = s.myBirthYear || wp.myBirthYear || 0;
  const baseDisp = myBirthYear > 0 ? myBirthYear + retireAge : startYear;
  const displayStartYear = startYear > 0 && startYear < baseDisp ? startYear : baseDisp;
  const endYear = myBirthYear > 0 ? myBirthYear + wdEndAge(wp) : startYear + (wdEndAge(wp) - retireAge);
  const years = Array.from({ length: Math.max(1, endYear - displayStartYear + 1) }, (_, i) => displayStartYear + i);
  const r = (wp.returnRate || 4) / 100;
  const inf = (wp.inflation || 2.2) / 100;
  const epTR = (wp.excessPensionTaxRate ?? 16.5) / 100;
  const myBY = wp.myBirthYear || 0;
  const wifeBY = wp.wifeBirthYear || 0;
  const npTR = (wp.npTaxRate || 4) / 100;
  const myCfg = s.my, wifeCfg = s.wife;
  const myRTR_base = (myCfg.retireTaxRate ?? wp.retireTaxRate ?? 12) / 100;
  const myB10 = (myCfg.pensionBenefit10y ?? wp.pensionBenefit10y ?? 70) / 100;
  const myB20 = (myCfg.pensionBenefit20y ?? wp.pensionBenefit20y ?? 60) / 100;
  const myB30 = (myCfg.pensionBenefit30y ?? wp.pensionBenefit30y ?? 50) / 100;

  const activeMyIds = noIsa(MY_ACC_IDS.filter((id) => (s.my?.activeAccIds || MY_ACC_IDS).includes(id)));
  const activeWifeIds0 = !hasWife ? [] : [
    ...WIFE_ACC_IDS.filter((id) => (s.wife?.activeAccIds || WIFE_ACC_IDS).includes(id)),
    ...(s.wife?.extraAccounts || []).filter((e: any) => e.active !== false).map((e: any) => e.id),
  ];
  const activeWifeIds = noIsa(activeWifeIds0);
  const myExtraIds = noIsa((s.my?.extraAccounts || []).filter((e: any) => e.active !== false).map((e: any) => e.id));
  const wifeExtraIds = activeWifeIds.filter((id) => !WIFE_ACC_IDS.includes(id));
  const wifeExtraSet = new Set(wifeExtraIds);
  const wdcMy = myExtraIds.filter((id) => id.startsWith('wdcons_my_'));
  const wdcWife = hasWife ? wifeExtraIds.filter((id) => id.startsWith('wdcons_wife_')) : [];
  const allAccIds = [...new Set([
    ...activeMyIds,
    ...(wdcMy.length === 0 ? ['pension1', 'pension2'] : []),
    ...myExtraIds,
    ...activeWifeIds,
    ...(hasWife && wdcWife.length === 0 ? ['wife_pension1', 'wife_pension2'] : []),
  ])];
  const myWithdrawIds = allAccIds.filter((id) => !WIFE_ACC_IDS.includes(id) && !wifeExtraSet.has(id));
  const endDate = `${startYear - 1}-12-31`;

  // 계좌 값 도우미 (웹 getAccAnseWonAt / computeAccComponents / _wdIrpDc / _wdAccStateAt)
  const dcEarned = (who: 'my' | 'wife') => Math.max(0, Math.round(Number(wp?.dcEarned?.[who]) || 0));
  const irpDc = (accId: string, c: AccState): AccState => {
    if (!DC_ACC_IDS.has(accId) || !c) return c;
    const earned = dcEarned(accId === 'wife_dc' ? 'wife' : 'my') * 10_000;
    const total = Math.max(0, (c.total || 0) - earned);
    return { anse: 0, dcPrincipal: total, regular: 0, total };
  };
  const anseWonAt = (accId: string, year: number) => {
    if (year <= cy) return ctx.fundSources(accId, `${year}-12-31`).anse;
    const cur = ctx.fundSources(accId, `${cy}-12-31`).anse;
    return Math.max(0, cur + (ctx.cellAnseMil(accId, year) - ctx.cellAnseMil(accId, cy)) * M);
  };
  const accValue = (id: string) => Number(ctx.values[id]) || 0;
  const accComponents = (accId: string, year: number): AccState => {
    const total = ctx.computeAccStartBal(accId, year);
    const src = ctx.fundSources(accId, `${year}-12-31`);
    const anse = DC_ACC_IDS.has(accId) ? 0 : Math.min(anseWonAt(accId, year), total);
    let dcPrincipal = 0;
    if (DC_ACC_IDS.has(accId)) {
      dcPrincipal = year > cy ? Math.min(ctx.cellMil(accId, year) * M, Math.max(0, total - anse)) : Math.min(src.retire, Math.max(0, total - anse));
    }
    return { anse, dcPrincipal, regular: Math.max(0, total - anse - dcPrincipal), total };
  };
  const accStateAt = (accId: string, initYr: number): AccState => {
    const isCur = initYr + 1 === cy;
    const initEnd = isCur ? todayStr : `${initYr}-12-31`;
    const total = isCur ? (accValue(accId) || ctx.computeAccStartBal(accId, initYr)) : ctx.computeAccStartBal(accId, initYr);
    let anse: number;
    if (DC_ACC_IDS.has(accId)) anse = 0;
    else if (initYr > cy) anse = Math.min(anseWonAt(accId, initYr), total);
    else anse = Math.min(ctx.fundSources(accId, initEnd).anse, total);
    let dcPrincipal = 0;
    if (DC_ACC_IDS.has(accId)) {
      dcPrincipal = initYr > cy ? Math.min(ctx.cellMil(accId, initYr) * M, total) : Math.min(ctx.fundSources(accId, initEnd).retire, total);
    }
    return irpDc(accId, { anse, dcPrincipal, regular: Math.max(0, total - anse - dcPrincipal), total });
  };

  // 초기 잔액
  let autoLog: WdBuild['autoLog'] = null;
  const state: Record<string, AccState> = {};
  const virtualCons = !!(wdCons && wdCons.startYear === startYear);
  if (virtualCons) {
    const c = wdCons;
    const refYear = startYear - 1;
    const comps: Record<string, AccState> = {};
    for (const id of MY_ACC_IDS) comps[id] = accComponents(id, refYear);
    if (hasWife) {
      for (const id of WIFE_ACC_IDS) comps[id] = accComponents(id, refYear);
      for (const id of wdcWife) comps[id] = accComponents(id, refYear);
    }
    for (const id of wdcMy) comps[id] = accComponents(id, refYear);
    const plainMyExtra = myExtraIds.filter((id) => !id.startsWith('wdcons_my_') && !DC_ACC_IDS.has(id));
    const plainWifeExtra = hasWife ? wifeExtraIds.filter((id) => !id.startsWith('wdcons_wife_') && !DC_ACC_IDS.has(id)) : [];
    for (const id of [...plainMyExtra, ...plainWifeExtra]) comps[id] = accComponents(id, refYear);
    for (const id of Object.keys(comps)) comps[id] = irpDc(id, comps[id]);
    if (!comps.pension1) comps.pension1 = { ...ZERO };
    if (!comps.wife_pension1) comps.wife_pension1 = { ...ZERO };
    if (refYear > cy) {
      const overrideAnse = (ids: string[]) => {
        for (const id of ids) {
          if (!comps[id]) continue;
          const a = Math.min(anseWonAt(id, refYear), comps[id].total);
          comps[id] = { ...comps[id], anse: a, regular: Math.max(0, comps[id].total - a) };
        }
      };
      overrideAnse(MY_ACC_IDS.filter((id) => !DC_ACC_IDS.has(id)));
      overrideAnse(wdcMy);
      overrideAnse(plainMyExtra);
      if (hasWife) { overrideAnse(WIFE_ACC_IDS.filter((id) => !DC_ACC_IDS.has(id))); overrideAnse(wdcWife); overrideAnse(plainWifeExtra); }
    }
    const myNonDc = noIsa([...MY_ACC_IDS.filter((id) => !DC_ACC_IDS.has(id)), ...plainMyExtra]);
    const wifeNonDc = hasWife ? noIsa([...WIFE_ACC_IDS.filter((id) => !DC_ACC_IDS.has(id)), ...plainWifeExtra]) : [];
    const sum = (ids: string[], k: 'anse' | 'regular') => ids.reduce((a, id) => a + (comps[id]?.[k] || 0), 0);
    const totalMyAnse = sum([...myNonDc, ...wdcMy], 'anse'), totalMyReg = sum([...myNonDc, ...wdcMy], 'regular');
    const totalWifeAnse = sum([...wifeNonDc, ...wdcWife], 'anse'), totalWifeReg = sum([...wifeNonDc, ...wdcWife], 'regular');
    const myA1 = Math.min(Math.max(0, c.myPP1Anse || 0), totalMyAnse);
    const myR1 = Math.min(Math.max(0, c.myPP1Regular || 0), totalMyReg);
    const myA2 = totalMyAnse - myA1, myR2 = totalMyReg - myR1;
    const freshWife = totalWifeAnse + totalWifeReg;
    const storedPP1 = (c.wifePP1Anse || 0) + (c.wifePP1Regular || 0);
    let wA1: number, wR1: number, wA2: number, wR2: number;
    if (freshWife > 0) {
      wA1 = Math.min(Math.max(0, c.wifePP1Anse || 0), totalWifeAnse);
      wR1 = Math.min(Math.max(0, c.wifePP1Regular || 0), totalWifeReg);
      wA2 = totalWifeAnse - wA1; wR2 = totalWifeReg - wR1;
    } else if (storedPP1 > 0) {
      wA1 = c.wifePP1Anse || 0; wR1 = c.wifePP1Regular || 0;
      wA2 = Math.max(0, (c.totalWifeAnse || 0) - wA1); wR2 = Math.max(0, (c.totalWifeRegular || 0) - wR1);
    } else { wA1 = wR1 = wA2 = wR2 = 0; }
    const st = (a: number, rg: number): AccState => ({ anse: a, dcPrincipal: 0, regular: rg, total: a + rg });
    for (const id of allAccIds) state[id] = { ...ZERO };
    const dcC = comps.dc || ZERO;
    state.dc = { anse: 0, dcPrincipal: dcC.dcPrincipal, regular: dcC.regular, total: dcC.dcPrincipal + dcC.regular };
    if (wdcMy.length > 0) {
      if (wdcMy[0]) state[wdcMy[0]] = st(myA1, myR1);
      if (wdcMy[1]) state[wdcMy[1]] = st(myA2, myR2);
    } else { state.pension1 = st(myA1, myR1); state.pension2 = st(myA2, myR2); }
    if (hasWife) {
      if (allAccIds.includes('wife_dc')) {
        const w = comps.wife_dc || ZERO;
        state.wife_dc = { anse: 0, dcPrincipal: w.dcPrincipal, regular: w.regular, total: w.dcPrincipal + w.regular };
      }
      if (wdcWife.length > 0) {
        if (wdcWife[0]) state[wdcWife[0]] = st(wA1, wR1);
        if (wdcWife[1]) state[wdcWife[1]] = st(wA2, wR2);
      } else { state.wife_pension1 = st(wA1, wR1); state.wife_pension2 = st(wA2, wR2); }
    }
  } else {
    for (const accId of allAccIds) {
      const isCurStart = startYear === cy;
      const initEnd = isCurStart ? todayStr : endDate;
      const initYr = startYear - 1;
      const total = isCurStart ? (accValue(accId) || ctx.computeAccStartBal(accId, initYr)) : ctx.computeAccStartBal(accId, initYr);
      let anse: number;
      if (DC_ACC_IDS.has(accId)) anse = 0;
      else if (initYr > cy) anse = Math.min(anseWonAt(accId, initYr), total);
      else anse = Math.min(ctx.fundSources(accId, initEnd).anse, total);
      let dcPrincipal = 0;
      if (DC_ACC_IDS.has(accId)) {
        dcPrincipal = initYr > cy ? Math.min(ctx.cellMil(accId, initYr) * M, total) : Math.min(ctx.fundSources(accId, initEnd).retire, total);
      }
      state[accId] = irpDc(accId, { anse, dcPrincipal, regular: Math.max(0, total - anse - dcPrincipal), total });
    }
    // wdcons_wife 계좌가 활성인데 잔액 0, wife_pension1/2 에 잔액이 있으면 옮김
    if (hasWife && wifeExtraIds.length > 0 && wdcWife.length > 0) {
      const wdcTotal = wdcWife.reduce((a, id) => a + (state[id]?.total || 0), 0);
      if (wdcTotal === 0) {
        const p1 = state.wife_pension1, p2 = state.wife_pension2;
        if ((p1?.total || 0) > 0 || (p2?.total || 0) > 0) {
          if (wdcWife[0]) { state[wdcWife[0]] = p1 ? { ...p1 } : { ...ZERO }; state.wife_pension1 = { ...ZERO }; }
          if (wdcWife[1]) { state[wdcWife[1]] = p2 ? { ...p2 } : { ...ZERO }; state.wife_pension2 = { ...ZERO }; }
          else if (wdcWife[0] && (p2?.total || 0) > 0) {
            const cur = state[wdcWife[0]];
            state[wdcWife[0]] = { anse: cur.anse + (p2?.anse || 0), dcPrincipal: 0, regular: cur.regular + (p2?.regular || 0), total: cur.total + (p2?.total || 0) };
            state.wife_pension2 = { ...ZERO };
          }
        }
      }
    }
    autoLog = { my: null, wife: null };
    if (wp.myAutoConsolidate) {
      autoLog.my = autoConsolidateForSim(activeMyIds.filter((id) => !DC_ACC_IDS.has(id)), state, 'pension1', 'pension2');
    }
    if (wp.wifeAutoConsolidate) {
      const wifeNonDc = activeWifeIds.filter((id) => !DC_ACC_IDS.has(id));
      const wdcAct = wifeNonDc.filter((id) => id.startsWith('wdcons_wife_'));
      if (wdcAct.length >= 2) autoLog.wife = autoConsolidateForSim(wifeNonDc, state, wdcAct[0], wdcAct[1]);
      else if (wdcAct.length === 0) autoLog.wife = autoConsolidateForSim(wifeNonDc, state, 'wife_pension1', 'wife_pension2');
    }
  }
  if (autoLog) { autoLog.myYear = startYear; autoLog.wifeYear = startYear; }

  // 늦게 인출을 시작하는 사람의 계좌: 처음 인출하는 해에 그 잔액으로 합류
  const lateStart: Record<string, { year: number; state: AccState }> = {};
  const ps = wdPersonStartYears(wp, hasWife);
  const late: { who: 'my' | 'wife'; year: number }[] = [];
  if (isFinite(ps.my) && ps.my > startYear) late.push({ who: 'my', year: ps.my });
  if (hasWife && isFinite(ps.wife) && ps.wife > startYear) late.push({ who: 'wife', year: ps.wife });
  for (const L of late) {
    const ids = L.who === 'wife' ? allAccIds.filter((id) => !myWithdrawIds.includes(id)) : myWithdrawIds.slice();
    const st: Record<string, AccState> = {};
    for (const id of ids) st[id] = accStateAt(id, L.year - 1);
    const doCons = L.who === 'wife' ? wp.wifeAutoConsolidate : wp.myAutoConsolidate;
    let log: AutoConsLog | null = null;
    if (doCons) {
      const nonDc = ids.filter((id) => !DC_ACC_IDS.has(id) && !isIsaAcc(id, s));
      const wdc = nonDc.filter((id) => id.startsWith(L.who === 'wife' ? 'wdcons_wife_' : 'wdcons_my_'));
      const keys = wdc.length >= 2 ? [wdc[0], wdc[1]] : L.who === 'wife' ? ['wife_pension1', 'wife_pension2'] : ['pension1', 'pension2'];
      if (virtualCons && wdc.length !== 1) {
        const c = wdCons, P = L.who === 'wife' ? 'wife' : 'my';
        const tA = nonDc.reduce((a, id) => a + (st[id]?.anse || 0), 0);
        const tR = nonDc.reduce((a, id) => a + Math.max(0, (st[id]?.total || 0) - (st[id]?.anse || 0) - (st[id]?.dcPrincipal || 0)), 0);
        if (tA + tR > 0) {
          const a1 = Math.min(Math.max(0, c[P + 'PP1Anse'] || 0), tA);
          const r1 = Math.min(Math.max(0, c[P + 'PP1Regular'] || 0), tR);
          for (const id of nonDc) st[id] = { ...ZERO };
          st[keys[0]] = { anse: a1, dcPrincipal: 0, regular: r1, total: a1 + r1 };
          st[keys[1]] = { anse: tA - a1, dcPrincipal: 0, regular: tR - r1, total: tA - a1 + tR - r1 };
        }
      } else if (wdc.length !== 1) log = autoConsolidateForSim(nonDc, st, keys[0], keys[1]);
    }
    for (const id of ids) {
      state[id] = { ...ZERO };
      lateStart[id] = { year: L.year, state: st[id] || { ...ZERO } };
    }
    if (!autoLog) autoLog = { my: null, wife: null };
    autoLog[L.who] = log;
    autoLog[L.who === 'my' ? 'myYear' : 'wifeYear'] = L.year;
  }
  const initState: Record<string, AccState> = {};
  for (const id of allAccIds) initState[id] = { ...(state[id] || ZERO) };

  // 적립계획 입금 스케줄
  const depositPlan: Record<string, Record<string, DepositPlanEntry>> = {};
  const addDep = (accId: string, yr: number, won: number, anseWon: number) => {
    const byYr = depositPlan[accId] || (depositPlan[accId] = {});
    const e = byYr[yr] || (byYr[yr] = { depositWon: 0, totalSimpleMw: 0, anseSimpleMw: 0 });
    e.depositWon += won; e.totalSimpleMw += won; e.anseSimpleMw += Math.max(0, Math.min(won, anseWon));
  };
  const isaTrs = ctx.isaTransfers();
  const yearFrac = (T: number) => { const d = new Date(T), yEnd = new Date(d.getFullYear(), 11, 31).getTime(); return Math.max(0, (yEnd - T) / (365 * 86400000)); };
  const trGrow = (t: { T: number }) => Math.pow(1 + r, yearFrac(t.T));
  for (const accId of allAccIds) {
    for (const yr of years) {
      if (lateStart[accId] && yr < lateStart[accId].year) continue;
      let depositWon = ctx.monthlyPlanYearEndValueWon(accId, yr, r);
      let totMw = ctx.monthlyPlanIncrManwon(accId, yr);
      let anseMw = ctx.monthlyPlanAnseIncrManwon(accId, yr);
      for (const t of isaTrs) {
        if (t.year !== yr || t.to !== accId) continue;
        depositWon -= t.X * trGrow(t);
        totMw -= t.prinMoved / 10000; anseMw -= t.anse / 10000;
      }
      if (depositWon <= 0.5) continue;
      addDep(accId, yr, depositWon, totMw > 0 ? depositWon * Math.max(0, anseMw) / totMw : 0);
    }
  }
  const isaRouting: WdBuild['isaRouting'] = [];
  const isaDest = (to: string) => {
    const wife = WIFE_ACC_IDS.includes(to) || wifeExtraSet.has(to) || isWifeAcc(to, s);
    const wdc = wife ? wdcWife : wdcMy;
    if (wdc.includes(to)) return to;
    if (wdc.length) return wdc[1] || wdc[0];
    const consolidated = virtualCons || !!(wife ? autoLog?.wife : autoLog?.my);
    const pp2 = wife ? 'wife_pension2' : 'pension2';
    if (consolidated) return pp2;
    return allAccIds.includes(to) ? to : pp2;
  };
  for (const t of isaTrs) {
    if (t.year < startYear || !years.includes(t.year) || !(t.X > 0)) continue;
    const dest = isaDest(t.to);
    if (lateStart[dest] && t.year < lateStart[dest].year) continue;
    if (!allAccIds.includes(dest)) continue;
    const w = t.X * trGrow(t);
    addDep(dest, t.year, w, w * (t.anse / t.X));
    isaRouting.push({ year: t.year, from: t.from, to: t.to, dest, X: t.X });
  }

  const pcfg = (c: any) => (c ? { np: c.np, gp: c.gp, sp: c.sp } : {});
  const hc = healthCfg(s);
  const mode = wdPensionMode(wp);
  const input: WithdrawalInput = {
    years, startYear, todayYear, npCurrentYear: cy,
    r, inf, epTR, npTR,
    myBY, wifeBY, hasWife,
    myRTR_base, myB10, myB20, myB30,
    basicWithdraw: wp.basicWithdraw || 0,
    pensionTaxRates: { u70: (wp.pensionTaxRateU70 ?? 5.5) / 100, m7080: (wp.pensionTaxRate7080 ?? 4.4) / 100, o80: (wp.pensionTaxRateO80 ?? 3.3) / 100 },
    periods: (wp.periods || []).map((p: any) => ({ ...p, publicPensionMode: mode })),
    maxYear: wdMaxYear(wp, wp.myBirthYear || s.myBirthYear || 0),
    allAccIds, myWithdrawIds,
    activeWifeIds: allAccIds.filter((id) => !myWithdrawIds.includes(id)),
    wifeBaseAccIds: WIFE_ACC_IDS,
    wifeExtraIds,
    dcAccIds: [...DC_ACC_IDS],
    initState, depositPlan,
    lateStart: Object.keys(lateStart).length ? lateStart : undefined,
    housing: s.housing?.use ? { ...s.housing } : undefined,
    health: hc.use ? hc : undefined,
    myPension: pcfg(myCfg),
    wifePension: pcfg(wifeCfg),
    actuals: wdActualsOf(mypm),
  };
  return { input, wp, s, virtualCons, autoLog, isaRouting };
}

// ── 결과 요약 (웹 computeWdMetrics·_wdTaxStats·_wdHealthStats·_survAgeFrom) ──
export interface WdMetrics {
  totalWithdraw: number; totalTax: number; finalBalance: number; pvBalance: number;
  monthlyNetManwon: number; minMonthlyNetManwon: number; effectiveTaxRate: number;
  depletedYear: number | null; depletedEarly: boolean; survivalAge: number | null; endAge: number;
  gapFrom: number | null; gapTo: number | null; myDryYear: number | null; wifeDryYear: number | null;
  tax: { avg: number; max: number; maxYear: number; firstYear: number; first: number } | null;
  health: { avg: number; max: number; maxYear: number; firstYear: number; first: number; depN: number } | null;
  lastPrivPV: number; unmetPV: number;
}
function statsOf(sim: WithdrawalResult, inf: number, cy: number, sel: (yr: number) => boolean, val: (yr: number) => number) {
  const ys = sim.years.filter((yr) => sim.balances[yr] !== null && sim.summary[yr] && sel(yr));
  if (!ys.length) return null;
  const vals = ys.map((yr) => val(yr) / Math.pow(1 + inf, yr - cy) / 12 / 10000);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const mx = Math.max(...vals);
  return { ys, vals, avg, maxI: vals.indexOf(mx) };
}
export function wdMetrics(sim: WithdrawalResult, wp: any, s: any, cy: number): WdMetrics {
  const { years, balances, summary, allAccIds } = sim;
  const inf = (wp.inflation || 2.2) / 100;
  const endAge = wdEndAge(wp);
  const active = years.filter((yr) => balances[yr] !== null);
  const n = active.length;
  const lastYr = active[active.length - 1];
  const totalWithdraw = Math.round(active.reduce((a, yr) => a + summary[yr].totalInc, 0) / M);
  const totalTax = Math.round(active.reduce((a, yr) => a + summary[yr].totalTax, 0) / M);
  const inflLast = Math.pow(1 + inf, (lastYr || cy) - cy);
  const finalKRW = lastYr ? allAccIds.reduce((a, id) => a + ((balances[lastYr] as any)?.[id]?.total || 0), 0) : 0;
  const finalBalance = Math.round(finalKRW / M);
  const pvBalance = Math.round(finalKRW / inflLast / M);
  const wdStartYr = Number(wp.periods?.[0]?.startYear || wp.startYear) || 0;
  let cumUnmetPV = 0;
  const bad: boolean[] = [], myBad: boolean[] = [], wifeBad: boolean[] = [];
  for (const yr of active) {
    const disc = Math.pow(1 + inf, yr - cy);
    const tot = allAccIds.reduce((a, id) => a + ((balances[yr] as any)?.[id]?.total || 0), 0);
    const myU = summary[yr]?.myUnmet || 0, wifeU = summary[yr]?.wifeUnmet || 0;
    const un = myU + wifeU > 100_000;
    myBad.push(myU > 100_000); wifeBad.push(wifeU > 100_000);
    if (un && tot > M) cumUnmetPV += (myU + wifeU) / disc;
    bad.push((tot <= M && (un || yr >= wdStartYr)) || (un && cumUnmetPV >= tot / disc));
  }
  const tailStart = (arr: boolean[]) => { let i = arr.length; while (i > 0 && arr[i - 1]) i--; return i < arr.length ? i : -1; };
  const ti = tailStart(bad);
  const depletedYear = ti >= 0 ? active[ti] : null;
  const tiMy = tailStart(myBad), tiW = tailStart(wifeBad);
  const myDry = tiMy >= 0 ? active[tiMy] : null, wifeDry = tiW >= 0 ? active[tiW] : null;
  let gapFrom: number | null = null, gapTo: number | null = null;
  bad.forEach((b, i) => { if (b && (ti < 0 || i < ti)) { if (gapFrom === null) gapFrom = active[i]; gapTo = active[i]; } });
  const unmetPV = Math.round(cumUnmetPV / M);
  const endYear = lastYr || 0;
  const depletedEarly = depletedYear !== null && depletedYear < endYear;
  const ls = lastYr ? summary[lastYr] : null;
  const lastPrivPV = ls ? Math.round(((ls.totalPriv || 0) + (ls.myUnmet || 0) + (ls.wifeUnmet || 0)) / inflLast / M * 10) / 10 : 0;
  // 생존 나이 (최대 100세)
  const by = Number(s.myBirthYear || wp.myBirthYear) || 0;
  let survivalAge: number | null;
  if (depletedEarly) survivalAge = by && depletedYear ? Math.min(100, depletedYear - by) : null;
  else {
    const pv = Math.max(0, pvBalance - unmetPV);
    if (pv <= 0) survivalAge = Math.min(100, endAge);
    else {
      let annual = lastPrivPV;
      if (!(annual > 0)) {
        const p0 = wp.periods?.[0];
        annual = Number(wp.annualTarget) > 0 ? Number(wp.annualTarget)
          : p0 && p0.type !== 'pct' && p0.type !== 'drain' && Number(p0.totalAmount) > 0 ? Number(p0.totalAmount) * 12 / 100 : 0;
      }
      survivalAge = annual > 0 ? Math.min(100, endAge + Math.floor(pv / annual)) : 100;
    }
  }
  const netPV = (yr: number) => (summary[yr].totalInc - summary[yr].totalTax) / Math.pow(1 + inf, yr - cy);
  const totalNetPV = active.reduce((a, yr) => a + netPV(yr), 0);
  const monthlyNetManwon = n > 0 ? Math.round(totalNetPV / n / 12 / 10000) : 0;
  const minMonthlyNetManwon = n > 0 ? Math.round(Math.min(...active.map(netPV)) / 12 / 10000) : 0;
  const effectiveTaxRate = totalWithdraw > 0 ? Math.round(totalTax / totalWithdraw * 1000) / 10 : 0;
  const tx = statsOf(sim, inf, cy, () => true, (yr) => (summary[yr].pensionTax || 0) + (summary[yr].retireTax || 0) + (summary[yr].npTax || 0));
  const hi = statsOf(sim, inf, cy, (yr) => (summary[yr].healthIns || 0) > 0 || !!summary[yr].healthDep, (yr) => summary[yr].healthIns || 0);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    totalWithdraw, totalTax, finalBalance, pvBalance, monthlyNetManwon, minMonthlyNetManwon, effectiveTaxRate,
    depletedYear, depletedEarly, survivalAge, endAge, gapFrom, gapTo, lastPrivPV, unmetPV,
    myDryYear: myDry !== null && myDry < endYear ? myDry : null,
    wifeDryYear: s.hasWife && wifeDry !== null && wifeDry < endYear ? wifeDry : null,
    tax: tx && tx.vals.some((v) => v > 0) ? { avg: r1(tx.avg), max: r1(tx.vals[tx.maxI]), maxYear: tx.ys[tx.maxI], firstYear: tx.ys[0], first: r1(tx.vals[0]) } : null,
    health: hi ? { avg: r1(hi.avg), max: r1(hi.vals[hi.maxI]), maxYear: hi.ys[hi.maxI], firstYear: hi.ys[0], first: r1(hi.vals[0]),
      depN: hi.ys.filter((yr) => summary[yr].healthDep).length } : null,
  };
}

/** 바닥나는 계획: 종료 나이에 딱 소진되는 최대 월 인출액(세후·현재가치)을 구해 목표와 비교 (웹 _wdUpdateShortfall) */
export function wdShortfall(ctx: AnnualCtx, mypm: any, wp: any, s: any): { maxMonthly: number | null; target: number } | null {
  const by = Number(s.myBirthYear || wp.myBirthYear) || 0;
  const p0 = wp.periods?.[0];
  if (!by || !p0?.startYear) return null;
  const ea = wdEndAge(wp);
  const tgtAnnual = Number(wp.annualTarget) > 0 ? Number(wp.annualTarget)
    : p0 && p0.type !== 'pct' && p0.type !== 'drain' && Number(p0.totalAmount) > 0 ? Number(p0.totalAmount) * 12 / 100 : 0;
  const target = Math.round(tgtAnnual * 100 / 12);
  const tmp = JSON.parse(JSON.stringify(wp));
  tmp.periods = [{ ...p0, type: 'drain', drainYear: by + ea, totalAmount: 0, myAmount: 0, wifeAmount: 0,
    wifeContrib: s.hasWife ? 'ratio' : 'fixed', wifeRatio: 50, publicPensionMode: 'include', _v2: true }];
  const b = buildWdInput(ctx, mypm, tmp);
  if (!b) return { maxMonthly: null, target };
  try {
    const sim = simulateWithdrawalWithDrain(b.input);
    const d = Array.isArray(sim.drainSolved) ? sim.drainSolved[0] : null;
    return { maxMonthly: d && typeof d.total === 'number' ? Math.round(d.total) : null, target };
  } catch { return { maxMonthly: null, target }; }
}

// ──────────────────────────────────────────────────────────────────────────
// 화면용 결과 (앱 계획 › 인출계획)
// ──────────────────────────────────────────────────────────────────────────
const ACC_COLORS: Record<string, string> = {
  dc: '#f59e0b', pension1: '#3b82f6', pension2: '#6366f1', irp: '#0ea5e9',
  wife_dc: '#d97706', wife_pension1: '#ec4899', wife_pension2: '#f43f5e', wife_irp: '#a855f7', wife_isa: '#14b8a6',
};
const EXTRA_COLORS = ['#8b5cf6', '#06b6d4', '#84cc16', '#f97316', '#64748b', '#e11d48'];
const INCOME_TYPES = [
  { k: 'np', label: '국민연금', modes: ['none', 'delay', 'early'] },
  { k: 'gp', label: '공무원연금', modes: ['none', 'early'] },
  { k: 'sp', label: '사학연금', modes: ['none', 'delay', 'early'] },
] as const;

export interface WdPeriodView {
  startYear: number; endYear: number; type: string; totalAmount: number; myAmount: number; wifeAmount: number;
  wifeContrib: string; wifeRatio: number; pct: number; drainYear: number | null; wifeDrainYear: number | null; splitValType: 'pv' | 'nominal';
  drain: { solved: boolean; capped: boolean; infeasible: boolean; myPub: number; wifePub: number; myPubFrom?: number; wifePubFrom?: number; housing: number; housingFrom?: number } | null;
}
export interface WdAccView { id: string; name: string; color: string; who: 'my' | 'wife'; dc: boolean; init: AccState; joinYear: number | null }
export interface WdYearRow {
  y: number; myAge: number | null; wifeAge: number | null; on: boolean;
  w: Record<string, [number, number, number, number]>;   // [안세공, 퇴직소득(DC), 연금세 과세분, 연금소득세]
  bal: Record<string, number> | null;                     // 연말 잔액(원)
  balP: Record<string, [number, number, number]> | null;  // 연말 잔액 나눔(원): [안세공, 퇴직금(DC), 연금세(세액공제분·수익)]
  myPub: number; wifePub: number; housing: number; priv: number; inc: number;
  retireTax: number; pensionTax: number; npTax: number; health: number; healthDep: boolean;
  target: number; shortfall: number; myUnmet: number; wifeUnmet: number; infl: number;
  rec: number;                                            // 인출기록으로 확정한 달 수 (0이면 계획 그대로)
  plan: Record<string, number> | null;                    // 인출기록이 있는 해: 기록 반영 전 계좌별 계획 인출(원)
}
export interface WdView {
  ready: boolean; message?: string; currentYear: number;
  hasWife: boolean; wifeTitle: string; myBirthYear: number; wifeBirthYear: number;
  settings: { returnRate: number; inflation: number; endAge: number; pensionMode: 'include' | 'add'; minStartYear: number | null; maxYear: number;
    retireAge: number; basicWithdraw: number; myAutoConsolidate: boolean; wifeAutoConsolidate: boolean };
  periods: WdPeriodView[];
  incomes: { who: 'my' | 'wife'; k: string; label: string; monthlyManwon: number; mode: string; years: number; modes: string[]; startYear: number }[];
  housing: { monthlyManwon: number; startYear: number; startMonth: number } | null;
  metrics: WdMetrics | null;
  shortfall: { maxMonthly: number | null; target: number } | null;
  cons: { virtual: boolean; my: boolean; wife: boolean; myYear: number | null; wifeYear: number | null };
  isaRouting: { year: number; fromName: string; destName: string; X: number }[];
  startYear: number; accounts: WdAccView[]; rows: WdYearRow[];
}

export function periodViews(wp: any, s: any, solved: WithdrawalResult['drainSolved']): WdPeriodView[] {
  const periods: any[] = wp.periods || [];
  const maxYear = wdMaxYear(wp, Number(s.myBirthYear) || 0);
  const ds = new Map((solved || []).map((d) => [d.idx, d]));
  return periods.map((p, i) => {
    const d = ds.get(i);
    const type = ['fixed', 'nominal', 'drain', 'pct'].includes(p.type) ? p.type : 'fixed';
    const endYear = periods[i + 1]?.startYear ? periods[i + 1].startYear - 1 : maxYear;
    let totalAmount = Number(p.totalAmount) || 0, wifeAmount = Number(p.wifeAmount) || 0, myAmount = Number(p.myAmount) || 0;
    if (d) {
      if (d.total != null && type === 'drain') totalAmount = d.total;
      if (d.wife != null && (p.wifeContrib === 'drain' || type === 'drain')) wifeAmount = d.wife;
      if (type === 'drain' && d.total != null) myAmount = Math.max(0, d.total - (d.wife || 0));
    }
    const contrib0 = ['fixed', 'topup', 'ratio', 'drain'].includes(p.wifeContrib) ? p.wifeContrib : 'fixed';
    if (type !== 'drain' && contrib0 !== 'topup') myAmount = totalAmount - (contrib0 === 'ratio' ? 0 : wifeAmount);
    return {
      startYear: Number(p.startYear) || 0, endYear, type, totalAmount, myAmount, wifeAmount,
      wifeContrib: ['fixed', 'topup', 'ratio', 'drain'].includes(p.wifeContrib) ? p.wifeContrib : 'fixed',
      wifeRatio: Number(p.wifeRatio ?? 50), pct: Number(p.pct) || 4,
      drainYear: Number(p.drainYear) || null, wifeDrainYear: Number(p.wifeDrainYear) || null,
      splitValType: (p.splitValType || (type === 'nominal' ? 'nominal' : 'pv')) === 'nominal' ? 'nominal' : 'pv',
      drain: d ? { solved: true, capped: !!d.capped, infeasible: !!d.infeasible, myPub: d.myPub || 0, wifePub: d.wifePub || 0,
        myPubFrom: d.myPubFrom, wifePubFrom: d.wifePubFrom, housing: d.housing || 0, housingFrom: d.housingFrom } : null,
    };
  });
}

/** 서버가 풀어낸 '소진 최대' 금액을 저장 구간에 반영 (웹 applyWdDrainSolved). 바뀌었으면 true */
export function applyDrainSolved(wp: any, solved: WithdrawalResult['drainSolved']): boolean {
  const periods: any[] = wp.periods || [];
  let changed = false;
  for (const d of solved || []) {
    const p = periods[d.idx];
    if (!p) continue;
    if (d.total != null && p.type === 'drain' && p.totalAmount !== d.total) { p.totalAmount = d.total; changed = true; }
    if (d.wife != null && (p.wifeContrib === 'drain' || p.type === 'drain') && p.wifeAmount !== d.wife) { p.wifeAmount = d.wife; changed = true; }
    if (p.type === 'drain' && d.total != null) {
      const my = Math.max(0, d.total - (d.wife || 0));
      if (p.myAmount !== my) { p.myAmount = my; changed = true; }
    }
  }
  return changed;
}

export function computeWdView(ctx: AnnualCtx, mypm: any): WdView {
  const cy = ctx.cy;
  const wp = normWdPlan(mypm?.wdPlan, cy);
  const s = normSettings(mypm?.appSettings, cy);
  const hasWife = !!s.hasWife;
  const wifeTitle = s.wifeTitle || '아내';
  const myBY = Number(s.myBirthYear) || 0, wifeBY = Number(s.wifeBirthYear) || 0;
  const incomes: WdView['incomes'] = [];
  for (const who of (hasWife ? ['my', 'wife'] : ['my']) as ('my' | 'wife')[]) {
    const cfg = s[who] || {};
    for (const tp of INCOME_TYPES) {
      const c = cfg[tp.k];
      const used = tp.k === 'np' ? (c ? c.use !== false : false) : !!c?.use;
      if (!used) continue;
      const mode = (c.delayYears > 0 && (tp.modes as readonly string[]).includes('delay')) ? 'delay' : c.earlyYears > 0 ? 'early' : 'none';
      incomes.push({ who, k: tp.k, label: tp.label, monthlyManwon: Number(c.monthlyManwon) || 0, mode,
        years: mode === 'delay' ? c.delayYears : mode === 'early' ? c.earlyYears : 0, modes: [...tp.modes], startYear: Number(c.startYear) || 0 });
    }
  }
  const housing = s.housing?.use ? { monthlyManwon: Number(s.housing.monthlyManwon) || 0, startYear: Number(s.housing.startYear) || 0, startMonth: Number(s.housing.startMonth) || 1 } : null;
  const base: WdView = {
    ready: false, currentYear: cy, hasWife, wifeTitle, myBirthYear: myBY, wifeBirthYear: wifeBY,
    settings: { returnRate: Number(wp.returnRate) || 4, inflation: Number(wp.inflation) || 2.2, endAge: wdEndAge(wp), pensionMode: wdPensionMode(wp),
      minStartYear: minPeriodStartYear(s), maxYear: wdMaxYear(wp, myBY),
      retireAge: Number(wp.retireAge) || 60, basicWithdraw: Number(wp.basicWithdraw) || 0, myAutoConsolidate: !!wp.myAutoConsolidate, wifeAutoConsolidate: !!wp.wifeAutoConsolidate },
    periods: periodViews(wp, s, []), incomes, housing, metrics: null, shortfall: null,
    cons: { virtual: false, my: false, wife: false, myYear: null, wifeYear: null }, isaRouting: [],
    startYear: Number(wp.startYear) || 0, accounts: [], rows: [],
  };
  const b = buildWdInput(ctx, mypm, wp);
  if (!b) return { ...base, message: '인출 시작 연도를 정하면 인출 계획을 계산해 드려요.' };
  let sim: WithdrawalResult;
  try { sim = simulateWithdrawalWithDrain(b.input); }
  catch (e) { return { ...base, message: '인출 계획을 계산하지 못했어요. 구간 설정을 확인해 주세요.' }; }
  const metrics = wdMetrics(sim, wp, s, cy);
  const shortfall = metrics.depletedEarly ? wdShortfall(ctx, mypm, wp, s) : null;

  const { years, withdrawals, balances, summary, initState, allAccIds, startYear } = sim;
  const late = sim.lateStart || {};
  const simEnd = years[years.length - 1] || startYear;
  const hasPlanIn = (id: string) => ctx.plans.some((p) => p.accId === id && p.startYear <= simEnd && p.endYear >= startYear);
  const hasFlow = (id: string) => years.some((yr) => {
    const w = withdrawals[yr]?.[id];
    return w && ((w.anseOut || 0) + (w.dcOut || 0) + (w.regularOut || 0) + (w.pensionTax || 0)) > 0;
  });
  const isConsName = b.virtualCons || !!(b.autoLog && (b.autoLog.my || b.autoLog.wife));
  const consName: Record<string, string> = {
    dc: '퇴직연금(나)', pension1: '개인통합1(나)', pension2: '개인통합2(나)',
    wife_dc: `퇴직연금(${wifeTitle})`, wife_pension1: `개인통합1(${wifeTitle})`, wife_pension2: `개인통합2(${wifeTitle})`,
  };
  const wifeSet = new Set(b.input.activeWifeIds);
  let ex = 0;
  const accounts: WdAccView[] = allAccIds
    .filter((id) => (initState[id]?.total || 0) > 0 || !!late[id] || hasPlanIn(id) || hasFlow(id))
    .map((id) => ({
      id, name: isConsName && consName[id] ? consName[id] : accNameOf2(id, s),
      color: ACC_COLORS[id] || EXTRA_COLORS[ex++ % EXTRA_COLORS.length],
      who: wifeSet.has(id) ? 'wife' : 'my', dc: DC_ACC_IDS.has(id),
      init: late[id] ? late[id].state : (initState[id] || { ...ZERO }), joinYear: late[id] ? late[id].year : null,
    }));
  const ids = accounts.map((a) => a.id);
  const inf = (wp.inflation || 2.2) / 100;
  const rows: WdYearRow[] = years.map((y) => {
    const sm = summary[y];
    const bl = balances[y];
    const w: WdYearRow['w'] = {};
    for (const id of ids) {
      const x = withdrawals[y]?.[id];
      if (x) w[id] = [Math.round(x.anseOut || 0), Math.round(x.dcOut || 0), Math.round(x.regularOut || 0), Math.round(x.pensionTax || 0)];
    }
    return {
      y, myAge: myBY ? y - myBY : null, wifeAge: hasWife && wifeBY ? y - wifeBY : null,
      on: y >= startYear && bl != null,
      w, bal: bl ? Object.fromEntries(ids.map((id) => [id, Math.round(bl[id]?.total || 0)])) : null,
      balP: bl ? Object.fromEntries(ids.map((id) => [id, [Math.round(bl[id]?.anse || 0), Math.round(bl[id]?.dcPrincipal || 0), Math.round(bl[id]?.regular || 0)] as [number, number, number]])) : null,
      myPub: Math.round(sm?.myPublicInc || 0), wifePub: Math.round(sm?.wifePublicInc || 0), housing: Math.round(sm?.housingInc || 0),
      priv: Math.round(sm?.totalPriv || 0), inc: Math.round(sm?.totalInc || 0),
      retireTax: Math.round(sm?.retireTax || 0), pensionTax: Math.round(sm?.pensionTax || 0), npTax: Math.round(sm?.npTax || 0),
      health: Math.round(sm?.healthIns || 0), healthDep: !!sm?.healthDep,
      target: Math.round(sm?.target || 0), shortfall: Math.round(sm?.shortfall || 0),
      myUnmet: Math.round(sm?.myUnmet || 0), wifeUnmet: Math.round(sm?.wifeUnmet || 0),
      infl: Math.pow(1 + inf, y - cy),
      rec: b.input.actuals?.[String(y)]?.n || 0,
      plan: sim.planned?.[y] ? Object.fromEntries(ids.map((id) => [id, Math.round(sim.planned![y][id] || 0)])) : null,
    };
  });
  return {
    ...base, ready: true, metrics, shortfall,
    periods: periodViews(wp, s, sim.drainSolved),
    cons: { virtual: b.virtualCons, my: !!b.autoLog?.my, wife: !!b.autoLog?.wife, myYear: b.autoLog?.myYear ?? null, wifeYear: b.autoLog?.wifeYear ?? null },
    isaRouting: b.isaRouting.map((r) => ({ year: r.year, fromName: accNameOf2(r.from, s), destName: accNameOf2(r.dest, s), X: Math.round(r.X) })),
    startYear, accounts, rows,
  };
}
