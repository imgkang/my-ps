// 기간 손익(이번 달·올해) — 웹 포트폴리오 히어로(render)와 같은 규칙
//   이번 달: 지난달 이전 마지막 계좌기록 → 지금 평가액, 그 뒤 순입금 제외 · 수익률은 Modified Dietz
//   올해:   작년 마지막 계좌기록 → 지금 평가액, 같은 방식
//   계좌기록은 서버 자동 스냅샷을 합친 목록(웹이 보는 목록과 같음)
import { accountFlows, dietzBase, type MonthlyRecord } from './records.js';
import type { Txn } from './derived.js';

export interface PeriodPnl { change: number; rate: number | null; from: string } // from = 기준 기록일
export interface Periods { month: PeriodPnl | null; year: PeriodPnl | null }

const pad = (n: number) => String(n).padStart(2, '0');
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const endOf = (r: MonthlyRecord) => `${r.year}-${pad(r.month)}-${pad(r.day || dim(r.year, r.month))}`;

function one(recs: MonthlyRecord[], ids: string[], txns: Txn[], value: number, today: string, pick: (r: MonthlyRecord) => boolean): PeriodPnl | null {
  const prev = recs.filter(pick).sort((a, b) => (b.year * 12 + b.month) - (a.year * 12 + a.month) || (b.day || 0) - (a.day || 0))[0];
  if (!prev) return null;
  const prevVal = ids.reduce((s, id) => s + (Number(prev.accounts?.[id]) || 0), 0);
  if (!(prevVal > 0)) return null;
  const from = endOf(prev);
  const flows = ids.flatMap((id) => accountFlows(id, txns));
  const net = flows.filter((f) => f.date > from && f.date <= today).reduce((s, f) => s + f.amount, 0);
  const change = value - prevVal - net;
  const base = dietzBase(flows, from, today, prevVal);
  return { change, rate: base > 0 ? (change / base) * 100 : null, from };
}

export function computePeriods(recs: MonthlyRecord[], ids: string[], txns: Txn[], value: number, now: Date): Periods {
  const k = new Date(now.getTime() + 9 * 3600_000); // 한국 날짜
  const y = k.getUTCFullYear(), m = k.getUTCMonth() + 1;
  const today = `${y}-${pad(m)}-${pad(k.getUTCDate())}`;
  const ym = y * 12 + m;
  return {
    month: one(recs, ids, txns, value, today, (r) => r.year * 12 + r.month < ym),
    year: one(recs, ids, txns, value, today, (r) => r.year < y),
  };
}
