// 앱(모바일)에서의 MyPM 데이터 편집 — 서버가 최신 번들에 '변경 한 건'을 직접 반영한다.
//   앱이 번들 전체를 올리지 않으므로 다른 기기(웹)의 최신 데이터를 덮어쓸 일이 없다.
//   반영 후 version 을 올리고 파생상태를 재계산 → 웹은 다음 실행/화면 복귀 시 새 버전을 받아 간다.
//
//   POST /api/mypm/deposits  { op:'add', accId, date, amount(+입금/−출금, 원), anse? }
//                            { op:'update', id, accId, date, amount, anse? }
//                            { op:'delete', id }
//                            { op:'bulk', accId, rows:[{date, amount, anse?}], toCash? }  과거 기록 일괄 추가
//                            { op:'transfer', from, to, date, principal, anse?, anseRemain?, total?, moveHistory?, inherit? } 계좌이전
//                            { op:'transferEdit', id, total?, anse?, inherit? }  계좌이전 편집 / delete 에 이전 id 면 짝을 함께 삭제
//   → { ok, version, txn? }
//   POST /api/mypm/records   계좌기록 한 건 (아래 설명)
//   POST /api/mypm/dividends 배당기록 한 건 (아래 설명)
//   POST /api/mypm/trades    매수·매도 한 건 (아래 설명)
//   POST /api/mypm/cash      현금 조정 한 건 · 잔액 맞추기 (아래 설명)
//
// 입출금 저장 시 함께 바뀌는 것(웹 saveTxn/deleteTxn 과 동일):
//   - 해당 계좌 현금(cashAccounts) += 금액
//   - 거래내역(cashAdjRecords)에 연동 기록(txnId) 추가·수정·삭제
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { db } from '../db.js';
import { requireAuth, userId } from '../auth.js';
import { activeAccountIds } from '../compute/derived.js';
import { recomputeDerivedForUser } from '../derived-store.js';
import { autoEstimateFor, etfIndex } from '../compute/dividends.js';
import { resolve } from 'node:path';

const ETF_PATH = resolve(process.cwd(), '..', 'etf_distributions.json'); // 서버는 server/ 에서 실행

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BASE_ACC = new Set(['dc', 'pension1', 'pension2', 'irp', 'isa', 'wife_dc', 'wife_pension1', 'wife_pension2', 'wife_irp', 'wife_isa']);
export const genId = () => 'tx_' + Date.now().toString(36) + '_' + randomBytes(4).toString('hex').slice(0, 6);

function isIsa(accId: string, s: any): boolean {
  if (accId === 'isa' || accId === 'wife_isa') return true;
  if (BASE_ACC.has(accId)) return false;
  const ex = [...(s?.my?.extraAccounts || []), ...(s?.wife?.extraAccounts || [])].find((e: any) => e?.id === accId);
  return /ISA/i.test(String(ex?.name || accId));
}

export class EditError extends Error { constructor(public code: number, msg: string) { super(msg); } }

// 최신 번들의 mypm 을 꺼내 fn 으로 고친 뒤 version+1 로 저장(한 트랜잭션). derived 재계산은 호출부에서.
//   fn 이 { ok:false } 를 돌려주면(사용자 확인 필요 등) 저장하지 않는다.
export function editMypm<T>(uid: number, fn: (m: any) => T): { version: number; result: T } {
  return db.transaction(() => {
    const row = db.prepare('SELECT version, json FROM data_bundle WHERE user_id = ?').get(uid) as { version: number; json: string } | undefined;
    if (!row) throw new EditError(409, '서버에 저장된 데이터가 없어요. 웹에서 먼저 저장해 주세요.');
    const bundle = JSON.parse(row.json);
    const m = bundle?.mypm;
    if (!m || typeof m !== 'object') throw new EditError(409, '데이터 형식이 오래됐어요. 웹에서 한 번 저장해 주세요.');
    const result = fn(m);
    if ((result as any)?.ok === false) return { version: row.version, result };
    const version = row.version + 1;
    bundle.version = version;
    bundle.exportedAt = new Date().toISOString();
    db.prepare('UPDATE data_bundle SET version = ?, json = ?, updated_at = ? WHERE user_id = ?')
      .run(version, JSON.stringify(bundle), bundle.exportedAt, uid);
    return { version, result };
  })();
}

// 웹 snapshotHoldingsToday — 보유 상태를 오늘(한국 날짜)로 보유수량 이력에 기록(바뀐 종목만, 사라진 종목은 0)
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
function snapshotHoldingsToday(m: any) {
  const hist: Record<string, { d: string; a: Record<string, number> }[]> =
    m.holdingsHist && typeof m.holdingsHist === 'object' && !Array.isArray(m.holdingsHist) ? m.holdingsHist : (m.holdingsHist = {});
  const today = kstToday();
  const accsOf = (h: any) => { const a: Record<string, number> = {}; for (const [id, v] of Object.entries<any>(h.accounts || {})) { const q = Number(v?.qty) || 0; if (q > 0) a[id] = q; } return a; };
  const eq = (a: Record<string, number>, b: Record<string, number>) => { const ka = Object.keys(a || {}), kb = Object.keys(b || {}); return ka.length === kb.length && ka.every((k) => a[k] === b[k]); };
  const upsert = (code: string, a: Record<string, number>) => {
    const arr = (hist[code] = hist[code] || []);
    const i = arr.findIndex((e) => e.d === today);
    if (i >= 0) arr[i] = { d: today, a }; else { arr.push({ d: today, a }); arr.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0)); }
    for (let k = arr.length - 1; k > 0; k--) if (eq(arr[k].a, arr[k - 1].a)) arr.splice(k, 1);
  };
  const held = new Set<string>();
  for (const h of Array.isArray(m.holdings) ? m.holdings : []) {
    const code = String(h.code); held.add(code);
    const arr = hist[code]; const last = arr?.length ? arr[arr.length - 1] : null;
    const a = accsOf(h);
    if (!last || !eq(last.a, a)) upsert(code, a);
  }
  for (const code of Object.keys(hist)) {
    if (held.has(code)) continue;
    const arr = hist[code]; const last = arr[arr.length - 1];
    if (last && Object.keys(last.a).length) upsert(code, {});
  }
}

