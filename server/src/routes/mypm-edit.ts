// 앱(모바일)에서의 MyPM 데이터 편집 — 서버가 최신 번들에 '변경 한 건'을 직접 반영한다.
//   앱이 번들 전체를 올리지 않으므로 다른 기기(웹)의 최신 데이터를 덮어쓸 일이 없다.
//   반영 후 version 을 올리고 파생상태를 재계산 → 웹은 다음 실행/화면 복귀 시 새 버전을 받아 간다.
//
//   POST /api/mypm/deposits  { op:'add', accId, date, amount(+입금/−출금, 원), anse? }
//                            { op:'update', id, accId, date, amount, anse? }
//                            { op:'delete', id }
//   → { ok, version, txn? }
//   POST /api/mypm/records   계좌기록 한 건 (아래 설명)
//   POST /api/mypm/dividends 배당기록 한 건 (아래 설명)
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
const genId = () => 'tx_' + Date.now().toString(36) + '_' + randomBytes(4).toString('hex').slice(0, 6);

function isIsa(accId: string, s: any): boolean {
  if (accId === 'isa' || accId === 'wife_isa') return true;
  if (BASE_ACC.has(accId)) return false;
  const ex = [...(s?.my?.extraAccounts || []), ...(s?.wife?.extraAccounts || [])].find((e: any) => e?.id === accId);
  return /ISA/i.test(String(ex?.name || accId));
}

class EditError extends Error { constructor(public code: number, msg: string) { super(msg); } }

// 최신 번들의 mypm 을 꺼내 fn 으로 고친 뒤 version+1 로 저장(한 트랜잭션). derived 재계산은 호출부에서.
function editMypm<T>(uid: number, fn: (m: any) => T): { version: number; result: T } {
  return db.transaction(() => {
    const row = db.prepare('SELECT version, json FROM data_bundle WHERE user_id = ?').get(uid) as { version: number; json: string } | undefined;
    if (!row) throw new EditError(409, '서버에 저장된 데이터가 없어요. 웹에서 먼저 저장해 주세요.');
    const bundle = JSON.parse(row.json);
    const m = bundle?.mypm;
    if (!m || typeof m !== 'object') throw new EditError(409, '데이터 형식이 오래됐어요. 웹에서 한 번 저장해 주세요.');
    const result = fn(m);
    const version = row.version + 1;
    bundle.version = version;
    bundle.exportedAt = new Date().toISOString();
    db.prepare('UPDATE data_bundle SET version = ?, json = ?, updated_at = ? WHERE user_id = ?')
      .run(version, JSON.stringify(bundle), bundle.exportedAt, uid);
    return { version, result };
  })();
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

  app.post('/api/mypm/deposits', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'update', 'delete'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });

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
