// 연간계획 — 적립계획·연도별 평가액/원금 투영. 서버 전용(독점 로직).
// index.html 의 연간계획 계산(getPlanYearRange·getCellManwon·getMonthlyPlanYearEndValueWon·
// ISA 만기 이전·renderEvalTable·renderAnnualCharts·_renderMplanSummary·퇴직연금 자동계획)을 그대로 이식.
//
// 웹은 전역 상태(annualPlan·monthlyRecords·wdPlan …)를 쓰지만 여기서는 계산 한 번마다 Ctx 를 만든다.
// ⚠️ 이 계산식은 클라이언트로 노출되어선 안 된다(알고리즘 숨김 목적).
import { accountFundSources, activeAccountIds, type Txn } from './derived.js';
import { accountFlows, dietzBase, type MonthlyRecord } from './records.js';

const MY_ACC_IDS = ['dc', 'pension1', 'pension2', 'irp', 'isa'];
const WIFE_ACC_IDS = ['wife_dc', 'wife_pension1', 'wife_pension2', 'wife_irp', 'wife_isa'];
const DC_ACC_IDS = new Set(['dc', 'wife_dc']);
const BASE_ACC_IDS = new Set([...MY_ACC_IDS, ...WIFE_ACC_IDS]);
const ISA_TR_SEG_MAX = 3_000_000;
const PROJ_XIRR_MIN_YEARS = 5;
export const MPLAN_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#6366f1', '#f97316', '#06b6d4'];

export interface IsaTransferCfg { on?: boolean; toAccId?: string; maturity?: string; mode?: string; amt?: number; seg?: number | null }
export interface Plan {
  id: string; accId: string; frequency?: string; monthlyAmt?: number; monthlyAnse?: number;
  startYear: number; startMonth?: number; startDay?: number; endYear: number; endMonth?: number; endDay?: number;
  continueAfterWd?: boolean; annualJan1?: boolean; isaTransfer?: IsaTransferCfg; _retireGen?: string; _rpKind?: string; _fromWizard?: boolean;
}
interface IsaTr { planId: string; from: string; to: string; T: number; year: number; B: number; X: number; isaPrin: number; prinMoved: number; seg: number; anse: number }

const ACC_BASE_NAMES: Record<string, string> = {
  dc: 'DC 계좌', pension1: '개인연금 1', pension2: '개인연금 2', irp: 'IRP', isa: 'ISA',
  wife_dc: '아내 DC', wife_pension1: '아내 개인연금 1', wife_pension2: '아내 개인연금 2', wife_irp: '아내 IRP', wife_isa: '아내 ISA',
};
// 계좌 이름 — 웹 getAccName 과 같은 규칙
export function accNameOf(id: string, s: any): string {
  const title = s?.wifeTitle || '아내';
  if (ACC_BASE_NAMES[id]) return title === '아내' ? ACC_BASE_NAMES[id] : ACC_BASE_NAMES[id].replace(/^아내/, title);
  const ex = [...(s?.my?.extraAccounts || []), ...(s?.wife?.extraAccounts || [])].find((e: any) => e?.id === id);
  return ex?.name || id;
}
const pad = (n: number) => String(n).padStart(2, '0');
const t3 = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

export function isIsaAcc(accId: string, s: any): boolean {
  if (accId === 'isa' || accId === 'wife_isa') return true;
  if (DC_ACC_IDS.has(accId) || BASE_ACC_IDS.has(accId)) return false;
  const ex = [...(s?.my?.extraAccounts || []), ...(s?.wife?.extraAccounts || [])].find((e: any) => e?.id === accId);
  return /ISA/i.test(String(ex?.name || accId));
}
export function isWifeAcc(id: string, s: any): boolean {
  return WIFE_ACC_IDS.includes(id) || (s?.wife?.extraAccounts || []).some((e: any) => e?.id === id);
}
const recCmpDesc = (a: MonthlyRecord, b: MonthlyRecord) =>
  b.year - a.year || b.month - a.month || (b.day || 0) - (a.day || 0) || (String(b.id) > String(a.id) ? -1 : 1);

// ── 사람별 '처음 인출하는 해' (웹 wdPersonStartYears) ──
export function wdPersonStartYears(wdPlan: any, hasWife: boolean): { my: number; wife: number } {
  const periods: any[] = Array.isArray(wdPlan?.periods) ? wdPlan.periods : [];
  let my = Infinity, wife = Infinity;
  const sorted = periods.slice().filter((p) => Number(p.startYear) > 0).sort((a, b) => a.startYear - b.startYear);
  for (const p of sorted) {
    const t = p.type || 'fixed', c = p.wifeContrib || 'fixed';
    const tot = Number(p.totalAmount) || 0;
    let m: boolean, w: boolean;
    if (t === 'pct' || t === 'drain') { m = true; w = hasWife; }
    else if (!hasWife) { m = tot > 0; w = false; }
    else if (c === 'topup') { const ma = Number(p.myAmount) || 0; m = ma > 0 && tot > 0; w = tot - ma > 0; }
    else if (c === 'ratio') { const r = Number(p.wifeRatio ?? 50); m = tot > 0 && r < 100; w = tot > 0 && r > 0; }
    else if (c === 'drain') { m = tot > 0; w = true; }
    else { const wa = Number(p.wifeAmount) || 0; w = wa > 0; m = tot - wa > 0; }
    if (m && !isFinite(my)) my = p.startYear;
    if (w && !isFinite(wife)) wife = p.startYear;
  }
  if (!isFinite(my) && !isFinite(wife) && sorted.length) my = sorted[0].startYear;
  return { my, wife };
}

// ── 퇴직연금(DB/DC) 자동 적립계획 (웹 rpSchedule / syncRetirePlans) ──
function rpDefault(cy: number) {
  return { use: false, type: 'dc', basis: 'salary', joinYear: cy, salary: 0, salaryRate: 3, contrib: 0, contribRate: 3, convertYear: cy + 1, retireYear: 0, freq: 'annual' };
}

export class AnnualCtx {
  readonly now: Date;
  readonly cy: number;
  readonly s: any;
  readonly hasWife: boolean;
  plans: Plan[];
  readonly recs: MonthlyRecord[];
  readonly txns: Txn[];
  readonly wdPlan: any;
  readonly ap: any;
  readonly values: Record<string, number>;
  readonly totalXirr: number | null;
  private isaPartial: IsaTr[] | null = null;
  private isaUntil: { acc: string; T: number } | null = null;
  private isaList: IsaTr[] | null = null;
  private computingIsa = false;
  private basePlans: Plan[] = [];
  readonly ps: { my: number; wife: number };

