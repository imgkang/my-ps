// 파생상태(derived state) 계산 — 서버 전용(독점 로직). 클라의 계산 함수들을 TS로 이식.
//
// 입력: 동기화된 번들의 MyPM 슬라이스(bundle.mypm). holdings 에 마지막 시세(h.price)가
//       포함되어 있어, 라이브 시세 없이도 클라와 동일 결과를 낸다(Stage A). 라이브 시세
//       재계산(Stage B)은 prices 맵으로 h.price 를 덮어써 동일 함수를 재사용한다.
//
// ⚠️ 이 계산식은 클라이언트로 노출되어선 안 된다(알고리즘 숨김 목적).

// index.html 의 계좌 상수와 동일해야 한다.
const MY_ACC_IDS = ['dc', 'pension1', 'pension2', 'irp', 'isa'];
const WIFE_ACC_IDS = ['wife_dc', 'wife_pension1', 'wife_pension2', 'wife_irp', 'wife_isa'];

export interface Holding {
  code: string;
  name?: string;
  price?: number;
  change?: number;
  accounts?: Record<string, { qty?: number; avgPrice?: number }>;
}
// 계좌이전(transfer): inherit 가 있으면 XIRR 계산 시 이전일 현금흐름 대신 원래 입금일 흐름을 쓴다.
//   role 'to'  : 받는 계좌가 원 계좌의 입금기록(inherit)을 계승 → 그 날짜들에 입금한 것으로
//   role 'from': 보내는 계좌는 같은 입금기록을 넘겨줌 → 그 날짜들의 입금을 상쇄
//   (to/from 이 대칭이라 전체 합계 XIRR 은 변하지 않음)
export interface TransferInfo { role?: 'from' | 'to'; inherit?: { date: string; amount: number }[]; total?: number }
export interface Txn { accId: string; date: string; amount?: number; anse?: number; transfer?: TransferInfo }
export interface MyPMData {
  holdings?: Holding[];
  cashAccounts?: Record<string, number>;
  deposits?: { transactions?: Txn[] };
  appSettings?: any;
}
export interface PriceMap { [code: string]: { price?: number; change?: number } }

// 원금의 출처(세제 구분): 세공(세액공제 받은 납입) / 퇴직금 / 안세공(세액공제 안 받은 납입)
export interface FundSources { segong: number; retire: number; anse: number }
export interface AccountDerived { value: number; principal: number; xirr: number | null; fundSources?: FundSources; periods?: import('./periods.js').Periods }
// 스냅샷 형식 버전 — 필드가 늘면 올린다. 저장된 스냅샷이 옛 형식이면 조회 시 재계산.
export const DERIVED_SCHEMA = 3;
export interface DerivedSnapshot {
  accounts: Record<string, AccountDerived>;
  totals: { totalValue: number; totalCash: number; totalPrincipal: number; xirr: number | null; fundSources?: FundSources; periods?: import('./periods.js').Periods };
  computedAt: string;
  schema?: number;
  kd?: import('./kdeal.js').KdDerived; // KDeal(국내보조) 파생 — 부가 섹션(있을 때만)
  nk?: import('./nonk.js').NkDerived; // NonK(해외/USD) 파생 — 부가 섹션(있을 때만)
  // 보유 종목별 최신 시세 맵(국내 6자리 코드 / 미국 티커 키). 프론트가 보유목록 행을
  // per-code fetch 없이 즉시 그릴 수 있도록 동봉한다(가격은 비밀 아님 — 알고리즘만 숨김).
  prices?: PriceMap;
}

// ── 활성 계좌 id (index.html getActiveAccounts 와 동일 규칙) ──
export function activeAccountIds(appSettings: any): string[] {
  const s = appSettings || {};
  const myActive: string[] = s.my?.activeAccIds || MY_ACC_IDS;
  const ids = MY_ACC_IDS.filter((id) => myActive.includes(id));
  for (const e of (s.my?.extraAccounts || [])) if (e?.active !== false && e?.id) ids.push(e.id);
  if (s.hasWife) {
    const wifeActive: string[] = s.wife?.activeAccIds || WIFE_ACC_IDS;
    for (const id of WIFE_ACC_IDS) if (wifeActive.includes(id)) ids.push(id);
    for (const e of (s.wife?.extraAccounts || [])) if (e?.active !== false && e?.id) ids.push(e.id);
  }
  return ids;
}

