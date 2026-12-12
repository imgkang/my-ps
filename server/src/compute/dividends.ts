// 배당기록 — 연도별 실제 배당 + ETF 분배금 자료로 추정한 자동 배당. 서버 전용(독점 로직).
// index.html 의 divRecAmount/divRecTotal/_autoDivMonthly/_mergedDivMonthly/_divYearAgg/_divPeriodYears 정확 이식.
//   - 실제 기록이 있는 (종목, 월)은 자동 추정을 쓰지 않는다
//   - 자동 추정 수량: 보유이력(holdingsHist) → 없으면 매매기록으로 역산 → 없으면 현재 수량
import { readFileSync, statSync } from 'node:fs';
import { activeAccountIds } from './derived.js';

type Dist = { rd: string; ps: number; pay: string; name: string };
let _etf: { path: string; mtime: number; index: Map<string, Dist[]> } | null = null;

// etf_distributions.json(저장소 루트) 색인 — 파일이 바뀌면 다시 읽는다
export function etfIndex(path: string): Map<string, Dist[]> {
  try {
    const mtime = statSync(path).mtimeMs;
    if (_etf && _etf.path === path && _etf.mtime === mtime) return _etf.index;
    const data = JSON.parse(readFileSync(path, 'utf8'));
    const map = new Map<string, Dist[]>();
    for (const it of (data?.items || [])) {
      const code = String(it.t || '').trim();
      const ps = Number(it.ps);
      if (!code || !it.rd || !isFinite(ps)) continue;
      if (!map.has(code)) map.set(code, []);
      map.get(code)!.push({ rd: String(it.rd), ps, pay: it.pay || '', name: it.name || '' });
    }
    for (const arr of map.values()) arr.sort((a, b) => (a.rd < b.rd ? -1 : a.rd > b.rd ? 1 : 0));
    _etf = { path, mtime, index: map };
    return map;
  } catch {
    return _etf?.index || new Map();
  }
}

const pad = (n: number) => String(n).padStart(2, '0');
const codesOf = (rec: any): string[] => {
  const s = new Set<string>();
  for (const k of Object.keys(rec?.stocks || {})) s.add(k);
  for (const k of Object.keys(rec?.stocksPerShare || {})) s.add(k);
  return [...s];
};
function recAmount(rec: any, code: string): number {
  const ps = Number(rec.stocksPerShare?.[code]) || 0;
  const sh = rec.stocksShares?.[code];
  if (ps > 0 && sh != null) {
    let total = 0;
    if (typeof sh === 'object') for (const v of Object.values(sh)) total += Number(v) || 0;
    else total = Number(sh) || 0;
    if (total > 0) return Math.round(ps * total);
  }
  return Number(rec.stocks?.[code]) || 0;
}
const miscTotal = (rec: any) => Object.values(rec?.misc?.accounts || {}).reduce((s: number, v) => s + (Number(v) || 0), 0);
export function recTotal(rec: any): number {
  if (rec?.misc) return miscTotal(rec);
  const codes = codesOf(rec);
  if (!codes.length) return Object.values(rec?.accounts || {}).reduce((s: number, v) => s + (Number(v) || 0), 0);
  return codes.reduce((s, c) => s + recAmount(rec, c), 0);
}
function normRecords(arr: any): any[] {
  if (!Array.isArray(arr)) return [];
  return arr.map((r) => ({
    ...r,
    id: String(r.id ?? ''),
    year: parseInt(r.year, 10) || 0,
    month: parseInt(r.month, 10) || 0,
    day: parseInt(r.day, 10) || null,
    stocks: r.stocks && typeof r.stocks === 'object' ? r.stocks : {},
    stocksPerShare: r.stocksPerShare && typeof r.stocksPerShare === 'object' ? r.stocksPerShare : {},
    stocksShares: r.stocksShares && typeof r.stocksShares === 'object' ? r.stocksShares : {},
    accounts: r.accounts && typeof r.accounts === 'object' ? r.accounts : {},
  })).filter((r) => r.year > 0 && r.month >= 1 && r.month <= 12);
}

// 배당 기록 한 건(목록·편집용). 편집 화면이 그대로 채울 수 있게 원본 입력값도 함께 준다
export interface DivRecordView {
  id: string; date: string; total: number; misc: boolean;
  items: { code: string; name: string; amt: number }[];
  perShare: Record<string, number>;                 // 종목별 주당 배당금(구버전 기록은 비어 있음)
  shares: Record<string, Record<string, number>>;  // 종목별 계좌별 수량(구버전 숫자형은 제외)
  accounts: Record<string, number>;                // 계좌별 배당금
  memo: string | null; skipCash: boolean;           // 기타 배당
}

