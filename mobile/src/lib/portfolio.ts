// 포트폴리오 화면용 단순 집계(앱 계산) — 보유 수량 × 서버 시세, 종목별·계좌별 합계
//   웹 render() 의 종목 집계와 같은 규칙: 활성 계좌만, 평가손익 = 평가 − 매입액(수량 × 평균단가)
import type { Holding } from './api';

export interface PfRow {
  code: string; name: string;
  qty: number; cost: number; avg: number;
  price: number; change: number; changeRate: number; // 주당 등락·등락률(%)
  value: number; profit: number | null; rate: number | null;
  day: number;                                       // 오늘 손익 = 주당 등락 × 수량
  weight: number; buyWeight: number;                 // 평가 비중(현금 포함 총액 대비), 매입 비중(매입액 합계 대비)
  accs: string[];
}

export function pfRows(holdings: Holding[], prices: Record<string, { price?: number; change?: number }>, accIds: string[], cashTotal: number): { rows: PfRow[]; stock: number; cost: number; day: number; total: number } {
  const set = new Set(accIds);
  const rows: PfRow[] = [];
  for (const h of holdings) {
    const p = prices[h.code];
    const price = p?.price ?? h.price ?? 0;
    const change = p?.change ?? h.change ?? 0;
    let qty = 0, cost = 0; const accs: string[] = [];
    for (const [id, a] of Object.entries(h.accounts ?? {})) {
      if (!set.has(id)) continue;
      const q = Number(a.qty) || 0;
      if (q > 0) { qty += q; cost += q * (Number(a.avgPrice) || 0); accs.push(id); }
    }
    if (!(qty > 0)) continue;
    const value = qty * price;
    const prev = price - change;
    rows.push({
      code: h.code, name: h.name || h.code, qty, cost, avg: cost > 0 ? cost / qty : 0,
      price, change, changeRate: prev > 0 ? (change / prev) * 100 : 0,
      value, profit: cost > 0 ? value - cost : null, rate: cost > 0 ? ((value - cost) / cost) * 100 : null,
      day: change * qty, weight: 0, buyWeight: 0, accs,
    });
  }
  const stock = rows.reduce((s, r) => s + r.value, 0);
  const cost = rows.reduce((s, r) => s + r.cost, 0);
  const total = stock + cashTotal;
  for (const r of rows) { r.weight = total > 0 ? (r.value / total) * 100 : 0; r.buyWeight = cost > 0 ? (r.cost / cost) * 100 : 0; }
  rows.sort((a, b) => b.value - a.value);
  return { rows, stock, cost, day: rows.reduce((s, r) => s + r.day, 0), total };
}

// 「2019년 1월 15일 이후 7년 11개월」 — 첫 입금일부터 지금까지
export function sinceLabel(firstDate: string | null): { date: string; dur: string } | null {
  if (!firstDate) return null;
  const f = new Date(firstDate + 'T00:00:00'), n = new Date();
  if (isNaN(f.getTime())) return null;
  let y = n.getFullYear() - f.getFullYear(), m = n.getMonth() - f.getMonth();
  if (n.getDate() < f.getDate()) m--;
  if (m < 0) { y--; m += 12; }
  return { date: `${f.getFullYear()}년 ${f.getMonth() + 1}월 ${f.getDate()}일`, dur: (y > 0 ? `${y}년 ` : '') + `${m}개월` };
}