  constructor(mypm: any, recs: MonthlyRecord[], values: Record<string, number>, totalXirr: number | null, now = new Date()) {
    this.now = now;
    this.cy = now.getFullYear();
    this.s = mypm?.appSettings || {};
    this.hasWife = !!this.s.hasWife;
    this.ap = mypm?.annualPlan && typeof mypm.annualPlan === 'object' ? mypm.annualPlan : {};
    this.wdPlan = mypm?.wdPlan || {};
    this.recs = recs;
    this.txns = mypm?.deposits?.transactions || [];
    this.values = values;
    this.totalXirr = totalXirr;
    this.ps = wdPersonStartYears(this.wdPlan, this.hasWife);
    const raw: Plan[] = (Array.isArray(this.ap.monthlyPlans) ? this.ap.monthlyPlans : []).filter((p: any) => p && p.accId && Number(p.startYear) && Number(p.endYear));
    this.plans = this.basePlans = this.syncRetirePlans(raw.map((p) => ({ ...p, id: String(p.id) })));
  }

  isIsa(id: string) { return isIsaAcc(id, this.s); }

  // ── 적립시 수익률 ──
  xirrInfo() {
    const x = this.totalXirr;
    if (typeof x !== 'number' || !isFinite(x)) return null;
    let first: string | null = null;
    for (const t of this.txns) if (t.date && (!first || t.date < first)) first = t.date;
    if (!first) return null;
    const yrs = (this.now.getTime() - new Date(first).getTime()) / (365.25 * 864e5);
    return { pct: Math.round(x * 1000) / 10, years: Math.floor(yrs), from: first.slice(0, 7), ok: yrs >= PROJ_XIRR_MIN_YEARS };
  }
  projRatePct(): number {
    if (this.ap.projRateMode === 'xirr') { const xi = this.xirrInfo(); if (xi && xi.ok) return xi.pct; }
    return Number(this.ap.projRate) || 7;
  }

  // ── 인출 시작에 따른 적립 마감 ──
  planDepositCutoffYear(accId?: string): number {
    const y = Number(this.wdPlan?.periods?.[0]?.startYear) || 0;
    if (accId && y > 0) {
      const py = isWifeAcc(accId, this.s) ? this.ps.wife : this.ps.my;
      if (isFinite(py) && py > y) return py;
    }
    return y > 0 ? y : Infinity;
  }
  planCutoffFor(p: Plan): number { return p && p.continueAfterWd ? Infinity : this.planDepositCutoffYear(p && p.accId); }

  // ── 퇴직연금 ──
  getRetirePlan(who: 'my' | 'wife') { return { ...rpDefault(this.cy), ...((this.ap.retirePlans && this.ap.retirePlans[who]) || {}) }; }
  rpRetireYear(who: 'my' | 'wife', rp: any): number {
    if (Number(rp.retireYear) > 0) return Number(rp.retireYear);
    const cut = this.planDepositCutoffYear(who === 'wife' ? 'wife_dc' : 'dc');
    if (isFinite(cut)) return cut - 1;
    const by = Number(who === 'wife' ? this.s.wifeBirthYear : this.s.myBirthYear) || (this.cy - 30);
    return by + 59;
  }
  rpSchedule(who: 'my' | 'wife', rp?: any) {
    rp = rp || this.getRetirePlan(who);
    const cy = this.cy, todayT = this.now.getTime();
    const R = this.rpRetireYear(who, rp);
    const out = { rows: [] as any[], deposits: [] as any[], retireYear: R, lumpYear: 0, lumpAmt: 0, totalDep: 0 };
    if (!rp.use || R < cy) return out;
    const join = Math.min(Number(rp.joinYear) || cy, R);
    const base = (y: number) => rp.basis === 'contrib'
      ? (Number(rp.contrib) || 0) * Math.pow(1 + (Number(rp.contribRate) || 0) / 100, y - cy)
      : (Number(rp.salary) || 0) / 12 * Math.pow(1 + (Number(rp.salaryRate) || 0) / 100, y - cy);
    const dcStart = rp.type === 'dc' ? -Infinity : rp.type === 'db2dc' ? (Number(rp.convertYear) || Infinity) : Infinity;
    const dep = (y: number, m: number, d: number, amt: number, kind: string) => {
      if (!(amt > 0)) return;
      if (t3(y, m, d) <= todayT) return;
      out.deposits.push({ y, m, d, amt, kind }); out.totalDep += amt;
    };
    for (let y = cy; y <= R; y++) {
      const b = base(y);
      if (y >= dcStart) {
        if (rp.type === 'db2dc' && y === dcStart) {
          const svc = Math.max(0, y - join);
          const lump = base(y - 1) * svc;
          dep(y, 1, 2, lump, 'conv');
          out.rows.push({ y, kind: 'conv', amt: lump, svc });
        }
        if (rp.freq === 'quarterly') [3, 6, 9, 12].forEach((m) => dep(y, m, 25, b / 4, 'dc'));
        else dep(y, 12, 25, b, 'dc');
        out.rows.push({ y, kind: 'dc', amt: b });
      } else {
        const svc = y - join + 1;
        out.rows.push({ y, kind: 'db', amt: b, accrued: b * svc, svc });
        if (y === R) { const lump = b * svc; dep(y, 12, 28, lump, 'retire'); out.lumpYear = y; out.lumpAmt = lump; }
      }
    }
    return out;
  }
  // 웹은 로드 시 syncRetirePlans 로 자동계획을 다시 만든다 — 서버도 계산 때마다 같은 규칙으로 재생성
  syncRetirePlans(cur: Plan[]): Plan[] {
    const next = cur.filter((p) => !p._retireGen);
    for (const who of ['my', 'wife'] as const) {
      if (who === 'wife' && !this.hasWife) continue;
      const rp = this.getRetirePlan(who);
      if (!rp.use) continue;
      const accId = who === 'wife' ? 'wife_dc' : 'dc';
      for (const d of this.rpSchedule(who, rp).deposits) {
        next.push({ id: `rp_${who}_${d.y}_${d.m}_${d.kind}`, accId, frequency: 'annual', monthlyAmt: Math.round(d.amt), monthlyAnse: 0,
          startYear: d.y, startMonth: d.m, startDay: d.d, endYear: d.y, endMonth: d.m, endDay: d.d, _retireGen: who, _rpKind: d.kind });
      }
    }
    return next;
  }
  rpUsedAcc(accId: string): boolean {
    if (!DC_ACC_IDS.has(accId)) return false;
    const who = accId === 'wife_dc' ? 'wife' : 'my';
    return this.getRetirePlan(who).use && (who === 'my' || this.hasWife);
  }

