// 인출계획 › 계좌 통합 (가상 시뮬레이션) — 웹 wdPrepStep2Html / wdPrepApplyConsolidate 의 서버판
//   GET  /api/mypm/wdcons          → 사람별 통합 후보 계좌(기준연도 말 예상 잔액·안세공), 자동 제안, 지금 적용값
//   POST /api/mypm/wdplan {op:'consApply'|'consClear'|'dcEarned'} → 번들 mypm.wdConsolidated / wdPlan 갱신
//   계좌를 통합1/통합2/유지로 나누는 화면 조작(합계·유효 범위)은 앱이 하고, 잔액 계산과 저장값 만들기는 여기서 한다.
import { AnnualCtx, accNameOf, isIsaAcc, wdPersonStartYears } from './annual.js';
import { normSettings, normWdPlan } from './wdplan.js';
import type { AccState } from './withdrawal.js';

const MY_ACC_IDS = ['dc', 'pension1', 'pension2', 'irp', 'isa'];
const WIFE_ACC_IDS = ['wife_dc', 'wife_pension1', 'wife_pension2', 'wife_irp', 'wife_isa'];
const DC_ACC_IDS = new Set(['dc', 'wife_dc']);
const ZERO: AccState = { anse: 0, dcPrincipal: 0, regular: 0, total: 0 };
const M = 1_000_000;

export interface WdConsAcc { id: string; name: string; dc: boolean; total: number; anse: number; dcRaw: number }   // 원
export interface WdConsPerson {
  who: 'my' | 'wife'; baseYear: number; accounts: WdConsAcc[];
  auto: { pp1Ids: string[]; pp2Ids: string[] } | null;   // 자동 제안(웹 wdPrepComputeAutoConsolidate)
  dcEarnedManwon: number;                                  // DC 중 근로소득 처리액(IRP 이전 불가)
}
export interface WdConsView {
  ready: boolean; message?: string; startYear: number; hasWife: boolean; wifeTitle: string;
  people: WdConsPerson[];
  applied: { myPP1Anse: number; wifePP1Anse: number } | null;   // 지금 가상 적용 중인 통합1 안세공(원)
  autoOn: { my: boolean; wife: boolean };                        // 인출설정의 연금계좌통합 사용
  realAvailable: boolean;                                        // 실제 실행 가능(만 54세 이상) — 실행은 웹에서
}

// 계좌 구성(웹 computeAccComponents + _wdIrpDc)
function makeComps(ctx: AnnualCtx, wp: any) {
  const cy = ctx.cy;
  const anseWonAt = (accId: string, year: number) => {
    if (year <= cy) return ctx.fundSources(accId, `${year}-12-31`).anse;
    const cur = ctx.fundSources(accId, `${cy}-12-31`).anse;
    return Math.max(0, cur + (ctx.cellAnseMil(accId, year) - ctx.cellAnseMil(accId, cy)) * M);
  };
  const raw = (accId: string, year: number): AccState => {
    const total = ctx.computeAccStartBal(accId, year);
    const src = ctx.fundSources(accId, `${year}-12-31`);
    const anse = DC_ACC_IDS.has(accId) ? 0 : Math.min(anseWonAt(accId, year), total);
    let dcPrincipal = 0;
    if (DC_ACC_IDS.has(accId)) {
      dcPrincipal = year > cy ? Math.min(ctx.cellMil(accId, year) * M, Math.max(0, total - anse)) : Math.min(src.retire, Math.max(0, total - anse));
    }
    return { anse, dcPrincipal, regular: Math.max(0, total - anse - dcPrincipal), total };
  };
  const dcEarned = (who: 'my' | 'wife') => Math.max(0, Math.round(Number(wp?.dcEarned?.[who]) || 0));
  const irpDc = (accId: string, c: AccState): AccState => {
    if (!DC_ACC_IDS.has(accId)) return c;
    const total = Math.max(0, c.total - dcEarned(accId === 'wife_dc' ? 'wife' : 'my') * 10_000);
    return { anse: 0, dcPrincipal: total, regular: 0, total };
  };
  return { raw, irpDc, dcEarned };
}

