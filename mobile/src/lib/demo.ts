// 미리보기 모드 — 개발 중(Expo Go·개발 서버)에만 켜지는 샘플 데이터 화면.
//   정식 빌드(TestFlight·앱스토어)에서는 __DEV__ 가 false 라 버튼도, 샘플 응답도 모두 꺼진다.
//   숫자는 화면 확인용으로 지어낸 값이며 서버 계산식과 무관하다(계산식은 서버 전용 원칙 유지).
import type { WdCmpItem, AnnualView, Bundle, CashAdj, CashEdit, DepositEdit, Derived, DividendView, DivEntry, Holding, Me, PlanEdit, PlanEditResult, PlanItem, RecordsView, RecRow, Txn, WdEdit, WdPeriod, WdView, WdYearFx, WdConsView, WdRecView } from './api';

export const DEMO_ENABLED = __DEV__;
export const DEMO_TOKEN = '__mypm_demo__';
export const isDemo = (token: string | null | undefined) => DEMO_ENABLED && token === DEMO_TOKEN;

const H = (code: string, name: string, price: number, change: number, accounts: Holding['accounts']): Holding => ({ code, name, price, change, accounts });
const at = new Date().toISOString();

// 샘플 입출금: 계좌별 원금(아래 demoDerived 의 principal)을 2019~2026년에 나눠 넣은 것처럼 만든다
const DEMO_PRINCIPAL: Record<string, number> = { dc: 85000000, pension1: 62000000, pension2: 30000000, irp: 36000000, wife_pension1: 35000000 };
const demoTxns: Txn[] = Object.entries(DEMO_PRINCIPAL).flatMap(([accId, total]) => {
  const years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];
  const each = Math.round(total / years.length / 100000) * 100000;
  const out: Txn[] = years.map((y, i) => ({
    id: `${accId}_${y}`, accId, date: `${y}-0${1 + (i % 9)}-15`,
    amount: i === years.length - 1 ? total - each * (years.length - 1) : each,
    ...(accId.includes('pension') && i % 3 === 0 ? { anse: 2000000 } : {}),
  }));
  if (accId === 'irp') { out.push({ id: 'irp_w', accId, date: '2024-11-20', amount: -3000000 }); out[6].amount += 3000000; }
  if (accId === 'pension1') out[out.length - 1].autoFromPlan = true;
  return out;
});
// 샘플 계좌이전: 개인연금 2 → IRP (원래 입금기록 계승, 이전 총액은 운용수익 포함)
demoTxns.push(
  { id: 'tr_from', accId: 'pension2', date: '2025-06-10', amount: -5000000,
    transfer: { role: 'from', toAccId: 'irp', principal: 5000000, total: 6200000, inherit: [{ date: '2023-05-15', amount: 1250000, srcId: 'pension2_2023' }, { date: '2024-07-15', amount: 3750000, srcId: 'pension2_2024' }] } },
  { id: 'tr_to', accId: 'irp', date: '2025-06-10', amount: 5000000,
    transfer: { role: 'to', fromAccId: 'pension2', principal: 5000000, total: 6200000, inherit: [{ date: '2023-05-15', amount: 1250000, srcId: 'pension2_2023' }, { date: '2024-07-15', amount: 3750000, srcId: 'pension2_2024' }] } },
);

export const demoMe: Me = { id: 0, email: 'preview@example.com', name: '미리보기' };

// 샘플 현금과 현금 이력(직접 조정 몇 건 + 입금 연동 한 건)
const demoCash: Record<string, number> = { dc: 1450000, pension1: 820000, pension2: 310000, irp: 1240000, wife_pension1: 300000 };
const demoCashAdj: CashAdj[] = [
  { id: 'ca1', date: '2026-11-28', accId: 'irp', type: 'sub', amount: 12000, note: '수수료' },
  { id: 'ca2', date: '2026-10-02', accId: 'pension1', type: 'add', amount: 3150, note: '예탁금 이용료' },
  { id: 'ca3', date: '2026-09-15', accId: 'dc', type: 'add', amount: 48000, note: '잔액 맞추기' },
  { id: 'ca4', date: '2026-09-15', accId: 'pension1', type: 'add', amount: 1000000, note: '납입', txnId: 'pension1_2026' },
];

export const demoBundle: Bundle = {
  version: 1,
  mypm: {
    appSettings: { hasWife: true, wifeTitle: '배우자' },
    cashAccounts: demoCash,
    cashAdjRecords: demoCashAdj,
    deposits: { transactions: demoTxns },
    holdings: [
      H('360750', 'TIGER 미국S&P500', 24310, 215, { pension1: { qty: 2000, avgPrice: 17500 }, irp: { qty: 800, avgPrice: 18200 } }),
      H('458730', 'TIGER 미국배당다우존스', 11870, -40, { pension1: { qty: 3000, avgPrice: 10200 } }),
      H('133690', 'TIGER 미국나스닥100', 148500, 1320, { pension2: { qty: 150, avgPrice: 110000 }, irp: { qty: 60, avgPrice: 120500 } }),
      H('069500', 'KODEX 200', 41250, -310, { wife_pension1: { qty: 900, avgPrice: 33000 } }),
      H('305080', 'TIGER 미국채10년선물', 12050, 25, { dc: { qty: 4000, avgPrice: 11800 } }),
    ],
  },
};

