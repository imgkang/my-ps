// 인출 구간 그림 편집 — 가로: 연도(나이), 세로: 월 인출액. 구간마다 막대 하나.
//   막대 윗부분을 위아래로 끌면 월 금액, 구간 경계를 좌우로 끌면 시작 연도가 바뀐다. 막대를 누르면 자세히 편집(onOpen).
//   손을 떼면 구간 전체를 서버에 저장(onSave → /api/mypm/wdplan op:'periods'). 계산은 서버.
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { toInput, typeLabel } from '@/components/WdPeriodSheet';
import type { WdPeriod, WdPeriodInput, WdView } from '@/lib/api';
import { useTheme } from '@/lib/theme';

const H = 190, TOP = 26, BOT = 34;   // 막대 영역: TOP~(H-BOT)
const COLORS = ['#22c55e', '#3b82f6', '#a855f7', '#f97316', '#14b8a6', '#ec4899'];
const HANDLE = 22;                     // 손잡이를 잡았다고 보는 거리(px)

type Drag = { kind: 'edge' | 'top' | 'tap'; i: number; x0: number; y0: number; moved: boolean; scale: number };

const amtOf = (p: WdPeriod | WdPeriodInput) => (p.type === 'pct' ? 0 : p.totalAmount || 0);
const step = (v: number) => (v >= 300 ? 10 : 5);