function autoConsolidate(nonDcIds: string[], comps: Record<string, AccState>) {
  const ids = nonDcIds.filter((id) => (comps[id]?.total || 0) > 0.5 || (comps[id]?.anse || 0) > 0.5);
  const totalAnse = ids.reduce((s, id) => s + (comps[id]?.anse || 0), 0);
  if (totalAnse <= 0) return null;
  let pp2Ids: string[] = [];
  const single = ids.find((id) => (comps[id]?.total || 0) > totalAnse);
  if (single) pp2Ids = [single];
  else {
    const sorted = [...ids].sort((a, b) => (comps[b]?.total || 0) - (comps[a]?.total || 0));
    let running = 0;
    for (const id of sorted) { running += comps[id]?.total || 0; pp2Ids.push(id); if (running > totalAnse) break; }
    if (running <= totalAnse) return null;
  }
  return { pp1Ids: ids.filter((id) => !pp2Ids.includes(id)), pp2Ids };
}

// 사람별 후보 계좌와 기준연도 말 구성
function people(ctx: AnnualCtx, mypm: any) {
  const cy = ctx.cy;
  const wp = normWdPlan(mypm?.wdPlan, cy);
  const s = normSettings(mypm?.appSettings, cy);
  const hasWife = !!s.hasWife;
  const startYear = Number(wp.periods?.[0]?.startYear) || Number(wp.startYear) || 0;
  const ps = wdPersonStartYears(wp, hasWife);
  const baseOf = (who: 'my' | 'wife') => { const y = ps[who]; return (Number.isFinite(y) && y > startYear ? y : startYear) - 1; };
  const noIsa = (ids: string[]) => ids.filter((id) => !isIsaAcc(id, s));
  const extra = (who: 'my' | 'wife') => noIsa((s[who]?.extraAccounts || []).filter((e: any) => e.active !== false).map((e: any) => e.id));
  const { raw, irpDc, dcEarned } = makeComps(ctx, wp);
  const out: { who: 'my' | 'wife'; base: number; all: string[]; comps: Record<string, AccState>; dcRaw: Record<string, number>; extraIds: string[] }[] = [];
  for (const who of (hasWife ? ['my', 'wife'] : ['my']) as ('my' | 'wife')[]) {
    const base = baseOf(who);
    const extraIds = extra(who);
    const all = [...noIsa(who === 'my' ? MY_ACC_IDS : WIFE_ACC_IDS), ...extraIds];
    const comps: Record<string, AccState> = {}, dcRaw: Record<string, number> = {};
    for (const id of all) {
      const c = raw(id, base);
      if (DC_ACC_IDS.has(id)) dcRaw[id] = c.total;
      comps[id] = irpDc(id, c);
    }
    out.push({ who, base, all, comps, dcRaw, extraIds });
  }
  return { wp, s, hasWife, startYear, out, dcEarned };
}

