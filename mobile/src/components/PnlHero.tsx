// 평가금액 + 손익 전환(오늘 · 이번 달 · 올해 · 누적) — 웹 포트폴리오 히어로 타일을 앱식으로
//   위쪽 작은 버튼으로 기간을 바꾸면 큰 글씨 손익·수익률과 설명이 바뀐다
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { won } from '@/lib/format';
import { signColor, useTheme } from '@/lib/theme';

export interface PnlItem { key: string; label: string; change: number | null; rate: number | null; note: string }

export function PnlHero({ label, value, items, initial }: { label: string; value: number; items: PnlItem[]; initial?: string }) {
  const t = useTheme();
  const [cur, setCur] = useState(initial ?? items[0]?.key);
  const it = items.find((x) => x.key === cur) ?? items[0];
  const c = it?.change;
  return (
    <View>
      <Text style={[s.label, { color: t.sub }]}>{label}</Text>
      <Text style={[s.big, { color: t.text }]} adjustsFontSizeToFit numberOfLines={1}>
        {won(value)}<Text style={[s.unit, { color: t.sub }]}> 원</Text>
      </Text>
      <View style={[s.seg, { backgroundColor: t.chip }]}>
        {items.map((x) => {
          const on = x.key === it?.key;
          return (
            <Pressable key={x.key} onPress={() => { Haptics.selectionAsync().catch(() => {}); setCur(x.key); }} style={[s.segBtn, on && { backgroundColor: t.card }]}>
              <Text style={[s.segText, { color: on ? t.text : t.sub }]}>{x.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {it ? (
        <View style={s.pnl}>
          {c == null ? (
            <Text style={[s.amt, { color: t.sub }]}>-</Text>
          ) : (
            <Text style={[s.amt, { color: signColor(t, c) }]}>
              {c > 0 ? '+' : c < 0 ? '−' : ''}{won(Math.abs(c))}<Text style={s.amtUnit}>원</Text>
              {it.rate != null && isFinite(it.rate) ? <Text style={s.rate}>  {it.rate > 0 ? '+' : ''}{it.rate.toFixed(2)}%</Text> : null}
            </Text>
          )}
          <Text style={[s.note, { color: t.sub }]}>{it.note}</Text>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14 },
  big: { fontSize: 34, fontWeight: '800', marginTop: 6, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 18, fontWeight: '600' },
  seg: { flexDirection: 'row', borderRadius: 10, padding: 2, marginTop: 14 },
  segBtn: { flex: 1, borderRadius: 8, paddingVertical: 7, alignItems: 'center' },
  segText: { fontSize: 13.5, fontWeight: '700' },
  pnl: { marginTop: 12 },
  amt: { fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  amtUnit: { fontSize: 15, fontWeight: '700' },
  rate: { fontSize: 16, fontWeight: '700' },
  note: { fontSize: 12.5, marginTop: 4, lineHeight: 17 },
});
