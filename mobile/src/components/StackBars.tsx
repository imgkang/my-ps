// 막대 그래프(실제 + 예상 쌓기) — 막대를 누르면 선택(값은 그래프 카드 안 정보 카드에 표시)
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/lib/theme';

export function StackBars({ labels, a, b, colorA, colorB, selected, onSelect, height = 140, labelEvery = 1 }: {
  labels: string[]; a: number[]; b?: number[]; colorA: string; colorB?: string;
  selected: number | null; onSelect: (i: number) => void; height?: number; labelEvery?: number;
}) {
  const t = useTheme();
  const tot = a.map((v, i) => v + (b?.[i] ?? 0));
  const max = Math.max(1, ...tot);
  return (
    <View>
      <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
        {labels.map((l, i) => {
          const on = selected === i;
          const ha = (a[i] / max) * height, hb = ((b?.[i] ?? 0) / max) * height;
          return (
            <Pressable key={l + i} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}
              onPress={() => { Haptics.selectionAsync().catch(() => {}); onSelect(i); }}>
              <View style={{ opacity: selected == null || on ? 1 : 0.45 }}>
                {hb > 0 ? <View style={{ height: hb, backgroundColor: colorB, borderTopLeftRadius: 4, borderTopRightRadius: 4, borderBottomLeftRadius: ha > 0 ? 0 : 4, borderBottomRightRadius: ha > 0 ? 0 : 4 }} /> : null}
                {ha > 0 ? <View style={{ height: ha, backgroundColor: colorA, borderRadius: 4, borderTopLeftRadius: hb > 0 ? 0 : 4, borderTopRightRadius: hb > 0 ? 0 : 4 }} /> : null}
                {ha + hb <= 0 ? <View style={{ height: 2, backgroundColor: t.line, borderRadius: 1 }} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.line }} />
      <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
        {labels.map((l, i) => (
          <Text key={l + i} style={[s.axis, { color: selected === i ? t.text : t.sub, fontWeight: selected === i ? '700' : '400' }]}>
            {i % labelEvery === 0 || selected === i ? l : ''}
          </Text>
        ))}
      </View>
    </View>
  );
}
const s = StyleSheet.create({ axis: { flex: 1, fontSize: 11, textAlign: 'center', fontVariant: ['tabular-nums'] } });
