// 인출계획 — 한 해의 항목별 계산식 설명 (웹 buildCellInfoLines 의 앱용 글자 버전)
//   GET /api/mypm/wdyear?y=YYYY → 앱 「선택한 해 자세히」에서 항목을 누르면 보여 줌. 금액은 그해 연간 명목(만원).
import type { AnnualCtx } from './annual.js';
import { buildWdInput, normWdPlan } from './wdplan.js';
import { simulateWithdrawalWithDrain, type PensionCfg } from './withdrawal.js';

export interface WdFx { title: string; lines: string[] }
export interface WdYearFx { y: number; items: Record<string, WdFx> }

const man = (won: number) => {
  const x = (won || 0) / 1e4;
  return `${(Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('ko-KR')}만원`;
};
const pct = (r: number) => `${(Math.round(r * 1000) / 10).toLocaleString('ko-KR')}%`;

function pubLine(label: string, c: PensionCfg | undefined, val: number, yr: number, inf: number, baseYear: number, kind: 'np' | 'gp' | 'sp'): string | null {
  if (!c || !(val > 0)) return null;
  const delay = kind === 'gp' ? 0 : c.delayYears || 0;
  const early = c.earlyYears || 0;
  const actualY = (c.startYear || 0) + delay;
  const months = yr > actualY ? 12 : yr === actualY ? 13 - (c.startMonth || 1) : 0;
  let f = `${label}: 월 ${(c.monthlyManwon || 0).toLocaleString('ko-KR')}만원(오늘 돈) × ${months}개월 × 물가(1+${pct(inf)})^${yr - baseYear}`;
  if (delay > 0) f += ` × 연기 가산(1+7.2%×${delay})`;
  if (early > 0) f += ` × 조기 감액(1−6%×${early})`;
  return `${f} = ${man(val)}`;
}