export function wdConsView(ctx: AnnualCtx, mypm: any): WdConsView {
  const { wp, s, hasWife, startYear, out, dcEarned } = people(ctx, mypm);
  const wifeTitle = s.wifeTitle || '아내';
  const age = (by: number) => (by ? ctx.cy - by : 0);
  const realAvailable = age(s.myBirthYear) >= 54 || (hasWife && age(s.wifeBirthYear) >= 54);
  const c = mypm?.wdConsolidated && typeof mypm.wdConsolidated === 'object' ? mypm.wdConsolidated : null;
  const base: Omit<WdConsView, 'people' | 'ready'> = {
    startYear, hasWife, wifeTitle, realAvailable,
    applied: c && c.startYear === startYear ? { myPP1Anse: c.myPP1Anse || 0, wifePP1Anse: c.wifePP1Anse || 0 } : null,
    autoOn: { my: !!wp.myAutoConsolidate, wife: !!wp.wifeAutoConsolidate },
  };
  if (!startYear) return { ...base, ready: false, message: '인출 구간1 시작연도를 먼저 설정해 주세요.', people: [] };
  const ppl: WdConsPerson[] = out.map((p) => {
    const nonDc = p.all.filter((id) => !DC_ACC_IDS.has(id));
    const accounts = p.all.map((id) => ({
      id, name: DC_ACC_IDS.has(id) ? 'IRP(DC)' : accNameOf(id, s), dc: DC_ACC_IDS.has(id),
      total: Math.round(p.comps[id]?.total || 0), anse: Math.round(p.comps[id]?.anse || 0), dcRaw: Math.round(p.dcRaw[id] || 0),
    })).filter((a) => Math.round(a.total / M) > 0 || Math.round(a.anse / M) > 0 || Math.round(a.dcRaw / M) > 0);
    return { who: p.who, baseYear: p.base, accounts, auto: autoConsolidate(nonDc, p.comps), dcEarnedManwon: dcEarned(p.who) };
  });
  return { ...base, ready: true, people: ppl };
}

// 가상 적용 (웹 wdPrepApplyConsolidate) — pp1Ids: 통합1로 보낼 계좌, pp1AnseMv: 통합1에 배정할 안세공(백만원)
export function wdConsBuild(ctx: AnnualCtx, mypm: any, sel: Partial<Record<'my' | 'wife', { pp1Ids: string[]; pp1AnseMv: number }>>) {
  const { hasWife, startYear, out } = people(ctx, mypm);
  if (!startYear) return null;
  const P = Object.fromEntries(out.map((p) => [p.who, p])) as Record<string, (typeof out)[number]>;
  const res: any = { startYear };
  for (const who of ['my', 'wife'] as const) {
    const p = P[who];
    const comps = p?.comps || {};
    const dcId = who === 'my' ? 'dc' : 'wife_dc';
    const dc = comps[dcId] || ZERO;
    res[`${who}DCPrincipal`] = dc.dcPrincipal; res[`${who}DCRegular`] = dc.regular;
    if (!p) { res[`${who}PP1Anse`] = 0; res[`${who}PP1Regular`] = 0; res[`total${who === 'my' ? 'My' : 'Wife'}Anse`] = 0; res[`total${who === 'my' ? 'My' : 'Wife'}Regular`] = 0; continue; }
    const pref = `wdcons_${who}_`;
    const nonDc = p.all.filter((id) => !DC_ACC_IDS.has(id) && (who === 'wife' || !id.startsWith(pref)));
    const T = who === 'my' ? 'My' : 'Wife';
    res[`total${T}Anse`] = nonDc.reduce((a, id) => a + (comps[id]?.anse || 0), 0);
    res[`total${T}Regular`] = nonDc.reduce((a, id) => a + (comps[id]?.regular || 0), 0);
    const pick = sel[who];
    const valid = new Set(p.all.filter((id) => !DC_ACC_IDS.has(id)));
    const pp1Ids = (pick?.pp1Ids || []).filter((id) => valid.has(id));
    const pp1Total = pp1Ids.reduce((a, id) => a + (comps[id]?.total || 0), 0);
    const pp1MaxAnse = Math.round(pp1Ids.reduce((a, id) => a + (comps[id]?.anse || 0), 0) / M);
    const a1 = Math.min(Math.max(0, Number(pick?.pp1AnseMv) || 0), pp1MaxAnse) * M;
    res[`${who}PP1Anse`] = a1;
    res[`${who}PP1Regular`] = Math.max(0, pp1Total - a1);
  }
  if (!hasWife) { res.wifePP1Anse = 0; res.wifePP1Regular = 0; }
  return res;
}
