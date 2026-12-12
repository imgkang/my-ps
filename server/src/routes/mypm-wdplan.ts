// 앱(모바일) 계획 › 인출계획 — 조회와 편집.
//   GET  /api/mypm/withdrawal   → 인출계획(요약·구간·연도별 인출/세금/잔액). 계산은 서버 전용(compute/wdplan.ts·withdrawal.ts)
//   POST /api/mypm/wdplan  { op:'settings', returnRate?, inflation?, endAge?, pensionMode?:'include'|'add' }
//                          { op:'periods',  periods:[…] }                       인출 구간 전체 저장(추가·삭제·수정)
//                          { op:'income',   who:'my'|'wife', k:'np'|'gp'|'sp', monthlyManwon?, mode?:'none'|'delay'|'early', years? }
//                          { op:'housing',  monthlyManwon }
//                          { op:'scenSave', name, overIdx? }                    현재 설정을 시나리오로 저장(새로/덮어쓰기)
//                          { op:'scenLoad'|'scenDelete', idx, name }            불러오기(가정·인출설정·적립계획) / 삭제
//                          { op:'scenRename', idx, name, newName } · { op:'scenMove', idx, name, dir:-1|1 }
//                          settings 에 retireAge?, basicWithdraw?(백만원/계좌/년), myAutoConsolidate?, wifeAutoConsolidate? (웹 인출설정 창)
//                          { op:'consApply', my?:{pp1Ids, pp1AnseMv}, wife?:{…} } 계좌 통합 가상 적용 · { op:'consClear' } 해제
//                          { op:'dcEarned', who, manwon }                       DC 중 근로소득 처리액(IRP 이전 불가)
//                          { op:'recConfirm', ym:'YYYY-MM', acc:{ [accId]: 만원 } } 인출기록 그달 확정(실제 인출액)
//                          { op:'recDelete', ym } 확정 취소 · { op:'recDay', day:1~28 } 매월 인출일
//   GET  /api/mypm/wdrec        → 인출기록 화면(연도·월별 계획 대비 실제, compute/wdrec.ts)
//   GET  /api/mypm/wdcons       → 계좌 통합 화면(사람별 후보 계좌·자동 제안·적용값, compute/wdcons.ts)
//   → { ok, version }
//   POST /api/mypm/wdcompare { keys:['cur'|'0'|'1'…] (2~3개), endAge? } → 시나리오 비교(지금 잔액에서 다시 계산, 수익률 ±1·±2%p 포함)
//
// 웹 saveQuickWdPlan / saveWdPlan(퇴직연금 자동계획 다시 만들기) / applyWdDrainSolved / onQwdPension / onQwdHousing 과 같은 처리.
import type { FastifyInstance } from 'fastify';
import { requireAuth, userId } from '../auth.js';
import { simulateWithdrawalWithDrain } from '../compute/withdrawal.js';
import { applyDrainSolved, buildWdInput, computeWdView, minPeriodStartYear, normSettings, normWdPlan, wdMaxYear } from '../compute/wdplan.js';
import { wdYearFormulas } from '../compute/wdyear.js';
import { wdConsBuild, wdConsView } from '../compute/wdcons.js';
import { wdRecView } from '../compute/wdrec.js';
import { recomputeDerivedForUser } from '../derived-store.js';
import { EditError, editMypm } from './mypm-edit.js';
import { ctxFor, derivedInfo, ensureShape, newCtx, readMypm } from './mypm-plan.js';
import { compareOne, metricsFor, scenarioList, scenarioMypm } from '../compute/wdscen.js';