// ── XIRR (index.html xirrCalc 정확 이식) ──
export function xirrCalc(cashflows: { date: Date; amount: number }[]): number | null {
  if (!cashflows || cashflows.length < 2) return null;
  const t0 = cashflows[0].date.getTime();
  const days = cashflows.map((cf) => (cf.date.getTime() - t0) / 86400000);
  const amounts = cashflows.map((cf) => cf.amount);
  const hasPos = amounts.some((a) => a > 0);
  const hasNeg = amounts.some((a) => a < 0);
  if (!hasPos || !hasNeg) return null;

  let rate = 0.1;
  for (let iter = 0; iter < 200; iter++) {
    let npv = 0, dnpv = 0;
    for (let i = 0; i < amounts.length; i++) {
      const t = days[i] / 365;
      const factor = Math.pow(1 + rate, t);
      npv += amounts[i] / factor;
      dnpv -= amounts[i] * t / (factor * (1 + rate));
    }
    if (Math.abs(npv) < 1e-6) break;
    if (Math.abs(dnpv) < 1e-15) break;
    const delta = npv / dnpv;
    rate -= delta;
    if (rate <= -1) rate = -0.9999;
    if (Math.abs(delta) < 1e-9) break;
  }
  if (!isFinite(rate) || rate <= -1) return null;
  let finalNpv = 0;
  for (let i = 0; i < amounts.length; i++) {
    finalNpv += amounts[i] / Math.pow(1 + rate, days[i] / 365);
  }
  if (Math.abs(finalNpv) > 1e-3) return null;
  if (Math.abs(rate) > 99.99) return null;
  return rate;
}

// index.html calcXIRR 이식. accId=null 이면 활성계좌 전체.
function calcXIRR(
  txns: Txn[], activeIds: Set<string>, totalCurrentValue: number, accId: string | null, now: Date,
): number | null {
  const sel = accId
    ? txns.filter((t) => t.accId === accId)
    : txns.filter((t) => activeIds.has(t.accId));
  if (!sel.length || totalCurrentValue <= 0) return null;
  const flows: { date: string; amount: number }[] = [];
  for (const t of sel) {
    const inh = t.transfer?.inherit;
    if (accId && Array.isArray(inh) && inh.length && (t.transfer?.role === 'to' || t.transfer?.role === 'from')) {
      const sign = t.transfer.role === 'to' ? -1 : 1;
      for (const i of inh) flows.push({ date: String(i.date), amount: sign * (Number(i.amount) || 0) });
    } else {
      flows.push({ date: String(t.date), amount: -(Number(t.amount) || 0) });
    }
  }
  const sorted = flows.sort((a, b) => a.date.localeCompare(b.date));
  const cashflows = sorted.map((f) => ({ date: new Date(f.date), amount: f.amount }));
  cashflows.push({ date: now, amount: totalCurrentValue });
  return xirrCalc(cashflows);
}

// index.html computeAccountValue 이식 (h.price = 시세). prices 가 있으면 우선 사용.
function accountValue(accId: string, holdings: Holding[], cashAccounts: Record<string, number>, prices?: PriceMap): number {
  let total = 0;
  for (const h of holdings) {
    const a = h.accounts && h.accounts[accId];
    const qty = a ? Number(a.qty) || 0 : 0;
    if (qty > 0) {
      const px = prices?.[h.code]?.price;
      total += qty * (px != null ? px : (h.price || 0));
    }
  }
  total += Number(cashAccounts[accId]) || 0;
  return total;
}

// index.html getAccountNetTotal 이식.
function accountNetTotal(accId: string, txns: Txn[]): number {
  return txns.filter((t) => t.accId === accId).reduce((s, t) => s + (Number(t.amount) || 0), 0);
}

