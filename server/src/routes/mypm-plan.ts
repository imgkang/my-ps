// 앱(모바일) 계획 › 연간 — 조회와 적립계획 편집.
//   GET  /api/mypm/annual                → 연간계획(적립계획·연도별 평가액/원금 투영·표·그래프). 계산은 서버 전용(compute/annual.ts)
//   POST /api/mypm/annual/isa-preview    { plan, isaTransfer } → ISA 만기 예상 잔고 미리보기(저장 안 함)
//   POST /api/mypm/plan  { op:'add',    plan, past?:'ask'|'add'|'skip' }
//                        { op:'update', id, plan, past?, refresh?:'ask'|'keep'|'redo' }   refresh = 이 계획으로 만든 지난 입금기록 처리
//                        { op:'delete', id, withRecords?:'ask'|true|false }
//                        { op:'rate',   projRate?, projRateMode?:'input'|'xirr' }      적립시 수익률
//                        { op:'retire', who:'my'|'wife', rp?, use?:false }             퇴직연금(DB/DC) 자동 적립 설정
//   → { ok, version } 또는 확인이 필요하면 { ok:false, ask:{ kind, count?, first?, last? } } (저장하지 않음)
//
// 웹 saveMplanForm / applyEditPlan / confirmDeletePlan / applyAutoDeposits / _rpSaveFromForm 과 같은 처리를 한다.
import type { FastifyInstance } from 'fastify';
import { db } from '../db.js';
import { requireAuth, userId } from '../auth.js';
import { activeAccountIds } from '../compute/derived.js';
import { mergeAutoSnapshots, type MonthlyRecord } from '../compute/records.js';
import { AnnualCtx, computeAnnual, isaPreview, isIsaAcc, isWifeAcc, pendingPlanDeposits, type Plan } from '../compute/annual.js';
import { normWdPlan } from '../compute/wdplan.js';
import { getAccountSnapshots, getDerivedForUser, recomputeDerivedForUser } from '../derived-store.js';
import { EditError, editMypm, genId } from './mypm-edit.js';