  // ── 적립 일정 ──
  annualDepDate(p: Plan, year: number): Date {
    if (p.annualJan1 && year > p.startYear) return new Date(year, 0, 1);
    return new Date(year, (p.startMonth || 1) - 1, p.startDay || 1);
  }
  private afterMaturity(accId: string, t: number) { return !!(this.isaUntil && accId === this.isaUntil.acc && t > this.isaUntil.T); }
  planPeriodsInYear(p: Plan, year: number): number {
    const sy = p.startYear, sm = p.startMonth || 1, sd = p.startDay || 1;
    const ey = p.endYear, em = p.endMonth || 12, ed = p.endDay || 1;
    if (year < sy || year > ey) return 0;
    if (year >= this.planCutoffFor(p)) return 0;
    const startT = t3(sy, sm, sd), endT = t3(ey, em, ed);
    if (p.frequency === 'annual') {
      const t = this.annualDepDate(p, year).getTime();
      return t >= startT && t <= endT && !this.afterMaturity(p.accId, t) ? 1 : 0;
    }
    let cnt = 0;
    for (let m = 1; m <= 12; m++) {
      const d = (m === sm && year === sy) ? sd : (m === em && year === ey) ? ed : 1;
      const t = t3(year, m, d);
      if (t >= startT && t <= endT && !this.afterMaturity(p.accId, t)) cnt++;
    }
    return cnt;
  }
  planPeriodsAfter(p: Plan, year: number): number {
    const sy = p.startYear, sm = p.startMonth || 1, sd = p.startDay || 1;
    const ey = p.endYear, em = p.endMonth || 12, ed = p.endDay || 1;
    if (year < sy || year > ey) return 0;
    if (year >= this.planCutoffFor(p)) return 0;
    const startT = t3(sy, sm, sd), endT = t3(ey, em, ed);
    const minT = Math.max(startT, this.now.getTime());
    if (p.frequency === 'annual') {
      const t = this.annualDepDate(p, year).getTime();
      return t >= minT && t <= endT ? 1 : 0;
    }
    let cnt = 0;
    for (let m = 1; m <= 12; m++) {
      const d = (m === sm && year === sy) ? sd : (m === em && year === ey) ? ed : 1;
      const t = t3(year, m, d);
      if (t >= minT && t <= endT) cnt++;
    }
    return cnt;
  }

  // ── 기록 ──
  lastRecYear(): number {
    let y = -Infinity;
    for (const r of this.recs) if (r.year > y) y = r.year;
    return isFinite(y) ? y : this.cy - 1;
  }
  lastRecDateT(): number {
    if (!this.recs.length) return -Infinity;
    const r = [...this.recs].sort(recCmpDesc)[0];
    return t3(r.year, r.month, r.day || 1);
  }
  accLatestBaseWon(accId: string): number {
    if (this.recs.length) {
      const last = [...this.recs].sort(recCmpDesc)[0];
      if (last.accounts && Object.prototype.hasOwnProperty.call(last.accounts, accId)) return Number(last.accounts[accId]) || 0;
    }
    return Math.max(0, this.values[accId] || 0);
  }
  groupYearEndWon(accIds: string[], year: number): number | null {
    const recs = this.recs.filter((r) => r.year === year);
    if (!recs.length) return null;
    const last = recs.sort((a, b) => b.month - a.month || (b.day || 0) - (a.day || 0) || (String(b.id) > String(a.id) ? -1 : 1))[0];
    return accIds.reduce((s, id) => s + (Number(last.accounts?.[id]) || 0), 0);
  }

  // ── 원금(백만원) ──
  actualCumMil(accId: string, year: number): number {
    const end = `${year}-12-31`;
    const won = this.txns.filter((t) => t.accId === accId && typeof t.date === 'string' && t.date <= end).reduce((s, t) => s + (Number(t.amount) || 0), 0);
    return Math.round(won / 1_000_000);
  }
  actualAnseMil(accId: string, year: number): number {
    if (this.isIsa(accId)) return 0;
    const end = `${year}-12-31`;
    const won = Math.max(0, this.txns.filter((t) => t.accId === accId && typeof t.date === 'string' && t.date <= end).reduce((s, t) => s + (Number(t.anse) || 0), 0));
    return Math.round(won / 1_000_000);
  }
  hasTxnInYear(accId: string, year: number) { return this.txns.some((t) => t.accId === accId && typeof t.date === 'string' && t.date.startsWith(String(year))); }
  isActualCell(accId: string, year: number) {
    if (year < this.cy) return true;
    if (year === this.cy) return false;
    return this.hasTxnInYear(accId, year);
  }
  monthlyPlanIncrManwon(accId: string, year: number): number {
    let v = this.plans.filter((p) => p.accId === accId).reduce((s, p) => s + this.planPeriodsInYear(p, year) * (p.monthlyAmt || 0), 0);
    for (const t of this.isaTransfers()) {
      if (t.year !== year) continue;
      if (t.from === accId) v -= t.isaPrin / 10000;
      if (t.to === accId) v += t.prinMoved / 10000;
    }
    return v;
  }
  monthlyPlanAnseIncrManwon(accId: string, year: number): number {
    let v = this.isIsa(accId) ? 0 : this.plans.filter((p) => p.accId === accId).reduce((s, p) => s + this.planPeriodsInYear(p, year) * (p.monthlyAnse || 0), 0);
    for (const t of this.isaTransfers()) if (t.year === year && t.to === accId) v += t.anse / 10000;
    return v;
  }
  remainingPlanIncrManwon(accId: string, year: number): number {
    return this.plans.filter((p) => p.accId === accId).reduce((s, p) => s + this.planPeriodsAfter(p, year) * (p.monthlyAmt || 0), 0);
  }
  cellMil(accId: string, year: number): number {
    if (this.isActualCell(accId, year)) return this.actualCumMil(accId, year);
    if (year === this.cy) return this.actualCumMil(accId, year);
    let prev: number;
    if (year - 1 === this.cy) {
      const actualPrev = this.actualCumMil(accId, year - 1);
      const planFullPrev = this.actualCumMil(accId, year - 2) + this.monthlyPlanIncrManwon(accId, year - 1) / 100;
      prev = Math.max(actualPrev, planFullPrev);
    } else prev = this.cellMil(accId, year - 1);
    return prev + this.monthlyPlanIncrManwon(accId, year) / 100;
  }
  cellAnseMil(accId: string, year: number): number {
    if (year <= this.cy) return this.actualAnseMil(accId, year);
    let prev: number;
    if (year - 1 === this.cy) {
      const actualPrev = this.actualAnseMil(accId, year - 1);
      const planFullPrev = this.actualAnseMil(accId, year - 2) + this.monthlyPlanAnseIncrManwon(accId, year - 1) / 100;
      prev = Math.max(actualPrev, planFullPrev);
    } else prev = this.cellAnseMil(accId, year - 1);
    return prev + this.monthlyPlanAnseIncrManwon(accId, year) / 100;
  }

  // ── 연말 성장 포함 그해 입금 (원) ──
  monthlyPlanYearEndValueWon(accId: string, year: number, r: number, sinceT = -Infinity): number {
    let total = 0;
    const yrEndT = t3(year, 12, 31);
    const rem = (depT: number) => Math.max(0, (yrEndT - depT) / (365 * 86400000));
    for (const p of this.plans.filter((x) => x.accId === accId)) {
      if (year >= this.planCutoffFor(p)) continue;
      const sy = p.startYear, sm = p.startMonth || 1, sd = p.startDay || 1;
      const ey = p.endYear, em = p.endMonth || 12, ed = p.endDay || 1;
      if (year < sy || year > ey) continue;
      const amt = (p.monthlyAmt || 0) * 10000;
      if (amt <= 0) continue;
      const startT = t3(sy, sm, sd), endT = t3(ey, em, ed);
      if (p.frequency === 'annual') {
        const td = this.annualDepDate(p, year).getTime();
        if (td >= startT && td <= endT && td > sinceT && !this.afterMaturity(accId, td)) total += amt * Math.pow(1 + r, rem(td));
      } else {
        for (let M = 1; M <= 12; M++) {
          const d = (M === sm && year === sy) ? sd : (M === em && year === ey) ? ed : 1;
          const td = t3(year, M, d);
          if (td < startT || td > endT || td <= sinceT || this.afterMaturity(accId, td)) continue;
          total += amt * Math.pow(1 + r, rem(td));
        }
      }
    }
    for (const t of this.isaTransfers()) {
      if (t.year !== year || t.T <= sinceT) continue;
      const g = Math.pow(1 + r, isaYearFrac(t.T));
      if (t.from === accId) total -= t.B * g;
      if (t.to === accId) total += t.X * g;
    }
    return total;
  }