export function WdTimeline({ view, onSave, onOpen }: {
  view: WdView; onSave: (periods: WdPeriodInput[]) => Promise<void>; onOpen: (idx: number) => void;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const [draft, setDraft] = useState<WdPeriodInput[] | null>(null);
  const [active, setActive] = useState<{ kind: 'edge' | 'top'; i: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<Drag | null>(null);
  const draftRef = useRef<WdPeriodInput[] | null>(null);
  const setDraftBoth = (v: WdPeriodInput[] | null) => { draftRef.current = v; setDraft(v); };
  const ps: WdPeriodInput[] = draft ?? view.periods.map(toInput);
  const by = view.myBirthYear;
  const maxYear = view.settings.maxYear;
  const minStart = view.settings.minStartYear ?? ps[0]?.startYear ?? view.currentYear;
  const y0 = Math.min(minStart, ps[0]?.startYear ?? minStart);
  const y1 = Math.max(maxYear, (ps[ps.length - 1]?.startYear ?? maxYear) + 1) + 1;   // 마지막 해의 끝
  const X = (y: number) => ((y - y0) / Math.max(1, y1 - y0)) * w;
  const yearAt = (x: number) => Math.round(y0 + (x / Math.max(1, w)) * (y1 - y0));
  const baseScale = useMemo(() => {
    const m = Math.max(100, ...view.periods.map(amtOf));
    return Math.ceil((m * 1.3) / 100) * 100;
  }, [view.periods]);
  const scale = drag.current?.scale ?? baseScale;
  const Y = (amt: number) => TOP + (1 - Math.min(amt, scale) / scale) * (H - TOP - BOT);
  const ends = ps.map((p, i) => (ps[i + 1]?.startYear ?? y1));   // 다음 구간 시작(배타)
  const pctH = (H - TOP - BOT) * 0.35;

  const hit = (x: number, y: number): { kind: Drag['kind']; i: number } | null => {
    // 경계(시작 연도) 손잡이
    let best: { i: number; d: number } | null = null;
    ps.forEach((p, i) => { const d = Math.abs(X(p.startYear) - x); if (d < HANDLE && (!best || d < best.d)) best = { i, d }; });
    if (best) return { kind: 'edge', i: (best as { i: number }).i };
    const i = ps.findIndex((p, k) => x >= X(p.startYear) && x < X(ends[k]));
    if (i < 0) return null;
    const p = ps[i];
    if ((p.type === 'fixed' || p.type === 'nominal') && Math.abs(Y(amtOf(p)) - y) < HANDLE + 6) return { kind: 'top', i };
    return { kind: 'tap', i };
  };

  const grant = (e: GestureResponderEvent) => {
    if (busy) return;
    const { locationX: x, locationY: y } = e.nativeEvent;
    const h = hit(x, y);
    if (!h) { drag.current = null; return; }
    drag.current = { ...h, x0: x, y0: y, moved: false, scale: baseScale };
    if (h.kind !== 'tap') { setActive({ kind: h.kind, i: h.i }); Haptics.selectionAsync().catch(() => {}); }
  };
  const move = (e: GestureResponderEvent) => {
    const d = drag.current;
    if (!d) return;
    const { locationX: x, locationY: y } = e.nativeEvent;
    if (Math.abs(x - d.x0) + Math.abs(y - d.y0) > 6) d.moved = true;
    if (d.kind === 'tap' || !d.moved) return;
    const cur = (draftRef.current ?? view.periods.map(toInput)).map((p) => ({ ...p }));
    const p = cur[d.i];
    if (d.kind === 'edge') {
      let lo = d.i === 0 ? minStart : cur[d.i - 1].startYear + 1;
      let hi = d.i + 1 < cur.length ? cur[d.i + 1].startYear - 1 : maxYear;
      if (p.type === 'drain' && p.drainYear) hi = Math.min(hi, p.drainYear);
      if (p.wifeContrib === 'drain' && p.wifeDrainYear) hi = Math.min(hi, p.wifeDrainYear);
      lo = Math.min(lo, hi);
      const ny = Math.max(lo, Math.min(hi, yearAt(x)));
      if (ny !== p.startYear) { p.startYear = ny; Haptics.selectionAsync().catch(() => {}); setDraftBoth(cur); }
    } else {
      const raw = (1 - (y - TOP) / (H - TOP - BOT)) * d.scale;
      const st = step(raw);
      let v = Math.max(0, Math.min(d.scale, Math.round(raw / st) * st));
      if (p.wifeContrib === 'fixed' && view.hasWife) v = Math.max(v, p.wifeAmount || 0);
      if (p.wifeContrib === 'topup' && view.hasWife) v = Math.max(v, p.myAmount || 0);
      if (v !== p.totalAmount) { p.totalAmount = v; Haptics.selectionAsync().catch(() => {}); setDraftBoth(cur); }
    }
  };
  const release = async () => {
    const d = drag.current;
    drag.current = null;
    setActive(null);
    if (!d) return;
    const dr = draftRef.current;
    if (!d.moved) { onOpen(d.i); return; }
    if (!dr) return;
    const changed = JSON.stringify(dr) !== JSON.stringify(view.periods.map(toInput));
    if (!changed) { setDraftBoth(null); return; }
    setBusy(true);
    try { await onSave(dr); } catch { /* 알림은 onSave 쪽 */ } finally { setDraftBoth(null); setBusy(false); }
  };

  const age = (y: number) => (by ? `${y - by}세` : '');
  const sel = active ? ps[active.i] : null;
  const fmt = (v: number) => `${v.toLocaleString('ko-KR')}만`;
  const desc = (p: WdPeriodInput) => (p.type === 'pct' ? `잔액의 ${p.pct}%` : p.type === 'drain' ? `소진 최대 ${fmt(p.totalAmount)}` : `월 ${fmt(p.totalAmount)}`);

  return (
    <View>
      <View
        style={{ height: H }}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => !drag.current || drag.current.kind === 'tap'}
        onResponderGrant={grant}
        onResponderMove={move}
        onResponderRelease={release}
        onResponderTerminate={() => { drag.current = null; setActive(null); setDraftBoth(null); }}
      >
        {w > 0 ? (
          <View pointerEvents="none" style={{ width: w, height: H }}>
            <Svg width={w} height={H}>
              <Line x1={0} x2={w} y1={H - BOT} y2={H - BOT} stroke={t.line} strokeWidth={1} />
              {ps.map((p, i) => {
                const xa = X(p.startYear), xb = X(ends[i]);
                const top = p.type === 'pct' ? H - BOT - pctH : Y(amtOf(p));
                const c = COLORS[i % COLORS.length];
                const on = active?.i === i;
                return (
                  <Rect key={i} x={xa + 1.5} y={top} width={Math.max(2, xb - xa - 3)} height={Math.max(2, H - BOT - top)} rx={6}
                    fill={c} fillOpacity={on ? 0.45 : p.type === 'pct' || p.type === 'drain' ? 0.18 : 0.28}
                    stroke={c} strokeWidth={on ? 2.5 : 1.5} strokeDasharray={p.type === 'drain' || p.type === 'pct' ? '5,4' : undefined} />
                );
              })}
              {/* 윗변 손잡이(금액) */}
              {ps.map((p, i) => (p.type === 'fixed' || p.type === 'nominal') && X(ends[i]) - X(p.startYear) > 26 ? (
                <Rect key={`h${i}`} x={(X(p.startYear) + X(ends[i])) / 2 - 12} y={Y(amtOf(p)) - 2.5} width={24} height={5} rx={2.5}
                  fill={COLORS[i % COLORS.length]} />
              ) : null)}
              {/* 경계 손잡이(시작 연도) */}
              {ps.map((p, i) => (
                <Rect key={`e${i}`} x={X(p.startYear) - 2.5} y={H - BOT - 34} width={5} height={30} rx={2.5}
                  fill={active?.kind === 'edge' && active.i === i ? t.text : t.sub} fillOpacity={0.8} />
              ))}
            </Svg>
            {/* 막대 안 금액 · 아래 연도(나이) */}
            {ps.map((p, i) => {
              const xa = X(p.startYear), xb = X(ends[i]), bw = xb - xa;
              const top = p.type === 'pct' ? H - BOT - pctH : Y(amtOf(p));
              const c = COLORS[i % COLORS.length];
              return (
                <View key={`l${i}`} style={{ position: 'absolute', left: xa, width: bw, top: Math.max(0, top - 22), alignItems: 'center' }}>
                  {bw > 34 ? <Text style={{ fontSize: bw > 60 ? 13 : 11, fontWeight: '800', color: c }} numberOfLines={1}>
                    {p.type === 'pct' ? `${p.pct}%` : `${p.totalAmount.toLocaleString('ko-KR')}`}</Text> : null}
                </View>
              );
            })}
            {ps.map((p, i) => {
              const x = X(p.startYear);
              const prevX = i > 0 ? X(ps[i - 1].startYear) : -999;
              if (x - prevX < 30) return null;   // 너무 붙으면 생략
              return (
                <View key={`y${i}`} style={{ position: 'absolute', left: Math.min(Math.max(0, x - 22), w - 44), top: H - BOT + 4, width: 44, alignItems: 'center' }}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: t.text }}>{p.startYear}</Text>
                  {by ? <Text style={{ fontSize: 10.5, color: t.sub }}>{age(p.startYear)}</Text> : null}
                </View>
              );
            })}
            <View style={{ position: 'absolute', right: 0, top: H - BOT + 4, alignItems: 'flex-end' }}>
              <Text style={{ fontSize: 10.5, color: t.sub }}>~{maxYear}</Text>
            </View>
          </View>
        ) : null}
        {busy ? <View style={{ position: 'absolute', right: 4, top: 2 }}><ActivityIndicator color={t.accent} /></View> : null}
      </View>
      {/* 끄는 중인 구간 정보 (그래프 카드 안) */}
      <View style={{ minHeight: 40, justifyContent: 'center', marginTop: 4, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: t.chip }}>
        {sel && active ? (
          <>
            <Text style={{ fontSize: 14, fontWeight: '700', color: t.text }} numberOfLines={1}>
              구간 {active.i + 1} · {sel.startYear}년{by ? `(${age(sel.startYear)})` : ''}부터 · {desc(sel)}
            </Text>
            <Text style={{ fontSize: 12, color: t.sub, marginTop: 2 }}>{typeLabel(sel.type)} · 손을 떼면 저장돼요</Text>
          </>
        ) : (
          <Text style={{ fontSize: 12.5, color: t.sub, lineHeight: 18 }}>
            막대 윗부분 ━ 을 위아래로 끌면 월 금액, 아래 세로 막대 ┃ 를 좌우로 끌면 시작 연도가 바뀌어요. 막대를 누르면 자세히 고칠 수 있어요.
          </Text>
        )}
      </View>
    </View>
  );
}
