// 탭 공통 틀 — 큰 제목 + (선택) 위쪽 전환 버튼(세그먼트) + 내용.
//   예: 기록 탭 = [원금 | 배당 | 계좌] 를 위쪽에서 바꿔 본다.
import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

export type Segment = { key: string; label: string; render: () => ReactNode };

export function TabScreen({ title, segments, right }: { title: string; segments: Segment[]; right?: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { demo } = useAuth();
  const [cur, setCur] = useState(segments[0].key);
  const seg = segments.find((x) => x.key === cur) ?? segments[0];
  return (
    <View style={[s.wrap, { backgroundColor: t.bg, paddingTop: insets.top + (Platform.OS === 'web' ? 72 : 6) }]}>
      <View style={s.header}>
        <Text style={[s.h1, { color: t.text }]}>{title}</Text>
        {right}
      </View>
      {demo ? (
        <View style={[s.demoBar, { backgroundColor: t.accentSoft }]}>
          <Text style={[s.demoText, { color: t.accent }]}>미리보기 · 샘플 데이터</Text>
        </View>
      ) : null}
      {segments.length > 1 ? (
        <View style={[s.seg, { backgroundColor: t.chip }]}>
          {segments.map((x) => {
            const on = x.key === seg.key;
            return (
              <Pressable
                key={x.key}
                onPress={() => { if (!on) { Haptics.selectionAsync().catch(() => {}); setCur(x.key); } }}
                style={[s.segBtn, on && [s.segOn, { backgroundColor: t.card }]]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                <Text style={[s.segText, { color: on ? t.text : t.sub, fontWeight: on ? '700' : '500' }]}>{x.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={s.body}>{seg.render()}</View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 20, marginBottom: 10 },
  h1: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  demoBar: { marginHorizontal: 16, marginBottom: 10, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  demoText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  seg: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 10, borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 9 },
  segOn: { shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segText: { fontSize: 15 },
  body: { flex: 1 },
});