  // 인출계획 계좌 시작 잔액(웹 computeAccStartBal) — ISA 만기 잔고 계산에 사용
  computeAccStartBal(accId: string, startYear: number): number {
    const lastRecYear = this.lastRecYear();
    const r = this.projRatePct() / 100;
    const lastT = this.lastRecDateT();
    if (startYear <= lastRecYear) {
      const v = this.groupYearEndWon([accId], startYear);
      if (v != null && v > 0) return v;
    }
    let base = this.accLatestBaseWon(accId);
    if (this.cy === lastRecYear) base += this.monthlyPlanYearEndValueWon(accId, this.cy, r, lastT);
    for (let yr = lastRecYear + 1; yr <= startYear; yr++) {
      if (yr === this.cy) base = base + this.monthlyPlanYearEndValueWon(accId, yr, r);
      else base = base * (1 + r) + this.monthlyPlanYearEndValueWon(accId, yr, r);
    }
    return base;
  }

  // ── ISA 만기 → 연금계좌 이전 ──
  isaMaturityBalanceWon(p: Plan, planOverride?: Plan | null, earlier?: IsaTr[], opts: { excludeAccPlans?: boolean } = {}): number {
    const tr = p.isaTransfer || {};
    const T = Date.parse((tr.maturity || '') + 'T00:00:00');
    if (!isFinite(T)) return 0;
    const Y = new Date(T).getFullYear();
    const r = this.projRatePct() / 100;
    const saved = this.plans;
    let plans = saved.slice();
    if (planOverride) {
      const i = plans.findIndex((x) => x.id === planOverride.id);
      if (i >= 0) plans[i] = planOverride; else plans.push(planOverride);
    }
    this.plans = plans;
    const prevPartial = this.isaPartial;
    try {
      const ear = earlier || this.isaTransfers().filter((t) => t.T < T && t.planId !== p.id);
      if (opts.excludeAccPlans) this.plans = plans.filter((x) => x.accId !== p.accId);
      this.isaPartial = ear;
      this.isaUntil = { acc: p.accId, T };
      const E = this.computeAccStartBal(p.accId, Y);
      return Math.max(0, E / Math.pow(1 + r, isaYearFrac(T)));
    } finally {
      this.isaPartial = prevPartial;
      this.isaUntil = null;
      this.plans = saved;
    }
  }
  isaTransfers(): IsaTr[] {
    if (this.isaPartial) return this.isaPartial;
    const cacheable = this.plans === this.basePlans;   // 폼 미리보기(계획 바꿔 끼움)는 캐시하지 않음
    if (cacheable && this.isaList) return this.isaList;
    if (this.computingIsa) return [];
    const plans = this.plans.filter((p) => p.isaTransfer?.on && p.isaTransfer.toAccId && p.isaTransfer.maturity);
    if (!plans.length) return cacheable ? (this.isaList = []) : [];
    this.computingIsa = true;
    const list: IsaTr[] = [];
    try {
      const ordered = plans.map((p) => ({ p, T: Date.parse(p.isaTransfer!.maturity + 'T00:00:00') })).filter((x) => isFinite(x.T)).sort((a, b) => a.T - b.T);
      for (const { p, T } of ordered) {
        const tr = p.isaTransfer!;
        const Y = new Date(T).getFullYear();
        if (Y <= this.cy) continue;
        const B = this.isaMaturityBalanceWon(p, null, list.slice());
        if (B <= 0) continue;
        const amt = (Number(tr.amt) || 0) * 10000;
        let X = tr.mode === 'keep' ? B - amt : tr.mode === 'fixed' ? Math.min(amt, B) : B;
        X = Math.max(0, X);
        let isaPrin = 0;
        const prevPartial: IsaTr[] | null = this.isaPartial;
        this.isaPartial = list.slice();
        this.isaUntil = { acc: p.accId, T };
        try { isaPrin = this.cellMil(p.accId, Y) * 1_000_000; } finally { this.isaPartial = prevPartial; this.isaUntil = null; }
        const prinMoved = B > 0 ? Math.max(0, isaPrin) * (X / B) : 0;
        const seg = isaTrSegWon(tr, X);
        list.push({ planId: p.id, from: p.accId, to: tr.toAccId!, T, year: Y, B, X, isaPrin, prinMoved, seg, anse: X - seg });
      }
    } finally { this.computingIsa = false; }
    if (cacheable) this.isaList = list;
    return list;
  }
  isaTransferInMil(accId: string, upToYear: number) {
    const o = { prin: 0, anse: 0, seg: 0 };
    for (const t of this.isaTransfers()) {
      if (t.to !== accId || t.year <= this.cy || t.year > upToYear) continue;
      o.prin += t.prinMoved / 1e6; o.anse += t.anse / 1e6; o.seg += t.seg / 1e6;
    }
    return o;
  }
  isaTransferYearAdjWon(accIds: string[], year: number): number {
    let a = 0;
    for (const t of this.isaTransfers()) {
      if (t.year !== year) continue;
      if (accIds.includes(t.from)) a += t.B - t.isaPrin;
      if (accIds.includes(t.to)) a -= t.X - t.prinMoved;
    }
    return a;
  }

  // ── 표 범위 ──
  planYearRange(): number[] {
    let startYear = this.cy;
    for (const t of this.txns) if (t.date) { const y = parseInt(t.date); if (y > 2010 && y < startYear) startYear = y; }
    for (const r of this.recs) if (r.year > 2010 && r.year < startYear) startYear = r.year;
    startYear = Math.min(startYear, this.cy - 1);
    const g = this.planDepositCutoffYear();
    const wdStart = isFinite(g) ? Math.max(g, ...[this.ps.my, this.ps.wife].filter((y) => isFinite(y))) : g;
    let endYear: number;
    if (isFinite(wdStart) && wdStart > this.cy) {
      endYear = wdStart - 1;
      this.plans.filter((p) => p.continueAfterWd).forEach((p) => { endYear = Math.max(endYear, Number(p.endYear) || 0); });
    } else {
      endYear = this.cy + 7;
      if (this.plans.length) endYear = Math.max(endYear, ...this.plans.map((p) => p.endYear || this.cy));
    }
    endYear = Math.max(endYear, this.cy);
    return Array.from({ length: endYear - startYear + 1 }, (_, i) => startYear + i);
  }

