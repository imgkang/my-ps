// 평가액·원금 선 그래프 — 누르거나 끌면 그 시점 선택(값은 그래프 카드 안 정보 카드에 표시)
import { useState } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { useTheme } from '@/lib/theme';

export interface Series { values: number[]; color: string; dashed?: boolean; width?: number }

// 점들을 부드러운 곡선으로(단조 보간 — 값이 튀어나가지 않게)
export function smoothPath(pts: [number, number][]): string {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
  const n = pts.length, dx: number[] = [], m: number[] = [], tg: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = dx[i] ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0; }
  tg[0] = m[0]; tg[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) tg[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${pts[i][0] + h},${pts[i][1] + tg[i] * h} ${pts[i + 1][0] - h},${pts[i + 1][1] - tg[i + 1] * h} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

// NaN 으로 끊긴 구간마다 따로 그린다
function segPath(vals: number[], X: (x: number) => number, Y: (v: number) => number, xs: number[]): string {
  const segs: [number, number][][] = [];
  let cur: [number, number][] = [];
  vals.forEach((v, i) => {
    if (Number.isFinite(v)) cur.push([X(xs[i]), Y(v)]);
    else if (cur.length) { segs.push(cur); cur = []; }
  });
  if (cur.length) segs.push(cur);
  return segs.map(smoothPath).join(' ');
}

export function LineChart({ xs, series, selected, onSelect, height = 180 }: {
  xs: number[]; series: Series[]; selected: number; onSelect: (i: number) => void; height?: number;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const pad = 8;
  const all = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));   // 값이 없는 해(NaN)는 선을 끊는다
  const lo = Math.min(...all, 0) , hi = Math.max(...all, 1);
  const x0 = xs[0] ?? 0, x1 = xs[xs.length - 1] ?? 1;
  const X = (x: number) => pad + (x1 > x0 ? ((x - x0) / (x1 - x0)) * (w - pad * 2) : (w - pad * 2) / 2);
  const Y = (v: number) => pad + (1 - (v - lo) / (hi - lo || 1)) * (height - pad * 2);
  const pick = (e: GestureResponderEvent) => {
    if (!xs.length || !w) return;
    const lx = e.nativeEvent.locationX;
    let best = 0;
    xs.forEach((x, i) => { if (Math.abs(X(x) - lx) < Math.abs(X(xs[best]) - lx)) best = i; });
    if (best !== selected) onSelect(best);
  };
  return (
    <View
      style={{ height }}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => true}
      onResponderGrant={pick}
      onResponderMove={pick}
    >
      {w > 0 ? (
        <Svg width={w} height={height} pointerEvents="none">
          {[0.25, 0.5, 0.75].map((f) => (
            <Line key={f} x1={0} x2={w} y1={pad + f * (height - pad * 2)} y2={pad + f * (height - pad * 2)} stroke={t.line} strokeWidth={1} />
          ))}
          {series.map((s, k) => (
            <Path key={k} d={segPath(s.values, X, Y, xs)} stroke={s.color} strokeWidth={s.width ?? 2.5}
              strokeDasharray={s.dashed ? '5,4' : undefined} fill="none" strokeLinecap="round" />
          ))}
          {xs[selected] != null ? (
            <>
              <Line x1={X(xs[selected])} x2={X(xs[selected])} y1={0} y2={height} stroke={t.sub} strokeWidth={1} strokeDasharray="3,3" />
              {series.map((s, k) => !Number.isFinite(s.values[selected]) ? null : <Circle key={k} cx={X(xs[selected])} cy={Y(s.values[selected])} r={4.5} fill={t.card} stroke={s.color} strokeWidth={2.5} />)}
            </>
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}