// ─── 원금: 과거 기록 일괄 추가 · 계좌이전 (웹 saveRecurTxns / saveTransferTxn / saveTransferEdit 와 같은 규칙) ───
function isTransferId(uid: number, id: string): boolean {
  if (!id) return false;
  const row = db.prepare('SELECT json FROM data_bundle WHERE user_id = ?').get(uid) as { json: string } | undefined;
  const t = row ? (JSON.parse(row.json)?.mypm?.deposits?.transactions || []).find((x: any) => x.id === id) : null;
  return !!t?.transfer;
}
// 계좌이전 짝 찾기 (웹 _findTransferPair)
function findTransferPair(txns: any[], t: any): { from: any; to: any } | null {
  if (!t?.transfer) return null;
  const other = txns.find((x) => x !== t && x.transfer && x.date === t.date && x.transfer.role !== t.transfer.role
    && (t.transfer.role === 'to'
      ? (x.accId === t.transfer.fromAccId && x.transfer.toAccId === t.accId)
      : (x.accId === t.transfer.toAccId && x.transfer.fromAccId === t.accId))
    && Math.abs(Number(x.amount) || 0) === Math.abs(Number(t.amount) || 0));
  if (!other) return null;
  return t.transfer.role === 'to' ? { from: other, to: t } : { from: t, to: other };
}
// 이전 계좌의 계승 후보 입금기록 (웹 _transferSourceDeposits). avail = 금액 − 다른 이전이 이미 계승한 금액
function transferSources(txns: any[], fromAccId: string, date: string, exclude: any) {
  const used: Record<string, number> = {};
  for (const t of txns) {
    if (t.accId !== fromAccId || t.transfer?.role !== 'from' || !Array.isArray(t.transfer.inherit) || t === exclude) continue;
    for (const i of t.transfer.inherit) if (i.srcId) used[i.srcId] = (used[i.srcId] || 0) + (Number(i.amount) || 0);
  }
  const items: { key: string; date: string; amount: number; avail: number }[] = [];
  for (const t of txns) {
    if (t.accId !== fromAccId || String(t.date || '') > date || !(Number(t.amount) > 0)) continue;
    if (t.transfer?.role === 'to' && Array.isArray(t.transfer.inherit) && t.transfer.inherit.length) {
      t.transfer.inherit.forEach((i: any, k: number) => items.push({ key: `${t.id}#${k}`, date: i.date, amount: Number(i.amount) || 0, avail: 0 }));
    } else items.push({ key: t.id, date: t.date, amount: Number(t.amount) || 0, avail: 0 });
  }
  for (const x of items) x.avail = Math.max(0, x.amount - (used[x.key] || 0));
  return items;
}
function collectInherit(txns: any[], fromAccId: string, date: string, prin: number, sel: any, exclude: any): { date: string; amount: number; srcId: string }[] {
  if (!Array.isArray(sel)) return [];
  const byKey = Object.fromEntries(transferSources(txns, fromAccId, date, exclude).map((d) => [d.key, d]));
  const out: { date: string; amount: number; srcId: string }[] = [];
  for (const it of sel) {
    const d = byKey[String(it?.srcId || '')]; const a = Math.round(Number(it?.amount) || 0);
    if (!d || a <= 0) continue;
    if (a > d.avail) throw new EditError(400, `${d.date} 입금기록의 계승 금액이 남은 금액(${d.avail.toLocaleString('ko-KR')}원)보다 커요`);
    out.push({ date: d.date, amount: a, srcId: d.key });
  }
  const sum = out.reduce((s, x) => s + x.amount, 0);
  if (out.length && sum !== prin) throw new EditError(400, `계승할 입금기록 합계(${sum.toLocaleString('ko-KR')}원)가 이전 원금(${prin.toLocaleString('ko-KR')}원)과 같아야 해요`);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function depositExtra(m: any, op: string, b: any): any {
  m.deposits = m.deposits && Array.isArray(m.deposits.transactions) ? m.deposits : { transactions: [] };
  m.cashAccounts = m.cashAccounts && typeof m.cashAccounts === 'object' ? m.cashAccounts : {};
  m.cashAdjRecords = Array.isArray(m.cashAdjRecords) ? m.cashAdjRecords : [];
  const txns: any[] = m.deposits.transactions;
  const cash: Record<string, number> = m.cashAccounts;
  const settings = m.appSettings || {};
  const active = activeAccountIds(settings);
  const validDate = (d: string) => DATE_RE.test(d) && !isNaN(Date.parse(d));

  // 과거 기록 일괄 추가 { accId, rows:[{date, amount, anse?}], toCash? }
  if (op === 'bulk') {
    const accId = String(b.accId || '');
    if (!active.includes(accId)) throw new EditError(400, '계좌를 선택해 주세요');
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length || rows.length > 1200) throw new EditError(400, '추가할 기록을 확인해 주세요');
    const isa = isIsa(accId, settings);
    const toCash = !!b.toCash;
    for (const r of rows) {
      const date = String(r?.date || ''), amount = Math.round(Number(r?.amount) || 0);
      if (!validDate(date)) throw new EditError(400, '날짜를 확인해 주세요');
      if (!(amount > 0)) throw new EditError(400, '매월 입금액을 확인해 주세요');
      const anse = isa ? 0 : Math.max(0, Math.min(amount, Math.round(Number(r?.anse) || 0)));
      const entry: any = { id: genId(), accId, date, amount };
      if (anse > 0) entry.anse = anse;
      txns.push(entry);
      if (toCash) {
        cash[accId] = (Number(cash[accId]) || 0) + amount;
        m.cashAdjRecords.push({ id: genId(), date, accId, type: 'add', amount, note: '납입', txnId: entry.id });
      }
    }
    return { count: rows.length };
  }

  // 계좌이전 삭제 — 짝(보냄·받음)을 함께 지운다. 현금은 이전 때 바뀌지 않았으므로 그대로, 옮긴 보유종목·계좌기록도 그대로
  if (op === 'delete') {
    const t = txns.find((x) => x.id === b.id);
    if (!t) throw new EditError(404, '이미 삭제된 기록이에요');
    const pair = findTransferPair(txns, t);
    const gone = new Set([t, ...(pair ? [pair.from, pair.to] : [])]);
    m.deposits.transactions = txns.filter((x) => !gone.has(x));
    return { removed: gone.size };
  }

  // 계좌이전 편집 { id, total?, anse?, inherit?:[{srcId, amount}] } — 계좌·날짜·원금은 고정
  if (op === 'transferEdit') {
    const t = txns.find((x) => x.id === b.id);
    const pair = findTransferPair(txns, t);
    if (!pair) throw new EditError(404, '짝이 되는 계좌이전 기록을 찾을 수 없어요');
    const prin = Math.abs(Number(pair.to.amount) || 0);
    const total = Math.max(0, Math.round(Number(b.total) || 0));
    if (total && total < prin) throw new EditError(400, '이전 총액은 이전 원금보다 작을 수 없어요');
    const anse = isIsa(pair.to.accId, settings) ? 0 : Math.max(0, Math.round(Number(b.anse) || 0));
    if (anse > Math.max(prin, total)) throw new EditError(400, '받는 계좌 안세공이 이전 총액보다 클 수 없어요');
    const inherit = collectInherit(txns, pair.from.accId, pair.to.date, prin, b.inherit, pair.from);
    for (const x of [pair.from, pair.to]) {
      if (total && total !== prin) x.transfer.total = total; else delete x.transfer.total;
      x.transfer.inherit = inherit; // [] = 계승 안 함(명시)
    }
    if (anse > 0) pair.to.anse = anse; else delete pair.to.anse;
    return { id: pair.to.id };
  }

  // 새 계좌이전 { from, to, date, principal, anse?(받는 계좌 안세공), anseRemain?(이전 후 남는 안세공), total?, moveHistory?, inherit? }
  const from = String(b.from || ''), to = String(b.to || ''), date = String(b.date || '');
  const prin = Math.round(Number(b.principal) || 0);
  if (!active.includes(from) || !active.includes(to) || from === to) throw new EditError(400, '서로 다른 두 계좌를 선택해 주세요');
  if (!validDate(date)) throw new EditError(400, '이전일을 확인해 주세요');
  if (!(prin > 0)) throw new EditError(400, '이전할 원금을 입력해 주세요');
  const fromIsa = isIsa(from, settings), toIsa = isIsa(to, settings);
  const fromAnse = fromIsa ? 0 : Math.max(0, txns.filter((t) => t.accId === from && t.date <= date).reduce((s, t) => s + (Number(t.anse) || 0), 0));
  const total = Math.max(0, Math.round(Number(b.total) || 0));
  const trAnse = toIsa || b.anse == null || b.anse === '' ? 0 : Math.round(Number(b.anse) || 0);
  const anseRemain = fromIsa || b.anseRemain == null || b.anseRemain === '' ? fromAnse : Math.round(Number(b.anseRemain) || 0);
  if (trAnse < 0) throw new EditError(400, '받는 계좌 안세공은 0 이상이어야 해요');
  if (trAnse > Math.max(prin, total)) throw new EditError(400, '받는 계좌 안세공이 이전 금액보다 클 수 없어요');
  if (anseRemain < 0) throw new EditError(400, '이전 후 남는 안세공은 0 이상이어야 해요');
  if (anseRemain > fromAnse) throw new EditError(400, `이전 후 남는 안세공이 지금 안세공(${fromAnse.toLocaleString('ko-KR')}원)보다 클 수 없어요`);
  if (total && total < prin) throw new EditError(400, '이전 총액은 이전 원금보다 작을 수 없어요');
  const inherit = collectInherit(txns, from, date, prin, b.inherit, null);
  const extra = { ...(total ? { total } : {}), ...(inherit.length ? { inherit } : {}) };
  const fromAnseDelta = Math.round(fromAnse - anseRemain);
  if (b.moveHistory) {
    // 웹 migrateAccountInvestmentHistory — 보유종목 수량·평단, 계좌기록 평가액을 받는 계좌로 합침
    for (const h of Array.isArray(m.holdings) ? m.holdings : []) {
      const src = h.accounts?.[from];
      if (!src) continue;
      const dst = h.accounts[to] || { qty: 0, avgPrice: 0 };
      const sq = Number(src.qty) || 0, sa = Number(src.avgPrice) || 0, dq = Number(dst.qty) || 0, da = Number(dst.avgPrice) || 0;
      const tq = sq + dq;
      h.accounts[to] = { qty: tq, avgPrice: Math.round(tq > 0 ? (sq * sa + dq * da) / tq : 0) };
      delete h.accounts[from];
    }
    for (const r of Array.isArray(m.monthlyRecords) ? m.monthlyRecords : []) {
      if (!r.accounts || typeof r.accounts !== 'object') continue;
      const v = Number(r.accounts[from]) || 0;
      if (!v) continue;
      r.accounts[to] = (Number(r.accounts[to]) || 0) + v;
      delete r.accounts[from];
    }
    snapshotHoldingsToday(m);
  }
  const fromTx = { id: genId(), accId: from, date, amount: -prin, ...(fromAnseDelta > 0 ? { anse: -fromAnseDelta } : {}),
    transfer: { role: 'from', toAccId: to, principal: prin, amount: prin, ...extra } };
  const toTx = { id: genId(), accId: to, date, amount: prin, ...(trAnse > 0 ? { anse: trAnse } : {}),
    transfer: { role: 'to', fromAccId: from, principal: prin, amount: prin, ...extra } };
  txns.push(fromTx, toTx);
  return { id: toTx.id };
}

