// 색·간격 — 웹앱(초록 계열)과 맞춘 앱 테마. 다크모드 대응.
import { useColorScheme } from 'react-native';

const light = {
  bg: '#f2f4f7', card: '#ffffff', text: '#0f172a', sub: '#64748b', line: '#e2e8f0',
  accent: '#16a34a', accentSoft: '#dcfce7', up: '#dc2626', down: '#2563eb', chip: '#f1f5f9',
};
const dark: typeof light = {
  bg: '#0b1120', card: '#111827', text: '#f1f5f9', sub: '#94a3b8', line: '#1f2937',
  accent: '#22c55e', accentSoft: '#14532d', up: '#f87171', down: '#60a5fa', chip: '#1f2937',
};
export type Theme = typeof light;
export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}
// 한국식: 오르면 빨강, 내리면 파랑
export function signColor(t: Theme, n: number): string {
  return n > 0 ? t.up : n < 0 ? t.down : t.sub;
}
