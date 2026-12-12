// 계좌기록 — 기록별 평가액·원금·기간손익·기간수익률(Modified Dietz). 서버 전용(독점 로직).
// index.html 의 _recStats / getAccountFlows / dietzBase / renderRecordsList(withProfit) 정확 이식.
//
// 입력: 번들 mypm(monthlyRecords·deposits·appSettings·autoSnapDismissed) + 서버 자동 스냅샷.
// 자동 스냅샷은 웹 mergeAutoSnapshotsIntoRecords 와 같은 규칙으로 (저장하지 않고) 합쳐서 계산한다.
import { activeAccountIds, type Txn } from './derived.js';

export interface MonthlyRecord { id?: string | number; year: number; month: number; day?: number; accounts?: Record<string, number>; auto?: boolean }
export interface RecRow {
  id: string; year: number; month: number; day?: number; date: string; label: string; auto: boolean;
  v: number; p: number; profit: number | null; rate: number | null;
  accounts: Record<string, number>;
}
export interface RecordsView { accIds: string[]; records: RecRow[]; years: RecRow[] }

const pad = (n: number) => String(n).padStart(2, '0');
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const endStr = (r: MonthlyRecord) => `${r.year}-${pad(r.month)}-${pad(r.day || dim(r.year, r.month))}`;
const recX = (r: MonthlyRecord) => (r.day ? r.year * 12 + r.month - 1 + Math.min(r.day, dim(r.year, r.month)) / dim(r.year, r.month) : r.year * 12 + r.month);
const ms = (s: string) => Date.parse(s + 'T00:00:00Z');

// 계좌 원금 흐름 — 입금기록을 계승한 계좌이전은 원래 입금일로 펼친다(서버 XIRR 과 같은 규칙)
export function accountFlows(accId: string, txns: Txn[]): { date: string; amount: number }[] {
  const out: { date: string; amount: number }[] = [];
  for (const t of txns) {
    if (t.accId !== accId || typeof t.date !== 'string') continue;
    const inh = t.transfer?.inherit;
    if (Array.isArray(inh) && inh.length && (t.transfer?.role === 'to' || t.transfer?.role === 'from')) {
      const sign = t.transfer.role === 'to' ? 1 : -1;
      for (const i of inh) out.push({ date: String(i.date), amount: sign * (Number(i.amount) || 0) });
    } else out.push({ date: t.date, amount: Number(t.amount) || 0 });
  }
  return out;
}

export function dietzBase(flows: { date: string; amount: number }[], startStr: string, end: string, startValue: number): number {
  const t0 = ms(startStr), t1 = ms(end), span = t1 - t0;
  let d = Number(startValue) || 0;
  for (const f of flows) {
    if (f.date <= startStr || f.date > end) continue;
    const w = span > 0 ? Math.max(0, Math.min(1, (t1 - ms(f.date)) / span)) : 1;
    d += f.amount * w;
  }
  return d;
}

// 서버 자동 스냅샷을 기록에 합침(웹과 같은 조건: 같은 날 기록 있음·삭제한 날·기준일 이전은 제외)
export function mergeAutoSnapshots(records: MonthlyRecord[], snaps: { day: string; accounts: Record<string, number> }[], dismissed: string[], after: string): MonthlyRecord[] {
  const out = [...records];
  const have = new Set(records.filter((r) => r.day).map(endStr));
  const dis = new Set(dismissed);
  for (const sn of snaps) {
    const day = String(sn.day || '');
    const [y, m, d] = day.split('-').map(Number);
    if (!y || !m || !d || have.has(day) || dis.has(day) || (after && day <= after)) continue;
    const accounts: Record<string, number> = {};
    for (const [k, v] of Object.entries(sn.accounts || {})) accounts[k] = Math.round(Number(v) || 0);
    out.push({ id: 'auto_' + day, year: y, month: m, day: d, accounts, auto: true });
    have.add(day);
  }
  return out;
}

export function computeRecords(mypm: any, snaps: { day: string; accounts: Record<string, number> }[], accFilter: string | null): RecordsView {
  const txns: Txn[] = mypm?.deposits?.transactions || [];
  const active = activeAccountIds(mypm?.appSettings);
  const accIds = accFilter ? (active.includes(accFilter) ? [accFilter] : []) : active;
  const base: MonthlyRecord[] = (Array.isArray(mypm?.monthlyRecords) ? mypm.monthlyRecords : []).filter((r: any) => r && r.year && r.month);
  const after = String(mypm?.appSettings?.autoSnapAfter || '');
  const recs = mergeAutoSnapshots(base, snaps, Array.isArray(mypm?.autoSnapDismissed) ? mypm.autoSnapDismissed : [], after);

  const flows = accIds.flatMap((id) => accountFlows(id, txns));
  let asc = recs
    .sort((a, b) => (recX(a) - recX(b)) || (String(a.id) > String(b.id) ? 1 : -1))
    .map((r) => {
      const end = endStr(r);
      let v = 0;
      const accounts: Record<string, number> = {};
      for (const id of accIds) v += Number(r.accounts?.[id]) || 0;
      for (const [id, x] of Object.entries(r.accounts || {})) if (Number(x)) accounts[id] = Math.round(Number(x)); // 편집용: 기록의 모든 계좌 값
      const p = flows.filter((f) => f.date <= end).reduce((s, f) => s + f.amount, 0);
      return {
        id: String(r.id ?? end), year: r.year, month: r.month, ...(r.day ? { day: r.day } : {}), date: end,
        label: r.day ? `${r.year}.${pad(r.month)}.${pad(r.day)}` : `${r.year}.${pad(r.month)}`,
        auto: !!r.auto, v, p, profit: null as number | null, rate: null as number | null, accounts,
      };
    });
  if (accFilter) asc = asc.filter((x) => x.v || x.p);

  const withProfit = (items: RecRow[]): RecRow[] => items.map((x, i) => {
    const prev = items[i - 1];
    if (!prev) return { ...x, profit: null, rate: null };
    const profit = (x.v - prev.v) - (x.p - prev.p);
    const b = dietzBase(flows, prev.date, x.date, prev.v);
    return { ...x, profit, rate: b > 0 ? (profit / b) * 100 : null };
  });
  // 연도별: 그 해 마지막 기록, 직전 해 마지막 기록 대비
  const lastOfYear = new Map<number, RecRow>();
  for (const x of asc) lastOfYear.set(x.year, x);
  return { accIds, records: withProfit(asc), years: withProfit([...lastOfYear.values()]) };
}