const DC_ACC_IDS = new Set(['dc', 'wife_dc']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function mergedRecords(uid: number, mypm: any): MonthlyRecord[] {
  const base: MonthlyRecord[] = (Array.isArray(mypm?.monthlyRecords) ? mypm.monthlyRecords : []).filter((r: any) => r && r.year && r.month);
  const after = String(mypm?.appSettings?.autoSnapAfter || '');
  return mergeAutoSnapshots(base, getAccountSnapshots(uid, 'mypm'), Array.isArray(mypm?.autoSnapDismissed) ? mypm.autoSnapDismissed : [], after);
}
export function derivedInfo(uid: number) {
  const d = getDerivedForUser(uid) || recomputeDerivedForUser(uid);
  const values: Record<string, number> = {};
  for (const [id, a] of Object.entries(d?.data?.accounts || {})) values[id] = Number((a as any).value) || 0;
  return { values, xirr: d?.data?.totals?.xirr ?? null };
}
// 웹은 wdPlan 을 기본값과 합쳐 쓰므로(loadWdPlan) 계산에도 합친 값을 넘긴다 — 인출 시작에 따른 적립 마감이 웹과 같도록
export function newCtx(uid: number, mypm: any, values: Record<string, number>, xirr: number | null): AnnualCtx {
  return new AnnualCtx({ ...mypm, wdPlan: normWdPlan(mypm?.wdPlan, new Date().getFullYear()) }, mergedRecords(uid, mypm), values, xirr);
}
export function ctxFor(uid: number, mypm: any): AnnualCtx {
  const { values, xirr } = derivedInfo(uid);
  return newCtx(uid, mypm, values, xirr);
}
export function readMypm(uid: number): { version: number; mypm: any } {
  const row = db.prepare('SELECT version, json FROM data_bundle WHERE user_id = ?').get(uid) as { version: number; json: string } | undefined;
  if (!row) return { version: 0, mypm: {} };
  try { return { version: row.version, mypm: JSON.parse(row.json)?.mypm || {} }; } catch { return { version: row.version, mypm: {} }; }
}

const parseDate = (s: any) => {
  if (!DATE_RE.test(String(s || ''))) return null;
  const [y, m, d] = String(s).split('-').map(Number);
  return y && m && d ? { y, m, d } : null;
};

// 앱이 보낸 계획 → 저장 형식(웹 saveMplanForm 과 같은 필드)
function readPlan(b: any, m: any, ctx: AnnualCtx, id: string): Plan {
  const s = m.appSettings || {};
  const active = activeAccountIds(s);
  const accId = String(b?.accId || '');
  if (!accId || (!active.includes(accId) && !DC_ACC_IDS.has(accId))) throw new EditError(400, '계좌를 선택해 주세요');
  const frequency = b?.frequency === 'annual' ? 'annual' : 'monthly';
  const monthlyAmt = Math.round(Number(b?.monthlyAmt) || 0);
  const isa = isIsaAcc(accId, s);
  const monthlyAnse = isa ? 0 : Math.max(0, Math.round(Number(b?.monthlyAnse) || 0));
  if (monthlyAmt <= 0) throw new EditError(400, '적립금액을 입력해 주세요');
  if (monthlyAnse > monthlyAmt) throw new EditError(400, '안세공은 적립금액보다 클 수 없어요');
  const sd = parseDate(b?.start), ed = parseDate(b?.end);
  if (!sd || !ed) throw new EditError(400, '시작일과 종료일을 입력해 주세요');
  if (new Date(sd.y, sd.m - 1, sd.d) > new Date(ed.y, ed.m - 1, ed.d)) throw new EditError(400, '종료일이 시작일보다 빨라요');
  const plan: Plan = { id, accId, frequency, monthlyAmt, monthlyAnse, startYear: sd.y, startMonth: sd.m, startDay: sd.d, endYear: ed.y, endMonth: ed.m, endDay: ed.d };
  if (b?.continueAfterWd) plan.continueAfterWd = true;
  if (frequency === 'annual' && b?.annualJan1) plan.annualJan1 = true;
  const tr = b?.isaTransfer;
  if (isa && tr?.on) {
    const toAccId = String(tr.toAccId || '');
    const wife = isWifeAcc(accId, s);
    const okTo = active.filter((x) => !DC_ACC_IDS.has(x) && !isIsaAcc(x, s) && isWifeAcc(x, s) === wife);
    if (!okTo.includes(toAccId)) throw new EditError(400, '이전받을 연금계좌를 선택해 주세요');
    if (!DATE_RE.test(String(tr.maturity || ''))) throw new EditError(400, 'ISA 만기일을 입력해 주세요');
    if (Number(String(tr.maturity).slice(0, 4)) <= ctx.cy) throw new EditError(400, '만기일은 내년 이후여야 해요 (올해 이전 만기는 계좌이전 기록으로 입력)');
    const mode = tr.mode === 'keep' || tr.mode === 'fixed' ? tr.mode : 'all';
    const amt = mode === 'all' ? 0 : Math.round(Number(tr.amt) || 0);
    const segRaw = tr.seg;
    const cfg: any = { on: true, toAccId, maturity: String(tr.maturity), mode, amt };
    if (segRaw != null && segRaw !== '' && isFinite(Number(segRaw))) cfg.seg = Math.max(0, Math.round(Number(segRaw)));
    if (mode !== 'all') {
      if (amt <= 0) throw new EditError(400, mode === 'keep' ? '남길 금액을 입력해 주세요' : '이전 금액을 입력해 주세요');
      const pv = isaPreview(ctx, plan, cfg);
      if (amt * 10000 >= pv.B) throw new EditError(400, `${mode === 'keep' ? '남길 금액' : '이전 금액'}은 만기 예상 잔고(약 ${Math.round(pv.B / 10000).toLocaleString('ko-KR')}만원)보다 작아야 해요`);
    }
    plan.isaTransfer = cfg;
  }
  return plan;
}

// 웹 applyAutoDeposits — 모든 계획의 지난 입금 중 빠진 것을 입금기록으로 추가하고, 그 달 계좌기록이 없으면 현재 평가액으로 추가
function applyAutoDeposits(m: any, ctx: AnnualCtx, values: Record<string, number>) {
  const txns: any[] = m.deposits.transactions;
  const cash: Record<string, number> = m.cashAccounts;
  const months = new Set<string>();
  const plans: Plan[] = Array.isArray(m.annualPlan?.monthlyPlans) ? m.annualPlan.monthlyPlans : [];
  for (const p of plans) {
    for (const d of pendingPlanDeposits(ctx, p, txns, true)) {
      const e: any = { id: genId(), accId: p.accId, date: d.date, amount: d.amount, autoFromPlan: p.id };
      if (d.anse > 0) e.anse = d.anse;
      txns.push(e);
      cash[p.accId] = (Number(cash[p.accId]) || 0) + d.amount;
      months.add(d.date.slice(0, 7));
    }
  }
  if (!months.size) return 0;
  m.monthlyRecords = Array.isArray(m.monthlyRecords) ? m.monthlyRecords : [];
  const active = activeAccountIds(m.appSettings);
  for (const ym of [...months].sort()) {
    const [y, mo] = ym.split('-').map(Number);
    if (m.monthlyRecords.some((r: any) => r.year === y && r.month === mo) || ctx.recs.some((r) => r.year === y && r.month === mo)) continue;
    const accounts: Record<string, number> = {};
    for (const id of active) accounts[id] = Math.round(values[id] || 0);
    m.monthlyRecords.push({ id: String(Date.now()) + Math.floor(Math.random() * 1000), year: y, month: mo, accounts });
  }
  return months.size;
}

// 이 계획으로 만든 입금기록 삭제(현금도 되돌림). 현금이 모자라면 거절 — 웹과 같은 규칙
function removePlanTxns(m: any, planId: string, onShort: 'throw' | 'skip'): boolean {
  const txns: any[] = m.deposits.transactions;
  const cash: Record<string, number> = m.cashAccounts;
  const rm = txns.filter((t) => t.autoFromPlan === planId);
  const net: Record<string, number> = {};
  for (const t of rm) net[t.accId] = (net[t.accId] || 0) + (Number(t.amount) || 0);
  const short = Object.entries(net).filter(([a, n]) => n > 0 && (Number(cash[a]) || 0) < n);
  if (short.length) {
    if (onShort === 'throw') throw new EditError(400, '계좌 현금 잔액이 부족해 이 계획으로 만든 입금기록을 지울 수 없어요');
    return false;
  }
  for (const t of rm) cash[t.accId] = (Number(cash[t.accId]) || 0) - (Number(t.amount) || 0);
  m.deposits.transactions = txns.filter((t) => t.autoFromPlan !== planId);
  return true;
}

export function ensureShape(m: any) {
  m.annualPlan = m.annualPlan && typeof m.annualPlan === 'object' ? m.annualPlan : {};
  m.annualPlan.monthlyPlans = Array.isArray(m.annualPlan.monthlyPlans) ? m.annualPlan.monthlyPlans : [];
  m.deposits = m.deposits && typeof m.deposits === 'object' ? m.deposits : {};
  m.deposits.transactions = Array.isArray(m.deposits.transactions) ? m.deposits.transactions : [];
  m.cashAccounts = m.cashAccounts && typeof m.cashAccounts === 'object' ? m.cashAccounts : {};
}

export default async function mypmPlanRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/mypm/annual', async (req) => {
    const uid = userId(req);
    const { version, mypm } = readMypm(uid);
    return { dataVersion: version, ...computeAnnual(ctxFor(uid, mypm)) };
  });

  app.post('/api/mypm/annual/isa-preview', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const { mypm } = readMypm(uid);
    const ctx = ctxFor(uid, mypm);
    const sd = parseDate(b.plan?.start), ed = parseDate(b.plan?.end);
    const tr = b.isaTransfer || {};
    if (!sd || !ed || !DATE_RE.test(String(tr.maturity || ''))) return reply.code(400).send({ error: '날짜를 확인해 주세요' });
    const draft: Plan = { id: String(b.plan?.id || '__draft__'), accId: String(b.plan?.accId || ''), frequency: b.plan?.frequency === 'annual' ? 'annual' : 'monthly',
      monthlyAmt: Number(b.plan?.monthlyAmt) || 0, monthlyAnse: 0, startYear: sd.y, startMonth: sd.m, startDay: sd.d, endYear: ed.y, endMonth: ed.m, endDay: ed.d,
      ...(b.plan?.continueAfterWd ? { continueAfterWd: true } : {}), ...(b.plan?.annualJan1 ? { annualJan1: true } : {}) };
    const T = Date.parse(tr.maturity + 'T00:00:00');
    let cnt = 0;
    for (let y = draft.startYear; y <= draft.endYear && y < ctx.planCutoffFor(draft); y++) {
      const st = new Date(draft.startYear, (draft.startMonth || 1) - 1, draft.startDay || 1).getTime();
      const en = new Date(draft.endYear, (draft.endMonth || 12) - 1, draft.endDay || 1).getTime();
      const ms = draft.frequency === 'annual' ? [0] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      for (const mo of ms) {
        const t = draft.frequency === 'annual' ? ctx.annualDepDate(draft, y).getTime()
          : new Date(y, mo - 1, (mo === draft.startMonth && y === draft.startYear) ? (draft.startDay || 1) : 1).getTime();
        if (t >= st && t <= en && t <= T) cnt++;
      }
    }
    const mode = tr.mode === 'keep' || tr.mode === 'fixed' ? tr.mode : 'all';
    return { ...isaPreview(ctx, draft, { ...tr, mode }), count: cnt, prinThis: cnt * (draft.monthlyAmt || 0) };
  });

  app.post('/api/mypm/plan', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['add', 'update', 'delete', 'rate', 'retire'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    const { values, xirr } = derivedInfo(uid);
    try {
      const { version, result } = editMypm(uid, (m) => {
        ensureShape(m);
        const ap = m.annualPlan;
        const ctx = () => newCtx(uid, m, values, xirr);

        if (op === 'rate') {
          if (b.projRate != null) {
            const r = Number(b.projRate);
            if (!isFinite(r) || r < 0 || r > 50) throw new EditError(400, '수익률은 0~50% 사이로 입력해 주세요');
            ap.projRate = r;
          }
          if (b.projRateMode) {
            if (b.projRateMode === 'xirr') {
              const xi = ctx().xirrInfo();
              if (!(xi && xi.ok)) throw new EditError(400, '실적 XIRR 은 입출금 기록이 5년 이상일 때 쓸 수 있어요');
              ap.projRateMode = 'xirr';
            } else ap.projRateMode = 'input';
          }
          return { ok: true };
        }

        if (op === 'retire') {
          const who = b.who === 'wife' ? 'wife' : 'my';
          if (who === 'wife' && !m.appSettings?.hasWife) throw new EditError(400, '배우자 설정이 꺼져 있어요');
          const cur = { ...((ap.retirePlans && ap.retirePlans[who]) || {}) };
          if (b.use === false) ap.retirePlans = { ...(ap.retirePlans || {}), [who]: { ...cur, use: false } };
          else {
            const rp = b.rp || {};
            const num = (v: any) => Math.max(0, Math.round(Number(v) || 0));
            const next = { ...cur, use: true,
              type: ['dc', 'db', 'db2dc'].includes(rp.type) ? rp.type : 'dc', basis: rp.basis === 'contrib' ? 'contrib' : 'salary',
              joinYear: num(rp.joinYear), salary: num(rp.salary), salaryRate: Number(rp.salaryRate) || 0, contrib: num(rp.contrib), contribRate: Number(rp.contribRate) || 0,
              convertYear: num(rp.convertYear), retireYear: num(rp.retireYear), freq: rp.freq === 'quarterly' ? 'quarterly' : 'annual' };
            ap.retirePlans = { ...(ap.retirePlans || {}), [who]: next };
            // 퇴직연금을 쓰는 사람은 DC 계좌 활성화 (웹 _rpEnsureDcActive)
            const s = m.appSettings || (m.appSettings = {});
            const sec = s[who] || (s[who] = {});
            const dcId = who === 'wife' ? 'wife_dc' : 'dc';
            if (Array.isArray(sec.activeAccIds) && !sec.activeAccIds.includes(dcId)) sec.activeAccIds.unshift(dcId);
          }
          ap.monthlyPlans = ctx().plans;   // 자동 계획(_retireGen) 다시 생성해 저장 (웹 syncRetirePlans)
          return { ok: true };
        }

        if (op === 'delete') {
          const id = String(b.id || '');
          if (!ap.monthlyPlans.some((p: any) => String(p.id) === id)) throw new EditError(404, '이미 삭제된 계획이에요');
          const has = m.deposits.transactions.some((t: any) => t.autoFromPlan === id);
          if (has && (b.withRecords == null || b.withRecords === 'ask')) {
            return { ok: false, ask: { kind: 'deleteRecords', count: m.deposits.transactions.filter((t: any) => t.autoFromPlan === id).length } };
          }
          if (has && b.withRecords === true) removePlanTxns(m, id, 'throw');
          ap.monthlyPlans = ap.monthlyPlans.filter((p: any) => String(p.id) !== id);
          return { ok: true };
        }

        // add / update
        const c0 = ctx();
        const isUpd = op === 'update';
        const id = isUpd ? String(b.id || '') : String(Date.now());
        const idx = isUpd ? ap.monthlyPlans.findIndex((p: any) => String(p.id) === id) : -1;
        if (isUpd && idx < 0) throw new EditError(404, '계획을 찾을 수 없어요');
        if (isUpd && ap.monthlyPlans[idx]._retireGen) throw new EditError(400, '퇴직연금 자동 계획은 퇴직계좌 설정에서 바꿔 주세요');
        const plan = readPlan(b.plan, m, c0, id);
        if (isUpd && ap.monthlyPlans[idx]._fromWizard) (plan as any)._fromWizard = true;

        let refreshed = false;
        if (isUpd && m.deposits.transactions.some((t: any) => t.autoFromPlan === id)) {
          if (b.refresh == null || b.refresh === 'ask') return { ok: false, ask: { kind: 'refresh' } };
          if (b.refresh === 'redo') refreshed = removePlanTxns(m, id, 'skip');
        }
        const pending = pendingPlanDeposits(c0, plan, m.deposits.transactions);
        if (pending.length && (b.past == null || b.past === 'ask')) {
          return { ok: false, ask: { kind: 'past', count: pending.length, first: pending[0].date, last: pending[pending.length - 1].date } };
        }
        if (isUpd) ap.monthlyPlans[idx] = plan; else ap.monthlyPlans.push(plan);
        let added = 0;
        if (!pending.length || b.past === 'add') added = applyAutoDeposits(m, ctx(), values);
        return { ok: true, id, refreshed, added };
      });
      if (result.ok) { try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); } }
      return { version, ...result };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });
}
