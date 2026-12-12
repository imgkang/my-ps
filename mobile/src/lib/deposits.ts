// 원금 기록 보조 — 웹 index.html 의 _recurDates / _recurPlan / _transferSourceDeposits / _findTransferPair 와 같은 규칙.
//   입력 초안·미리보기용 단순 계산(저장할 때 서버가 다시 검사한다)
import type { Txn } from './api';

const pad = (x: number) => String(x).padStart(2, '0');
export const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));

// 첫 입금일의 '일'을 매월 이체일로, 그 달에 없는 날(31일 등)은 말일로
export function recurDates(start: string, end: string): string[] {
  const re = /^(\d{4})-(\d{2})-(\d{2})$/;
  const a = re.exec(start), b = re.exec(end);
  if (!a || !b || end < start) return [];
  const day = Number(a[3]);
  const out: string[] = [];
  let y = Number(a[1]), mo = Number(a[2]);
  for (let k = 0; k < 1200; k++) {
    const last = new Date(y, mo, 0).getDate();
    const d = `${y}-${pad(mo)}-${pad(Math.min(day, last))}`;
    if (d > end) break;
    out.push(d);
    if (++mo > 12) { mo = 1; y++; }
  }
  return out;
}

export type AnseMode = 'none' | 'fixed' | 'limit';
// 매월 입금 초안 — 안세공: 없음 / 매월 고정 / 해마다 공제 한도 넘는 금액
export function recurPlan(dates: string[], amt: number, mode: AnseMode, fixedAnse: number, limitWon: number) {
  const used: Record<string, number> = {};
  return dates.map((date) => {
    let anse = 0;
    if (mode === 'fixed') anse = Math.min(amt, fixedAnse);
    else if (mode === 'limit') {
      const y = date.slice(0, 4), before = used[y] || 0;
      anse = Math.max(0, Math.min(amt, before + amt - limitWon));
      used[y] = before + amt;
    }
    return { date, amount: amt, anse };
  });
}

// 계좌이전 짝(보냄·받음)
export function transferPair(txns: Txn[], t: Txn): { from: Txn; to: Txn } | null {
  if (!t.transfer) return null;
  const other = txns.find((x) => x !== t && x.transfer && x.date === t.date && x.transfer.role !== t.transfer!.role
    && (t.transfer!.role === 'to'
      ? x.accId === t.transfer!.fromAccId && x.transfer.toAccId === t.accId
      : x.accId === t.transfer!.toAccId && x.transfer.fromAccId === t.accId)
    && Math.abs(Number(x.amount) || 0) === Math.abs(Number(t.amount) || 0));
  if (!other) return null;
  return t.transfer.role === 'to' ? { from: other, to: t } : { from: t, to: other };
}

// 이전 계좌의 계승 후보 입금기록(최신순). avail = 금액 − 다른 이전이 이미 계승한 금액
export interface InheritSrc { key: string; date: string; amount: number; avail: number }
export function transferSources(txns: Txn[], fromAccId: string, date: string, exclude: Txn | null): InheritSrc[] {
  const used: Record<string, number> = {};
  for (const t of txns) {
    if (t.accId !== fromAccId || t.transfer?.role !== 'from' || !Array.isArray(t.transfer.inherit) || t === exclude) continue;
    for (const i of t.transfer.inherit) if (i.srcId) used[i.srcId] = (used[i.srcId] || 0) + (Number(i.amount) || 0);
  }
  const items: InheritSrc[] = [];
  for (const t of txns) {
    if (t.accId !== fromAccId || (t.date || '') > date || !(Number(t.amount) > 0)) continue;
    if (t.transfer?.role === 'to' && t.transfer.inherit?.length) {
      t.transfer.inherit.forEach((i, k) => items.push({ key: `${t.id}#${k}`, date: i.date, amount: Number(i.amount) || 0, avail: 0 }));
    } else if (t.id) items.push({ key: t.id, date: t.date, amount: Number(t.amount) || 0, avail: 0 });
  }
  for (const x of items) x.avail = Math.max(0, x.amount - (used[x.key] || 0));
  return items.sort((a, b) => b.date.localeCompare(a.date));
}
// 최근 입금부터 이전 원금만큼 자동 선택(마지막 항목은 일부 금액)
export function autoInherit(src: InheritSrc[], need: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of src) {
    if (need <= 0) break;
    const take = Math.min(d.avail, need);
    if (take > 0) { out[d.key] = take; need -= take; }
  }
  return out;
}