  // 원금 출처(원) — 웹 getAccFundSources(accId, endDate)
  fundSources(accId: string, endDate: string) {
    return accountFundSources(accId, this.txns.filter((t) => (t.date || '') <= endDate), this.s);
  }
  annualDietzBase(accIds: string[], yr: number, prevWon: number, princIncWon: number): number {
    if (yr > this.cy) return (Number(prevWon) || 0) + (Number(princIncWon) || 0) * 0.5;
    let end = `${yr}-12-31`;
    if (yr === this.cy) {
      const recs = this.recs.filter((r) => r.year === this.cy);
      end = recs.length
        ? recs.map((r) => `${r.year}-${pad(r.month)}-${pad(r.day || new Date(r.year, r.month, 0).getDate())}`).sort().pop()!
        : `${this.cy}-${pad(this.now.getMonth() + 1)}-${pad(this.now.getDate())}`;
    }
    const flows = accIds.flatMap((id) => accountFlows(id, this.txns));
    return dietzBase(flows, `${yr - 1}-12-31`, end, prevWon);
  }
}

function isaYearFrac(T: number): number {
  const d = new Date(T), yEnd = new Date(d.getFullYear(), 11, 31).getTime();
  return Math.max(0, (yEnd - T) / (365 * 86400000));
}
function isaTrSegWon(tr: IsaTransferCfg, X: number): number {
  const v = tr && tr.seg;
  if (v != null && (v as any) !== '' && isFinite(Number(v))) return Math.max(0, Math.min(Number(v) * 10000, X));
  return Math.min(X * 0.1, ISA_TR_SEG_MAX);
}

// ──────────────────────────────────────────────────────────────────────────
// 화면용 결과
// ──────────────────────────────────────────────────────────────────────────
export interface YearCell {
  ev: number | null;       // 연말 평가액(원)
  prin: number;            // 원금(백만원, 계승 반영 흐름)
  anse: number; segong: number; retire: number; // 출처(백만원)
  yearly: number | null;   // 당해수익(백만원)
  cum: number | null;      // 누적수익(백만원)
  planRem?: number;        // 올해 남은 계획 원금(백만원)
}
export interface AnnualRow { id: string; name?: string; kind: 'dc' | 'isa' | 'pen' | 'group'; who: 'my' | 'wife'; cells: YearCell[] }
export interface TotalCell {
  ev: number | null; prin: number; prinInc: number | null; planRem: number; anse: number; segong: number;
  profit: number | null; rate: number | null; cumProfit: number | null; cumRate: number | null; inc: number | null;
}
export interface PlanView {
  id: string; accId: string; color: string; frequency: string; monthlyAmt: number; monthlyAnse: number;
  startYear: number; startMonth: number; startDay: number; endYear: number; endMonth: number; endDay: number;
  continueAfterWd: boolean; annualJan1: boolean; isaTransfer?: IsaTransferCfg | null;
  done: number; left: number; progress: number; cut: { ok: boolean; text: string } | null; isa: string | null; hasAutoTxns: boolean; fromWizard: boolean;
}
export interface AnnualView {
  currentYear: number; lastRecYear: number; years: number[];
  projRate: { pct: number; mode: 'input' | 'xirr'; input: number; xirr: { pct: number; years: number; from: string; ok: boolean } | null };
  planEnd: { year: number; age: number | null } | null;
  wdStartYear: number | null; myRetireYear: number | null; birthYear: number | null;
  hero: { year: number; age: number | null; ev: number; prin: number; projected: boolean; wdPrev: boolean; curYearEv: number | null } | null;
  chart: { ev: (number | null)[]; prin: number[]; rate: (number | null)[] };
  rows: AnnualRow[];
  totals: TotalCell[];
  plans: { list: PlanView[]; accOrder: string[]; retire: { who: 'my' | 'wife'; accId: string; text: string; totalDep: number; rp: any }[];
    summary: { perMonth: number; perYear: number; thisYear: number; total: number; anseTot: number; dcTot: number; firstYear: number | null; endYear: number | null;
      years: number[]; byAcc: Record<string, number[]>; wdCut: number | null; cutNote: boolean } };
}