// 마지막으로 불러온/저장한 시나리오(mypm.wdScenBase, 앱 전용 표시)와 그 뒤 설정을 바꿨는지
//   비교 항목: 인출 구간·수익률·물가·종료 나이·연금 포함/가산, 공적연금·주택연금 가정
function planSig(wpRaw: any, as: any): string {
  const cy = new Date().getFullYear();
  const wp = normWdPlan(wpRaw, cy);
  const n = (v: any) => (v == null || v === '' ? null : Number(v));
  const per = (wp.periods || []).map((p: any) => [n(p.startYear), p.type || 'fixed', p.type === 'drain' ? 0 : n(p.totalAmount), p.wifeContrib || 'fixed',
    p.wifeContrib === 'drain' || p.type === 'drain' ? 0 : n(p.wifeAmount), p.wifeContrib === 'topup' ? n(p.myAmount) : 0, n(p.wifeRatio), n(p.pct),
    p.type === 'drain' ? n(p.drainYear) : 0, p.wifeContrib === 'drain' ? n(p.wifeDrainYear) : 0, p.splitValType || '']);
  const inc = ['my', 'wife'].map((w) => ['np', 'gp', 'sp'].map((k) => { const c = as?.[w]?.[k]; return c ? [n(c.monthlyManwon), n(c.delayYears) || 0, n(c.earlyYears) || 0] : null; }));
  return JSON.stringify([per, n(wp.returnRate), n(wp.inflation), wdEndAgeOf(wp), wp.publicPensionMode || wp.periods?.[0]?.publicPensionMode || 'include', inc, as?.housing?.use ? n(as.housing.monthlyManwon) : null]);
}
const wdEndAgeOf = (wp: any) => { const a = Math.round(Number(wp?.endAge)); return a >= 70 && a <= 120 ? a : 95; };
function scenBaseOf(mypm: any): { idx: number; name: string; modified: boolean } | null {
  const name = typeof mypm?.wdScenBase === 'string' ? mypm.wdScenBase : '';
  if (!name) return null;
  const list = scenarioList(mypm);
  const idx = list.findIndex((x: any) => x && x.name === name);
  if (idx < 0) return null;
  const sc = list[idx];
  try {
    const cy = new Date().getFullYear();
    const m2 = scenarioMypm(mypm, sc, cy);
    return { idx, name, modified: planSig(mypm.wdPlan, mypm.appSettings) !== planSig(m2.wdPlan, m2.appSettings) };
  } catch { return { idx, name, modified: true }; }
}