export function wdYearFormulas(ctx: AnnualCtx, mypm: any, yr: number): WdYearFx | null {
  const wp = normWdPlan(mypm?.wdPlan, ctx.cy);
  const b = buildWdInput(ctx, mypm, wp);
  if (!b) return null;
  const inp = b.input;
  const sim = simulateWithdrawalWithDrain(inp);
  const s = sim.summary[yr];
  if (!s) return null;
  const W = sim.withdrawals[yr] || {};
  const ids = sim.allAccIds;
  const inf = inp.inf;
  const wifeSet = new Set([...(inp.wifeBaseAccIds || []), ...(inp.wifeExtraIds || [])]);
  const dcSet = new Set(inp.dcAccIds || []);
  const sum = (f: (id: string) => number, only?: (id: string) => boolean) => ids.filter((id) => !only || only(id)).reduce((a, id) => a + (f(id) || 0), 0);
  const dcT = sum((id) => W[id]?.dcOut || 0);
  const dcAllT = sum((id) => W[id]?.dcOut || 0, (id) => dcSet.has(id)) || dcT;
  const rtRate = dcAllT > 0 ? (s.retireTax || 0) / dcAllT : (s.retireTaxRateEff || 0);
  const items: Record<string, WdFx> = {};

  // 연금소득세 규칙(사람별): 연 1,500만원 초과면 전액 분리과세율, 아니면 나이별 세율
  const ptRule = (isWife: boolean) => {
    const reg = sum((id) => W[id]?.regularOut || 0, (id) => wifeSet.has(id) === isWife);
    const by = isWife ? inp.wifeBY : inp.myBY;
    const age = by ? yr - by : 0;
    const base = !by ? inp.pensionTaxRates.o80 : age < 70 ? inp.pensionTaxRates.u70 : age < 80 ? inp.pensionTaxRates.m7080 : inp.pensionTaxRates.o80;
    return reg > 15_000_000
      ? `${isWife ? '배우자' : '본인'} 그해 연금소득 합계 ${man(reg)} > 1,500만원 → 전부 ${pct(inp.epTR)} (분리과세)`
      : `${isWife ? '배우자' : '본인'} 그해 연금소득 합계 ${man(reg)} ≤ 1,500만원 → ${age ? `${age}세 ` : ''}나이 기준 ${pct(base)}`;
  };

  // 계좌별
  for (const id of ids) {
    const w = W[id];
    if (!w) continue;
    const out = (w.anseOut || 0) + (w.dcOut || 0) + (w.regularOut || 0);
    if (out <= 0) continue;
    const lines: string[] = [];
    if (w.anseOut > 0) lines.push(`비과세분 ${man(w.anseOut)} — 세액공제를 받지 않은 원금이라 세금 없음`);
    if (w.dcOut > 0) {
      const rt = dcT > 0 ? (s.retireTax || 0) * w.dcOut / dcT : 0;
      lines.push(`퇴직금 ${man(w.dcOut)} × 퇴직소득세 실효 ${pct(rtRate)} = 세금 ${man(rt)}`);
    }
    if (w.regularOut > 0) {
      const pt = w.pensionTax || 0;
      lines.push(`연금소득 ${man(w.regularOut)} × 세율 ${pct(pt / w.regularOut)} = 세금 ${man(pt)}`);
      lines.push(ptRule(wifeSet.has(id)));
    }
    items[`acc:${id}`] = { title: '계좌 인출', lines };
  }

  // 공적연금 (물가연동)
  const pub = (who: 'my' | 'wife') => {
    const pp = who === 'my' ? inp.myPension : inp.wifePension;
    const v = who === 'my' ? s : s;
    const lines = [
      pubLine('국민연금', pp?.np, who === 'my' ? v.myNP : v.wifeNP, yr, inf, inp.npCurrentYear, 'np'),
      pubLine('공무원연금', pp?.gp, (who === 'my' ? v.myGP : v.wifeGP) || 0, yr, inf, inp.npCurrentYear, 'gp'),
      pubLine('사학연금', pp?.sp, (who === 'my' ? v.mySP : v.wifeSP) || 0, yr, inf, inp.npCurrentYear, 'sp'),
    ].filter(Boolean) as string[];
    const tot = who === 'my' ? s.myPublicInc : s.wifePublicInc;
    if (!(tot > 0)) return;
    if (lines.length > 1) lines.push(`합계 ${man(tot)}`);
    items[who === 'my' ? 'pubMy' : 'pubWife'] = { title: '공적연금', lines };
  };
  pub('my');
  if (inp.hasWife) pub('wife');
  if ((s.housingInc || 0) > 0) {
    const m = inp.housing?.monthlyManwon || 0;
    items.housing = { title: '주택연금', lines: [`월 ${m.toLocaleString('ko-KR')}만원 × ${Math.round((s.housingInc || 0) / ((m || 1) * 1e4))}개월 (정액·물가 반영 없음·비과세) = ${man(s.housingInc || 0)}`] };
  }

  // 세금·보험료
  items.retireTax = { title: '퇴직소득세', lines: [dcAllT > 0
    ? `퇴직금 인출 ${man(dcAllT)} × 실효세율 ${pct(rtRate)} = ${man(s.retireTax)}`
    : '퇴직금(이연퇴직소득) 인출이 없어 0', `실효세율 = 퇴직소득세율 ${pct(inp.myRTR_base)} × 연금수령 감면(10년차까지 ${pct(inp.myB10)}, 11~20년차 ${pct(inp.myB20)}, 이후 ${pct(inp.myB30)})`] };
  {
    const reg = sum((id) => W[id]?.regularOut || 0);
    const lines = [reg > 0 ? `연금소득 인출 ${man(reg)} × 실효 ${pct((s.pensionTax || 0) / reg)} = ${man(s.pensionTax)}` : '세액공제분·운용수익 인출이 없어 0'];
    if (reg > 0) { lines.push(ptRule(false)); if (inp.hasWife && sum((id) => W[id]?.regularOut || 0, (id) => wifeSet.has(id)) > 0) lines.push(ptRule(true)); }
    items.pensionTax = { title: '연금소득세', lines };
  }
  {
    const pubT = (s.myPublicInc || 0) + (s.wifePublicInc || 0);
    const myNT = s.myNpTaxable ?? (s.myNP || 0), wNT = s.wifeNpTaxable ?? (s.wifeNP || 0);
    const taxable = pubT - (s.myNP || 0) - (s.wifeNP || 0) + myNT + wNT;
    const lines = [`${Math.round(taxable) !== Math.round(pubT) ? `과세분 ${man(taxable)} (공적연금 ${man(pubT)} 중)` : `공적연금 ${man(pubT)}`} × ${pct(inp.npTR)} = ${man(s.npTax)}`];
    if (Math.round(taxable) !== Math.round(pubT)) lines.push('국민연금은 2002년 이전 납입분·과세제외기여금을 빼고 과세');
    items.npTax = { title: '공적연금 소득세', lines };
  }
  {
    const hi = inp.health;
    const lines: string[] = [];
    if (!hi?.use) lines.push('건강보험료 반영 안 함 (설정에서 켤 수 있어요)');
    else if (s.healthDep) lines.push(`피부양자 → 0원 (각자 공적연금 연 2,000만원 이하: 본인 ${man(s.myPublicInc || 0)}${inp.hasWife ? `, 배우자 ${man(s.wifePublicInc || 0)}` : ''} · 재산 요건 충족)`);
    else {
      const fail = ({ income: '공적연금 연 2,000만원 초과', property: '재산 과표 9억 초과', 'property-income': '재산 과표 5.4~9억 + 연소득 1,000만원 초과' } as Record<string, string>)[s.healthDepFail || ''];
      if (fail) lines.push(`피부양자 탈락: ${fail}`);
      const g = Math.pow(1 + inf, yr - inp.todayYear);
      const pubT = (s.myPublicInc || 0) + (s.wifePublicInc || 0);
      const incRaw = pubT * (hi.pubIncomeRatio ?? 50) / 100 * (hi.rate ?? 7.19) / 100;
      const incMin = (hi.minMonthlyWon ?? 20160) * 12 * g;
      lines.push(incRaw >= incMin
        ? `소득분: 공적연금 ${man(pubT)} × 반영 ${hi.pubIncomeRatio ?? 50}% × 보험료율 ${hi.rate ?? 7.19}% = ${man(incRaw)}`
        : `소득분: 최저보험료 월 ${(hi.minMonthlyWon ?? 20160).toLocaleString('ko-KR')}원(오늘 돈) × 12 × 물가 = ${man(incMin)}`);
      const propM = (hi.propertyMonthlyManwon || 0) * 1e4;
      lines.push(propM > 0 ? `재산분: 월 ${Math.round(propM).toLocaleString('ko-KR')}원(오늘 돈) × 12 × 물가 = ${man(propM * 12 * g)}` : '재산분: 재산 미입력 → 0');
      lines.push(`(소득분 + 재산분) × (1 + 장기요양 ${hi.ltcRate ?? 13.14}%) = ${man(s.healthIns || 0)}`);
    }
    items.health = { title: '건강보험료', lines };
  }
  const tax = (s.retireTax || 0) + (s.pensionTax || 0) + (s.npTax || 0) + (s.healthIns || 0);
  const parts = [`계좌 ${man(s.totalPriv || 0)}`];
  if (s.myPublicInc) parts.push(`${inp.hasWife ? '본인 ' : ''}공적연금 ${man(s.myPublicInc)}`);
  if (s.wifePublicInc) parts.push(`배우자 공적연금 ${man(s.wifePublicInc)}`);
  if (s.housingInc) parts.push(`주택연금 ${man(s.housingInc)}`);
  items.total = { title: '총 인출', lines: [`${parts.join(' + ')} = ${man(s.totalInc || 0)}`] };
  items.tax = { title: '세금·보험료 합계', lines: [`퇴직 ${man(s.retireTax || 0)} + 연금 ${man(s.pensionTax || 0)} + 공적연금 ${man(s.npTax || 0)} + 건보 ${man(s.healthIns || 0)} = ${man(tax)}`] };
  const net = (s.totalInc || 0) - tax;
  items.net = { title: '세후 실수령', lines: [`총 인출 ${man(s.totalInc || 0)} − 세금·보험료 ${man(tax)} = ${man(net)}`] };
  items.pv = { title: '오늘 돈 가치로', lines: [`세후 ${man(net)} ÷ 물가(1+${pct(inf)})^${yr - inp.todayYear} = ${man(net / Math.pow(1 + inf, yr - inp.todayYear))}`] };
  return { y: yr, items };
}
