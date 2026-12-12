// 인출기록(앱) — 인출계획의 계좌별 인출을 매월 '정해진 날'에 확정하는 기록 화면 계산.
//   기록: mypm.wdRecords = { day(1~28), months: { 'YYYY-MM': { at, acc: { [accId]: 원 } } } }
//   달별 계획 = 그해 계좌별 계획 인출 ÷ 12 (만원 단위로 반올림). 기록 반영 전 계획은 시뮬레이션의 planned 를 쓴다.
//   확정한 실제 인출액은 시뮬레이션(withdrawal.ts 5단계)에서 그해 계좌 인출로 들어가 잔액·다음 해 계획에 반영된다.
import type { AnnualCtx } from './annual.js';
import { computeWdView, wdRecordsOf, type WdView } from './wdplan.js';

export interface WdRecAcc { id: string; name: string; color: string; who: 'my' | 'wife' }
export interface WdRecMonth {
  m: number; ym: string; date: string;
  status: 'done' | 'due' | 'future';          // 확정함 · 인출일이 지났는데 아직 확정 안 함 · 아직 인출일 전
  plan: Record<string, number>; planTotal: number;
  act: Record<string, number> | null; actTotal: number; at: string | null;
}
export interface WdRecYear {
  y: number; myAge: number | null;
  planYear: number;     // 그해 계획 인출(12개월)
  actYear: number;      // 확정한 달의 실제 인출 합계
  planDone: number;     // 확정한 달의 계획 합계 (실제와 비교용)
  done: number;         // 확정한 달 수
  months: WdRecMonth[];
}
export interface WdRecView {
  ready: boolean; message?: string;
  today: string; day: number; startYear: number; currentYear: number;
  accounts: WdRecAcc[];
  years: WdRecYear[];                         // 인출 시작 연도 ~ 올해 (최근 해가 마지막)
  total: { act: number; planDone: number; months: number; firstYm: string | null };
  due: string[];                              // 확정 대기 중인 달
  next: { ym: string; date: string; plan: Record<string, number>; planTotal: number } | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const MAN = 10_000;
const toMan = (won: number) => Math.round(won / MAN) * MAN;

export function wdRecView(ctx: AnnualCtx, mypm: any, now = new Date()): WdRecView {
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const rec = wdRecordsOf(mypm);
  const v: WdView = computeWdView(ctx, mypm);
  const cy = now.getFullYear();
  const base: WdRecView = { ready: false, today, day: rec.day, startYear: v.startYear, currentYear: cy, accounts: [], years: [], total: { act: 0, planDone: 0, months: 0, firstYm: null }, due: [], next: null };
  if (!v.ready) return { ...base, message: v.message || '인출계획을 먼저 만들어 주세요.' };

  const rows = new Map(v.rows.map((r) => [r.y, r]));
  const planOf = (y: number): Record<string, number> => {
    const r = rows.get(y);
    if (!r || !r.on) return {};
    const out: Record<string, number> = {};
    for (const a of v.accounts) {
      const w = r.w[a.id];
      const yearPlan = r.plan ? (r.plan[a.id] || 0) : w ? w[0] + w[1] + w[2] : 0;
      const mon = toMan(yearPlan / 12);
      if (mon > 0) out[a.id] = mon;
    }
    return out;
  };
  const sum = (o: Record<string, number> | null) => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const dateOf = (y: number, m: number) => `${y}-${pad(m)}-${pad(rec.day)}`;

  const used = new Set<string>();
  const years: WdRecYear[] = [];
  const due: string[] = [];
  let next: WdRecView['next'] = null;
  const lastRow = v.rows.length ? v.rows[v.rows.length - 1].y : v.startYear;
  for (let y = v.startYear; y <= Math.min(cy, lastRow); y++) {
    const plan = planOf(y);
    Object.keys(plan).forEach((id) => used.add(id));
    const months: WdRecMonth[] = [];
    for (let m = 1; m <= 12; m++) {
      const ym = `${y}-${pad(m)}`;
      const date = dateOf(y, m);
      const r = rec.months[ym];
      const status: WdRecMonth['status'] = r ? 'done' : date <= today ? 'due' : 'future';
      if (r) Object.keys(r.acc).forEach((id) => used.add(id));
      if (status === 'due') due.push(ym);
      if (status === 'future' && !next) next = { ym, date, plan, planTotal: sum(plan) };
      months.push({ m, ym, date, status, plan, planTotal: sum(plan), act: r ? r.acc : null, actTotal: r ? sum(r.acc) : 0, at: r ? r.at : null });
    }
    const doneM = months.filter((x) => x.status === 'done');
    years.push({
      y, myAge: v.myBirthYear ? y - v.myBirthYear : null,
      planYear: months.reduce((a, x) => a + x.planTotal, 0),
      actYear: doneM.reduce((a, x) => a + x.actTotal, 0),
      planDone: doneM.reduce((a, x) => a + x.planTotal, 0),
      done: doneM.length, months,
    });
  }
  if (!next && v.startYear > cy) {
    const plan = planOf(v.startYear);
    Object.keys(plan).forEach((id) => used.add(id));
    next = { ym: `${v.startYear}-01`, date: dateOf(v.startYear, 1), plan, planTotal: sum(plan) };
  }
  const accounts: WdRecAcc[] = v.accounts.filter((a) => used.has(a.id)).map((a) => ({ id: a.id, name: a.name, color: a.color, who: a.who }));
  const doneKeys = Object.keys(rec.months).filter((k) => years.some((y) => k.startsWith(`${y.y}-`))).sort();
  return {
    ...base, ready: true, accounts, years, due, next,
    total: {
      act: years.reduce((a, y) => a + y.actYear, 0), planDone: years.reduce((a, y) => a + y.planDone, 0),
      months: years.reduce((a, y) => a + y.done, 0), firstYm: doneKeys[0] || null,
    },
  };
}
