// 숫자 표시 — 웹앱과 같은 규칙(원 단위 콤마, 억/만 축약)
export function won(n: number): string {
  const r = Math.round(n || 0);
  return r.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
export function eok(n: number): string {
  const v = n || 0;
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)}억`;
  if (Math.abs(v) >= 1e4) return `${won(v / 1e4)}만`;
  return `${won(v)}원`;
}
export function pct(n: number | null | undefined, digits = 2): string {
  if (n == null || !isFinite(n)) return '-';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}
export function signedEok(n: number): string {
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${eok(Math.abs(n))}`;
}
export function asOf(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 기준`;
}