export function computeAnnual(ctx: AnnualCtx): AnnualView {
  const nameOf = (id: string) => accNameOf(id, ctx.s);
  const cy = ctx.cy;
  const years = ctx.planYearRange();
  const projPct = ctx.projRatePct();
  const projRate = projPct / 100;
  const lastRecYear = ctx.lastRecYear();
  const lastRecDateT = ctx.lastRecDateT();
  const s = ctx.s;

  const active = activeAccountIds(s);
  const myExtra = new Set((s.my?.extraAccounts || []).map((e: any) => e.id));
  const wifeExtra = new Set((s.wife?.extraAccounts || []).map((e: any) => e.id));
  const myIds = active.filter((id) => MY_ACC_IDS.includes(id) || myExtra.has(id));
  const wifeIds = active.filter((id) => WIFE_ACC_IDS.includes(id) || wifeExtra.has(id));
  const allIds = [...myIds, ...wifeIds];

  // 표의 평가액 투영 (웹 computeGroupVals)
  const groupVals = (accIds: string[]): Record<number, number | null> => {
    const vals: Record<number, number | null> = {};
    let base = accIds.reduce((s2, id) => s2 + ctx.accLatestBaseWon(id), 0);
    for (const yr of years) {
      if (yr <= lastRecYear) {
        const actual = yr === lastRecYear && ctx.recs.length
          ? accIds.reduce((s2, id) => s2 + ctx.accLatestBaseWon(id), 0)
          : ctx.groupYearEndWon(accIds, yr);
        vals[yr] = actual;
        if (actual !== null) base = actual;
        if (yr === cy) {
          let fd = 0;
          for (const id of accIds) fd += ctx.monthlyPlanYearEndValueWon(id, yr, projRate, lastRecDateT);
          base += fd;
        }
      } else if (yr === cy) {
        vals[yr] = base;
        let d = 0;
        for (const id of accIds) d += ctx.monthlyPlanYearEndValueWon(id, yr, projRate);
        base += d;
      } else {
        let d = 0;
        for (const id of accIds) d += ctx.monthlyPlanYearEndValueWon(id, yr, projRate);
        base = base * (1 + projRate) + d;
        vals[yr] = base;
      }
    }
    return vals;
  };

  // 출처(백만원)
  const srcCache = new Map<string, { anse: number; retire: number; segong: number }>();
  const srcMil = (id: string, yr: number): { anse: number; retire: number; segong: number } => {
    const k = id + ':' + yr;
    const c0 = srcCache.get(k);
    if (c0) return c0;
    let r: { anse: number; retire: number; segong: number };
    if (yr <= cy) {
      const f = ctx.fundSources(id, `${yr}-12-31`);
      r = { anse: f.anse / 1e6, retire: f.retire / 1e6, segong: f.segong / 1e6 };
    } else {
      const c = srcMil(id, cy);
      const dPrin = ctx.cellMil(id, yr) - ctx.cellMil(id, cy);
      if (DC_ACC_IDS.has(id)) r = { anse: 0, retire: Math.max(0, c.retire + dPrin), segong: 0 };
      else {
        const dAnse = ctx.cellAnseMil(id, yr) - ctx.cellAnseMil(id, cy);
        const tin = ctx.isaTransferInMil(id, yr);
        r = { anse: Math.max(0, c.anse + dAnse), retire: 0, segong: Math.max(0, c.segong + (dPrin - tin.prin) - (dAnse - tin.anse) + tin.seg) };
      }
    }
    srcCache.set(k, r);
    return r;
  };
  const flowCache = new Map<string, number>();
  const prinFlowMil = (id: string, yr: number): number => {
    const k = id + ':' + yr;
    const c = flowCache.get(k);
    if (c != null) return c;
    let v: number;
    if (yr <= cy) { const end = `${yr}-12-31`; v = accountFlows(id, ctx.txns).filter((f) => f.date <= end).reduce((s2, f) => s2 + f.amount, 0) / 1e6; }
    else v = prinFlowMil(id, cy) + (ctx.cellMil(id, yr) - ctx.cellMil(id, cy));
    flowCache.set(k, v);
    return v;
  };
  const planRemMil = (ids: string[], yr: number) => (yr === cy ? ids.reduce((s2, id) => s2 + ctx.remainingPlanIncrManwon(id, yr) / 100, 0) : 0);
  const kindOf = (id: string): 'dc' | 'isa' | 'pen' => (DC_ACC_IDS.has(id) ? 'dc' : ctx.isIsa(id) ? 'isa' : 'pen');

  const accCells = (id: string): YearCell[] => {
    const vals = groupVals([id]);
    const evWon = (yr: number) => (yr in vals ? vals[yr] : ctx.groupYearEndWon([id], yr));
    return years.map((yr) => {
      const v = vals[yr];
      const ev = v && Math.abs(v) >= 500_000 ? v : null;
      const prin = prinFlowMil(id, yr);
      let yearly: number | null = null;
      if (ev != null) {
        const pv = evWon(yr - 1);
        const pp = prinFlowMil(id, yr - 1);
        if (pv || Math.abs(pp) < 0.5) yearly = (ev / 1e6 - (pv || 0) / 1e6) - (prin - pp) + ctx.isaTransferYearAdjWon([id], yr) / 1e6;
      }
      const src = kindOf(id) === 'isa' ? { anse: 0, retire: 0, segong: 0 } : srcMil(id, yr);
      return { ev, prin, anse: src.anse, segong: src.segong, retire: src.retire, yearly, cum: ev == null ? null : ev / 1e6 - prin, planRem: planRemMil([id], yr) };
    });
  };
  const groupCells = (ids: string[], gvals: Record<number, number | null>): YearCell[] => years.map((yr) => {
    const v = gvals[yr];
    const ev = v ? v : null;
    const sumPrin = (y: number) => ids.reduce((s2, id) => s2 + prinFlowMil(id, y), 0);
    const prin = sumPrin(yr);
    let yearly: number | null = null;
    if (ev != null) {
      const pv = (yr - 1) in gvals ? gvals[yr - 1] : ctx.groupYearEndWon(ids, yr - 1);
      const pp = sumPrin(yr - 1);
      if (pv || Math.abs(pp) < 0.5) yearly = (ev / 1e6 - (pv || 0) / 1e6) - (prin - pp) + ctx.isaTransferYearAdjWon(ids, yr) / 1e6;
    }
    let anse = 0, segong = 0, retire = 0;
    for (const id of ids) {
      if (ctx.isIsa(id)) continue;
      const src = srcMil(id, yr);
      anse += src.anse; segong += src.segong; retire += src.retire;
    }
    return { ev, prin, anse, segong, retire, yearly, cum: ev == null ? null : ev / 1e6 - prin, planRem: planRemMil(ids, yr) };
  });

  const myVals = groupVals(myIds);
  const wifeVals = wifeIds.length ? groupVals(wifeIds) : {};
  const rows: AnnualRow[] = [];
  for (const id of myIds) rows.push({ id, name: nameOf(id), kind: kindOf(id), who: 'my', cells: accCells(id) });
  rows.push({ id: 'my', kind: 'group', who: 'my', cells: groupCells(myIds, myVals) });
  if (wifeIds.length) {
    for (const id of wifeIds) rows.push({ id, name: nameOf(id), kind: kindOf(id), who: 'wife', cells: accCells(id) });
    rows.push({ id: 'wife', kind: 'group', who: 'wife', cells: groupCells(wifeIds, wifeVals) });
  }

  // 합계 줄
  const totalWon: Record<number, number | null> = {};
  for (const yr of years) { const mv = myVals[yr], wv = (wifeVals as any)[yr]; totalWon[yr] = (mv != null || wv != null) ? (mv || 0) + (wv || 0) : null; }
  const princMil: Record<number, number> = {};
  for (const yr of years) princMil[yr] = allIds.reduce((s2, id) => s2 + ctx.cellMil(id, yr), 0);
  const firstYear = years[0];
  let prevTotalWon: number | null = null;
  const prevRecs = ctx.recs.filter((r) => r.year === firstYear - 1);
  if (prevRecs.length) {
    const last = prevRecs.sort((a, b) => b.month - a.month)[0];
    prevTotalWon = allIds.reduce((s2, id) => s2 + (Number(last.accounts?.[id]) || 0), 0);
  }
  const totSrc = (yr: number, key: 'anse' | 'segong') => allIds.reduce((s2, id) => s2 + (ctx.isIsa(id) ? 0 : srcMil(id, yr)[key]), 0);
  const totals: TotalCell[] = years.map((yr, i) => {
    const tw = totalWon[yr];
    const prevWon = i === 0 ? prevTotalWon : totalWon[years[i - 1]];
    const prevPrinc = i === 0 ? 0 : (princMil[years[i - 1]] || 0);
    let prinInc: number | null = null;
    if (i > 0) {
      let pp = prevPrinc;
      if (years[i - 1] === cy) for (const id of allIds) pp += ctx.remainingPlanIncrManwon(id, years[i - 1]) / 100;
      prinInc = princMil[yr] - pp;
    }
    let profit: number | null = null, rate: number | null = null, inc: number | null = null;
    if (tw != null && prevWon != null) {
      const princIncWon = (princMil[yr] - prevPrinc) * 1_000_000;
      const p = tw - prevWon - princIncWon + ctx.isaTransferYearAdjWon(allIds, yr);
      if (!(yr === cy && yr > lastRecYear)) profit = p / 1e6;
      const b = ctx.annualDietzBase(allIds, yr, prevWon, princIncWon);
      rate = b > 0 ? (p / b) * 100 : 0;
      inc = (tw - prevWon) / 1e6;
    }
    const princWon = princMil[yr] * 1_000_000;
    return {
      ev: tw, prin: princMil[yr], prinInc, planRem: planRemMil(allIds, yr), anse: totSrc(yr, 'anse'), segong: totSrc(yr, 'segong'),
      profit, rate, cumProfit: tw == null ? null : (tw - princWon) / 1e6, cumRate: tw == null ? null : (princWon > 0 ? ((tw - princWon) / princWon) * 100 : 0), inc,
    };
  });

  // 그래프 (웹 renderAnnualCharts — 평가액·원금·연간 이익률)
  const prinAll = years.map((yr) => allIds.reduce((s2, id) => s2 + ctx.cellMil(id, yr), 0));
  const carryGap = () => allIds.reduce((s2, id) => s2 + (ctx.cellMil(id, cy + 1) - ctx.monthlyPlanIncrManwon(id, cy + 1) / 100 - ctx.actualCumMil(id, cy)), 0) * 1_000_000;
  const evWon: (number | null)[] = [];
  let carry = 0;
  {
    let base = allIds.reduce((s2, id) => s2 + ctx.accLatestBaseWon(id), 0);
    for (const yr of years) {
      if (yr <= lastRecYear) {
        const v = yr === lastRecYear && ctx.recs.length ? allIds.reduce((s2, id) => s2 + ctx.accLatestBaseWon(id), 0) : ctx.groupYearEndWon(allIds, yr);
        if (v != null) { base = v; evWon.push(v); } else evWon.push(null);
        if (yr === cy) {
          carry = allIds.reduce((s2, id) => s2 + ctx.monthlyPlanYearEndValueWon(id, yr, projRate, lastRecDateT), 0);
          carry = Math.max(carry, carryGap());
          base += carry;
        }
      } else if (yr === cy) {
        evWon.push(base || null);
        carry = allIds.reduce((s2, id) => s2 + ctx.monthlyPlanYearEndValueWon(id, yr, projRate), 0);
        base += carry;
      } else {
        base = base * (1 + projRate) + allIds.reduce((s2, id) => s2 + ctx.monthlyPlanYearEndValueWon(id, yr, projRate), 0);
        evWon.push(base);
      }
    }
  }
  const rate = years.map((yr, i) => {
    if (i === 0) return null;
    const prev = evWon[i - 1], curr = evWon[i];
    if (prev == null || curr == null) return null;
    const princInc = ((prinAll[i] || 0) - (prinAll[i - 1] || 0)) * 1_000_000;
    let b = ctx.annualDietzBase(allIds, yr, prev, princInc);
    if (yr === cy + 1 && carry > 0) b += Math.min(carry, Math.max(0, princInc)) * 0.5;
    if (b <= 0) return null;
    return Math.round(((curr - prev - princInc + ctx.isaTransferYearAdjWon(allIds, yr)) / b) * 1000) / 10;
  });

  // 큰 숫자: 인출 시작 직전(없으면 마지막 해)
  const w = Number(ctx.wdPlan?.periods?.[0]?.startYear) || 0;
  const by = Number(s.myBirthYear) || 0;
  let hero: AnnualView['hero'] = null;
  {
    let ty = w && years.includes(w - 1) ? w - 1 : years[years.length - 1];
    let i = years.indexOf(ty);
    while (i > 0 && evWon[i] == null) i--;
    if (i >= 0 && evWon[i] != null) {
      ty = years[i];
      const ci = years.indexOf(cy);
      hero = { year: ty, age: by > 0 ? ty - by : null, ev: evWon[i]!, prin: (prinAll[i] || 0) * 1_000_000, projected: ty > lastRecYear, wdPrev: !!w && ty === w - 1,
        curYearEv: ci >= 0 && ty !== cy ? evWon[ci] : null };
    }
  }

  // 적립 끝나는 해
  let planEnd: AnnualView['planEnd'] = null;
  {
    const ends = ctx.plans.filter((p) => (p.monthlyAmt || 0) > 0).map((p) => Math.min(Number(p.endYear) || 0, ctx.planCutoffFor(p) - 1)).filter((y) => y > 0);
    if (ends.length) { const y = Math.max(...ends); planEnd = { year: y, age: by > 0 ? y - by : null }; }
  }

  const xi = ctx.xirrInfo();
  const plans = planList(ctx);
  return {
    currentYear: cy, lastRecYear, years,
    projRate: { pct: projPct, mode: ctx.ap.projRateMode === 'xirr' && xi?.ok ? 'xirr' : 'input', input: Number(ctx.ap.projRate) || 7, xirr: xi },
    planEnd, wdStartYear: w || null, myRetireYear: isFinite(ctx.ps.my) ? ctx.ps.my : (w || null), birthYear: by || null,
    hero, chart: { ev: evWon, prin: prinAll, rate }, rows, totals, plans,
  };
}