export default async function mypmEditRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  // 계좌기록(평가액 기록) 한 건 — 웹 addMonthlyRecord/deleteMonthlyRecord 와 같은 규칙
  //   { op:'add', date, accounts:{계좌id: 원} } / { op:'update', id, date, accounts } / { op:'delete', id }
  //   자동기록(서버 주간 스냅샷)을 고치면 수동 기록으로 바뀌고, 고치거나 지운 자동기록 날짜는 다시 들어오지 않게 막는다
  app.post('/api/mypm/records', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'update', 'delete'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    try {
      const { version } = editMypm(uid, (m) => {
        m.monthlyRecords = Array.isArray(m.monthlyRecords) ? m.monthlyRecords : [];
        const dismissed: string[] = Array.isArray(m.autoSnapDismissed) ? m.autoSnapDismissed : (m.autoSnapDismissed = []);
        const dismiss = (day: string) => { if (day && !dismissed.includes(day)) dismissed.push(day); };
        const id = String(b.id || '');
        const autoDay = id.startsWith('auto_') ? id.slice(5) : '';
        const idx = m.monthlyRecords.findIndex((r: any) => String(r.id) === id);
        const cur = idx >= 0 ? m.monthlyRecords[idx] : null;
        const recDay = (r: any) => (r?.day ? `${r.year}-${String(r.month).padStart(2, '0')}-${String(r.day).padStart(2, '0')}` : '');

        if (op === 'delete') {
          if (!cur && !autoDay) throw new EditError(404, '이미 삭제된 기록이에요');
          if (cur) { if (cur.auto) dismiss(recDay(cur)); m.monthlyRecords.splice(idx, 1); }
          else dismiss(autoDay); // 아직 웹이 합치지 않은 자동기록
          return;
        }
        const date = String(b.date || '');
        const [year, month, day] = date.split('-').map(Number);
        if (!DATE_RE.test(date) || isNaN(Date.parse(date)) || year < 2000 || year > 2100) throw new EditError(400, '날짜를 확인해 주세요');
        const active = activeAccountIds(m.appSettings);
        const accounts: Record<string, number> = {};
        for (const accId of active) {
          const v = Math.round(Number(b.accounts?.[accId]) || 0);
          if (v < 0) throw new EditError(400, '금액은 0 이상이어야 해요');
          accounts[accId] = v;
        }
        if (op === 'add') {
          m.monthlyRecords.push({ id: String(Date.now()) + Math.floor(Math.random() * 1000), year, month, day, accounts });
        } else if (cur) {
          if (cur.auto) { dismiss(recDay(cur)); delete cur.auto; }
          Object.assign(cur, { year, month, day, accounts });
        } else if (autoDay) {
          dismiss(autoDay);
          m.monthlyRecords.push({ id: String(Date.now()) + Math.floor(Math.random() * 1000), year, month, day, accounts });
        } else throw new EditError(404, '기록을 찾을 수 없어요');
      });
      try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
      return { ok: true, version };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });

  // 배당기록 한 건 — 웹 addDividendRecord / addMiscDividendRecord / deleteDividendRecord 와 같은 규칙
  //   종목 배당: { op:'add'|'update', id?, date, stocksPerShare:{코드: 주당원}, stocksShares:{코드:{계좌id: 수량}} }
  //   기타 배당: { op:'add'|'update', id?, date, misc:{ memo, accounts:{계좌id: 원} }, skipCash? }
  //   삭제:      { op:'delete', id }
  //   자동 추정 확정: { op:'confirm', year, month, code } — ETF 분배금 자료로 추정한 그 종목·월을 실제 기록으로 저장
  //                  (웹 confirmAutoDividend 와 같은 값: 주당 = 추정액 ÷ 기준일 수량, 계좌별 수량 = 기준일 수량)
  //   함께 바뀌는 것: 계좌 현금(cashAccounts) ± 배당금, 거래내역(cashAdjRecords)의 '배당입력(자동)' 기록(divId)
  //   (기타 배당의 skipCash=true 는 현금·거래내역을 건드리지 않음)
  //   → { ok, version, id?, negative:[{accId, cash}] }  (반영 후 현금이 마이너스가 된 계좌)
  app.post('/api/mypm/dividends', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'update', 'delete', 'confirm'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    try {
      const { version, result } = editMypm(uid, (m) => {
        m.dividendRecords = Array.isArray(m.dividendRecords) ? m.dividendRecords : [];
        m.cashAccounts = m.cashAccounts && typeof m.cashAccounts === 'object' ? m.cashAccounts : {};
        m.cashAdjRecords = Array.isArray(m.cashAdjRecords) ? m.cashAdjRecords : [];
        const recs: any[] = m.dividendRecords;
        const cash: Record<string, number> = m.cashAccounts;
        const active = activeAccountIds(m.appSettings);
        const activeSet = new Set(active);
        const touched = new Set<string>();
        // 웹 applyDividendCashDelta / pushDividendCashAdj / removeDividendCashAdj
        const applyCash = (accounts: Record<string, any>, sign: number) => {
          for (const [accId, amount] of Object.entries(accounts || {})) {
            const amt = Number(amount) || 0;
            if (!activeSet.has(accId) || !amt) continue;
            cash[accId] = (Number(cash[accId]) || 0) + sign * amt;
            touched.add(accId);
          }
        };
        const pushAdj = (divId: string, date: string, accounts: Record<string, any>) => {
          for (const [accId, amount] of Object.entries(accounts || {})) {
            const amt = Number(amount) || 0;
            if (!activeSet.has(accId) || !amt) continue;
            m.cashAdjRecords.push({ id: genId(), date, accId, type: amt >= 0 ? 'add' : 'sub', amount: Math.abs(amt), note: '배당입력(자동)', divId });
          }
        };
        const removeAdj = (divId: string) => { m.cashAdjRecords = m.cashAdjRecords.filter((r: any) => r.divId !== divId); };
        const negative = () => [...touched].filter((a) => (Number(cash[a]) || 0) < 0).map((accId) => ({ accId, cash: Number(cash[accId]) || 0 }));

        if (op === 'confirm') {
          const year = Number(b.year), month = Number(b.month), code = String(b.code || '');
          if (!(year >= 2000 && year <= 2100) || !(month >= 1 && month <= 12) || !code) throw new EditError(400, '확정할 배당을 찾을 수 없어요');
          const est = autoEstimateFor(m, etfIndex(ETF_PATH), year, month, code);
          if (est === 'exists') throw new EditError(409, '이미 실제 기록이 있는 배당이에요');
          if (!est) throw new EditError(404, '확정할 예상 배당이 없어요');
          const hasAcc = Object.keys(est.shares).length > 0;
          const accounts: Record<string, number> = {};
          if (hasAcc) for (const [a, q] of Object.entries(est.shares)) accounts[a] = Math.round(est.ps * q);
          const recId = String(Date.now()) + Math.floor(Math.random() * 1000);
          recs.push({
            id: recId, year, month, day: est.day,
            stocksPerShare: { [code]: est.ps }, stocksShares: { [code]: hasAcc ? est.shares : est.qtyTot }, accounts,
          });
          applyCash(accounts, +1);
          pushAdj(recId, `${year}-${String(month).padStart(2, '0')}-${String(est.day).padStart(2, '0')}`, accounts);
          return { id: recId, negative: negative() };
        }

        const id = String(b.id || '');
        const idx = op === 'add' ? -1 : recs.findIndex((r) => String(r.id) === id);
        const cur = idx >= 0 ? recs[idx] : null;
        if (op !== 'add' && !cur) throw new EditError(404, op === 'delete' ? '이미 삭제된 기록이에요' : '기록을 찾을 수 없어요');

        if (op === 'delete') {
          recs.splice(idx, 1);
          if (!cur.skipCash) { applyCash(cur.accounts || {}, -1); removeAdj(String(cur.id)); }
          return { id, negative: negative() };
        }

        const date = String(b.date || '');
        const [year, month, day] = date.split('-').map(Number);
        if (!DATE_RE.test(date) || isNaN(Date.parse(date)) || year < 2000 || year > 2100) throw new EditError(400, '날짜를 확인해 주세요');

        let rec: any;
        if (b.misc && typeof b.misc === 'object') {
          const memo = String(b.misc.memo || '').trim();
          if (!memo) throw new EditError(400, '메모를 입력해 주세요');
          const accounts: Record<string, number> = {};
          for (const [accId, v] of Object.entries(b.misc.accounts || {})) {
            const n = Math.round(Number(v) || 0);
            if (n && activeSet.has(accId)) accounts[accId] = n;
          }
          rec = { year, month, day, stocksPerShare: {}, stocksShares: {}, accounts, misc: { memo, accounts: { ...accounts } }, skipCash: !!b.skipCash };
        } else {
          const stocksPerShare: Record<string, number> = {};
          const stocksShares: Record<string, Record<string, number>> = {};
          for (const [code, psRaw] of Object.entries(b.stocksPerShare || {})) {
            const ps = Number(psRaw) || 0;
            if (ps < 0) throw new EditError(400, '주당 배당금은 0 이상이어야 해요');
            const byAcc: Record<string, number> = {};
            for (const [accId, q] of Object.entries((b.stocksShares || {})[code] || {})) {
              const qty = Number(q) || 0;
              if (qty < 0) throw new EditError(400, '수량은 0 이상이어야 해요');
              byAcc[accId] = qty;
            }
            const totalQty = Object.values(byAcc).reduce((s, v) => s + v, 0);
            if (ps > 0 && totalQty > 0) { stocksPerShare[code] = ps; stocksShares[code] = byAcc; }
          }
          const accounts: Record<string, number> = {};
          for (const a of active) accounts[a] = 0;
          for (const code of Object.keys(stocksShares)) {
            const ps = stocksPerShare[code];
            for (const [accId, qty] of Object.entries(stocksShares[code])) accounts[accId] = (accounts[accId] || 0) + Math.round(ps * qty);
          }
          rec = { year, month, day, stocksPerShare, stocksShares, accounts };
        }

        const recId = cur ? String(cur.id) : String(Date.now()) + Math.floor(Math.random() * 1000);
        if (cur && !cur.skipCash) { applyCash(cur.accounts || {}, -1); removeAdj(recId); }
        rec = { id: cur ? cur.id : recId, ...rec };
        if (cur) recs[idx] = rec; else recs.push(rec);
        if (!rec.skipCash) { applyCash(rec.accounts, +1); pushAdj(recId, date, rec.accounts); }
        return { id: recId, negative: negative() };
      });
      try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
      return { ok: true, version, ...result };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });

  // 매수·매도 한 건 — 웹 saveAccTrade / deleteTrade 와 같은 규칙
  //   { op:'add', type:'buy'|'sell', accId, code, date, qty, price, name?, newPrice? }
  //     · 매수: 계좌 현금 ≥ 금액이어야 함. 수량 += qty, 평균단가 = 가중평균(반올림), 현금 −= 금액
  //     · 매도: 보유 수량 ≥ qty. 수량 −= qty(0이면 계좌에서 제거, 평균단가 유지), 현금 += 금액
  //     · 처음 사는 종목이면 보유종목에 새로 추가(name·newPrice 는 앱이 시세 조회로 채움)
  //   { op:'delete', id } — 거래를 되돌림(매수 취소: 수량 −, 현금 + / 매도 취소: 현금이 모자라면 거부)
  //   함께 바뀌는 것: 거래내역(trades), 현금(cashAccounts), 현금 이력(cashAdjRecords, tradeId 연결), 보유수량 이력(holdingsHist)
  app.post('/api/mypm/trades', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'delete'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    try {
      const { version, result } = editMypm(uid, (m) => {
        m.holdings = Array.isArray(m.holdings) ? m.holdings : [];
        m.trades = Array.isArray(m.trades) ? m.trades : [];
        m.cashAccounts = m.cashAccounts && typeof m.cashAccounts === 'object' ? m.cashAccounts : {};
        m.cashAdjRecords = Array.isArray(m.cashAdjRecords) ? m.cashAdjRecords : [];
        const cash: Record<string, number> = m.cashAccounts;
        const fmt = (n: number) => Math.round(n).toLocaleString('ko-KR');

        if (op === 'delete') {
          const r = m.trades.find((x: any) => x.id === b.id);
          if (!r) throw new EditError(404, '이미 삭제된 거래예요');
          const h = m.holdings.find((x: any) => String(x.code) === String(r.code));
          const qty = Number(r.qty) || 0;
          const total = qty * (Number(r.price) || 0);
          const cur = Number(cash[r.accId]) || 0;
          if (r.type === 'buy') {
            if (h?.accounts?.[r.accId]) {
              const a = h.accounts[r.accId];
              const nq = (Number(a.qty) || 0) - qty;
              if (nq < 0) throw new EditError(400, '보유 수량이 부족해 삭제할 수 없어요');
              a.qty = nq;
              if (nq === 0) delete h.accounts[r.accId];
            }
            cash[r.accId] = cur + total;
          } else {
            if (cur < total) throw new EditError(400, '계좌 현금이 부족해 삭제할 수 없어요');
            if (h) {
              h.accounts = h.accounts || {};
              const a = h.accounts[r.accId] || { qty: 0, avgPrice: 0 };
              a.qty = (Number(a.qty) || 0) + qty;
              h.accounts[r.accId] = a;
            }
            cash[r.accId] = cur - total;
          }
          m.trades = m.trades.filter((x: any) => x.id !== b.id);
          m.cashAdjRecords = m.cashAdjRecords.filter((x: any) => x.tradeId !== b.id);
          snapshotHoldingsToday(m);
          return { id: String(b.id) };
        }

        const type = b.type === 'sell' ? 'sell' : b.type === 'buy' ? 'buy' : '';
        const accId = String(b.accId || '');
        const code = String(b.code || '').trim().toUpperCase();
        const date = String(b.date || '');
        const qty = Math.round(Number(b.qty) || 0);
        const price = Math.round(Number(b.price) || 0);
        if (!type) throw new EditError(400, '매수·매도를 선택해 주세요');
        if (!activeAccountIds(m.appSettings).includes(accId)) throw new EditError(400, '계좌를 선택해 주세요');
        if (!/^[0-9A-Z]{6}$/.test(code)) throw new EditError(400, '종목코드를 확인해 주세요');
        if (!DATE_RE.test(date) || isNaN(Date.parse(date))) throw new EditError(400, '날짜를 확인해 주세요');
        if (!(qty > 0)) throw new EditError(400, '수량을 입력해 주세요');
        if (!(price > 0)) throw new EditError(400, '단가를 입력해 주세요');

        let h = m.holdings.find((x: any) => String(x.code) === code);
        if (!h) {
          if (type === 'sell') throw new EditError(400, '보유하지 않은 종목은 매도할 수 없어요');
          const np = Math.max(0, Number(b.newPrice) || 0);
          h = { code, name: String(b.name || '').trim().slice(0, 60) || code, quantity: 0, accounts: {}, price: np || price, change: 0, changeRate: 0, suffix: null, updatedAt: Date.now() };
          m.holdings.push(h);
        }
        h.accounts = h.accounts || {};
        const total = qty * price;
        const curCash = Number(cash[accId]) || 0;
        const a = h.accounts[accId] || { qty: 0, avgPrice: 0 };
        const curQty = Number(a.qty) || 0;
        const curAvg = Number(a.avgPrice) || 0;
        if (type === 'buy' && curCash < total) throw new EditError(400, `계좌 현금이 부족해요 (필요 ${fmt(total)}원, 현재 ${fmt(curCash)}원)`);
        if (type === 'sell' && qty > curQty) throw new EditError(400, `보유 수량이 부족해요 (보유 ${fmt(curQty)}주)`);
        if (type === 'buy') {
          const nq = curQty + qty;
          h.accounts[accId] = { qty: nq, avgPrice: nq > 0 ? Math.round((curQty * curAvg + qty * price) / nq) : price };
          cash[accId] = curCash - total;
        } else {
          const nq = curQty - qty;
          h.accounts[accId] = { qty: nq, avgPrice: curAvg };
          if (nq === 0) delete h.accounts[accId];
          cash[accId] = curCash + total;
        }
        const rec = { id: genId(), date, type, accId, code, name: h.name, qty, price, total };
        m.trades.push(rec);
        m.cashAdjRecords.push({ id: genId(), date, accId, type: type === 'buy' ? 'sub' : 'add', amount: total, note: type === 'buy' ? '매수' : '매도', tradeId: rec.id });
        snapshotHoldingsToday(m);
        return { id: rec.id };
      });
      try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
      return { ok: true, version, ...result };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });

  // 현금 조정 한 건 — 웹 「현금 입력」 창(saveCashAdj / deleteCashAdj)과 같은 규칙
  //   { op:'add', accId, date, type:'add'|'sub', amount(원, >0), note? }
  //   { op:'update', id, accId, date, type, amount, note? }   ← 직접 넣은 조정만(입출금·매매·배당 연동 기록은 각 화면에서)
  //   { op:'delete', id }
  //   { op:'set', accId, date, balance(원, ≥0), note? }       ← 잔액 맞추기: 실제 예수금과의 차이만큼 조정 기록을 만든다
  //   함께 바뀌는 것: 계좌 현금(cashAccounts), 현금 이력(cashAdjRecords)
  app.post('/api/mypm/cash', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'update', 'delete', 'set'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    try {
      const { version, result } = editMypm(uid, (m) => {
        m.cashAccounts = m.cashAccounts && typeof m.cashAccounts === 'object' ? m.cashAccounts : {};
        m.cashAdjRecords = Array.isArray(m.cashAdjRecords) ? m.cashAdjRecords : [];
        const cash: Record<string, number> = m.cashAccounts;
        const linked = (r: any) => !!(r.txnId || r.tradeId || r.divId);
        const signed = (r: any) => (r.type === 'add' ? 1 : -1) * (Number(r.amount) || 0);
        const findManual = () => {
          const r = m.cashAdjRecords.find((x: any) => x.id === b.id);
          if (!r) throw new EditError(404, '이미 삭제된 기록이에요');
          if (linked(r)) throw new EditError(400, '입출금·매매·배당과 연결된 기록은 그 화면에서 고쳐 주세요');
          return r;
        };

        if (op === 'delete') {
          const r = findManual();
          cash[r.accId] = (Number(cash[r.accId]) || 0) - signed(r);
          m.cashAdjRecords = m.cashAdjRecords.filter((x: any) => x.id !== b.id);
          return { id: String(b.id), cash: cash[r.accId] };
        }

        const accId = String(b.accId || '');
        const date = String(b.date || '');
        const note = String(b.note ?? '').trim().slice(0, 60);
        if (!activeAccountIds(m.appSettings).includes(accId)) throw new EditError(400, '계좌를 선택해 주세요');
        if (!DATE_RE.test(date) || isNaN(Date.parse(date))) throw new EditError(400, '날짜를 확인해 주세요');
        const cur = Number(cash[accId]) || 0;

        let type: 'add' | 'sub';
        let amount: number;
        if (op === 'set') {
          const balance = Math.round(Number(b.balance));
          if (!isFinite(balance) || balance < 0) throw new EditError(400, '실제 잔액을 확인해 주세요');
          const diff = balance - Math.round(cur);
          if (diff === 0) throw new EditError(400, '지금 잔액과 같아요. 바꿀 것이 없어요');
          type = diff > 0 ? 'add' : 'sub';
          amount = Math.abs(diff);
        } else {
          type = b.type === 'add' ? 'add' : b.type === 'sub' ? 'sub' : (null as any);
          amount = Math.round(Number(b.amount) || 0);
          if (!type) throw new EditError(400, '더하기·빼기를 선택해 주세요');
          if (!(amount > 0)) throw new EditError(400, '금액을 입력해 주세요');
        }
        const delta = type === 'add' ? amount : -amount;

        if (op === 'update') {
          const r = findManual();
          cash[r.accId] = (Number(cash[r.accId]) || 0) - signed(r);
          cash[accId] = (Number(cash[accId]) || 0) + delta;
          Object.assign(r, { date, accId, type, amount, note });
          return { id: r.id, cash: cash[accId] };
        }
        const rec = { id: genId(), date, accId, type, amount, note: note || (op === 'set' ? '잔액 맞추기' : '') };
        m.cashAdjRecords.push(rec);
        cash[accId] = cur + delta;
        return { id: rec.id, cash: cash[accId] };
      });
      try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
      return { ok: true, version, ...result };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });

  app.post('/api/mypm/deposits', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'update', 'delete', 'bulk', 'transfer', 'transferEdit'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });

    // 과거 기록 일괄 추가 · 계좌이전 — 아래 depositExtra 에서 처리
    if (op === 'bulk' || op === 'transfer' || op === 'transferEdit' || (op === 'delete' && isTransferId(uid, String(b.id || '')))) {
      try {
        const { version, result } = editMypm(uid, (m) => depositExtra(m, op, b));
        try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
        return { ok: true, version, ...result };
      } catch (e) {
        if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
        throw e;
      }
    }

    try {
      const result = db.transaction(() => {
        const row = db.prepare('SELECT version, json FROM data_bundle WHERE user_id = ?').get(uid) as { version: number; json: string } | undefined;
        if (!row) throw new EditError(409, '서버에 저장된 데이터가 없어요. 웹에서 먼저 저장해 주세요.');
        const bundle = JSON.parse(row.json);
        const m = bundle?.mypm;
        if (!m || typeof m !== 'object') throw new EditError(409, '데이터 형식이 오래됐어요. 웹에서 한 번 저장해 주세요.');
        m.deposits = m.deposits && Array.isArray(m.deposits.transactions) ? m.deposits : { transactions: [] };
        m.cashAccounts = m.cashAccounts && typeof m.cashAccounts === 'object' ? m.cashAccounts : {};
        m.cashAdjRecords = Array.isArray(m.cashAdjRecords) ? m.cashAdjRecords : [];
        const txns: any[] = m.deposits.transactions;
        const cash: Record<string, number> = m.cashAccounts;
        const settings = m.appSettings || {};

        let txn: any = null;
        if (op === 'delete') {
          const t = txns.find((x) => x.id === b.id);
          if (!t) throw new EditError(404, '이미 삭제된 기록이에요');
          if (t.transfer) throw new EditError(400, '계좌이전 기록은 웹에서 수정해 주세요');
          const amt = Number(t.amount) || 0;
          if (amt > 0 && (Number(cash[t.accId]) || 0) < amt)
            throw new EditError(400, `삭제할 수 없어요. 이 입금액이 이미 투자되어 계좌 현금이 부족해요.`);
          cash[t.accId] = (Number(cash[t.accId]) || 0) - amt;
          m.deposits.transactions = txns.filter((x) => x.id !== b.id);
          m.cashAdjRecords = m.cashAdjRecords.filter((r: any) => r.txnId !== b.id);
        } else {
          const accId = String(b.accId || '');
          const date = String(b.date || '');
          const amount = Math.round(Number(b.amount));
          if (!activeAccountIds(settings).includes(accId)) throw new EditError(400, '계좌를 선택해 주세요');
          if (!DATE_RE.test(date) || isNaN(Date.parse(date))) throw new EditError(400, '날짜를 확인해 주세요');
          const anse = amount > 0 && !isIsa(accId, settings) ? Math.max(0, Math.round(Number(b.anse) || 0)) : 0;
          if (!isFinite(amount) || (amount === 0 && !anse)) throw new EditError(400, '금액을 확인해 주세요');

          if (op === 'add') {
            txn = { id: genId(), accId, date, amount };
            if (anse) txn.anse = anse;
            txns.push(txn);
            cash[accId] = (Number(cash[accId]) || 0) + amount;
            m.cashAdjRecords.push({
              id: genId(), date, accId, type: amount > 0 ? 'add' : 'sub', amount: Math.abs(amount),
              note: amount > 0 ? '납입' : '출금', txnId: txn.id,
            });
          } else {
            const t = txns.find((x) => x.id === b.id);
            if (!t) throw new EditError(404, '기록을 찾을 수 없어요');
            if (t.transfer && t.transfer.role !== 'to') throw new EditError(400, '계좌이전 기록은 웹에서 수정해 주세요');
            cash[t.accId] = (Number(cash[t.accId]) || 0) - (Number(t.amount) || 0);
            cash[accId] = (Number(cash[accId]) || 0) + amount;
            t.accId = accId; t.date = date; t.amount = amount;
            if (anse) t.anse = anse; else delete t.anse;
            const adj = m.cashAdjRecords.find((r: any) => r.txnId === t.id);
            if (adj) { adj.date = date; adj.accId = accId; adj.type = amount > 0 ? 'add' : 'sub'; adj.amount = Math.abs(amount); }
            txn = t;
          }
        }

        const version = row.version + 1;
        bundle.version = version;
        bundle.exportedAt = new Date().toISOString();
        db.prepare('UPDATE data_bundle SET version = ?, json = ?, updated_at = ? WHERE user_id = ?')
          .run(version, JSON.stringify(bundle), bundle.exportedAt, uid);
        return { version, txn };
      })();

      try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
      return { ok: true, ...result };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });
}