// 한 해의 배당 항목(월·종목 단위). auto = ETF 분배금 자료로 추정한 것
//   자동 추정에는 「실제로 기록」용 초안(ps: 주당 배당금, shares: 계좌별 수량 — 마지막 분배 기준일 수량)도 함께
export interface DivEntry {
  month: number; day: number | null; code: string; name: string; amt: number; perAcc: Record<string, number>; auto: boolean; recId?: string;
  ps?: number; shares?: Record<string, number>;
}

interface Ctx {
  records: any[]; holdings: any[]; active: string[]; activeSet: Set<string>;
  hist: Record<string, { d: string; a: Record<string, number> }[]>;
  trades: Map<string, { list: { date: string; accId: string; q: number }[]; earliest: string | null }>;
  etf: Map<string, Dist[]>;
}

function makeCtx(mypm: any, etf: Map<string, Dist[]>): Ctx {
  const records = normRecords(mypm?.dividendRecords);
  const holdings: any[] = Array.isArray(mypm?.holdings) ? mypm.holdings : [];
  const tradesArr: any[] = Array.isArray(mypm?.trades) ? mypm.trades : [];
  const active = activeAccountIds(mypm?.appSettings);
  const hist: Ctx['hist'] = JSON.parse(JSON.stringify(mypm?.holdingsHist && typeof mypm.holdingsHist === 'object' ? mypm.holdingsHist : {}));
  // 웹 _seedHoldingsHist 와 같은 초기 보유이력(이력이 없는 종목만, 저장은 하지 않음)
  const eTrade: Record<string, string> = {};
  for (const t of tradesArr) { const c = String(t.code || ''), d = String(t.date || ''); if (c && d && (!eTrade[c] || d < eTrade[c])) eTrade[c] = d; }
  const eDiv: Record<string, string> = {};
  for (const r of records) for (const c of codesOf(r)) { const d = `${r.year}-${pad(r.month)}-01`; if (!eDiv[c] || d < eDiv[c]) eDiv[c] = d; }
  for (const h of holdings) {
    const code = String(h.code);
    if (hist[code]?.length) continue;
    const a: Record<string, number> = {};
    for (const [id, v] of Object.entries<any>(h.accounts || {})) { const q = Number(v?.qty) || 0; if (q > 0) a[id] = q; }
    hist[code] = [{ d: eTrade[code] || eDiv[code] || '2000-01-01', a }];
  }
  const trades: Ctx['trades'] = new Map();
  for (const t of tradesArr) {
    const code = String(t.code || ''); if (!code) continue;
    const q = (t.type === 'buy' ? 1 : -1) * (Number(t.qty) || 0); if (!q) continue;
    const date = String(t.date || ''); if (!date) continue;
    let e = trades.get(code); if (!e) { e = { list: [], earliest: null }; trades.set(code, e); }
    e.list.push({ date, accId: t.accId, q });
    if (!e.earliest || date < e.earliest) e.earliest = date;
  }
  return { records, holdings, active, activeSet: new Set(active), hist, trades, etf };
}

function qtyAsOfHist(c: Ctx, code: string, accId: string | null, date: string): number | null {
  const arr = c.hist[String(code)];
  if (!arr || !arr.length) return null;
  if (date < arr[0].d) return 0;
  let e: { d: string; a: Record<string, number> } | null = null;
  for (const x of arr) { if (x.d <= date) e = x; else break; }
  if (!e) return 0;
  if (accId != null) return Number(e.a[accId]) || 0;
  return Object.values(e.a).reduce((s, v) => s + (Number(v) || 0), 0);
}
function qtyFromTrades(cur: number, te: any, rd: string, accId: string | null, activeSet: Set<string>): number {
  if (!te) return cur;
  let delta = 0;
  for (const t of te.list) {
    if (t.date <= rd) continue;
    if (accId != null) { if (t.accId !== accId) continue; } else if (!activeSet.has(t.accId)) continue;
    delta += t.q;
  }
  return Math.max(0, cur - delta);
}
function divQtyAsOf(c: Ctx, code: string, accId: string | null, rd: string, cur: number, te: any, canRecon: boolean): number {
  const qh = qtyAsOfHist(c, code, accId, rd);
  if (qh !== null) return qh;
  if (canRecon) return qtyFromTrades(cur, te, rd, accId, c.activeSet);
  return cur;
}