// 적립계획 목록·요약 (웹 _mplanListHtml / _renderMplanSummary)
function planList(ctx: AnnualCtx): AnnualView['plans'] {
  const cy = ctx.cy;
  const nameOf = (id: string) => accNameOf(id, ctx.s);
  const all = ctx.plans;
  const order = [...new Set(all.map((p) => p.accId))];
  const colorOf = (id: string) => MPLAN_COLORS[Math.max(0, order.indexOf(id)) % MPLAN_COLORS.length];
  const nowT = ctx.now.getTime();
  const isaText = (p: Plan) => {
    if (!p.isaTransfer?.on) return null;
    const t = ctx.isaTransfers().find((x) => x.planId === p.id);
    const man = (v: number) => Math.round(v / 10000).toLocaleString('ko-KR');
    return `${p.isaTransfer.maturity} 만기 → ${nameOf(p.isaTransfer.toAccId || '')} 이전` + (t ? ` · 예상 ${man(t.X)}만원` : ' · (올해 이전 만기 — 계좌이전 기록으로 처리)');
  };
  const list: PlanView[] = all.filter((p) => !p._retireGen).map((p) => {
    const amt = p.monthlyAmt || 0;
    let done = 0, left = 0;
    for (let y = p.startYear; y <= (p.endYear || cy); y++) {
      const n = ctx.planPeriodsInYear(p, y);
      if (y < cy) done += n;
      else if (y === cy) { const a = ctx.planPeriodsAfter(p, y); done += n - a; left += a; }
      else left += n;
    }
    const S = t3(p.startYear, p.startMonth || 1, p.startDay || 1), E = t3(p.endYear, p.endMonth || 12, p.endDay || 1);
    const progress = E > S ? Math.max(0, Math.min(100, ((nowT - S) / (E - S)) * 100)) : (nowT >= S ? 100 : 0);
    const cutY = ctx.planDepositCutoffYear(p.accId);
    let cut: PlanView['cut'] = null;
    if (isFinite(cutY) && p.endYear >= cutY) {
      cut = p.continueAfterWd ? { ok: true, text: `${cutY}년 이후에도 입금 반영` }
        : { ok: false, text: p.startYear >= cutY ? `인출 시작(${cutY}년) 이후라 전체 제외` : `${cutY}년부터 계산 제외 (인출 시작)` };
    }
    return {
      id: p.id, accId: p.accId, color: colorOf(p.accId), frequency: p.frequency === 'annual' ? 'annual' : 'monthly', monthlyAmt: amt,
      monthlyAnse: ctx.isIsa(p.accId) ? 0 : (p.monthlyAnse || 0),
      startYear: p.startYear, startMonth: p.startMonth || 1, startDay: p.startDay || 1, endYear: p.endYear, endMonth: p.endMonth || 12, endDay: p.endDay || 1,
      continueAfterWd: !!p.continueAfterWd, annualJan1: !!p.annualJan1, isaTransfer: p.isaTransfer?.on ? p.isaTransfer : null,
      done: done * amt, left: left * amt, progress, cut, isa: isaText(p), hasAutoTxns: ctx.txns.some((t: any) => t.autoFromPlan === p.id), fromWizard: !!p._fromWizard,
    };
  });
  const retire: AnnualView['plans']['retire'] = [];
  for (const who of ['my', 'wife'] as const) {
    const accId = who === 'wife' ? 'wife_dc' : 'dc';
    if (!ctx.rpUsedAcc(accId)) continue;
    const rp = ctx.getRetirePlan(who);
    const sc = ctx.rpSchedule(who, rp);
    const fm = (v: number) => { v = Math.round(v || 0); if (Math.abs(v) >= 10000) { const e = v / 10000; return `${e >= 10 ? Math.round(e).toLocaleString('ko-KR') : e.toFixed(1)}억`; } return `${v.toLocaleString('ko-KR')}만`; };
    const typeL: Record<string, string> = { dc: 'DC', db: 'DB', db2dc: 'DB→DC 전환' };
    const basis = rp.basis === 'contrib' ? `연 적립 ${fm(rp.contrib)} +${rp.contribRate || 0}%` : `연봉 ${fm(rp.salary)} +${rp.salaryRate || 0}%`;
    const text = [typeL[rp.type] + (rp.type === 'db2dc' ? `(${rp.convertYear})` : ''), basis, rp.type === 'db' ? '퇴직 시 일시금' : (rp.freq === 'quarterly' ? '분기 적립' : '연말 적립'), `퇴직 ${sc.retireYear}년`].join(' · ');
    retire.push({ who, accId, text, totalDep: sc.totalDep, rp });
  }

  // 요약
  const plans = all.filter((p) => (p.monthlyAmt || 0) > 0);
  const lastYr = plans.reduce((m, p) => Math.max(m, Math.min(p.endYear || cy, ctx.planCutoffFor(p) - 1)), cy);
  const years: number[] = []; for (let y = cy; y <= lastYr; y++) years.push(y);
  const accIds = order.filter((id) => plans.some((p) => p.accId === id));
  const amtOf = (p: Plan, y: number) => (y === cy ? ctx.planPeriodsAfter(p, y) : ctx.planPeriodsInYear(p, y)) * (p.monthlyAmt || 0);
  const anseOf = (p: Plan, y: number) => (ctx.isIsa(p.accId) ? 0 : (y === cy ? ctx.planPeriodsAfter(p, y) : ctx.planPeriodsInYear(p, y)) * (p.monthlyAnse || 0));
  const byAcc: Record<string, number[]> = {};
  for (const id of accIds) byAcc[id] = years.map((y) => plans.filter((p) => p.accId === id).reduce((s2, p) => s2 + amtOf(p, y), 0));
  const yearTot = years.map((_, i) => accIds.reduce((s2, id) => s2 + byAcc[id][i], 0));
  const total = yearTot.reduce((a, b) => a + b, 0);
  const dcTot = accIds.filter((id) => DC_ACC_IDS.has(id)).reduce((s2, id) => s2 + byAcc[id].reduce((a, b) => a + b, 0), 0);
  const anseTot = years.reduce((s2, y) => s2 + plans.reduce((a, p) => a + anseOf(p, y), 0), 0);
  const activeP = plans.filter((p) => {
    const S = t3(p.startYear, p.startMonth || 1, 1), E = new Date(p.endYear, p.endMonth || 12, 1).getTime();
    return S <= nowT && nowT < E && cy < ctx.planCutoffFor(p);
  });
  const perMonth = activeP.filter((p) => p.frequency !== 'annual').reduce((s2, p) => s2 + (p.monthlyAmt || 0), 0);
  const perYear = activeP.filter((p) => p.frequency === 'annual').reduce((s2, p) => s2 + (p.monthlyAmt || 0), 0);
  const activeYrs = years.filter((_, i) => yearTot[i] > 0);
  const wdCut = ctx.planDepositCutoffYear();
  return {
    list, accOrder: order, retire,
    summary: { perMonth, perYear, thisYear: yearTot[0] || 0, total, anseTot, dcTot, firstYear: activeYrs[0] ?? null, endYear: activeYrs[activeYrs.length - 1] ?? null,
      years, byAcc, wdCut: isFinite(wdCut) ? wdCut : null, cutNote: plans.some((p) => (p.endYear || 0) >= ctx.planCutoffFor(p)) },
  };
}

