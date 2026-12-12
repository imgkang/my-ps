// 앱(모바일) 계획 › 인출계획 — 조회와 편집.
//   GET  /api/mypm/withdrawal   → 인출계획(요약·구간·연도별 인출/세금/잔액). 계산은 서버 전용(compute/wdplan.ts·withdrawal.ts)
//   POST /api/mypm/wdplan  { op:'settings', returnRate?, inflation?, endAge?, pensionMode?:'include'|'add' }
//                          { op:'periods',  periods:[…] }                       인출 구간 전체 저장(추가·삭제·수정)
//                          { op:'income',   who:'my'|'wife', k:'np'|'gp'|'sp', monthlyManwon?, mode?:'none'|'delay'|'early', years? }
//                          { op:'housing',  monthlyManwon }
//   → { ok, version }
//
// 웹 saveQuickWdPlan / saveWdPlan(퇴직연금 자동계획 다시 만들기) / applyWdDrainSolved / onQwdPension / onQwdHousing 과 같은 처리.
import type { FastifyInstance } from 'fastify';
import { requireAuth, userId } from '../auth.js';
import { simulateWithdrawalWithDrain } from '../compute/withdrawal.js';
import { applyDrainSolved, buildWdInput, computeWdView, minPeriodStartYear, normSettings, normWdPlan, wdMaxYear } from '../compute/wdplan.js';
import { recomputeDerivedForUser } from '../derived-store.js';
import { EditError, editMypm } from './mypm-edit.js';
import { ctxFor, derivedInfo, ensureShape, newCtx, readMypm } from './mypm-plan.js';

const TYPES = ['fixed', 'nominal', 'drain', 'pct'];
const CONTRIBS = ['fixed', 'topup', 'ratio', 'drain'];
const num = (v: any) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return isFinite(n) ? n : NaN; };

// 앱이 보낸 구간 → 저장 형식 (웹 readQuickPeriodsFromForm 과 같은 필드 규칙)
function readPeriods(list: any, wp: any, s: any, cy: number): any[] {
  if (!Array.isArray(list) || !list.length) throw new EditError(400, '인출 구간을 하나 이상 두어야 해요');
  if (list.length > 20) throw new EditError(400, '구간이 너무 많아요');
  const hasWife = !!s.hasWife;
  const maxYear = wdMaxYear(wp, Number(s.myBirthYear) || 0);
  const minStart = minPeriodStartYear(s);
  const mode = wp.publicPensionMode || wp.periods?.[0]?.publicPensionMode || 'include';
  const old: any[] = Array.isArray(wp.periods) ? wp.periods : [];
  const out: any[] = [];
  list.forEach((b: any, i: number) => {
    const n = i + 1;
    const startYear = Math.round(num(b?.startYear));
    if (!(startYear >= 2000 && startYear <= 2100)) throw new EditError(400, `구간 ${n}의 시작 연도를 확인해 주세요`);
    if (i === 0 && minStart && startYear < minStart) throw new EditError(400, `구간 1은 본인이나 배우자가 55세 이상이어야 해요 (${minStart}년부터)`);
    if (i > 0 && startYear <= out[i - 1].startYear) throw new EditError(400, `구간 ${n}의 시작 연도는 구간 ${i}보다 늦어야 해요`);
    if (startYear > maxYear) throw new EditError(400, `구간 ${n}의 시작 연도가 계산 종료(${maxYear}년)보다 늦어요`);
    const type = TYPES.includes(b?.type) ? b.type : 'fixed';
    const contrib = hasWife && CONTRIBS.includes(b?.wifeContrib) ? b.wifeContrib : 'fixed';
    const prev = old[i] && Number(old[i].startYear) === startYear ? old[i] : {};
    const p: any = { ...prev, _v2: true, startYear, type, wifeContrib: contrib, publicPensionMode: mode };
    delete p._drainState; delete p.endYear;
    const pct = num(b?.pct);
    p.pct = type === 'pct' ? (pct > 0 && pct <= 20 ? pct : NaN) : (Number(prev.pct) || 4);
    if (type === 'pct' && !isFinite(p.pct)) throw new EditError(400, `구간 ${n}의 인출율은 0~20% 사이로 입력해 주세요`);
    if (type === 'drain') {
      const dy = Math.round(num(b?.drainYear));
      if (!(dy >= startYear && dy <= 2100)) throw new EditError(400, `구간 ${n}의 소진 연도는 시작 연도 이후여야 해요`);
      p.drainYear = dy; p.wifeDrainYear = dy;
      p.totalAmount = Number(prev.totalAmount) || 0; p.wifeAmount = Number(prev.wifeAmount) || 0; p.myAmount = Number(prev.myAmount) || 0;
    } else {
      const total = type === 'pct' ? (Number(prev.totalAmount) || 0) : Math.round(num(b?.totalAmount));
      if (type !== 'pct' && !(total >= 0 && total <= 100000)) throw new EditError(400, `구간 ${n}의 월 인출액을 확인해 주세요`);
      p.totalAmount = total;
      let wifeAmount = 0;
      if (contrib === 'fixed') {
        wifeAmount = Math.round(num(b?.wifeAmount)) || 0;
        if (wifeAmount < 0) throw new EditError(400, `구간 ${n}의 배우자 금액을 확인해 주세요`);
      } else if (contrib === 'drain') wifeAmount = Number(prev.wifeAmount) || 0;
      p.wifeAmount = wifeAmount;
      if (contrib === 'topup') {
        const my = Math.round(num(b?.myAmount));
        if (!(my >= 0)) throw new EditError(400, `구간 ${n}의 본인 금액을 확인해 주세요`);
        p.myAmount = my;
      } else p.myAmount = total - wifeAmount;
      if (contrib === 'ratio') {
        const r = Math.round(num(b?.wifeRatio));
        if (!(r >= 0 && r <= 100)) throw new EditError(400, `구간 ${n}의 배우자 비율은 0~100% 사이로 입력해 주세요`);
        p.wifeRatio = r;
      } else p.wifeRatio = Number(prev.wifeRatio) || 50;
      if (contrib === 'drain') {
        const wy = Math.round(num(b?.wifeDrainYear));
        if (!(wy >= startYear && wy <= 2100)) throw new EditError(400, `구간 ${n}의 배우자 소진 연도는 시작 연도 이후여야 해요`);
        p.wifeDrainYear = wy;
      } else if (Number(b?.wifeDrainYear) > 0) p.wifeDrainYear = Math.round(num(b.wifeDrainYear));
      if (Number(b?.drainYear) > 0) p.drainYear = Math.round(num(b.drainYear));
      if (b?.splitValType === 'pv' || b?.splitValType === 'nominal') p.splitValType = b.splitValType;
    }
    out.push(p);
  });
  return out;
}