type AutoMo = { amt: number; day: number; perAcc: Record<string, number>; qtyTot: number; qtyByAcc: Record<string, number> };
function autoMonthly(c: Ctx, year: number) {
  const out = new Map<string, { name: string; byMo: Record<number, AutoMo> }>();
  for (const h of c.holdings) {
    let qty = 0; const byAcc: { id: string; qty: number }[] = [];
    for (const id of c.active) { const q = Number(h.accounts?.[id]?.qty) || 0; if (q > 0) { byAcc.push({ id, qty: q }); qty += q; } }
    let uncl = 0;
    if (!qty) { uncl = Number(h.quantity) || 0; qty = uncl; }
    if (!(qty > 0)) continue;
    const code = String(h.code);
    const recs = c.etf.get(code); if (!recs?.length) continue;
    const te = c.trades.get(code);
    const canRecon = !!(te && byAcc.length);
    const byMo: Record<number, AutoMo> = {};
    for (const rec of recs) {
      const bucket = /^\d{4}-\d{2}/.test(rec.pay || '') ? rec.pay : rec.rd;
      if (+bucket.slice(0, 4) !== year) continue;
      const mo = +bucket.slice(5, 7);
      const q = divQtyAsOf(c, code, null, rec.rd, qty, te, canRecon);
      if (!q) continue;
      const amt = q * rec.ps;
      const e = (byMo[mo] = byMo[mo] || { amt: 0, day: +bucket.slice(8, 10) || 1, perAcc: {}, qtyTot: 0, qtyByAcc: {} });
      e.amt += amt;
      e.day = +bucket.slice(8, 10) || e.day;
      e.qtyTot = q; e.qtyByAcc = {}; // 마지막 분배 기준일 수량(「실제로 기록」 초안용) — 웹 _autoDivMonthly 와 동일
      if (byAcc.length) {
        for (const b of byAcc) { const qa = divQtyAsOf(c, code, b.id, rec.rd, b.qty, te, canRecon); if (qa > 0) { e.perAcc[b.id] = (e.perAcc[b.id] || 0) + qa * rec.ps; e.qtyByAcc[b.id] = qa; } }
      } else if (uncl) { e.perAcc.__unc__ = (e.perAcc.__unc__ || 0) + amt; e.qtyByAcc.__unc__ = q; }
    }
    if (Object.keys(byMo).length) out.set(code, { name: h.name || code, byMo });
  }
  return out;
}

function yearEntries(c: Ctx, year: number): DivEntry[] {
  const nameOf = (code: string) => c.holdings.find((h) => String(h.code) === code)?.name || code;
  const out: DivEntry[] = [];
  const manCM = new Set<string>();
  for (const rec of c.records) {
    if (rec.year !== year) continue;
    const codes = codesOf(rec);
    if (rec.misc || !codes.length) {
      const perAcc: Record<string, number> = {};
      for (const [aid, v] of Object.entries(rec.misc ? rec.misc.accounts || {} : rec.accounts || {})) if (Number(v)) perAcc[aid] = Number(v);
      const amt = recTotal(rec);
      if (amt) out.push({ month: rec.month, day: rec.day, code: '__misc__', name: rec.misc?.memo ? `기타 · ${rec.misc.memo}` : '기타', amt, perAcc, auto: false, recId: rec.id });
      continue;
    }
    for (const code of codes) {
      const amt = recAmount(rec, code);
      if (!amt) continue;
      manCM.add(code + ':' + rec.month);
      const ps = Number(rec.stocksPerShare?.[code]) || 0;
      const sh = rec.stocksShares?.[code];
      const perAcc: Record<string, number> = {};
      if (sh && typeof sh === 'object' && ps > 0) { for (const [aid, q] of Object.entries(sh)) { const v = Math.round(ps * (Number(q) || 0)); if (v) perAcc[aid] = v; } }
      else perAcc.__unc__ = amt;
      out.push({ month: rec.month, day: rec.day, code, name: nameOf(code), amt, perAcc, auto: false, recId: rec.id });
    }
  }
  for (const [code, d] of autoMonthly(c, year)) for (const mo of Object.keys(d.byMo).map(Number)) {
    if (manCM.has(code + ':' + mo)) continue;
    const e = d.byMo[mo];
    const shares = Object.fromEntries(Object.entries(e.qtyByAcc).filter(([a, q]) => a !== '__unc__' && q > 0));
    out.push({
      month: mo, day: e.day, code, name: d.name || nameOf(code), amt: e.amt, perAcc: Object.keys(e.perAcc).length ? e.perAcc : { __unc__: e.amt }, auto: true,
      ...(e.qtyTot > 0 ? { ps: Math.round(e.amt / e.qtyTot), shares } : {}),
    });
  }
  return out;
}

export interface DividendView {
  year: number;
  years: { year: number; total: number }[]; // 배당이 있는 연도(올해까지)별 합계
  total: number; actual: number; estimated: number;
  months: { month: number; actual: number; estimated: number }[];
  entries: DivEntry[];
  byStock: { code: string; name: string; amt: number; estimated: number }[];
  byAccount: { accId: string; amt: number; estimated: number }[];
  yoc: { rate: number; principal: number } | null; // 투자배당률: 전년도 말 누적 원금 기준
  records: DivRecordView[];
}