// ── 원금 출처 (index.html getAccFundSources 정확 이식) ──
// - DC: 입금 원금 = 퇴직금, 출금은 퇴직금 → 운용수익 순으로 차감
// - ISA: 연금계좌가 아니므로 세공·안세공 없음
// - 개인연금·IRP(추가계좌 포함): 세공 = 입금 − 안세공. 출금은 안세공 → 세공 → 운용수익 순
const DC_ACC_IDS = new Set(['dc', 'wife_dc']);
const BASE_ACC_IDS = new Set([...MY_ACC_IDS, ...WIFE_ACC_IDS]);
function isIsaAccount(accId: string, appSettings: any): boolean {
  if (accId === 'isa' || accId === 'wife_isa') return true;
  if (DC_ACC_IDS.has(accId) || BASE_ACC_IDS.has(accId)) return false;
  const s = appSettings || {};
  const ex = [...(s.my?.extraAccounts || []), ...(s.wife?.extraAccounts || [])].find((e: any) => e?.id === accId);
  return /ISA/i.test(String(ex?.name || accId));
}
const byDateThenBigger = (x: Txn, y: Txn) =>
  (x.date || '').localeCompare(y.date || '') || ((Number(y.amount) || 0) - (Number(x.amount) || 0));
export function accountFundSources(accId: string, txns: Txn[], appSettings: any): FundSources {
  const mine = txns.filter((t) => t.accId === accId).sort(byDateThenBigger);
  if (DC_ACC_IDS.has(accId)) {
    let retire = 0;
    for (const t of mine) retire = Math.max(0, retire + (Number(t.amount) || 0));
    return { segong: 0, retire, anse: 0 };
  }
  if (isIsaAccount(accId, appSettings)) return { segong: 0, retire: 0, anse: 0 };
  let anse = 0, segong = 0;
  for (const t of mine) {
    const amt = Number(t.amount) || 0;
    const tAnse = Number(t.anse) || 0;
    if (t.transfer || amt >= 0) {
      let inflow = amt;
      if (t.transfer?.role === 'to' && Number(t.transfer.total) > amt) inflow = Number(t.transfer.total);
      anse += tAnse;
      segong += inflow - tAnse;
      if (anse < 0) { segong += anse; anse = 0; }
      if (segong < 0) segong = 0;
    } else {
      let w = -amt;
      const fromAnse = Math.min(anse, w); anse -= fromAnse; w -= fromAnse;
      segong -= Math.min(segong, w);
    }
  }
  return { segong: Math.max(0, segong), retire: 0, anse: Math.max(0, anse) };
}

export function computeDerived(mypm: MyPMData, opts?: { prices?: PriceMap; now?: Date }): DerivedSnapshot {
  const holdings = mypm.holdings || [];
  const cashAccounts = mypm.cashAccounts || {};
  const txns = mypm.deposits?.transactions || [];
  const now = opts?.now || new Date();
  const prices = opts?.prices;

  const ids = activeAccountIds(mypm.appSettings);
  const activeSet = new Set(ids);

  const accounts: Record<string, AccountDerived> = {};
  let totalValue = 0, totalCash = 0, totalPrincipal = 0;
  const totalSrc: FundSources = { segong: 0, retire: 0, anse: 0 };
  for (const accId of ids) {
    const value = accountValue(accId, holdings, cashAccounts, prices);
    const principal = accountNetTotal(accId, txns);
    const fundSources = accountFundSources(accId, txns, mypm.appSettings);
    totalSrc.segong += fundSources.segong; totalSrc.retire += fundSources.retire; totalSrc.anse += fundSources.anse;
    accounts[accId] = { value, principal, xirr: calcXIRR(txns, activeSet, value, accId, now), fundSources };
    totalValue += value;
    totalCash += Number(cashAccounts[accId]) || 0;
    totalPrincipal += principal;
  }
  const xirr = calcXIRR(txns, activeSet, totalValue, null, now);

  return {
    accounts,
    totals: { totalValue, totalCash, totalPrincipal, xirr, fundSources: totalSrc },
    computedAt: now.toISOString(),
    schema: DERIVED_SCHEMA,
  };
}