export const demoDerived: Derived = {
  dataVersion: 1,
  pricedAt: at,
  data: {
    computedAt: at,
    totals: { totalValue: 312450000, totalCash: 4120000, totalPrincipal: 248000000, xirr: 0.0874, fundSources: { segong: 145000000, retire: 85000000, anse: 18000000 } },
    accounts: {
      dc: { value: 98200000, principal: 85000000, xirr: 0.052, fundSources: { segong: 0, retire: 85000000, anse: 0 } },
      pension1: { value: 84230000, principal: 62000000, xirr: 0.101, fundSources: { segong: 56000000, retire: 0, anse: 6000000 } },
      pension2: { value: 42100000, principal: 30000000, xirr: 0.124, fundSources: { segong: 24000000, retire: 0, anse: 6000000 } },
      irp: { value: 43050000, principal: 36000000, xirr: 0.081, fundSources: { segong: 36000000, retire: 0, anse: 0 } },
      wife_pension1: { value: 44870000, principal: 35000000, xirr: 0.069, fundSources: { segong: 29000000, retire: 0, anse: 6000000 } },
    },
  },
};

// 미리보기: 입출금 편집을 메모리에만 반영(앱을 다시 켜면 원래대로). 합계·출처 숫자는 바뀌지 않음
export function demoEditDeposit(e: DepositEdit): { ok: true; version: number } {
  const id = () => `demo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const pairOf = (t: Txn) => demoTxns.filter((x) => x === t || (t.transfer && x.transfer && x.date === t.date && x.transfer.role !== t.transfer.role
    && Math.abs(x.amount) === Math.abs(t.amount) && (x.accId === t.transfer.toAccId || x.accId === t.transfer.fromAccId)));
  if (e.op === 'delete') {
    const t = demoTxns.find((x) => x.id === e.id);
    for (const x of t ? pairOf(t) : []) demoTxns.splice(demoTxns.indexOf(x), 1);
  } else if (e.op === 'bulk') {
    for (const r of e.rows) demoTxns.push({ id: id(), accId: e.accId, date: r.date, amount: r.amount, ...(r.anse ? { anse: r.anse } : {}) });
  } else if (e.op === 'transfer') {
    const inherit = (e.inherit ?? []).map((i) => ({ date: demoTxns.find((x) => x.id === i.srcId)?.date ?? e.date, amount: i.amount, srcId: i.srcId }));
    const extra = { ...(e.total ? { total: e.total } : {}), ...(inherit.length ? { inherit } : {}) };
    demoTxns.push({ id: id(), accId: e.from, date: e.date, amount: -e.principal, transfer: { role: 'from', toAccId: e.to, principal: e.principal, ...extra } },
      { id: id(), accId: e.to, date: e.date, amount: e.principal, ...(e.anse ? { anse: e.anse } : {}), transfer: { role: 'to', fromAccId: e.from, principal: e.principal, ...extra } });
  } else if (e.op === 'transferEdit') {
    const t = demoTxns.find((x) => x.id === e.id);
    for (const x of t ? pairOf(t) : []) {
      if (e.total && e.total !== Math.abs(x.amount)) x.transfer!.total = e.total; else delete x.transfer!.total;
      x.transfer!.inherit = (e.inherit ?? []).map((i) => ({ date: demoTxns.find((y) => y.id === i.srcId)?.date ?? x.date, amount: i.amount, srcId: i.srcId }));
      if (x.transfer!.role === 'to') { if (e.anse) x.anse = e.anse; else delete x.anse; }
    }
  } else if (e.op === 'add') {
    demoTxns.push({ id: `demo_${Date.now()}`, accId: e.accId, date: e.date, amount: e.amount, ...(e.anse ? { anse: e.anse } : {}) });
  } else {
    const t = demoTxns.find((x) => x.id === e.id);
    if (t) Object.assign(t, { accId: e.accId, date: e.date, amount: e.amount, anse: e.anse || undefined });
  }
  return { ok: true, version: 1 };
}

// 미리보기: 현금 조정도 메모리에만 반영
export function demoEditCash(e: CashEdit): { ok: true; version: number; id: string; cash: number } {
  const sg = (r: CashAdj) => (r.type === 'add' ? r.amount : -r.amount);
  if (e.op === 'delete') {
    const i = demoCashAdj.findIndex((x) => x.id === e.id);
    if (i < 0) return { ok: true, version: 1, id: e.id, cash: 0 };
    const r = demoCashAdj[i];
    demoCash[r.accId] = (demoCash[r.accId] || 0) - sg(r);
    demoCashAdj.splice(i, 1);
    return { ok: true, version: 1, id: e.id, cash: demoCash[r.accId] };
  }
  const cur = demoCash[e.accId] || 0;
  const type = e.op === 'set' ? (e.balance >= cur ? 'add' : 'sub') : e.type;
  const amount = e.op === 'set' ? Math.abs(e.balance - cur) : e.amount;
  if (e.op === 'update') {
    const r = demoCashAdj.find((x) => x.id === e.id);
    if (r) { demoCash[r.accId] = (demoCash[r.accId] || 0) - sg(r); Object.assign(r, { accId: e.accId, date: e.date, type, amount, note: e.note }); }
  } else demoCashAdj.push({ id: `demo_${Date.now()}`, accId: e.accId, date: e.date, type, amount, note: e.note || (e.op === 'set' ? '잔액 맞추기' : '') });
  demoCash[e.accId] = (demoCash[e.accId] || 0) + (type === 'add' ? amount : -amount);
  return { ok: true, version: 1, id: '', cash: demoCash[e.accId] };
}

// 미리보기: 계좌기록 샘플(분기마다 한 번 기록한 것처럼). 숫자는 화면 확인용으로 지어낸 값
export function demoRecords(acc: string | null): RecordsView {
  const accIds = acc ? [acc] : Object.keys(DEMO_PRINCIPAL);
  const rows: RecRow[] = [];
  let i = 0;
  for (let y = 2019; y <= 2026; y++) for (const m of [3, 6, 9, 12]) {
    if (y === 2026 && m === 12) continue;
    i++;
    const date = `${y}-${String(m).padStart(2, '0')}-28`;
    const p = demoTxns.filter((x) => accIds.includes(x.accId) && x.date <= date).reduce((s, x) => s + x.amount, 0);
    const v = Math.round(p * (1 + 0.0085 * i + 0.04 * Math.sin(i / 2.3)));
    const prev = rows[rows.length - 1];
    const profit = prev ? (v - prev.v) - (p - prev.p) : null;
    rows.push({ id: `d${i}`, year: y, month: m, day: 28, date, label: `${y}.${String(m).padStart(2, '0')}.28`, auto: y === 2026 && m === 9,
      v, p, profit, rate: prev && profit != null && prev.v > 0 ? (profit / prev.v) * 100 : null, accounts: {} });
  }
  const last = new Map<number, RecRow>();
  rows.forEach((r) => last.set(r.year, r));
  const years = [...last.values()].map((r, k, arr) => {
    const prev = arr[k - 1];
    const profit = prev ? (r.v - prev.v) - (r.p - prev.p) : null;
    return { ...r, profit, rate: prev && profit != null && prev.v > 0 ? (profit / prev.v) * 100 : null };
  });
  return { dataVersion: 1, accIds, records: rows.filter((r) => r.v || r.p), years };
}

// 미리보기: 배당 샘플(월배당 ETF 2종 + 분기 1종). 올해 남은 달은 '예상'으로 표시
export function demoDividends(year: number): DividendView {
  const now = new Date();
  const y = year || now.getFullYear();
  const items = [
    { code: '458730', name: 'TIGER 미국배당다우존스', per: 3000 * 62, acc: 'pension1', months: [1,2,3,4,5,6,7,8,9,10,11,12] },
    { code: '360750', name: 'TIGER 미국S&P500', per: 2800 * 75, acc: 'irp', months: [1, 4, 7, 10] },
    { code: '305080', name: 'TIGER 미국채10년선물', per: 4000 * 31, acc: 'dc', months: [1,2,3,4,5,6,7,8,9,10,11,12] },
  ];
  const growth = 1 + (y - 2024) * 0.06;
  const entries: DivEntry[] = [];
  for (const it of items) for (const m of it.months) {
    const auto = y > now.getFullYear() || (y === now.getFullYear() && m > now.getMonth());
    const amt = Math.round(it.per * growth);
    entries.push({ month: m, day: 15, code: it.code, name: it.name, amt, perAcc: { [it.acc]: amt }, auto, ...(auto ? {} : { recId: `${y}${m}${it.code}` }) });
  }
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, actual: 0, estimated: 0 }));
  const st = new Map<string, { code: string; name: string; amt: number; estimated: number }>();
  const ac = new Map<string, { accId: string; amt: number; estimated: number }>();
  for (const e of entries) {
    const m = months[e.month - 1]; if (e.auto) m.estimated += e.amt; else m.actual += e.amt;
    const s = st.get(e.code) || { code: e.code, name: e.name, amt: 0, estimated: 0 }; s.amt += e.amt; if (e.auto) s.estimated += e.amt; st.set(e.code, s);
    const a0 = Object.keys(e.perAcc)[0]; const a = ac.get(a0) || { accId: a0, amt: 0, estimated: 0 }; a.amt += e.amt; if (e.auto) a.estimated += e.amt; ac.set(a0, a);
  }
  const actual = months.reduce((s, m) => s + m.actual, 0), estimated = months.reduce((s, m) => s + m.estimated, 0);
  const recs = new Map<number, DividendView['records'][number]>();
  for (const e of entries.filter((x) => !x.auto)) {
    const r = recs.get(e.month) || { id: `r${y}${e.month}`, date: `${y}-${String(e.month).padStart(2, '0')}-15`, total: 0, misc: false, items: [], perShare: {}, shares: {}, accounts: {}, memo: null, skipCash: false };
    r.total += e.amt; r.items.push({ code: e.code, name: e.name, amt: e.amt }); recs.set(e.month, r);
    const a0 = Object.keys(e.perAcc)[0];
    const q = demoBundle.mypm?.holdings?.find((h) => h.code === e.code)?.accounts?.[a0]?.qty || 100;
    r.perShare[e.code] = Math.round(e.amt / q); r.shares[e.code] = { [a0]: q }; r.accounts[a0] = (r.accounts[a0] || 0) + e.amt;
  }
  return {
    dataVersion: 1, year: y,
    years: [2024, 2025, 2026].filter((x) => x <= now.getFullYear()).map((x) => ({ year: x, total: Math.round((items.reduce((s, it) => s + it.per * it.months.length, 0)) * (1 + (x - 2024) * 0.06)) })),
    total: actual + estimated, actual, estimated, months, entries,
    byStock: [...st.values()].sort((a, b) => b.amt - a.amt), byAccount: [...ac.values()].sort((a, b) => b.amt - a.amt),
    yoc: { rate: ((actual + estimated) / 200000000) * 100, principal: 200000000 },
    records: [...recs.values()].sort((a, b) => (a.date < b.date ? 1 : -1)),
  };
}

// 미리보기: 연간계획 샘플 — 숫자는 화면 확인용(단순 복리로 지어낸 값, 서버 계산식과 무관)
const PLAN_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];
const demoPlans: PlanItem[] = [
  { accId: 'pension1', amt: 50, anse: 0, f: 'monthly' as const, sy: 2024, ey: 2032 },
  { accId: 'irp', amt: 300, anse: 0, f: 'annual' as const, sy: 2025, ey: 2032 },
  { accId: 'pension2', amt: 30, anse: 10, f: 'monthly' as const, sy: 2026, ey: 2035 },
  { accId: 'wife_pension1', amt: 25, anse: 0, f: 'monthly' as const, sy: 2026, ey: 2034 },
].map((p, i) => ({
  id: `dp${i}`, accId: p.accId, color: PLAN_COLORS[i], frequency: p.f, monthlyAmt: p.amt, monthlyAnse: p.anse,
  startYear: p.sy, startMonth: 1, startDay: 1, endYear: p.ey, endMonth: 12, endDay: 1, continueAfterWd: false, annualJan1: false, isaTransfer: null,
  done: p.amt * (p.f === 'annual' ? 2 : 30), left: p.amt * (p.f === 'annual' ? 7 : 80), progress: 25 + i * 10,
  cut: p.ey >= 2033 ? { ok: false, text: '2033년부터 계산 제외 (인출 시작)' } : null, isa: null, hasAutoTxns: i === 0, fromWizard: false,
}));
let demoRate = 6;
export function demoAnnual(): AnnualView {
  const cy = new Date().getFullYear();
  const years: number[] = []; for (let y = 2019; y <= 2032; y++) years.push(y);
  const accs = [['dc', 'DC 계좌', 'dc', 'my', 8.5], ['pension1', '개인연금 1', 'pen', 'my', 6.2], ['pension2', '개인연금 2', 'pen', 'my', 3], ['irp', 'IRP', 'pen', 'my', 3.6], ['wife_pension1', '배우자 개인연금 1', 'pen', 'wife', 3.5]] as const;
  const r = demoRate / 100;
  const cellsOf = (base: number) => {
    let ev = 0, prin = 0, prevEv = 0, prevPrin = 0;
    return years.map((y, i) => {
      prevEv = ev; prevPrin = prin;
      prin += base * (y <= cy ? 1 : 0.8);
      ev = (ev * (1 + (y <= cy ? 0.04 + 0.05 * Math.sin(i) : r))) + base * (y <= cy ? 1 : 0.8) * 1e6;
      const evM = ev / 1e6;
      return { ev, prin, anse: prin * 0.1, segong: prin * 0.9, retire: 0, yearly: i ? (evM - prevEv / 1e6) - (prin - prevPrin) : null, cum: evM - prin, planRem: y === cy ? base * 0.1 : 0 };
    });
  };
  const rows: AnnualView['rows'] = [];
  const sum = (list: AnnualView['rows']) => years.map((_, i) => {
    const pick = (k: 'prin' | 'anse' | 'segong' | 'retire') => list.reduce((s, x) => s + (x.cells[i][k] as number), 0);
    const ev = list.reduce((s, x) => s + (x.cells[i].ev || 0), 0);
    const prin = pick('prin');
    const y = list.reduce((s, x) => s + (x.cells[i].yearly || 0), 0);
    return { ev, prin, anse: pick('anse'), segong: pick('segong'), retire: pick('retire'), yearly: i ? y : null, cum: ev / 1e6 - prin, planRem: 0 };
  });
  for (const who of ['my', 'wife'] as const) {
    const mine: AnnualView['rows'] = accs.filter((a) => a[3] === who).map((a) => {
      const cells = cellsOf(a[4]);
      if (a[2] === 'dc') cells.forEach((c) => { c.retire = c.prin; c.anse = 0; c.segong = 0; });
      return { id: a[0], name: a[1], kind: a[2], who, cells };
    });
    rows.push(...mine, { id: who, kind: 'group', who, cells: sum(mine) });
  }
  const groups = rows.filter((x) => x.kind === 'group');
  const tot = sum(groups);
  const totals = tot.map((c, i) => {
    const prev = i ? tot[i - 1] : null;
    const profit = prev ? (c.ev - prev.ev) / 1e6 - (c.prin - prev.prin) : null;
    return { ev: c.ev, prin: c.prin, prinInc: prev ? c.prin - prev.prin : null, planRem: years[i] === cy ? 12 : 0, anse: c.anse, segong: c.segong,
      profit, rate: prev && prev.ev ? ((profit || 0) * 1e6 / prev.ev) * 100 : null, cumProfit: c.ev / 1e6 - c.prin,
      cumRate: c.prin ? ((c.ev / 1e6 - c.prin) / c.prin) * 100 : null, inc: prev ? (c.ev - prev.ev) / 1e6 : null };
  });
  const last = totals[totals.length - 1];
  const sYears: number[] = []; for (let y = cy; y <= 2032; y++) sYears.push(y);
  const byAcc: Record<string, number[]> = {};
  for (const p of demoPlans) byAcc[p.accId] = sYears.map((y) => (y >= p.startYear && y <= Math.min(p.endYear, 2032) ? p.monthlyAmt * (p.frequency === 'annual' ? 1 : y === cy ? 1 : 12) : 0));
  const total = Object.values(byAcc).flat().reduce((a, b) => a + b, 0);
  return {
    dataVersion: 1, currentYear: cy, lastRecYear: cy, years,
    projRate: { pct: demoRate, mode: 'input', input: demoRate, xirr: { pct: 8.7, years: 7, from: '2019-01', ok: true } },
    planEnd: { year: 2032, age: 57 }, wdStartYear: 2033, myRetireYear: 2033, birthYear: 1975,
    hero: { year: 2032, age: 57, ev: last.ev || 0, prin: last.prin * 1e6, projected: true, wdPrev: true, curYearEv: totals[years.indexOf(cy)]?.ev ?? null },
    chart: { ev: totals.map((x) => x.ev), prin: totals.map((x) => x.prin), rate: totals.map((x) => (x.rate == null ? null : Math.round(x.rate * 10) / 10)) },
    rows, totals,
    plans: {
      list: demoPlans, accOrder: demoPlans.map((p) => p.accId),
      retire: [{ who: 'my', accId: 'dc', text: 'DC · 연봉 7,200만 +3% · 연말 적립 · 퇴직 2032년', totalDep: 3600 }],
      summary: { perMonth: 105, perYear: 300, thisYear: 105, total, anseTot: 600, dcTot: 0, firstYear: cy, endYear: 2032, years: sYears, byAcc, wdCut: 2033, cutNote: true },
    },
  };
}
export function demoEditPlan(e: PlanEdit): PlanEditResult {
  if (e.op === 'rate') { if (e.projRate != null) demoRate = e.projRate; return { ok: true, version: 1 }; }
  if (e.op === 'delete') { const i = demoPlans.findIndex((p) => p.id === e.id); if (i >= 0) demoPlans.splice(i, 1); return { ok: true, version: 1 }; }
  const [sy, sm, sd] = e.plan.start.split('-').map(Number), [ey, em, ed] = e.plan.end.split('-').map(Number);
  const v = { accId: e.plan.accId, frequency: e.plan.frequency, monthlyAmt: e.plan.monthlyAmt, monthlyAnse: e.plan.monthlyAnse || 0, startYear: sy, startMonth: sm, startDay: sd,
    endYear: ey, endMonth: em, endDay: ed, continueAfterWd: !!e.plan.continueAfterWd, annualJan1: !!e.plan.annualJan1, isaTransfer: e.plan.isaTransfer ?? null };
  if (e.op === 'update') { const p = demoPlans.find((x) => x.id === e.id); if (p) Object.assign(p, v); }
  else demoPlans.push({ ...v, id: `dp${Date.now()}`, color: PLAN_COLORS[demoPlans.length % 5], done: 0, left: v.monthlyAmt * 12, progress: 0, cut: null, isa: null, hasAutoTxns: false, fromWizard: false });
  return { ok: true, version: 1 };
}

// 미리보기: 인출계획 샘플 — 단순 계산으로 지어낸 숫자(서버 계산식과 무관)
const demoWd = {
  retireAge: 60, basicWithdraw: 15, myCons: true, wifeCons: true, consApplied: null as null | { myPP1Anse: number; wifePP1Anse: number },
  returnRate: 4, inflation: 2.2, endAge: 95, pensionMode: 'include' as 'include' | 'add',
  periods: [
    { startYear: 2033, type: 'fixed', totalAmount: 400, myAmount: 300, wifeAmount: 100, wifeContrib: 'fixed', wifeRatio: 50, pct: 4, drainYear: null, wifeDrainYear: null, splitValType: 'pv' },
    { startYear: 2045, type: 'fixed', totalAmount: 300, myAmount: 300, wifeAmount: 0, wifeContrib: 'ratio', wifeRatio: 40, pct: 4, drainYear: null, wifeDrainYear: null, splitValType: 'pv' },
  ] as Omit<WdPeriod, 'endYear' | 'drain'>[],
  np: 150,
};
export function demoWithdrawal(): WdView {
  const cy = new Date().getFullYear();
  const by = 1975, wby = 1978, end = by + demoWd.endAge;
  const accs = [
    { id: 'dc', name: 'DC 계좌', color: '#f59e0b', who: 'my' as const, dc: true, bal: 210e6 },
    { id: 'pension1', name: '개인연금 1', color: '#3b82f6', who: 'my' as const, dc: false, bal: 160e6 },
    { id: 'pension2', name: '개인연금 2', color: '#6366f1', who: 'my' as const, dc: false, bal: 90e6 },
    { id: 'irp', name: 'IRP', color: '#0ea5e9', who: 'my' as const, dc: false, bal: 70e6 },
    { id: 'wife_pension1', name: '배우자 개인연금 1', color: '#ec4899', who: 'wife' as const, dc: false, bal: 110e6 },
  ];
  const r = demoWd.returnRate / 100, inf = demoWd.inflation / 100;
  const periods: WdPeriod[] = demoWd.periods.map((p, i, a) => ({ ...p, endYear: a[i + 1] ? a[i + 1].startYear - 1 : end, drain: null }));
  const bal: Record<string, number> = Object.fromEntries(accs.map((a) => [a.id, a.bal]));
  const rows: WdView['rows'] = [];
  for (let y = 2033; y <= end; y++) {
    const p = [...periods].reverse().find((x) => y >= x.startYear) ?? periods[0];
    const infl = Math.pow(1 + inf, y - cy);
    const myPub = y >= 2040 ? demoWd.np * 12e4 * Math.pow(1 + inf, y - 2040) : 0;
    const wifePub = y >= 2043 ? 80 * 12e4 * Math.pow(1 + inf, y - 2043) : 0;
    const wifeShare = p.wifeContrib === 'ratio' ? p.wifeRatio / 100 : p.wifeAmount / Math.max(1, p.totalAmount);
    let needMy = Math.max(0, p.totalAmount * 12e4 * infl * (1 - wifeShare) - myPub);
    let needWife = Math.max(0, p.totalAmount * 12e4 * infl * wifeShare - wifePub);
    const w: WdView['rows'][number]['w'] = {};
    for (const a of accs) {
      const need = a.who === 'my' ? needMy : needWife;
      const out = Math.min(bal[a.id], need);
      if (a.who === 'my') needMy -= out; else needWife -= out;
      bal[a.id] = Math.max(0, (bal[a.id] - out) * (1 + r));
      const tax = out * (a.dc ? 0.042 : 0.055);
      w[a.id] = a.dc ? [0, Math.round(out), 0, 0] : [Math.round(out * 0.2), 0, Math.round(out * 0.8), Math.round(tax)];
    }
    const priv = Object.values(w).reduce((s, v) => s + v[0] + v[1] + v[2], 0);
    const pTax = Object.values(w).reduce((s, v) => s + v[3], 0);
    rows.push({ y, myAge: y - by, wifeAge: y - wby, on: true, w, bal: Object.fromEntries(accs.map((a) => [a.id, Math.round(bal[a.id])])),
      balP: Object.fromEntries(accs.map((a) => [a.id, (a.dc ? [0, Math.round(bal[a.id]), 0] : [Math.round(bal[a.id] * 0.2), 0, Math.round(bal[a.id] * 0.8)]) as [number, number, number]])),
      myPub: Math.round(myPub), wifePub: Math.round(wifePub), housing: 0, priv, inc: priv + Math.round(myPub + wifePub),
      retireTax: Math.round((w.dc?.[1] || 0) * 0.042), pensionTax: pTax, npTax: Math.round((myPub + wifePub) * 0.02), health: Math.round(1.6e6 * infl), healthDep: false,
      target: Math.round(p.totalAmount * 12e4 * infl), shortfall: 0, myUnmet: Math.round(needMy), wifeUnmet: Math.round(needWife), infl });
  }
  const last = rows[rows.length - 1];
  const fin = Object.values(last.bal || {}).reduce((a, b) => a + b, 0);
  return {
    dataVersion: 1, ready: true, currentYear: cy, hasWife: true, wifeTitle: '배우자', myBirthYear: by, wifeBirthYear: wby,
    settings: { returnRate: demoWd.returnRate, inflation: demoWd.inflation, endAge: demoWd.endAge, pensionMode: demoWd.pensionMode, minStartYear: 2030, maxYear: end,
      retireAge: demoWd.retireAge, basicWithdraw: demoWd.basicWithdraw, myAutoConsolidate: demoWd.myCons, wifeAutoConsolidate: demoWd.wifeCons },
    periods,
    incomes: [{ who: 'my', k: 'np', label: '국민연금', monthlyManwon: demoWd.np, mode: 'none', years: 0, modes: ['none', 'delay', 'early'], startYear: 2040 },
      { who: 'wife', k: 'np', label: '국민연금', monthlyManwon: 80, mode: 'early', years: 1, modes: ['none', 'delay', 'early'], startYear: 2043 }],
    housing: null,
    metrics: { totalWithdraw: 0, totalTax: 0, finalBalance: Math.round(fin / 1e6), pvBalance: Math.round(fin / last.infl / 1e6), monthlyNetManwon: 352, minMonthlyNetManwon: 318,
      effectiveTaxRate: 6.8, depletedYear: null, depletedEarly: false, survivalAge: 100, endAge: demoWd.endAge, gapFrom: null, gapTo: null, myDryYear: null, wifeDryYear: null,
      tax: { avg: 18.4, max: 26.1, maxYear: 2041, firstYear: 2033, first: 14.2 }, health: { avg: 13.3, max: 13.3, maxYear: 2033, firstYear: 2033, first: 13.3, depN: 0 } },
    shortfall: null, cons: { virtual: !!demoWd.consApplied, my: !!demoWd.consApplied, wife: !!demoWd.consApplied, myYear: null, wifeYear: null }, isaRouting: [],
    startYear: 2033,
    accounts: accs.map((a) => ({ id: a.id, name: a.name, color: a.color, who: a.who, dc: a.dc, joinYear: null,
      init: { anse: a.dc ? 0 : a.bal * 0.2, dcPrincipal: a.dc ? a.bal : 0, regular: a.dc ? 0 : a.bal * 0.8, total: a.bal } })),
    rows,
    scenBase: { idx: 0, name: '기본안', modified: false },
    scenarios: demoScen.map((x, idx) => ({ idx, name: x.name, savedAt: x.savedAt, startYear: x.p[0].startYear, returnRate: x.rate, monthlyNet: x.net, survivalAge: x.surv, hasPlan: true })),
  };
}
// 미리보기 시나리오 (지어낸 값)
const demoScen = [
  { name: '기본안', savedAt: '11/20', rate: 4, net: 352, surv: 100, p: [{ startYear: 2033 }] },
  { name: '일찍 시작', savedAt: '12/2', rate: 4, net: 318, surv: 94, p: [{ startYear: 2030 }] },
  { name: '수익률 5%', savedAt: '12/3', rate: 5, net: 371, surv: 100, p: [{ startYear: 2033 }] },
  { name: '주택연금 추가', savedAt: '12/5', rate: 4, net: 395, surv: 100, p: [{ startYear: 2033 }] },
  { name: '늦게 시작', savedAt: '12/7', rate: 4, net: 402, surv: 100, p: [{ startYear: 2035 }] },
];
export function demoWdCompare(keys: string[], endAge?: number | null): { items: WdCmpItem[] } {
  const by = 1975;
  const mk = (k: number): WdCmpItem['r'] => {
    const start = k === 1 ? 2030 : 2033, ea = endAge || 95, end = by + ea;
    const years: number[] = [];
    for (let y = start; y <= end; y++) years.push(y);
    const base = k === 1 ? 318 : k === 0 ? 352 : 365;
    const net = years.map((y, i) => Math.round(base - (y >= 2040 ? 0 : 20) + Math.sin(i / 3) * 6));
    const bal = years.map((_, i) => Math.max(0, Math.round((5.2 - i * (k === 1 ? 0.13 : 0.11) - k * 0.2) * 100) / 100));
    return {
      m: { monthlyNetManwon: base, minMonthlyNetManwon: base - 30, pvBalance: Math.round(bal[bal.length - 1] * 100), finalBalance: Math.round(bal[bal.length - 1] * 230),
        effectiveTaxRate: 6.8 + k * 0.4, depletedYear: k === 1 && ea > 92 ? by + 92 : null, survivalAge: k === 1 ? 92 : 100 },
      endAge: ea, rate: 4, hasDrain: false, hasPlan: true, years, net,
      tax: years.map((y) => (y < 2040 ? 14 + k : 22 - k)), hlt: years.map(() => 13), bal,
      netPV: base * 12e4 * years.length, netNom: base * 12e4 * years.length * 1.5, taxPV: (20 + k) * 12e4 * years.length, taxNom: (20 + k) * 12e4 * years.length * 1.5,
      minYr: start, minM: base - 30,
      inputs: [['인출 시작', `${start}년 (${start - by}세)`], ['인출 방식', `${start}~ 월 ${k === 2 ? 420 : 400}만`], ['계산 종료 나이', `${ea}세`], ['예상 수익률', '4%'],
        ['물가상승률', '2.2%'], ['국민연금(본인)', '2040년~ 월 150만'], ['주택연금', '없음'], ['앞으로 적립', '월 105만 · 2032년까지']],
    };
  };
  return { items: keys.map((key) => {
    const k = key === 'cur' ? 2 : Number(key);
    const r = mk(k);
    const st = (d: number) => r ? { ...r, m: { ...r.m, pvBalance: Math.max(0, r.m.pvBalance + d * 90), depletedYear: d < 0 && k === 1 ? by + 88 + d : r.m.depletedYear } } : null;
    return { key, name: key === 'cur' ? '현재 설정' : demoScen[k]?.name ?? key, r, stress: { '-1': st(-1), '-2': st(-2), '1': st(1), '2': st(2) } };
  }) };
}
export function demoEditWd(e: WdEdit): { ok: true; version: number } {
  if (e.op === 'settings') {
    if (e.returnRate != null) demoWd.returnRate = e.returnRate;
    if (e.inflation != null) demoWd.inflation = e.inflation;
    if (e.endAge != null) demoWd.endAge = e.endAge;
    if (e.pensionMode) demoWd.pensionMode = e.pensionMode;
    if (e.retireAge != null) demoWd.retireAge = e.retireAge;
    if (e.basicWithdraw != null) demoWd.basicWithdraw = e.basicWithdraw;
    if (e.myAutoConsolidate != null) demoWd.myCons = e.myAutoConsolidate;
    if (e.wifeAutoConsolidate != null) demoWd.wifeCons = e.wifeAutoConsolidate;
  } else if (e.op === 'periods') demoWd.periods = e.periods.map((p) => ({ ...p }));
  else if (e.op === 'income' && e.monthlyManwon != null && e.who === 'my') demoWd.np = e.monthlyManwon;
  else if (e.op === 'consApply') { demoWd.consApplied = { myPP1Anse: (e.my?.pp1AnseMv ?? 0) * 1e6, wifePP1Anse: (e.wife?.pp1AnseMv ?? 0) * 1e6 }; demoWd.myCons = true; demoWd.wifeCons = true; }
  else if (e.op === 'consClear') demoWd.consApplied = null;
  else if (e.op === 'recConfirm') demoRec.months[e.ym] = Object.fromEntries(Object.entries(e.acc).filter(([, v]) => v > 0).map(([k, v]) => [k, v * 1e4]));
  else if (e.op === 'recDelete') delete demoRec.months[e.ym];
  else if (e.op === 'recDay') demoRec.day = e.day;
  return { ok: true, version: 1 };
}

// 미리보기: 선택한 해의 계산식 (서버 compute/wdyear.ts 와 같은 모양, 표본 숫자로 단순화)
export function demoWdYear(y: number): WdYearFx {
  const v = demoWithdrawal();
  const r = v.rows.find((x) => x.y === y);
  if (!r) return { y, items: {} };
  const man = (won: number) => `${Math.round(won / 1e4).toLocaleString('ko-KR')}만원`;
  const items: WdYearFx['items'] = {};
  for (const a of v.accounts) {
    const w = r.w[a.id];
    if (!w || w[0] + w[1] + w[2] <= 0) continue;
    const lines: string[] = [];
    if (w[0] > 0) lines.push(`비과세분 ${man(w[0])} — 세액공제를 받지 않은 원금이라 세금 없음`);
    if (w[1] > 0) lines.push(`퇴직금 ${man(w[1])} × 퇴직소득세 실효 ${r.retireTax > 0 ? Math.round(r.retireTax / w[1] * 1000) / 10 : 0}% = 세금 ${man(r.retireTax)}`);
    if (w[2] > 0) lines.push(`연금소득 ${man(w[2])} × 세율 ${Math.round(w[3] / w[2] * 1000) / 10}% = 세금 ${man(w[3])}`, '그해 연금소득 합계 ≤ 1,500만원 → 나이 기준 세율(70세 미만 5.5%)');
    items[`acc:${a.id}`] = { title: '계좌 인출', lines };
  }
  const tax = r.retireTax + r.pensionTax + r.npTax + r.health;
  const n = y - v.currentYear;
  if (r.myPub > 0) items.pubMy = { title: '공적연금', lines: [`국민연금: 월 150만원(오늘 돈) × 12개월 × 물가(1+2.5%)^${n} = ${man(r.myPub)}`] };
  items.retireTax = { title: '퇴직소득세', lines: ['퇴직금 인출 × 실효세율', '실효세율 = 퇴직소득세율 × 연금수령 감면(10년차까지 70%, 이후 60%)'] };
  items.pensionTax = { title: '연금소득세', lines: [`연금소득 인출 × 세율 = ${man(r.pensionTax)}`, '연 1,500만원 초과면 전부 16.5%(분리과세), 아니면 나이 기준(70세 미만 5.5% · 80세 미만 4.4% · 이후 3.3%)'] };
  items.npTax = { title: '공적연금 소득세', lines: [`공적연금 ${man(r.myPub + r.wifePub)} × 세율 = ${man(r.npTax)}`] };
  items.health = { title: '건강보험료', lines: r.healthDep ? ['피부양자 → 0원 (각자 공적연금 연 2,000만원 이하 · 재산 요건 충족)']
    : ['소득분: 공적연금 × 반영 50% × 보험료율 7.19%', '재산분: 월 보험료(오늘 돈) × 12 × 물가', `(소득분 + 재산분) × (1 + 장기요양 13.14%) = ${man(r.health)}`] };
  items.tax = { title: '세금·보험료 합계', lines: [`퇴직 ${man(r.retireTax)} + 연금 ${man(r.pensionTax)} + 공적연금 ${man(r.npTax)} + 건보 ${man(r.health)} = ${man(tax)}`] };
  items.total = { title: '총 인출', lines: [`계좌 ${man(r.priv)}${r.myPub + r.wifePub > 0 ? ` + 공적연금 ${man(r.myPub + r.wifePub)}` : ''}${r.housing > 0 ? ` + 주택연금 ${man(r.housing)}` : ''} = ${man(r.inc)}`] };
  items.net = { title: '세후 실수령', lines: [`총 인출 ${man(r.inc)} − 세금·보험료 ${man(tax)} = ${man(r.inc - tax)}`] };
  items.pv = { title: '오늘 돈 가치로', lines: [`세후 ${man(r.inc - tax)} ÷ 물가(1+2.5%)^${n} = ${man((r.inc - tax) / r.infl)}`] };
  return { y, items };
}

// 미리보기: 계좌 통합(가상) 화면
export function demoWdCons(): WdConsView {
  const M = 1e6;
  return {
    ready: true, startYear: 2033, hasWife: true, wifeTitle: '배우자', realAvailable: false,
    applied: demoWd.consApplied, autoOn: { my: demoWd.myCons, wife: demoWd.wifeCons },
    people: [
      { who: 'my', baseYear: 2032, dcEarnedManwon: 0, auto: { pp1Ids: ['pension2', 'irp'], pp2Ids: ['pension1'] }, accounts: [
        { id: 'dc', name: 'IRP(DC)', dc: true, total: 210 * M, anse: 0, dcRaw: 210 * M },
        { id: 'pension1', name: '개인연금 1', dc: false, total: 160 * M, anse: 32 * M, dcRaw: 0 },
        { id: 'pension2', name: '개인연금 2', dc: false, total: 90 * M, anse: 18 * M, dcRaw: 0 },
        { id: 'irp', name: 'IRP', dc: false, total: 70 * M, anse: 14 * M, dcRaw: 0 },
      ] },
      { who: 'wife', baseYear: 2032, dcEarnedManwon: 0, auto: { pp1Ids: [], pp2Ids: ['wife_pension1'] }, accounts: [
        { id: 'wife_pension1', name: '배우자 개인연금 1', dc: false, total: 110 * M, anse: 20 * M, dcRaw: 0 },
      ] },
    ],
  };
}

// 미리보기: 인출기록 — 작년부터 인출을 시작했다고 가정한 표본(실제 인출계획 표본과는 별개)
const demoRecPlan: Record<number, Record<string, number>> = {};
const demoRec = (() => {
  const cy = new Date().getFullYear(), cm = new Date().getMonth() + 1;
  const months: Record<string, Record<string, number>> = {};
  for (let y = cy - 1; y <= cy; y++) {
    const f = y === cy ? 1.022 : 1;
    demoRecPlan[y] = { pension1: Math.round(150 * f) * 1e4, irp: Math.round(90 * f) * 1e4, wife_pension1: Math.round(100 * f) * 1e4 };
    for (let m = 1; m <= 12; m++) {
      if (y === cy && m >= cm - 1) break;
      const p = demoRecPlan[y];
      const extra = (y === cy - 1 && m === 5) ? 500e4 : (y === cy - 1 && m === 9) ? -60e4 : (y === cy && m === 3) ? 300e4 : 0;
      months[`${y}-${String(m).padStart(2, '0')}`] = { ...p, pension1: p.pension1 + extra };
    }
  }
  return { day: 25, months };
})();
export function demoWdRec(): WdRecView {
  const now = new Date(), cy = now.getFullYear();
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${cy}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const sum = (o: Record<string, number> | null) => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const due: string[] = [];
  let next: WdRecView['next'] = null;
  const years = [cy - 1, cy].map((y) => {
    const plan = demoRecPlan[y];
    const months = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1, ym = `${y}-${pad(m)}`, date = `${ym}-${pad(demoRec.day)}`;
      const act = demoRec.months[ym] || null;
      const status = act ? 'done' as const : date <= today ? 'due' as const : 'future' as const;
      if (status === 'due') due.push(ym);
      if (status === 'future' && !next) next = { ym, date, plan, planTotal: sum(plan) };
      return { m, ym, date, status, plan, planTotal: sum(plan), act, actTotal: sum(act), at: act ? today : null };
    });
    const done = months.filter((x) => x.status === 'done');
    return { y, myAge: y - 1965, planYear: sum(plan) * 12, actYear: done.reduce((a, x) => a + x.actTotal, 0), planDone: done.reduce((a, x) => a + x.planTotal, 0), done: done.length, months };
  });
  return {
    ready: true, today, day: demoRec.day, startYear: cy - 1, currentYear: cy,
    accounts: [
      { id: 'pension1', name: '개인통합1(나)', color: '#3b82f6', who: 'my' },
      { id: 'irp', name: 'IRP', color: '#0ea5e9', who: 'my' },
      { id: 'wife_pension1', name: '개인연금(배우자)', color: '#ec4899', who: 'wife' },
    ],
    years, due, next,
    total: { act: years.reduce((a, y) => a + y.actYear, 0), planDone: years.reduce((a, y) => a + y.planDone, 0), months: years.reduce((a, y) => a + y.done, 0), firstYm: `${cy - 1}-01` },
  };
}