// 자동 추정 한 건(종목·월)을 실제 배당으로 확정할 때 쓸 값 — 웹 confirmAutoDividend 와 같은 계산
//   이미 같은 종목·월에 실제 기록이 있으면 'exists'
export function autoEstimateFor(mypm: any, etf: Map<string, Dist[]>, year: number, month: number, code: string):
  'exists' | null | { name: string; day: number; amt: number; ps: number; qtyTot: number; shares: Record<string, number> } {
  const c = makeCtx(mypm, etf);
  if (c.records.some((r) => r.year === year && r.month === month && codesOf(r).includes(code) && recAmount(r, code) > 0)) return 'exists';
  const d = autoMonthly(c, year).get(code);
  const e = d?.byMo[month];
  if (!d || !e || !(e.qtyTot > 0)) return null;
  const shares = Object.fromEntries(Object.entries(e.qtyByAcc).filter(([a, q]) => a !== '__unc__' && q > 0));
  return { name: d.name, day: e.day || 1, amt: e.amt, ps: Math.round(e.amt / e.qtyTot), qtyTot: e.qtyTot, shares };
}

export function computeDividends(mypm: any, etf: Map<string, Dist[]>, year: number, now = new Date()): DividendView {
  const c = makeCtx(mypm, etf);
  const cur = now.getFullYear();
  // 기간 보기용 연도: 기록 연도 + 분배금 자료 연도(올해까지) — 웹 _divPeriodYears
  const ys = new Set<number>(c.records.map((r) => r.year));
  for (const recs of etf.values()) for (const r of recs) { const y = +String(r.pay || r.rd || '').slice(0, 4); if (y && y <= cur) ys.add(y); }
  const years = [...ys].filter((y) => y <= cur).sort((a, b) => a - b)
    .map((y) => ({ year: y, total: yearEntries(c, y).reduce((s, e) => s + e.amt, 0) }))
    .filter((y) => y.total > 0);

  const entries = yearEntries(c, year);
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, actual: 0, estimated: 0 }));
  const stock = new Map<string, { code: string; name: string; amt: number; estimated: number }>();
  const acc = new Map<string, { accId: string; amt: number; estimated: number }>();
  let actual = 0, estimated = 0;
  for (const e of entries) {
    const m = months[e.month - 1];
    if (e.auto) { m.estimated += e.amt; estimated += e.amt; } else { m.actual += e.amt; actual += e.amt; }
    const s = stock.get(e.code) || { code: e.code, name: e.code === '__misc__' ? '기타종목' : e.name, amt: 0, estimated: 0 };
    s.amt += e.amt; if (e.auto) s.estimated += e.amt; stock.set(e.code, s);
    for (const [aid, v] of Object.entries(e.perAcc)) {
      const a = acc.get(aid) || { accId: aid, amt: 0, estimated: 0 };
      a.amt += v; if (e.auto) a.estimated += v; acc.set(aid, a);
    }
  }
  const total = actual + estimated;
  const prevEnd = `${year - 1}-12-31`;
  const principal = (mypm?.deposits?.transactions || [])
    .filter((t: any) => c.activeSet.has(t.accId) && typeof t.date === 'string' && t.date <= prevEnd)
    .reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);

  const records = c.records.filter((r) => r.year === year)
    .map((r) => ({
      id: r.id,
      date: `${r.year}-${pad(r.month)}${r.day ? '-' + pad(r.day) : ''}`,
      total: recTotal(r),
      misc: !!r.misc || !codesOf(r).length,
      items: codesOf(r).map((code) => ({ code, name: c.holdings.find((h) => String(h.code) === code)?.name || code, amt: recAmount(r, code) })).filter((x) => x.amt),
      perShare: Object.fromEntries(Object.entries(r.stocksPerShare).map(([k, v]) => [k, Number(v) || 0])),
      shares: Object.fromEntries(Object.entries(r.stocksShares).filter(([, v]) => v && typeof v === 'object')
        .map(([k, v]) => [k, Object.fromEntries(Object.entries(v as any).map(([a, q]) => [a, Number(q) || 0]))])),
      accounts: Object.fromEntries(Object.entries((r.misc?.accounts || r.accounts) as Record<string, unknown>).map(([a, v]) => [a, Number(v) || 0])),
      memo: r.misc ? String(r.misc.memo || '') : null,
      skipCash: !!r.skipCash,
    } as DivRecordView))
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  return {
    year, years, total, actual, estimated, months, entries,
    byStock: [...stock.values()].sort((a, b) => b.amt - a.amt),
    byAccount: [...acc.values()].sort((a, b) => b.amt - a.amt),
    yoc: principal > 0 && total > 0 ? { rate: (total / principal) * 100, principal } : null,
    records,
  };
}