// ISA 만기 잔고 미리보기 (적립계획 폼) — 웹 updateMplanIsaTr 의 계산 부분
export function isaPreview(ctx: AnnualCtx, draft: Plan, tr: IsaTransferCfg) {
  const B = ctx.isaMaturityBalanceWon({ ...draft, isaTransfer: tr }, { ...draft, isaTransfer: { ...tr, on: false } });
  const baseOnly = ctx.isaMaturityBalanceWon({ ...draft, isaTransfer: tr }, { ...draft, isaTransfer: { ...tr, on: false } }, undefined, { excludeAccPlans: true });
  const amt = (Number(tr.amt) || 0) * 10000;
  const X = Math.max(0, tr.mode === 'keep' ? B - amt : tr.mode === 'fixed' ? amt : B);
  return { B, baseOnly, X, seg: isaTrSegWon(tr, X), rate: ctx.projRatePct() };
}

// 계획의 지난 입금 중 아직 기록이 없는 것 (웹 _calcPlanPendingDeposits / applyAutoDeposits 규칙)
export function pendingPlanDeposits(ctx: AnnualCtx, plan: Plan, txns: any[], forApply = false): { date: string; amount: number; anse: number }[] {
  const today = ctx.now;
  const curY = today.getFullYear(), curM = today.getMonth() + 1;
  const todayT = t3(curY, curM, today.getDate());
  const startY = plan.startYear || curY, startM = plan.startMonth || 1, startD = plan.startDay || 1;
  const endY = plan.endYear || curY + 30, endM = plan.endMonth || 12, endD = plan.endDay || 1;
  const amt = (plan.monthlyAmt || 0) * 10000;
  const anse = ctx.isIsa(plan.accId) ? 0 : (plan.monthlyAnse || 0) * 10000;
  if (amt <= 0 || plan._retireGen) return [];
  const startT = t3(startY, startM, startD), endT = t3(endY, endM, endD);
  const lastY = forApply ? Math.min(endY, curY, ctx.planCutoffFor(plan) - 1) : Math.min(endY, curY);
  const out: { date: string; amount: number; anse: number }[] = [];
  outer: for (let y = startY; y <= lastY; y++) {
    const months = plan.frequency === 'annual' ? [(plan.annualJan1 && y > startY) ? 1 : startM] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    for (const m of months) {
      const t = t3(y, m, 1);
      if (t < startT) continue;
      if (t > endT) break outer;
      if (t > todayT) break outer;
      const date = `${y}-${pad(m)}-01`;
      if (!txns.some((x) => x.autoFromPlan === plan.id && x.date === date)) out.push({ date, amount: amt, anse });
    }
  }
  return out;
}