export default async function mypmWdPlanRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/mypm/withdrawal', async (req) => {
    const uid = userId(req);
    const { version, mypm } = readMypm(uid);
    return { dataVersion: version, ...computeWdView(ctxFor(uid, mypm), mypm) };
  });

  app.post('/api/mypm/wdplan', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['settings', 'periods', 'income', 'housing'].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    const { values, xirr } = derivedInfo(uid);
    try {
      const { version, result } = editMypm(uid, (m) => {
        ensureShape(m);
        const cy = new Date().getFullYear();
        const s = normSettings(m.appSettings, cy);
        const raw = m.wdPlan && typeof m.wdPlan === 'object' ? m.wdPlan : {};
        const wp = normWdPlan(raw, cy);
        let wdChanged = false;

        if (op === 'settings') {
          if (b.returnRate != null) {
            const v = num(b.returnRate);
            if (!(v > 0 && v <= 20)) throw new EditError(400, '인출시 수익률은 0~20% 사이로 입력해 주세요');
            wp.returnRate = v;
          }
          if (b.inflation != null) {
            const v = num(b.inflation);
            if (!(v > 0 && v <= 20)) throw new EditError(400, '물가상승률은 0~20% 사이로 입력해 주세요');
            wp.inflation = v;
          }
          if (b.endAge != null) {
            const v = Math.round(num(b.endAge));
            if (!(v >= 70 && v <= 120)) throw new EditError(400, '계산 종료 나이는 70~120세 사이로 입력해 주세요');
            wp.endAge = v;
          }
          if (b.pensionMode === 'include' || b.pensionMode === 'add') {
            wp.publicPensionMode = b.pensionMode;
            for (const p of wp.periods || []) p.publicPensionMode = b.pensionMode;
          }
          wdChanged = true;
        } else if (op === 'periods') {
          wp.periods = readPeriods(b.periods, wp, s, cy);
          if (wp.periods[0]?.startYear) wp.startYear = wp.periods[0].startYear;
          wdChanged = true;
        } else if (op === 'income') {
          const who = b.who === 'wife' ? 'wife' : 'my';
          const k = ['np', 'gp', 'sp'].includes(b.k) ? b.k : '';
          if (!k) throw new EditError(400, '연금 종류를 확인해 주세요');
          if (who === 'wife' && !m.appSettings?.hasWife) throw new EditError(400, '배우자 설정이 꺼져 있어요');
          const as = m.appSettings || (m.appSettings = {});
          const cfg = as[who] || (as[who] = {});
          const c = cfg[k] || (cfg[k] = {});
          if (b.monthlyManwon != null) {
            const v = num(b.monthlyManwon);
            if (!(v >= 0 && v <= 10000)) throw new EditError(400, '월 수령액을 확인해 주세요');
            c.monthlyManwon = v;
          }
          if (b.mode != null) {
            const mode = String(b.mode);
            if (mode === 'delay' && k === 'gp') throw new EditError(400, '공무원연금은 연기할 수 없어요');
            const cur = Math.max(c.delayYears || 0, c.earlyYears || 0) || 1;
            const yrs = b.years != null ? Math.min(5, Math.max(1, Math.round(num(b.years)) || 1)) : Math.min(5, cur);
            c.delayYears = mode === 'delay' ? yrs : 0;
            c.earlyYears = mode === 'early' ? yrs : 0;
          }
        } else if (op === 'housing') {
          const as = m.appSettings || (m.appSettings = {});
          const h = as.housing;
          if (!h?.use) throw new EditError(400, '주택연금은 설정에서 먼저 켜 주세요');
          const v = num(b.monthlyManwon);
          if (!(v >= 0 && v <= 10000)) throw new EditError(400, '주택연금 월 수령액을 확인해 주세요');
          h.monthlyManwon = v;
        }

        if (wdChanged) {
          // 저장은 원래 값 위에 바뀐 필드만 (기본값을 새로 써 넣지 않음)
          const next: any = { ...raw, _v2: true };
          if (op === 'settings') {
            if (b.returnRate != null) next.returnRate = wp.returnRate;
            if (b.inflation != null) next.inflation = wp.inflation;
            if (b.endAge != null) next.endAge = wp.endAge;
            if (b.pensionMode === 'include' || b.pensionMode === 'add') { next.publicPensionMode = wp.publicPensionMode; next.periods = wp.periods; }
          } else { next.periods = wp.periods; next.startYear = wp.startYear; }
          if (!raw._v2) next.periods = wp.periods;   // 구버전 금액 단위를 바꿔 읽었으면 바꾼 값으로 저장
          m.wdPlan = next;
          // 퇴직연금 자동 적립은 '인출 시작 전 해'까지 → 인출 시작이 바뀌면 다시 만든다 (웹 saveWdPlan → syncRetirePlans)
          const ap = m.annualPlan;
          if (ap.retirePlans && (ap.retirePlans.my?.use || ap.retirePlans.wife?.use)) {
            const plans = newCtx(uid, m, values, xirr).plans;
            if (JSON.stringify(plans) !== JSON.stringify(ap.monthlyPlans)) ap.monthlyPlans = plans;
          }
        }
        // '소진 최대' 구간 금액을 서버 계산 결과로 맞춰 저장 (웹 applyWdDrainSolved)
        try {
          const wp2 = normWdPlan(m.wdPlan, cy);
          if ((wp2.periods || []).some((p: any) => p.type === 'drain' || p.wifeContrib === 'drain')) {
            const built = buildWdInput(newCtx(uid, m, values, xirr), m, wp2);
            if (built) {
              const sim = simulateWithdrawalWithDrain(built.input);
              const stored = m.wdPlan && Array.isArray(m.wdPlan.periods) ? m.wdPlan : null;
              if (stored) applyDrainSolved(stored, sim.drainSolved);
            }
          }
        } catch (e) { req.log.warn(e, 'wdplan drain apply failed'); }
        return { ok: true };
      });
      try { recomputeDerivedForUser(uid); } catch (e) { req.log.error(e, 'derived recompute failed'); }
      return { version, ...result };
    } catch (e) {
      if (e instanceof EditError) return reply.code(e.code).send({ error: e.message });
      throw e;
    }
  });
}
