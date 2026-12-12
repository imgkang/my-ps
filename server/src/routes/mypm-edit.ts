// 앱(모바일)에서의 MyPM 데이터 편집 — 서버가 최신 번들에 '변경 한 건'을 직접 반영한다.
//   앱이 번들 전체를 올리지 않으므로 다른 기기(웹)의 최신 데이터를 덮어쓸 일이 없다.
//   반영 후 version 을 올리고 파생상태를 재계산 → 웹은 다음 실행/화면 복귀 시 새 버전을 받아 간다.
//
//   POST /api/mypm/deposits  { op:'add', accId, date, amount(+입금/−출금, 원), anse? }
//                            { op:'update', id, accId, date, amount, anse? }
//                            { op:'delete', id }
//   → { ok, version, txn? }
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

export default async function mypmEditRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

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
