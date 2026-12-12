// 계좌 선택 칩 줄 — 「전체」는 왼쪽에 고정, 계좌 칩들만 옆으로 스크롤 (기록 › 원금·계좌 공통)
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { accName } from '@/lib/accounts';
import { useTheme } from '@/lib/theme';

const tap = () => Haptics.selectionAsync().catch(() => {});

export function AccountChips({ accIds, value, onChange, settings }: {
  accIds: string[]; value: string | null; onChange: (id: string | null) => void; settings: Parameters<typeof accName>[1];
}) {
  const t = useTheme();
  const chip = (id: string | null) => {
    const on = id === value;
    return (
      <Pressable key={id ?? 'all'} onPress={() => { tap(); onChange(id); }}
        style={[s.chip, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
        <Text style={[s.text, { color: on ? '#fff' : t.text }]} numberOfLines={1}>{id ? accName(id, settings) : '전체'}</Text>
      </Pressable>
    );
  };
  return (
    <View style={s.row}>
      <View style={[s.fixed, { borderRightColor: t.line }]}>{chip(null)}</View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={s.scroll}>
        {accIds.map(chip)}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  fixed: { paddingLeft: 16, paddingRight: 8, marginRight: 0, borderRightWidth: StyleSheet.hairlineWidth },
  scroll: { paddingLeft: 8, paddingRight: 16, gap: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1 },
  text: { fontSize: 14, fontWeight: '600' },
});