const SCEN_OPS = ['scenSave', 'scenLoad', 'scenDelete', 'scenRename', 'scenMove'];
const scenName = (v: any) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
// 앱 목록용 요약
function scenarioViews(mypm: any) {
  return scenarioList(mypm).map((sc: any, idx: number) => {
    if (!sc || typeof sc !== 'object') return null;
    const cfg = sc.wdPlan || sc.settings || {};
    const m = sc.metrics || {};
    return {
      idx, name: String(sc.name || `시나리오 ${idx + 1}`), savedAt: String(sc.savedAt || ''),
      startYear: Number(cfg.periods?.[0]?.startYear || cfg.startYear) || null, returnRate: cfg.returnRate != null ? Number(cfg.returnRate) : null,
      monthlyNet: m.monthlyNetManwon != null ? Number(m.monthlyNetManwon) : null,
      survivalAge: m.survivalAge != null ? Number(m.survivalAge) : null, hasPlan: !!sc.annualPlan,
    };
  }).filter(Boolean);
}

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
    return { dataVersion: version, ...computeWdView(ctxFor(uid, mypm), mypm), scenarios: scenarioViews(mypm), scenBase: scenBaseOf(mypm) };
  });

  // 인출기록 화면
  app.get('/api/mypm/wdrec', async (req) => {
    const uid = userId(req);
    const { version, mypm } = readMypm(uid);
    return { dataVersion: version, ...wdRecView(ctxFor(uid, mypm), mypm) };
  });

  // 계좌 통합(가상) 화면
  app.get('/api/mypm/wdcons', async (req) => {
    const uid = userId(req);
    const { version, mypm } = readMypm(uid);
    return { dataVersion: version, ...wdConsView(ctxFor(uid, mypm), mypm) };
  });

  // 선택한 해의 항목별 계산식 설명 (앱 「자세히」)
  app.get('/api/mypm/wdyear', async (req, reply) => {
    const uid = userId(req);
    const y = Number((req.query as any)?.y);
    if (!Number.isFinite(y)) return reply.code(400).send({ error: 'y 필요' });
    const { mypm } = readMypm(uid);
    return wdYearFormulas(ctxFor(uid, mypm), mypm, y) || { y, items: {} };
  });

  // 시나리오 비교 — 저장하지 않고 계산만 (웹 runWdCompare)
  app.post('/api/mypm/wdcompare', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const keys: string[] = Array.isArray(b.keys) ? [...new Set(b.keys.map((k: any) => String(k)))].slice(0, 3) as string[] : [];
    if (keys.length < 2) return reply.code(400).send({ error: '비교할 시나리오를 2개 이상 고르세요' });
    const ea = b.endAge != null && b.endAge !== '' ? Math.round(num(b.endAge)) : null;
    if (ea != null && !(ea >= 70 && ea <= 120)) return reply.code(400).send({ error: '비교 시점은 70~120세로 입력하세요' });
    const { mypm } = readMypm(uid);
    const { values, xirr } = derivedInfo(uid);
    const list = scenarioList(mypm);
    const cy = new Date().getFullYear();
    const items = keys.map((k) => {
      const sc = k === 'cur' ? null : list[Number(k)];
      if (k !== 'cur' && (!sc || typeof sc !== 'object')) return { key: k, name: '', res: null };
      const m2 = sc ? scenarioMypm(mypm, sc, cy) : mypm;
      try {
        const res = compareOne(newCtx(uid, m2, values, xirr), m2, { endAge: ea, hasPlan: !sc || !!sc.annualPlan });
        return { key: k, name: sc ? String(sc.name || '') : '현재 설정', res };
      } catch (e) { req.log.warn(e, 'wdcompare failed'); return { key: k, name: sc ? String(sc.name || '') : '현재 설정', res: null }; }
    });
    return { items: items.map((it) => ({ key: it.key, name: it.name, r: it.res?.r ?? null, stress: it.res?.stress ?? null })) };
  });

  app.post('/api/mypm/wdplan', async (req, reply) => {
    const uid = userId(req);
    const b = (req.body || {}) as any;
    const op = String(b.op || '');
    if (!['settings', 'periods', 'income', 'housing', 'consApply', 'consClear', 'dcEarned', 'recConfirm', 'recDelete', 'recDay', ...SCEN_OPS].includes(op)) return reply.code(400).send({ error: '알 수 없는 요청이에요' });
    const { values, xirr } = derivedInfo(uid);
    try {
      const { version, result } = editMypm(uid, (m) => {
        ensureShape(m);
        const cy = new Date().getFullYear();
        const s = normSettings(m.appSettings, cy);
        const raw = m.wdPlan && typeof m.wdPlan === 'object' ? m.wdPlan : {};
        const wp = normWdPlan(raw, cy);
        let wdChanged = false, plansSync = false;

        if (SCEN_OPS.includes(op)) {
          const list: any[] = Array.isArray(m.wdScenarios) ? m.wdScenarios : (m.wdScenarios = []);
          if (op === 'scenSave') {
            const name = scenName(b.name);
            const over = b.overIdx != null;
            if (!over && !name) throw new EditError(400, '이름을 입력하세요');
            const idx = over ? Math.round(num(b.overIdx)) : list.findIndex((x) => x?.name === name);   // 같은 이름이 있으면 덮어쓰기
            if (over && !(list[idx] && String(list[idx].name || '') === String(b.overName ?? ''))) throw new EditError(409, '시나리오 목록이 바뀌었어요. 다시 열어 주세요');
            const now = new Date();
            const entry = {
              name: over ? list[idx].name : name,
              savedAt: `${now.getMonth() + 1}/${now.getDate()}`,
              wdPlan: { ...wp }, appSettings: JSON.parse(JSON.stringify(m.appSettings || {})),
              annualPlan: JSON.parse(JSON.stringify(m.annualPlan || { monthlyPlans: [] })),
              metrics: metricsFor(newCtx(uid, m, values, xirr), m),
            };
            // 새로 저장·덮어쓰기 모두 맨 위로 (가장 최근에 저장한 것이 목록 첫 줄)
            if (idx >= 0 && list[idx]) list.splice(idx, 1);
            list.unshift(entry);
            m.wdScenBase = entry.name;
            return { ok: true };
          }
          const idx = Math.round(num(b.idx));
          const sc = list[idx];
          if (!sc || typeof sc !== 'object' || String(sc.name || '') !== String(b.name ?? '')) throw new EditError(409, '시나리오 목록이 바뀌었어요. 다시 열어 주세요');
          if (op === 'scenDelete') { list.splice(idx, 1); if (m.wdScenBase === sc.name) delete m.wdScenBase; return { ok: true }; }
          if (op === 'scenRename') {
            const nn = scenName(b.newName);
            if (!nn) throw new EditError(400, '이름을 입력하세요');
            if (m.wdScenBase === sc.name) m.wdScenBase = nn;
            sc.name = nn;
            return { ok: true };
          }
          if (op === 'scenMove') {
            const j = idx + (Number(b.dir) < 0 ? -1 : 1);
            if (j < 0 || j >= list.length) return { ok: true };
            [list[idx], list[j]] = [list[j], list[idx]];
            return { ok: true };
          }
          // scenLoad: 가정(연금·주택·건보·세율)·인출 설정·적립계획을 시나리오 것으로
          const m2 = scenarioMypm(m, sc, cy);
          m.appSettings = m2.appSettings;
          m.wdPlan = { ...m2.wdPlan, _v2: true };
          m.wdScenBase = sc.name;
          if (sc.annualPlan && typeof sc.annualPlan === 'object') m.annualPlan = m2.annualPlan;
          ensureShape(m);
          plansSync = true;
          // 예전 저장본(지표 없음·옛 지표)은 불러온 설정으로 계산해 채운다 (웹 loadWdScenario)
          if (!sc.metrics || sc.metrics.healthAvgM === undefined || (sc.metrics.scoreV || 0) < 4) {
            const nm = metricsFor(newCtx(uid, m, values, xirr), m);
            const o = sc.metrics;
            // 예전 저장본은 저장 당시 지표를 그대로 두고, 없던 칸·생존 나이 관련 값만 새로
            if (nm) sc.metrics = o ? { ...o, endAge: o.endAge ?? nm.endAge, pvBalance: o.pvBalance ?? nm.pvBalance, healthAvgM: nm.healthAvgM, taxAvgM: nm.taxAvgM,
              depletedYear: nm.depletedYear, depletedEarly: nm.depletedEarly, survivalAge: nm.survivalAge, survivabilityScore: nm.survivabilityScore,
              lastPrivPV: nm.lastPrivPV, unmetPV: nm.unmetPV, myDryYear: nm.myDryYear, wifeDryYear: nm.wifeDryYear, scoreV: nm.scoreV } : nm;
          }
        } else if (op === 'settings') {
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
          // 웹 인출설정 창 (applyWdSettings)
          if (b.retireAge != null) {
            const v = Math.round(num(b.retireAge));
            if (!(v >= 40 && v <= 90)) throw new EditError(400, '그래프 시작 나이는 40~90세 사이로 입력해 주세요');
            wp.retireAge = v;
          }
          if (b.basicWithdraw != null) {
            const v = num(b.basicWithdraw);
            if (!(v >= 0 && v <= 1000)) throw new EditError(400, '기본인출액은 0~1,000백만원 사이로 입력해 주세요');
            wp.basicWithdraw = v;
          }
          if (typeof b.myAutoConsolidate === 'boolean') wp.myAutoConsolidate = b.myAutoConsolidate;
          if (typeof b.wifeAutoConsolidate === 'boolean') wp.wifeAutoConsolidate = b.wifeAutoConsolidate;
          // 통합 사용을 끄면 계좌 통합의 '가상 적용'도 해제 (웹과 같이 토글이 통합 여부의 기준)
          if (m.wdConsolidated && (!wp.myAutoConsolidate || (m.appSettings?.hasWife && !wp.wifeAutoConsolidate))) delete m.wdConsolidated;
          wdChanged = true;
        } else if (op === 'consApply') {
          const pick = (x: any) => (x && typeof x === 'object' ? { pp1Ids: Array.isArray(x.pp1Ids) ? x.pp1Ids.map(String) : [], pp1AnseMv: num(x.pp1AnseMv) || 0 } : undefined);
          const res = wdConsBuild(newCtx(uid, m, values, xirr), m, { my: pick(b.my), wife: pick(b.wife) });
          if (!res) throw new EditError(400, '인출 구간1 시작연도를 먼저 설정해 주세요');
          m.wdConsolidated = res;
          // 가상 적용 = 통합 사용 (인출설정의 연금계좌통합도 켬)
          m.wdPlan = { ...raw, myAutoConsolidate: true, ...(m.appSettings?.hasWife ? { wifeAutoConsolidate: true } : {}) };
        } else if (op === 'consClear') {
          delete m.wdConsolidated;
        } else if (op === 'dcEarned') {
          const who = b.who === 'wife' ? 'wife' : 'my';
          const v = Math.round(num(b.manwon));
          if (!(v >= 0 && v <= 1_000_000)) throw new EditError(400, '근로소득 처리액을 확인해 주세요');
          m.wdPlan = { ...raw, dcEarned: { ...(raw.dcEarned || {}), [who]: v } };
        } else if (op === 'recConfirm' || op === 'recDelete' || op === 'recDay') {
          const r = m.wdRecords && typeof m.wdRecords === 'object' ? m.wdRecords : (m.wdRecords = {});
          if (!r.months || typeof r.months !== 'object') r.months = {};
          if (op === 'recDay') {
            const d = Math.round(num(b.day));
            if (!(d >= 1 && d <= 28)) throw new EditError(400, '인출일은 1~28일 중에서 골라 주세요');
            r.day = d;
          } else {
            const ym = String(b.ym || '');
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new EditError(400, '달을 확인해 주세요');
            if (op === 'recDelete') delete r.months[ym];
            else {
              const now = new Date();
              const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
              if (ym > curYm) throw new EditError(400, '아직 오지 않은 달은 확정할 수 없어요');
              if (Number(ym.slice(0, 4)) < (Number(wp.startYear) || 9999)) throw new EditError(400, '인출 시작 전의 달이에요');
              const acc: Record<string, number> = {};
              for (const [id, v] of Object.entries(b.acc && typeof b.acc === 'object' ? b.acc : {})) {
                const n = num(v);
                if (!(n >= 0 && n <= 1_000_000)) throw new EditError(400, '인출액을 확인해 주세요');
                if (n > 0) acc[String(id).slice(0, 60)] = Math.round(n * 10000);
              }
              r.months[ym] = { at: new Date().toISOString(), acc };
            }
          }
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
            if (b.retireAge != null) next.retireAge = wp.retireAge;
            if (b.basicWithdraw != null) next.basicWithdraw = wp.basicWithdraw;
            if (typeof b.myAutoConsolidate === 'boolean') next.myAutoConsolidate = wp.myAutoConsolidate;
            if (typeof b.wifeAutoConsolidate === 'boolean') next.wifeAutoConsolidate = wp.wifeAutoConsolidate;
          } else { next.periods = wp.periods; next.startYear = wp.startYear; }
          if (!raw._v2) next.periods = wp.periods;   // 구버전 금액 단위를 바꿔 읽었으면 바꾼 값으로 저장
          m.wdPlan = next;
          plansSync = true;
        }
        if (plansSync) {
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
